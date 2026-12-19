import { describe, expect, it } from 'vitest';
import {
  callsPerSnapshot,
  chartTrains,
  cheapestClass,
  runSnapshot,
  SNAP_END_MS,
  SNAP_START_MS,
  type SnapDeps,
} from './snapshot.js';

const D = '2026-12-20';
const at = (hhmm: string) => Date.parse(`${D}T${hhmm}:00+05:30`);

function fake(nowMs: number, classes: Record<string, string> = {}, failFare = false) {
  const calls: string[] = [];
  const puts: { key: string; json: Record<string, unknown> }[] = [];
  const sleeps: number[] = [];
  const counted: string[] = [];
  const saved = { ...classes };
  let clock = nowMs;
  const deps: SnapDeps = {
    now: () => clock,
    getClass: async (_d, t) => saved[t],
    setClass: async (_d, t, c) => void (saved[t] = c),
    countCall: async (d) => void counted.push(d),
    fetchPath: async (p) => {
      calls.push(p);
      if (p.includes('/fare?'))
        return failFare
          ? { status: 500, body: {}, ms: 1 }
          : {
              status: 200,
              body: {
                fares: [
                  { class: '1A', totalFare: 900 },
                  { class: 'CC', totalFare: 300 },
                ],
              },
              ms: 1,
            };
      return { status: 200, body: { ok: true }, ms: 1 };
    },
    put: async (key, json) => void puts.push({ key, json: json as Record<string, unknown> }),
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    log: () => undefined,
  };
  return { deps, calls, puts, sleeps, counted, saved };
}

describe('snapshot plan', () => {
  it('asks for charts only around each departure (5 h before to 30 min after)', () => {
    expect(chartTrains(at('07:30'), D)).toEqual([]);
    expect(chartTrains(at('08:00'), D)).toEqual(['12420']);
    expect(chartTrains(at('09:00'), D)).toEqual(['12420', '12392']);
    expect(chartTrains(at('13:30'), D)).toEqual(['12392']);
    expect(chartTrains(at('20:00'), D)).toEqual(['12230', '12430']);
  });

  it('adds up to 303 calls over the 43 half-hour snapshots (01:00-22:00) incl. 4 fares on the first', () => {
    let total = 0;
    for (let m = 60; m <= 22 * 60; m += 30)
      total += callsPerSnapshot(
        at(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`),
        D,
        m === 60 ? 4 : 0,
      );
    expect(total).toBe(303);
  });

  it('picks the cheapest class', () => {
    expect(
      cheapestClass({
        fares: [
          { class: '1A', totalFare: 9 },
          { class: '2S', totalFare: 2 },
        ],
      }),
    ).toBe('2S');
    expect(cheapestClass({})).toBeUndefined();
  });
});

describe('runSnapshot', () => {
  it('first run: board, search, 4 fares, 4 availability; counted in the recorder counter; paced; no key in output', async () => {
    const f = fake(at('01:00'));
    const r = await runSnapshot(f.deps);
    expect(r.calls).toBe(10);
    expect(f.counted).toHaveLength(10);
    expect(f.counted.every((d) => d === D)).toBe(true);
    expect(f.calls[0]).toContain('/live/station/NDLS?hours=8');
    expect(f.calls[1]).toContain('/trains/search?from=NDLS&to=LKO&date=2026-12-20');
    expect(f.calls.filter((c) => c.includes('availability'))).toHaveLength(4);
    expect(f.calls.find((c) => c.includes('availability'))).toContain('class=CC');
    expect(f.calls.find((c) => c.includes('availability'))).toContain('date=20-12-2026');
    expect(f.saved).toEqual({ '12420': 'CC', '12392': 'CC', '12230': 'CC', '12430': 'CC' });
    // 9 gated calls (search is not gated) -> 8 gaps of 7 s, all under 10/min
    expect(f.sleeps).toHaveLength(8);
    expect(f.puts.map((p) => p.key)[0]).toMatch(
      /^snapshots\/2026-12-20\/20261219T193000Z\/board\.json$/,
    );
    for (const p of f.puts) expect(JSON.stringify(p.json)).not.toMatch(/api[-_]?key|x-api/i);
  });

  it('later runs reuse the stored class (no fare calls) and add charts near departure', async () => {
    const f = fake(at('09:00'), { '12420': 'CC', '12392': 'CC', '12230': 'CC', '12430': 'CC' });
    const r = await runSnapshot(f.deps);
    expect(r.calls).toBe(2 + 4 + 2);
    expect(f.calls.some((c) => c.includes('/fare?'))).toBe(false);
    expect(f.calls.filter((c) => c.includes('chart-vacant'))).toHaveLength(2);
  });

  it("a failed fare skips that train's availability instead of guessing a class", async () => {
    const f = fake(at('01:00'), {}, true);
    await runSnapshot(f.deps);
    expect(f.calls.some((c) => c.includes('availability'))).toBe(false);
  });

  it('does nothing outside 2026-12-20 00:00-22:05 IST', async () => {
    for (const t of [SNAP_START_MS - 1, SNAP_END_MS + 1]) {
      const f = fake(t);
      expect(await runSnapshot(f.deps)).toEqual({ calls: 0, skipped: 'outside-window' });
      expect(f.calls).toEqual([]);
    }
  });
});
