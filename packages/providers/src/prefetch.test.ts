import type { TrainSummary } from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import { cacheKey, CachedProvider, MemoryCache } from './cache.js';
import {
  corridorTrains,
  planPrefetch,
  railradarAllowance,
  runPrefetch,
  type PrefetchDeps,
} from './prefetch.js';

const train = (trainNo: string, departure: string, arrival: string, durationMin: number) =>
  ({ trainNo, name: `T${trainNo}`, departure, arrival, durationMin }) as TrainSummary;

const spec = { interchange: 'NDLS', dest: 'LKO', legTrains: ['12006', '15128'] };

describe('corridorTrains', () => {
  it('one entry per train across days, and one per service (13292 = 12392)', () => {
    const day1 = [
      train('12420', '12:55', '21:30', 515),
      train('13292', '13:10', '21:20', 490),
      train('12392', '13:10', '21:20', 490),
    ];
    const day2 = [train('12420', '12:55', '21:30', 515), train('12230', '22:00', '06:40', 520)];
    expect(corridorTrains([day1, day2]).map((t) => t.trainNo)).toEqual(['12420', '12392', '12230']);
    expect(corridorTrains([day1], ['12420']).map((t) => t.trainNo)).toEqual(['12392']);
  });
});

describe('planPrefetch', () => {
  const cands = [train('12420', '12:55', '21:30', 515), train('12392', '13:10', '21:20', 490)];
  const tasks = planPrefetch(spec, cands);
  it('orders by what matters when the RailRadar budget runs out', () => {
    expect(tasks.map((t) => `${t.method}:${t.train}`)).toEqual([
      'getSchedule:12006',
      'getSchedule:15128',
      'getSchedule:12420',
      'getSchedule:12392',
      'getFare:12420',
      'getFare:12392',
      'getCoachPosition:12420',
      'getCoachPosition:12392',
      'getRouteGeometry:12420',
      'getRouteGeometry:12392',
    ]);
  });
  it('uses the keys the services read: fares via irctc.dev with class list [], the rest via RailRadar', () => {
    expect(tasks.find((t) => t.method === 'getFare')).toMatchObject({
      provider: 'irctcdev',
      key: 'CACHE#irctcdev#getFare#"12420","NDLS","LKO",[]',
    });
    expect(tasks.find((t) => t.method === 'getCoachPosition')!.key).toBe(
      'CACHE#railradar#getCoachPosition#"12420","NDLS"',
    );
  });
  it('writes exactly where CachedProvider reads (same key function)', async () => {
    const cache = new MemoryCache();
    const inner = {
      name: 'railradar',
      getSchedule: async () => ({ trainNo: '12420' }),
    } as never;
    await new CachedProvider(inner, cache).getSchedule('12420');
    expect(await cache.get(cacheKey('railradar', 'getSchedule', ['12420']))).toBeDefined();
    expect(cacheKey('railradar', 'getSchedule', ['12420'])).toBe(
      tasks.find((t) => t.train === '12420' && t.method === 'getSchedule')!.key,
    );
  });
});

function deps(o: Partial<PrefetchDeps> & { cached?: string[]; failOn?: string } = {}) {
  const execd: string[] = [];
  const logs: string[] = [];
  const d: PrefetchDeps = {
    isCached: async (k) => (o.cached ?? []).includes(k),
    exec: async (t) => {
      execd.push(`${t.method}:${t.train}`);
      if (o.failOn === t.train) throw new Error('boom');
    },
    railradarUsed: { today: 0, month: 0 },
    limits: { perRun: 15, daily: 18, monthly: 500, monthlyReserve: 150 },
    irctcGapMs: 0,
    sleep: async () => undefined,
    dryRun: false,
    log: (l) => void logs.push(l),
    ...o,
  };
  return { d, execd, logs };
}

describe('runPrefetch', () => {
  const cands = Array.from({ length: 8 }, (_, i) => train(`1000${i}`, `1${i}:00`, '20:00', 400));
  const tasks = planPrefetch(spec, cands);

  it('skips what is cached, makes the rest, and never passes 15 RailRadar calls', async () => {
    const { d, execd } = deps({ cached: [tasks[0]!.key] });
    const r = await runPrefetch(tasks, d);
    expect(r.cached).toBe(1);
    expect(r.calls.railradar).toBe(15);
    expect(execd.filter((x) => !x.startsWith('getFare'))).toHaveLength(15);
    expect(r.calls.irctcdev).toBe(8); // fares do not use RailRadar's budget
    expect(r.deferred.length).toBe(tasks.length - 1 - 15 - 8);
    expect(r.stoppedBy).toBe('per-run cap');
    // the deferred ones are the least important: routes
    expect(
      r.deferred.every((t) => t.method === 'getRouteGeometry' || t.method === 'getCoachPosition'),
    ).toBe(true);
  });
  it('dry run counts per provider and makes no call', async () => {
    const { d, execd } = deps({ dryRun: true });
    const r = await runPrefetch(tasks, d);
    expect(execd).toEqual([]);
    expect(r.calls).toEqual({ railradar: 15, irctcdev: 8 });
    expect(r.fetched).toEqual({ railradar: 0, irctcdev: 0 });
  });
  it("stops at today's room or the monthly reserve, whichever is smaller", () => {
    const base = deps().d;
    expect(railradarAllowance({ ...base, railradarUsed: { today: 10, month: 0 } })).toEqual({
      n: 8,
      reason: 'daily budget',
    });
    expect(railradarAllowance({ ...base, railradarUsed: { today: 0, month: 345 } })).toEqual({
      n: 5,
      reason: 'monthly reserve',
    });
    expect(railradarAllowance({ ...base, railradarUsed: { today: 18, month: 0 } }).n).toBe(0);
  });
  it('a failed call is reported, counted and does not stop the run', async () => {
    const { d } = deps({ failOn: '10001' });
    const r = await runPrefetch(tasks, d);
    expect(r.failed.length).toBeGreaterThan(0);
    expect(r.failed[0]!.message).toBe('boom');
    expect(
      r.fetched.railradar + r.failed.filter((f) => f.task.provider === 'railradar').length,
    ).toBe(15);
  });
});
