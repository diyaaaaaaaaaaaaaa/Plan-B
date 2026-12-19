import { istDate } from '@fogmode/core';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { QuotaExceededError } from './errors.js';

export interface QuotaStore {
  get(key: string): Promise<number>;
  incr(key: string): Promise<number>;
}

export class MemoryQuotaStore implements QuotaStore {
  private m = new Map<string, number>();
  async get(key: string) {
    return this.m.get(key) ?? 0;
  }
  async incr(key: string) {
    const n = (this.m.get(key) ?? 0) + 1;
    this.m.set(key, n);
    return n;
  }
}

/** Items: PK QUOTA#<provider>#<yyyy-mm-dd>, SK APP (the recorder uses SK COUNT on the same PK). */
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
}

export interface QuotaOptions {
  /** Daily call budget per provider. */
  limits: Record<'irctcdev' | 'railradar', number>;
  warnAt?: number; // default 0.7
  refuseNonCriticalAt?: number; // default 0.9
  now?: () => number;
  onWarn?: (provider: string, used: number, limit: number) => void;
}

export class QuotaGuard {
  private warned = new Set<string>();
  constructor(
    private store: QuotaStore,
    private opts: QuotaOptions,
  ) {}

  /** Throws QuotaExceededError if the call is not allowed, otherwise counts it. */
  async reserve(provider: 'irctcdev' | 'railradar', critical = false): Promise<void> {
    const limit = this.opts.limits[provider];
    const key = `QUOTA#${provider}#${istDate((this.opts.now ?? Date.now)())}`;
    const used = await this.store.get(key);
    const refuseAt = Math.floor(limit * (this.opts.refuseNonCriticalAt ?? 0.9));
    if (used >= limit || (!critical && used >= refuseAt)) {
      throw new QuotaExceededError(provider, used, limit, critical);
    }
    const n = await this.store.incr(key);
    if (n >= limit * (this.opts.warnAt ?? 0.7) && !this.warned.has(key)) {
      this.warned.add(key);
      this.opts.onWarn?.(provider, n, limit);
    }
  }
}
