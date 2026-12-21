import { istDate } from '@fogmode/core';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { QuotaExceededError, RateLimitedError } from './errors.js';

export type QuotaProvider = 'irctcdev' | 'railradar';

export interface QuotaStore {
  get(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  /**
   * Take one slot in a fixed rate window shared by every Lambda. False when the window already holds `max` calls.
   * `ttlSec` lets DynamoDB drop old windows.
   */
  take(key: string, max: number, ttlSec: number): Promise<boolean>;
  /** RailRadar's own `x-ratelimit-remaining-month`, as last seen by the app or the recorder. */
  getMonthRemaining(provider: QuotaProvider): Promise<number | undefined>;
  setMonthRemaining(provider: QuotaProvider, remaining: number): Promise<void>;
}

export class MemoryQuotaStore implements QuotaStore {
  private m = new Map<string, number>();
  private month = new Map<string, number>();
  async get(key: string) {
    return this.m.get(key) ?? 0;
  }
  async incr(key: string) {
    const n = (this.m.get(key) ?? 0) + 1;
    this.m.set(key, n);
    return n;
  }
  async take(key: string, max: number) {
    const n = this.m.get(key) ?? 0;
    if (n >= max) return false;
    this.m.set(key, n + 1);
    return true;
  }
  async getMonthRemaining(p: QuotaProvider) {
    return this.month.get(p);
  }
  async setMonthRemaining(p: QuotaProvider, remaining: number) {
    this.month.set(p, remaining);
  }
}

/**
 * Daily items: PK QUOTA#<provider>#<yyyy-mm-dd>, SK APP (the recorder uses SK COUNT on the same PK).
 * Rate windows: PK RATE#<provider>#<bucket>#<window start, epoch s>, SK APP.
 * Month remaining: PK QUOTA#<provider>#month, SK REMAINING (shared with the recorder, which writes the same item).
 */
export class DynamoQuotaStore implements QuotaStore {
  constructor(
    private ddb: DynamoDBDocumentClient,
    private table: string,
    private now: () => number = Date.now,
  ) {}
  private k(key: string) {
    return { PK: key, SK: 'APP' };
  }
  async get(key: string) {
    const r = await this.ddb.send(new GetCommand({ TableName: this.table, Key: this.k(key) }));
    return (r.Item?.count as number | undefined) ?? 0;
  }
  async incr(key: string) {
    const r = await this.ddb.send(
      new UpdateCommand({
        TableName: this.table,
        Key: this.k(key),
        UpdateExpression: 'ADD #c :one SET #t = :ttl',
        ExpressionAttributeNames: { '#c': 'count', '#t': 'ttl' },
        ExpressionAttributeValues: {
          ':one': 1,
          ':ttl': Math.floor(this.now() / 1000) + 40 * 86_400,
        },
        ReturnValues: 'UPDATED_NEW',
      }),
    );
    return r.Attributes?.count as number;
  }
  async take(key: string, max: number, ttlSec: number) {
    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.table,
          Key: this.k(key),
          UpdateExpression: 'ADD #c :one SET #t = :ttl',
          ConditionExpression: 'attribute_not_exists(#c) OR #c < :max',
          ExpressionAttributeNames: { '#c': 'count', '#t': 'ttl' },
          ExpressionAttributeValues: {
            ':one': 1,
            ':max': max,
            ':ttl': Math.floor(this.now() / 1000) + ttlSec,
          },
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }
  async getMonthRemaining(p: QuotaProvider) {
    const r = await this.ddb.send(
      new GetCommand({ TableName: this.table, Key: { PK: `QUOTA#${p}#month`, SK: 'REMAINING' } }),
    );
    return r.Item?.remaining as number | undefined;
  }
  async setMonthRemaining(p: QuotaProvider, remaining: number) {
    await this.ddb.send(
      new PutCommand({
        TableName: this.table,
        Item: {
          PK: `QUOTA#${p}#month`,
          SK: 'REMAINING',
          remaining,
          at: new Date(this.now()).toISOString(),
        },
      }),
    );
  }
}

/** One provider rate limit: at most `max` calls per fixed window of `windowSec`, across every Lambda. */
export interface RateRule {
  bucket: string;
  max: number;
  windowSec: number;
  /**
   * Slots only critical calls may take. Without this, when demand exceeds the limit the callers that happen to come
   * first in every window win every time and the rest starve (seen in the load test).
   */
  reserve?: number;
}

/**
 * Provider limits seen in the F0.3 probe, each kept one or more calls under the real limit:
 * irctc.dev live/board/availability/fare/chart 10/min, train schedule 60/10 min, search and cancelled 600/10 min;
 * RailRadar 30/min on everything.
 */
export function defaultRateRule(provider: QuotaProvider, path: string): RateRule {
  if (provider === 'railradar') return { bucket: 'all', max: 28, windowSec: 60, reserve: 4 };
  const p = path.split('?')[0]!;
  if (p === '/api/v1/trains/search' || p === '/api/v1/trains/cancelled')
    return { bucket: 'search', max: 550, windowSec: 600 };
  if (/^\/api\/v1\/trains\/[^/]+$/.test(p)) return { bucket: 'train', max: 55, windowSec: 600 };
  return { bucket: 'live', max: 9, windowSec: 60, reserve: 2 };
}

export interface QuotaOptions {
  /** Daily call budget per provider. */
  limits: Record<QuotaProvider, number>;
  warnAt?: number; // default 0.7
  refuseNonCriticalAt?: number; // default 0.9
  /**
   * Per-window rate limits shared across Lambdas. Default `defaultRateRule`; `false` turns rate windows off
   * (unit tests of the daily budget only).
   */
  rate?: ((provider: QuotaProvider, path: string) => RateRule | undefined) | false;
  /**
   * Monthly floor per provider, read from the provider's own "remaining this month" (RailRadar only): non-critical calls
   * stop at `nonCritical` remaining, critical ones at `critical`. Default RailRadar 150 / 50, which keeps the 150 the
   * recorder already leaves untouched.
   */
  monthlyFloor?: Partial<Record<QuotaProvider, { nonCritical: number; critical: number }>>;
  now?: () => number;
  onWarn?: (provider: string, used: number, limit: number) => void;
}

export const DEFAULT_MONTHLY_FLOOR: NonNullable<QuotaOptions['monthlyFloor']> = {
  railradar: { nonCritical: 150, critical: 50 },
};

export class QuotaGuard {
  private warned = new Set<string>();
  constructor(
    private store: QuotaStore,
    private opts: QuotaOptions,
  ) {}

