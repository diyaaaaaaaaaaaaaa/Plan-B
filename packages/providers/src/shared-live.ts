import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { Keys, type CallOptions, type LiveStatus, type TrainDataProvider } from '@fogmode/core';
import { QuotaExceededError, RateLimitedError } from './errors.js';

/**
 * Phase 2.1: one live reading per train run and source, shared by every journey (and Plan B) that asks for it.
 * 100 journeys on 12006 polled within the freshness window cost one provider call, not 100.
 */
export interface SharedReading {
  live: LiveStatus;
  /** When we fetched it (ms). */
  fetchedAt: number;
}

export interface SharedLiveStore {
  get(trainNo: string, startDate: string, source: string): Promise<SharedReading | undefined>;
  /** Become the one fetcher for `ms`. False while another caller holds an unexpired lease. */
  lease(
    trainNo: string,
    startDate: string,
    source: string,
    now: number,
    ms: number,
  ): Promise<boolean>;
  /** Store a fresh reading and release the lease. */
  put(trainNo: string, startDate: string, source: string, r: SharedReading): Promise<void>;
  release(trainNo: string, startDate: string, source: string): Promise<void>;
}

export class MemorySharedLiveStore implements SharedLiveStore {
  private m = new Map<string, { r?: SharedReading; leaseUntil: number }>();
  private k = (t: string, d: string, s: string) => `${t}|${d}|${s}`;
  async get(t: string, d: string, s: string) {
    return this.m.get(this.k(t, d, s))?.r;
  }
  async lease(t: string, d: string, s: string, now: number, ms: number) {
    const e = this.m.get(this.k(t, d, s)) ?? { leaseUntil: 0 };
    if (e.leaseUntil > now) return false;
    this.m.set(this.k(t, d, s), { ...e, leaseUntil: now + ms });
    return true;
  }
  async put(t: string, d: string, s: string, r: SharedReading) {
    this.m.set(this.k(t, d, s), { r, leaseUntil: 0 });
  }
  async release(t: string, d: string, s: string) {
    const e = this.m.get(this.k(t, d, s));
    if (e) e.leaseUntil = 0;
  }
}

const TTL_SEC = 3 * 86_400;

/** Item: PK TRAIN#<no>#<startDate>, SK LIVE#<source>; `live` is JSON, `leaseUntil` (ms) fences concurrent fetchers. */
export class DynamoSharedLiveStore implements SharedLiveStore {
  constructor(
    private ddb: DynamoDBDocumentClient,
    private table: string,
    private now: () => number = Date.now,
  ) {}
  async get(t: string, d: string, s: string) {
    const r = await this.ddb.send(
      new GetCommand({ TableName: this.table, Key: Keys.trainLive(t, d, s) }),
    );
    if (!r.Item?.live) return undefined;
    return {
      live: JSON.parse(r.Item.live as string) as LiveStatus,
      fetchedAt: r.Item.fetchedAt as number,
    };
  }
  async lease(t: string, d: string, s: string, now: number, ms: number) {
    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.table,
          Key: Keys.trainLive(t, d, s),
          UpdateExpression: 'SET leaseUntil = :until, #t = :ttl',
          ConditionExpression: 'attribute_not_exists(leaseUntil) OR leaseUntil <= :now',
          ExpressionAttributeNames: { '#t': 'ttl' },
          ExpressionAttributeValues: {
            ':until': now + ms,
            ':now': now,
            ':ttl': Math.floor(this.now() / 1000) + TTL_SEC,
          },
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }
  async put(t: string, d: string, s: string, r: SharedReading) {
    await this.ddb.send(
      new PutCommand({
        TableName: this.table,
        Item: {
          ...Keys.trainLive(t, d, s),
          live: JSON.stringify(r.live),
          fetchedAt: r.fetchedAt,
          leaseUntil: 0,
          ttl: Math.floor(this.now() / 1000) + TTL_SEC,
        },
      }),
    );
  }
  async release(t: string, d: string, s: string) {
    await this.ddb.send(
      new UpdateCommand({
        TableName: this.table,
        Key: Keys.trainLive(t, d, s),
        UpdateExpression: 'SET leaseUntil = :z',
        ExpressionAttributeValues: { ':z': 0 },
      }),
    );
  }
}

export interface SharedLiveOptions {
  /**
   * A shared reading younger than this is reused instead of calling the provider. Default 4 min: just under the
   * poller's fastest 5-minute cadence, so a journey in its last 90 minutes still gets a new reading every tick.
   */
  maxAgeMs?: number;
  /** How long one fetcher holds the lease. Default 15 s (provider timeout is 8 s). */
  leaseMs?: number;
  /** While someone else fetches: wait this long, this many times, for their reading. Default 2 x 800 ms. */
  waitMs?: number;
  waitTries?: number;
  /** Older than this, a reading is not served even when the fresh call is refused. Default 3 h. */
  maxStaleMs?: number;
  /**
   * With no reading, or one older than this, the fetch is made `critical` so it may use the rate window's reserved slots
   * (a train with no data at all matters more than refreshing one that has some). Default 3 x maxAgeMs.
   */
  starvingMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (e: Record<string, unknown>) => void;
}

