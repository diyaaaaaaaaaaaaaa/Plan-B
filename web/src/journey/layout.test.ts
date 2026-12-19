import type { RiskSnapshot, RiskState } from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import { layoutTimeline } from './layout';

const T = (hhmm: string) => `2026-12-20T${hhmm}:00+05:30`;

function snap(o: {
  state?: RiskState;
  arrSched?: string;
  arrProj?: string;
  depSched?: string;
  depProj?: string;
  buffer: number;
  u?: number;
}): RiskSnapshot {
  const leg = (trainNo: string, scheduled: string, projected: string) => ({
    trainNo,
    scheduled,
    projected,
    delayMin: 0,
    source: 'irctcdev' as const,
    observedAt: T('09:00'),
  });
  return {
    at: T('09:00'),
    state: o.state ?? 'SAFE',
    rawState: o.state ?? 'SAFE',
    changed: false,
    bufferMin: o.buffer,
    transferMin: 30,
    uncertaintyMin: { leg1: o.u ?? 5, leg2: o.u ?? 5, total: (o.u ?? 5) * 2 },
    leg1: leg('12006', o.arrSched ?? T('10:15'), o.arrProj ?? T('10:15')),
    leg2: leg('15128', o.depSched ?? T('11:35'), o.depProj ?? T('11:35')),
    reasons: [],
  };
}

describe('layoutTimeline', () => {
  it('puts everything on one axis in time order, 0..100%', () => {
    const l = layoutTimeline(snap({ buffer: 50 }));
    expect(l.leg1.to).toBeGreaterThan(0);
    expect(l.leg1.to).toBeLessThan(l.leg2.from);
    expect(l.leg2.to).toBe(100);
    for (const p of [l.leg1ScheduledAt, l.leg1ProjectedAt, l.leg2ScheduledAt, l.leg2ProjectedAt]) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(100);
    }
    expect(l.leg1Late).toBeNull(); // on time: nothing beyond the timetable
  });

  it('the gap is the free time after the minimum transfer, between arrival+transfer and departure', () => {
    const l = layoutTimeline(snap({ buffer: 35 })); // arrives 10:15, needs 30 -> 10:45, leaves 11:35: 50 free in this fixture
    const axis = l.axisEndMs - l.axisStartMs;
    const width = ((l.gap!.to - l.gap!.from) / 100) * axis;
    expect(Math.round(width / 60000)).toBe(50);
    expect(l.gapMinutes).toBe(35); // the reported number is the engine's, shown as is
  });

  it('a late leg 1 extends past its timetable and shrinks the gap', () => {
    const onTime = layoutTimeline(snap({ buffer: 50 }));
    const late = layoutTimeline(snap({ arrProj: T('10:55'), buffer: 10, state: 'AT_RISK' }));
    expect(late.leg1Late).not.toBeNull();
    expect(late.leg1Late!.to).toBeGreaterThan(late.leg1Late!.from);
    const w = (g: { from: number; to: number }) => g.to - g.from;
    expect(w(late.gap!)).toBeLessThan(w(onTime.gap!));
  });

  it('when leg 1 arrives after leg 2 leaves the axis still holds both and the gap is flagged by state', () => {
    const l = layoutTimeline(snap({ arrProj: T('12:10'), buffer: -65, state: 'LIKELY_MISSED' }));
    expect(l.state).toBe('LIKELY_MISSED');
    expect(l.leg1ProjectedAt).toBeGreaterThan(l.leg2ProjectedAt);
    expect(l.gap!.to).toBeGreaterThan(l.gap!.from);
    for (const p of [l.leg1ProjectedAt, l.leg2ProjectedAt]) expect(p).toBeLessThanOrEqual(100);
  });

  it('uncertainty bands centre on the projected times', () => {
    const l = layoutTimeline(snap({ buffer: 50, u: 20 }));
    expect(l.leg1Uncertainty.from).toBeLessThan(l.leg1ProjectedAt);
    expect(l.leg1Uncertainty.to).toBeGreaterThan(l.leg1ProjectedAt);
  });

  it('ticks fall on whole IST hours and stay inside the axis', () => {
    const l = layoutTimeline(snap({ buffer: 50 }));
    expect(l.ticks.length).toBeGreaterThan(2);
    for (const k of l.ticks) {
      expect((k.ms + 5.5 * 3_600_000) % 3_600_000).toBe(0);
      expect(k.ms).toBeGreaterThanOrEqual(l.axisStartMs);
      expect(k.ms).toBeLessThanOrEqual(l.axisEndMs);
    }
  });
});