  /**
   * Throws QuotaExceededError (daily or monthly budget) or RateLimitedError (shared per-window limit) if the call is
   * not allowed, otherwise counts it. `path` picks the rate bucket; without it only the budgets apply.
   */
  async reserve(provider: QuotaProvider, critical = false, path?: string): Promise<void> {
    const now = (this.opts.now ?? Date.now)();
    const limit = this.opts.limits[provider];
    const key = `QUOTA#${provider}#${istDate(now)}`;
    const used = await this.store.get(key);
    const refuseAt = Math.floor(limit * (this.opts.refuseNonCriticalAt ?? 0.9));
    if (used >= limit || (!critical && used >= refuseAt)) {
      throw new QuotaExceededError(provider, used, limit, critical);
    }
    const floor = (this.opts.monthlyFloor ?? DEFAULT_MONTHLY_FLOOR)[provider];
    if (floor) {
      const rem = await this.store.getMonthRemaining(provider);
      const min = critical ? floor.critical : floor.nonCritical;
      if (rem !== undefined && rem <= min)
        throw new QuotaExceededError(provider, rem, min, critical, 'monthly');
    }
    const rule =
      path !== undefined && this.opts.rate !== false
        ? (this.opts.rate ?? defaultRateRule)(provider, path)
        : undefined;
    if (rule) {
      const start = Math.floor(now / 1000 / rule.windowSec) * rule.windowSec;
      const ok = await this.store.take(
        `RATE#${provider}#${rule.bucket}#${start}`,
        critical ? rule.max : rule.max - (rule.reserve ?? 0),
        rule.windowSec * 2,
      );
      if (!ok) throw new RateLimitedError(provider, rule.bucket, rule.max, rule.windowSec);
    }
    const n = await this.store.incr(key);
    if (n >= limit * (this.opts.warnAt ?? 0.7) && !this.warned.has(key)) {
      this.warned.add(key);
      this.opts.onWarn?.(provider, n, limit);
    }
  }

  /** Remember what the provider says is left this month (RailRadar's `x-ratelimit-remaining-month`). */
  async observe(provider: QuotaProvider, headers: Headers): Promise<void> {
    if (provider !== 'railradar') return;
    const v = headers.get('x-ratelimit-remaining-month');
    const n = v === null ? NaN : Number(v);
    if (Number.isFinite(n)) await this.store.setMonthRemaining(provider, n);
  }
}

/** True for refusals by our own guard (budget or rate window): the data is still there, we chose not to ask. */
export const isLimitRefusal = (e: unknown): boolean =>
  e instanceof QuotaExceededError || e instanceof RateLimitedError;