export const SHARED_MAX_AGE_MS = 4 * 60_000;

/**
 * Decorates a provider's getLiveStatus with the shared reading. Everything else passes straight through.
 * - fresh shared reading: returned, no provider call
 * - else one caller takes the lease and fetches; the others wait briefly for its result
 * - fresh call refused by our quota/rate guard: the last reading is returned with `servedStale` set ("data may be old")
 * - any other provider error is rethrown, so callers' fallback rules (e.g. irctc.dev -> RailRadar) still apply
 */
export class SharedLiveProvider implements TrainDataProvider {
  readonly name: string;
  private o: Required<Omit<SharedLiveOptions, 'log'>> & Pick<SharedLiveOptions, 'log'>;
  constructor(
    private inner: TrainDataProvider,
    private store: SharedLiveStore,
    o: SharedLiveOptions = {},
  ) {
    this.name = inner.name;
    this.o = {
      maxAgeMs: o.maxAgeMs ?? SHARED_MAX_AGE_MS,
      leaseMs: o.leaseMs ?? 15_000,
      waitMs: o.waitMs ?? 800,
      waitTries: o.waitTries ?? 2,
      maxStaleMs: o.maxStaleMs ?? 3 * 3_600_000,
      starvingMs: o.starvingMs ?? 3 * (o.maxAgeMs ?? SHARED_MAX_AGE_MS),
      now: o.now ?? Date.now,
      sleep: o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      log: o.log,
    };
  }

  async getLiveStatus(trainNo: string, startDate: string, opts?: CallOptions): Promise<LiveStatus> {
    const src = this.inner.name;
    const fresh = (r: SharedReading | undefined) =>
      r !== undefined && this.o.now() - r.fetchedAt <= this.o.maxAgeMs;
    let r = await this.store.get(trainNo, startDate, src);
    if (fresh(r)) return r!.live;

    if (!(await this.store.lease(trainNo, startDate, src, this.o.now(), this.o.leaseMs))) {
      for (let i = 0; i < this.o.waitTries; i++) {
        await this.o.sleep(this.o.waitMs);
        r = await this.store.get(trainNo, startDate, src);
        if (fresh(r)) return r!.live;
      }
      // The other fetcher is slow or died: fetch ourselves rather than serve old data.
    }
    const starving = !r || this.o.now() - r.fetchedAt > this.o.starvingMs;
    try {
      const live = await this.inner.getLiveStatus(
        trainNo,
        startDate,
        starving ? { ...opts, critical: true } : opts,
      );
      await this.store.put(trainNo, startDate, src, { live, fetchedAt: this.o.now() });
      return live;
    } catch (e) {
      await this.store.release(trainNo, startDate, src).catch(() => {});
      const reason =
        e instanceof RateLimitedError ? 'rate' : e instanceof QuotaExceededError ? 'quota' : null;
      if (reason && r && this.o.now() - r.fetchedAt <= this.o.maxStaleMs) {
        this.o.log?.({ event: 'shared_live_stale', provider: src, trainNo, reason });
        return {
          ...r.live,
          servedStale: { reason, fetchedAt: new Date(r.fetchedAt).toISOString() },
        };
      }
      throw e;
    }
  }

  getStationBoard: TrainDataProvider['getStationBoard'] = (...a) =>
    this.inner.getStationBoard(...a);
  searchBetween: TrainDataProvider['searchBetween'] = (...a) => this.inner.searchBetween(...a);
  getSchedule: TrainDataProvider['getSchedule'] = (...a) => this.inner.getSchedule(...a);
  getAvailability: TrainDataProvider['getAvailability'] = (...a) =>
    this.inner.getAvailability(...a);
  getVacantBerths: TrainDataProvider['getVacantBerths'] = (...a) =>
    this.inner.getVacantBerths(...a);
  getFare: TrainDataProvider['getFare'] = (...a) => this.inner.getFare(...a);
  getCancellations: TrainDataProvider['getCancellations'] = (...a) =>
    this.inner.getCancellations(...a);
  getCoachPosition: TrainDataProvider['getCoachPosition'] = (...a) =>
    this.inner.getCoachPosition(...a);
  getRouteGeometry: TrainDataProvider['getRouteGeometry'] = (...a) =>
    this.inner.getRouteGeometry(...a);
}
