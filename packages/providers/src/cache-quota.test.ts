import type { LiveStatus, TrainDataProvider } from '@fogmode/core';
import { GetCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { CachedProvider, DynamoCache, MemoryCache, TTL } from './cache.js';
import { QuotaExceededError, RateLimitedError } from './errors.js';
import { defaultRateRule, isLimitRefusal, MemoryQuotaStore, QuotaGuard } from './quota.js';

const status = (n: number): LiveStatus => ({
  source: 'railradar',
  observedAt: `t${n}`,
  trainNo: '12006',
  startDate: '2026-12-19',
  runStatus: 'running',
  delayMinutes: n,
  stops: [],
  exceptions: [],
});

describe('CachedProvider', () => {
  const setup = () => {
    let now = 1_000_000;
    let calls = 0;
    let fail = false;
    const inner = {
      name: 'railradar',
      getLiveStatus: async () => {
        if (fail) throw new Error('down');
        return status(++calls);
      },
      getSchedule: async () => ({ calls: ++calls }),
    } as unknown as TrainDataProvider;
    const p = new CachedProvider(inner, new MemoryCache(() => now));
    return {
      p,
      advance: (s: number) => (now += s * 1000),
      calls: () => calls,
      setFail: (v: boolean) => (fail = v),
    };
  };

  it('live status is cached for 2 min then refetched; observedAt keeps its age', async () => {
    const t = setup();
    expect((await t.p.getLiveStatus('12006', '2026-12-19')).delayMinutes).toBe(1);
    t.advance(TTL.live - 1);
    expect((await t.p.getLiveStatus('12006', '2026-12-19')).observedAt).toBe('t1');
    t.advance(2);
    expect((await t.p.getLiveStatus('12006', '2026-12-19')).delayMinutes).toBe(2);
    expect(t.calls()).toBe(2);
  });

  it('different args are different keys', async () => {
    const t = setup();
    await t.p.getLiveStatus('12006', '2026-12-19');
    await t.p.getLiveStatus('12006', '2026-12-20');
    expect(t.calls()).toBe(2);
  });

  it('schedule lives 7 days; errors are never cached', async () => {
    const t = setup();
    await t.p.getSchedule('12006');
    t.advance(6 * 86_400);
    await t.p.getSchedule('12006');
    expect(t.calls()).toBe(1);
    t.setFail(true);
    await expect(t.p.getLiveStatus('1', 'd')).rejects.toThrow('down');
    t.setFail(false);
    await expect(t.p.getLiveStatus('1', 'd')).resolves.toBeDefined();
  });

  it('documented TTLs', () => {
    expect(TTL).toMatchObject({
      schedule: 604800,
      route: 604800,
      coach: 604800,
      fare: 604800,
      availability: 600,
      live: 120,
      cancellations: 3600,
    });
  });
});

describe('DynamoCache', () => {
  it('stores JSON with ttl and honours expiry on read', async () => {
    const table = new Map<string, Record<string, unknown>>();
    const ddb = {
      send: async (cmd: unknown) => {
        if (cmd instanceof PutCommand) {
          const item = cmd.input.Item!;
          table.set(`${item.PK}|${item.SK}`, item);
          return {};
        }
        if (cmd instanceof GetCommand)
          return { Item: table.get(`${cmd.input.Key!.PK}|${cmd.input.Key!.SK}`) };
        throw new Error('unexpected');
      },
    } as unknown as DynamoDBDocumentClient;
    let now = 10_000_000;
    const c = new DynamoCache(ddb, 't', () => now);
    await c.set('CACHE#x', { a: 1 }, 120);
    const item = [...table.values()][0]!;
    expect(item.ttl).toBe(Math.floor(now / 1000) + 120);
    expect(await c.get('CACHE#x')).toEqual({ v: { a: 1 } });
    now += 121_000;
    expect(await c.get('CACHE#x')).toBeUndefined();
  });
});

describe('QuotaGuard', () => {
  const make = (limit = 100) => {
    const warns: number[] = [];
    let now = Date.parse('2026-12-19T04:00:00Z');
    const g = new QuotaGuard(new MemoryQuotaStore(), {
      limits: { railradar: limit, irctcdev: limit },
      now: () => now,
      onWarn: (_p, used) => warns.push(used),
    });
    return { g, warns, setNow: (iso: string) => (now = Date.parse(iso)) };
  };

  it('warns once at 70%, refuses non-critical at 90%, allows critical until 100%', async () => {
    const { g, warns } = make();
    for (let i = 0; i < 90; i++) await g.reserve('railradar');
    expect(warns).toEqual([70]);
    await expect(g.reserve('railradar')).rejects.toBeInstanceOf(QuotaExceededError);
    for (let i = 0; i < 10; i++) await g.reserve('railradar', true);
    await expect(g.reserve('railradar', true)).rejects.toMatchObject({
      used: 100,
      limit: 100,
      critical: true,
    });
  });

  it('providers are counted separately', async () => {
    const { g } = make(10);
    for (let i = 0; i < 9; i++) await g.reserve('railradar', true);
    await expect(g.reserve('irctcdev')).resolves.toBeUndefined();
  });

  it('budget resets at the IST date boundary', async () => {
    const { g, setNow } = make(10);
    for (let i = 0; i < 9; i++) await g.reserve('railradar');
    await expect(g.reserve('railradar')).rejects.toBeInstanceOf(QuotaExceededError);
    setNow('2026-12-19T19:00:00Z'); // 00:30 IST on the 20th
    await expect(g.reserve('railradar')).resolves.toBeUndefined();
  });
});

describe('QuotaGuard rate windows and monthly floor', () => {
  const make = (now = { t: Date.parse('2026-12-19T04:00:10Z') }) => {
    const store = new MemoryQuotaStore();
    const g = new QuotaGuard(store, {
      limits: { railradar: 1000, irctcdev: 1000 },
      now: () => now.t,
    });
    return { g, store, now };
  };

  it('maps irctc.dev paths to the probed limits', () => {
    expect(defaultRateRule('irctcdev', '/api/v1/live/12006?date=2026-12-19')).toMatchObject({
      bucket: 'live',
      max: 9,
    });
    expect(defaultRateRule('irctcdev', '/api/v1/trains/12006/fare?from=NDLS')).toMatchObject({
      bucket: 'live',
    });
    expect(defaultRateRule('irctcdev', '/api/v1/trains/12006')).toMatchObject({ bucket: 'train' });
    expect(defaultRateRule('irctcdev', '/api/v1/trains/search?from=A&to=B')).toMatchObject({
      bucket: 'search',
    });
    expect(defaultRateRule('irctcdev', '/api/v1/trains/cancelled')).toMatchObject({
      bucket: 'search',
    });
    expect(defaultRateRule('railradar', '/trains/12006/live')).toMatchObject({ max: 28 });
  });

  it('live bucket: 7 normal calls a minute, 2 more kept for critical, the 10th refused, frees up next minute', async () => {
    const { g, now } = make();
    for (let i = 0; i < 7; i++) await g.reserve('irctcdev', false, '/api/v1/live/1');
    await expect(g.reserve('irctcdev', false, '/api/v1/live/1')).rejects.toBeInstanceOf(
      RateLimitedError,
    );
    await g.reserve('irctcdev', true, '/api/v1/live/1');
    await g.reserve('irctcdev', true, '/api/v1/live/1');
    const err = await g.reserve('irctcdev', true, '/api/v1/live/2').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitedError);
    expect(isLimitRefusal(err)).toBe(true);
    // other buckets are separate
    await expect(g.reserve('irctcdev', false, '/api/v1/trains/search?x')).resolves.toBeUndefined();
    now.t += 60_000;
    await expect(g.reserve('irctcdev', false, '/api/v1/live/1')).resolves.toBeUndefined();
  });

  it('a refused call is not counted against the daily budget', async () => {
    const { g, store } = make();
    for (let i = 0; i < 12; i++)
      await g.reserve('irctcdev', false, '/api/v1/live/1').catch(() => {});
    expect(await store.get('QUOTA#irctcdev#2026-12-19')).toBe(7);
  });

  it('RailRadar stops non-critical at 150 left this month and critical at 50', async () => {
    const { g, store } = make();
    await g.observe('railradar', new Headers({ 'x-ratelimit-remaining-month': '150' }));
    expect(await store.getMonthRemaining('railradar')).toBe(150);
    await expect(g.reserve('railradar')).rejects.toMatchObject({ period: 'monthly' });
    await expect(g.reserve('railradar', true)).resolves.toBeUndefined();
    await store.setMonthRemaining('railradar', 50);
    await expect(g.reserve('railradar', true)).rejects.toBeInstanceOf(QuotaExceededError);
    // irctc.dev has no monthly figure
    await g.observe('irctcdev', new Headers({ 'x-ratelimit-remaining-month': '0' }));
    await expect(g.reserve('irctcdev')).resolves.toBeUndefined();
  });
});
