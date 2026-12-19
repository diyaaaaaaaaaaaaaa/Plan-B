import { describe, expect, it } from 'vitest';
import { TARGETS } from './config.js';
import { dueCalls, istDate, istInstant, recordingKey } from './plan.js';
import { runTick, type CallResult, type Deps } from './tick.js';

const at = (date: string, hhmm: string) => istInstant(date, hhmm);
const trains = (ms: number, terminal: string[] = []) =>
  dueCalls(ms, TARGETS, new Set(terminal)).map((d) => `${d.target.trainNo}@${d.startDate}`);

describe('dueCalls', () => {
  it('12006 every 15 min from 06:00 to 11:00 IST, nothing outside', () => {
    expect(trains(at('2026-12-19', '05:00'))).not.toContain('12006@2026-12-19');
    expect(trains(at('2026-12-19', '06:00'))).toContain('12006@2026-12-19');
    expect(trains(at('2026-12-19', '06:05'))).not.toContain('12006@2026-12-19');
    expect(trains(at('2026-12-19', '06:15'))).toContain('12006@2026-12-19');
    expect(trains(at('2026-12-19', '11:00'))).toContain('12006@2026-12-19');
    expect(trains(at('2026-12-19', '11:15'))).not.toContain('12006@2026-12-19');
  });
  it('counts 21 + 31 RailRadar slots per day, under the 60 cap', () => {
    const count = (no: string) => {
      let n = 0;
      for (let m = 0; m < 24 * 60; m += 5)
        if (
          trains(at('2026-12-19', '00:00') + m * 60_000).some((t) =>
            t.startsWith(no + '@2026-12-19'),
          )
        )
          n++;
      return n;
    };
    expect(count('12006')).toBe(21);
    expect(count('15128')).toBe(31);
  });
  it('tolerates scheduler jitter of a few seconds', () => {
    expect(trains(at('2026-12-19', '06:15') + 40_000)).toContain('12006@2026-12-19');
    expect(trains(at('2026-12-19', '06:15') - 40_000)).toContain('12006@2026-12-19');
  });
  it('overnight: 12230 (dep 22:00) is recorded after midnight under the previous start date', () => {
    const t = trains(at('2026-12-20', '03:30'));
    expect(t).toContain('12230@2026-12-19');
    expect(t).not.toContain('12230@2026-12-20');
  });
  it('skips terminal runs', () => {
    expect(trains(at('2026-12-19', '12:00'), ['15128#2026-12-19'])).not.toContain(
      '15128@2026-12-19',
    );
  });
  it('istDate uses IST, not UTC', () => {
    expect(istDate(Date.parse('2026-12-19T19:00:00Z'))).toBe('2026-12-20');
  });
  it('recording key layout', () => {
    expect(recordingKey('12006', '2026-12-19', Date.parse('2026-12-19T00:30:00Z'))).toBe(
      'recordings/12006/2026-12-19/20261219T003000Z.json',
    );
  });
});

function fakeDeps(
  nowMs: number,
  over: Partial<Deps> = {},
  bodies: Record<string, CallResult> = {},
) {
  const calls: string[] = [];
  const put: string[] = [];
  const terminal: string[] = [];
  let rr = 0;
  const deps: Deps = {
    now: () => nowMs,
    loadTerminal: async () => new Set(),
    markTerminal: async (n, d, s) => void terminal.push(`${n}#${d}:${s}`),
    reserveRrCall: async (_d, cap) => (rr < cap ? (rr++, true) : false),
    getRrMonthRemaining: async () => undefined,
    setRrMonthRemaining: async () => {},
    countIrctcCall: async () => {},
    call: async (t) => {
      calls.push(t.trainNo);
      return bodies[t.trainNo] ?? { status: 200, body: { data: { status: 'running' } }, ms: 1 };
    },
    put: async (k) => void put.push(k),
    sleep: async () => {},
    log: () => {},
    ...over,
  };
  return { deps, calls, put, terminal };
}

describe('runTick', () => {
  it('records due trains and marks cancelled runs terminal', async () => {
    const f = fakeDeps(
      at('2026-12-19', '12:00'),
      {},
      {
        '15128': { status: 200, body: { data: { status: 'cancelled' } }, ms: 1 },
      },
    );
    await runTick(f.deps);
    expect(f.calls).toContain('15128');
    expect(f.terminal).toEqual(['15128#2026-12-19:cancelled']);
    expect(f.put.some((k) => k.startsWith('recordings/15128/2026-12-19/'))).toBe(true);
  });
  it('stops RailRadar calls at the daily cap', async () => {
    const f = fakeDeps(at('2026-12-19', '12:55'), { reserveRrCall: async () => false });
    await runTick(f.deps);
    expect(f.calls.filter((c) => c === '15128' || c === '12006')).toEqual([]);
    expect(f.calls).toContain('12420');
  });
  it('stops RailRadar calls when the monthly remainder is below the reserve', async () => {
    const f = fakeDeps(at('2026-12-19', '12:00'), { getRrMonthRemaining: async () => 100 });
    await runTick(f.deps);
    expect(f.calls).not.toContain('15128');
  });
  it('paces irctc.dev calls at least 7 s apart', async () => {
    let t = at('2026-12-19', '12:25');
    const stamps: number[] = [];
    const f = fakeDeps(t, {
      now: () => t,
      sleep: async (ms) => void (t += ms),
      call: async () => (stamps.push(t), { status: 200, body: {}, ms: 1 }),
    });
    const two = [
      { ...TARGETS[2]!, trainNo: 'A1' },
      { ...TARGETS[2]!, trainNo: 'A2' },
      { ...TARGETS[2]!, trainNo: 'A3' },
    ];
    await runTick(f.deps, two);
    expect(stamps.length).toBe(3);
    for (let i = 1; i < stamps.length; i++)
      expect(stamps[i]! - stamps[i - 1]!).toBeGreaterThanOrEqual(7000);
  });
});
