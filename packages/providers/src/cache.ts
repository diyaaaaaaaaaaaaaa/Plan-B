import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type {
  Availability,
  CallOptions,
  CancellationInfo,
  CoachPosition,
  Fare,
  GeoJsonFeature,
  LiveStatus,
  Schedule,
  StationBoardEntry,
  TrainDataProvider,
  TrainSummary,
  VacantBerths,
} from '@fogmode/core';

export interface Cache {
  get(key: string): Promise<{ v: unknown } | undefined>;
  set(key: string, value: unknown, ttlSec: number): Promise<void>;
}

export class MemoryCache implements Cache {
  private m = new Map<string, { v: unknown; exp: number }>();
  constructor(private now: () => number = Date.now) {}
  async get(key: string) {
    const e = this.m.get(key);
    return e && e.exp > this.now() ? { v: e.v } : undefined;
  }
  async set(key: string, value: unknown, ttlSec: number) {
    this.m.set(key, { v: value, exp: this.now() + ttlSec * 1000 });
  }
}

const MAX_ITEM_BYTES = 350_000; // DynamoDB item limit is 400 KB

/** Items: PK CACHE#<provider>#<method>#<args>, SK V. `ttl` lets DynamoDB expire it; `exp` is checked on read. */
export class DynamoCache implements Cache {
  constructor(
    private ddb: DynamoDBDocumentClient,
    private table: string,
    private now: () => number = Date.now,
  ) {}
  async get(key: string) {
    const r = await this.ddb.send(
      new GetCommand({ TableName: this.table, Key: { PK: key, SK: 'V' } }),
    );
    if (!r.Item || (r.Item.exp as number) * 1000 <= this.now()) return undefined;
    return { v: JSON.parse(r.Item.v as string) as unknown };
  }
  async set(key: string, value: unknown, ttlSec: number) {
    const v = JSON.stringify(value ?? null);
    if (v.length > MAX_ITEM_BYTES) return;
    const exp = Math.floor(this.now() / 1000) + ttlSec;
    await this.ddb.send(
      new PutCommand({ TableName: this.table, Item: { PK: key, SK: 'V', v, exp, ttl: exp } }),
    );
  }
}

/** The DynamoDB cache key for one provider call; shared with the corridor prefetch so both always agree. */
export const cacheKey = (provider: string, method: string, args: unknown[]) =>
  `CACHE#${provider}#${method}#${args.map((a) => JSON.stringify(a)).join(',')}`;

const DAY = 86_400;
/** Seconds. Brief: schedule/route/coach/fare 7 d, availability 10 min, live 2 min, cancellations 1 h.
 *  Not in the brief (my choice): board 2 min, search 1 h, vacant berths 10 min. */
export const TTL = {
  live: 120,
  board: 120,
  search: 3600,
  schedule: 7 * DAY,
  availability: 600,
  vacant: 600,
  fare: 7 * DAY,
  cancellations: 3600,
  coach: 7 * DAY,
  route: 7 * DAY,
} as const;

/** Read-through cache around one provider. Errors are never cached. */
export class CachedProvider implements TrainDataProvider {
  readonly name: string;
  constructor(
    private inner: TrainDataProvider,
    private cache: Cache,
  ) {
    this.name = inner.name;
  }

  private async through<T>(
    method: string,
    args: unknown[],
    ttl: number,
    fn: () => Promise<T>,
  ): Promise<T> {
    const key = cacheKey(this.name, method, args);
    const hit = await this.cache.get(key);
    if (hit) return hit.v as T;
    const v = await fn();
    await this.cache.set(key, v, ttl);
    return v;
  }

  getLiveStatus(trainNo: string, startDate: string, o?: CallOptions): Promise<LiveStatus> {
    return this.through('getLiveStatus', [trainNo, startDate], TTL.live, () =>
      this.inner.getLiveStatus(trainNo, startDate, o),
    );
  }
  getStationBoard(
    code: string,
    w: { hours: 2 | 4 | 8 },
    o?: CallOptions,
  ): Promise<StationBoardEntry[]> {
    return this.through('getStationBoard', [code, w.hours], TTL.board, () =>
      this.inner.getStationBoard(code, w, o),
    );
  }
  searchBetween(from: string, to: string, date: string, o?: CallOptions): Promise<TrainSummary[]> {
    return this.through('searchBetween', [from, to, date], TTL.search, () =>
      this.inner.searchBetween(from, to, date, o),
    );
  }
  getSchedule(trainNo: string, o?: CallOptions): Promise<Schedule> {
    return this.through('getSchedule', [trainNo], TTL.schedule, () =>
      this.inner.getSchedule(trainNo, o),
    );
  }
  getAvailability(
    n: string,
    f: string,
    t: string,
    d: string,
    c: string[],
    o?: CallOptions,
  ): Promise<Availability[]> {
    return this.through('getAvailability', [n, f, t, d, c], TTL.availability, () =>
      this.inner.getAvailability(n, f, t, d, c, o),
    );
  }
  getVacantBerths(
    n: string,
    d: string,
    f: string,
    t: string,
    o?: CallOptions,
  ): Promise<VacantBerths | null> {
    return this.through('getVacantBerths', [n, d, f, t], TTL.vacant, () =>
      this.inner.getVacantBerths(n, d, f, t, o),
    );
  }
  getFare(n: string, f: string, t: string, c: string[], o?: CallOptions): Promise<Fare[]> {
    return this.through('getFare', [n, f, t, c], TTL.fare, () => this.inner.getFare(n, f, t, c, o));
  }
  getCancellations(date: string, o?: CallOptions): Promise<CancellationInfo[]> {
    return this.through('getCancellations', [date], TTL.cancellations, () =>
      this.inner.getCancellations(date, o),
    );
  }
  getCoachPosition(n: string, s: string, o?: CallOptions): Promise<CoachPosition | null> {
    return this.through('getCoachPosition', [n, s], TTL.coach, () =>
      this.inner.getCoachPosition(n, s, o),
    );
  }
  getRouteGeometry(n: string, o?: CallOptions): Promise<GeoJsonFeature | null> {
    return this.through('getRouteGeometry', [n], TTL.route, () =>
      this.inner.getRouteGeometry(n, o),
    );
  }
}
