import { describe, expect, it } from 'vitest';
import { CachedProvider, MemoryCache } from './cache.js';
import { IrctcDevProvider } from './irctcdev.js';
import { isLimitRefusal, MemoryQuotaStore, QuotaGuard } from './quota.js';
import { MemorySharedLiveStore, SharedLiveProvider } from './shared-live.js';
import { fixture } from './testing.js';

/**
 * Phase 2.2 load test: many journeys polling through the production stack
 * (shared reading -> cache -> provider -> quota guard), against a fake irctc.dev that counts every real request.
 * The limits must hold however many journeys there are; refusals must become "data may be old", never crashes.
 */
describe('load: shared polling + quota guard', () => {
  const MIN = 60_000;
  const START = Date.parse('2026-12-22T06:00:00+05:30');

  function stack(dailyLimit: number) {
    const clock = { t: START };
    const perMinute = new Map<number, number>();
    const perTrain = new Map<string, number>();
    let total = 0;
    const body = fixture('irctcdev', 'live_12420');
    const fetch = (async (url: string | URL | Request) => {
      const u = new URL(String(url));
      total++;
      const m = Math.floor(clock.t / MIN);
      perMinute.set(m, (perMinute.get(m) ?? 0) + 1);
      const train = u.pathname.split('/').at(-1)!;
      perTrain.set(train, (perTrain.get(train) ?? 0) + 1);
      return new Response(JSON.stringify(body.body), { status: 200 });
    }) as typeof globalThis.fetch;
    const now = () => clock.t;
    const guard = new QuotaGuard(new MemoryQuotaStore(), {
      limits: { irctcdev: dailyLimit, railradar: 20 },
      now,
    });
    const p = new SharedLiveProvider(
      new CachedProvider(
        new IrctcDevProvider({ apiKey: 'k', fetch, guard, now }),
        new MemoryCache(now),
      ),
      new MemorySharedLiveStore(),
      { now, sleep: async () => {} },
    );
    return { p, clock, perMinute, perTrain, total: () => total };
  }

  /** `journeys` journeys spread over `trains` trains, each polling every 5 min at its own offset, for `hours`. */
  async function run(o: { journeys: number; trains: number; hours: number; dailyLimit: number }) {
    const s = stack(o.dailyLimit);
    const polls: { at: number; train: string }[] = [];
    for (let j = 0; j < o.journeys; j++) {
      const train = String(12000 + (j % o.trains));
      const offset = ((j * 37) % 300) * 1000; // deterministic spread over the 5-min cycle
      for (let t = START + offset; t < START + o.hours * 60 * MIN; t += 5 * MIN)
        polls.push({ at: t, train });
    }
    polls.sort((a, b) => a.at - b.at);
    let ok = 0;
    let stale = 0;
    let refused = 0;
    for (const q of polls) {
      s.clock.t = q.at;
      try {
        const live = await s.p.getLiveStatus(q.train, '2026-12-22');
        if (live.servedStale) stale++;
        else ok++;
      } catch (e) {
        if (!isLimitRefusal(e)) throw e; // anything else is a real failure of the stack
        refused++;
      }
    }
    return { ...s, polls: polls.length, ok, stale, refused };
  }

  it('300 journeys on 10 trains for 6 h: at most 9 live calls a minute, 1 call per train per window', async () => {
    const r = await run({ journeys: 300, trains: 10, hours: 6, dailyLimit: 5000 });
    expect(r.polls).toBe(300 * 72);
    expect(Math.max(...r.perMinute.values())).toBeLessThanOrEqual(9);
    // 6 h / 4-min freshness window = at most ~90 refreshes per train, however many journeys ride it
    for (const n of r.perTrain.values()) expect(n).toBeLessThanOrEqual(91);
    expect(r.total()).toBeLessThan(r.polls / 20);
    // Only when several trains' windows line up in one minute; never more than 1% of polls.
    expect(r.refused + r.stale).toBeLessThan(r.polls / 100);
  });

  it('more trains than the rate allows: limits still hold and the excess is served as older data', async () => {
    const r = await run({ journeys: 600, trains: 60, hours: 2, dailyLimit: 5000 });
    expect(Math.max(...r.perMinute.values())).toBeLessThanOrEqual(9);
    expect(r.stale).toBeGreaterThan(0);
    expect(r.ok + r.stale + r.refused).toBe(r.polls);
    // No train starves: every one gets fresh readings through the reserved slots.
    expect(r.perTrain.size).toBe(60);
    for (const n of r.perTrain.values()) expect(n).toBeGreaterThanOrEqual(5);
  });

  it('the daily budget is never exceeded (only starving trains may use the last 10%)', async () => {
    const r = await run({ journeys: 200, trains: 20, hours: 12, dailyLimit: 600 });
    expect(r.total()).toBeLessThanOrEqual(600);
    expect(r.stale + r.refused).toBeGreaterThan(0);
  });
});
