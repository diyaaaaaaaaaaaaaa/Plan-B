import type { LiveStatus, TrainDataProvider } from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import { ProviderError, QuotaExceededError, RateLimitedError } from './errors.js';
import { MemorySharedLiveStore, SharedLiveProvider, SHARED_MAX_AGE_MS } from './shared-live.js';

const live = (n: number): LiveStatus => ({
  source: 'irctcdev',
  observedAt: `t${n}`,
  trainNo: '12006',
  startDate: '2026-12-22',
  runStatus: 'running',
  delayMinutes: n,
  stops: [],
  exceptions: [],
});

function setup(o: { fail?: () => Error | null; delayMs?: number } = {}) {
  const clock = { t: 1_000_000 };
  let calls = 0;
  const inner = {
    name: 'irctcdev',
    getLiveStatus: async () => {
      calls++;
      if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
      const err = o.fail?.();
      if (err) throw err;
      return live(calls);
    },
  } as unknown as TrainDataProvider;
  const store = new MemorySharedLiveStore();
  const p = new SharedLiveProvider(inner, store, {
    now: () => clock.t,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
  });
  return { p, store, clock, calls: () => calls };
}

describe('SharedLiveProvider (2.1 shared polling)', () => {
  it('100 journeys on 12006 polled within the window = 1 provider call', async () => {
    const t = setup();
    for (let i = 0; i < 100; i++) {
      await t.p.getLiveStatus('12006', '2026-12-22');
      t.clock.t += 2_000; // journeys' ticks spread over 200 s
    }
    expect(t.calls()).toBe(1);
  });

  it('100 concurrent polls also make 1 call (lease + wait)', async () => {
    const t = setup({ delayMs: 2 });
    const out = await Promise.all(
      Array.from({ length: 100 }, () => t.p.getLiveStatus('12006', '2026-12-22')),
    );
    expect(t.calls()).toBe(1);
    expect(new Set(out.map((l) => l.delayMinutes))).toEqual(new Set([1]));
  });

  it('refetches once the reading is older than the window; runs and sources are separate', async () => {
    const t = setup();
    await t.p.getLiveStatus('12006', '2026-12-22');
    t.clock.t += SHARED_MAX_AGE_MS + 1;
    expect((await t.p.getLiveStatus('12006', '2026-12-22')).delayMinutes).toBe(2);
    await t.p.getLiveStatus('12006', '2026-12-23');
    await t.p.getLiveStatus('15128', '2026-12-22');
    expect(t.calls()).toBe(4);
  });

  it('a refused call serves the last reading marked servedStale ("data may be old")', async () => {
    let refuse: Error | null = null;
    const t = setup({ fail: () => refuse });
    await t.p.getLiveStatus('12006', '2026-12-22');
    t.clock.t += 10 * 60_000;
    refuse = new RateLimitedError('irctcdev', 'live', 9, 60);
    const r = await t.p.getLiveStatus('12006', '2026-12-22');
    expect(r.delayMinutes).toBe(1);
    expect(r.servedStale).toMatchObject({ reason: 'rate' });
    refuse = new QuotaExceededError('irctcdev', 600, 600, false);
    expect((await t.p.getLiveStatus('12006', '2026-12-22')).servedStale?.reason).toBe('quota');
  });

  it('a refused call with no usable reading, or a real provider error, is rethrown', async () => {
    let err: Error | null = new QuotaExceededError('irctcdev', 600, 600, false);
    const t = setup({ fail: () => err });
    await expect(t.p.getLiveStatus('12006', '2026-12-22')).rejects.toBeInstanceOf(
      QuotaExceededError,
    );
    err = null;
    await t.p.getLiveStatus('12006', '2026-12-22');
    t.clock.t += 4 * 3_600_000; // older than the 3 h cap
    err = new QuotaExceededError('irctcdev', 600, 600, false);
    await expect(t.p.getLiveStatus('12006', '2026-12-22')).rejects.toBeInstanceOf(
      QuotaExceededError,
    );
    t.clock.t -= 3.5 * 3_600_000;
    err = new ProviderError('irctcdev', 504, 'HTTP_504', 'gateway');
    await expect(t.p.getLiveStatus('12006', '2026-12-22')).rejects.toBeInstanceOf(ProviderError);
  });

  it('a failed fetch releases the lease so the next caller can try', async () => {
    let err: Error | null = new ProviderError('irctcdev', 500, 'X', 'down');
    const t = setup({ fail: () => err });
    await t.p.getLiveStatus('12006', '2026-12-22').catch(() => {});
    err = null;
    await expect(t.p.getLiveStatus('12006', '2026-12-22')).resolves.toMatchObject({
      delayMinutes: 2,
    });
  });
});

describe('SharedLiveProvider priority', () => {
  it('asks as critical with no reading or one older than 3 windows, normally otherwise', async () => {
    const clock = { t: 0 };
    const crit: (boolean | undefined)[] = [];
    const inner = {
      name: 'irctcdev',
      getLiveStatus: async (_n: string, _d: string, o?: { critical?: boolean }) => {
        crit.push(o?.critical);
        return live(1);
      },
    } as unknown as TrainDataProvider;
    const p = new SharedLiveProvider(inner, new MemorySharedLiveStore(), { now: () => clock.t });
    await p.getLiveStatus('1', 'd'); // none yet
    clock.t += SHARED_MAX_AGE_MS + 1;
    await p.getLiveStatus('1', 'd'); // a normal refresh
    clock.t += 3 * SHARED_MAX_AGE_MS + 1;
    await p.getLiveStatus('1', 'd'); // starving
    expect(crit).toEqual([true, undefined, true]);
  });
});
