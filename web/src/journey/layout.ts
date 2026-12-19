import type { RiskSnapshot, RiskState } from '@fogmode/core';

const MIN = 60_000;
const HOUR = 3_600_000;
const IST_OFFSET = 5.5 * HOUR;
export const AXIS_PAD_MIN = 90;

export interface Span {
  from: number; // percent of the axis, 0..100
  to: number;
}

export interface TimelineLayout {
  axisStartMs: number;
  axisEndMs: number;
  /** Leg 1 runs up to its projected arrival; `late` is the part beyond the timetable. */
  leg1: Span;
  leg1Late: Span | null;
  leg1ScheduledAt: number;
  leg1ProjectedAt: number;
  /** ± uncertainty around each projected time. */
  leg1Uncertainty: Span;
  leg2Uncertainty: Span;
  /** The minimum transfer time that must fit after leg 1 arrives. */
  transferZone: Span;
  leg2: Span;
  leg2ScheduledAt: number;
  leg2ProjectedAt: number;
  /** Time left between (arrival + transfer) and departure; `minutes` is negative when the connection is lost. */
  gap: Span | null;
  gapMinutes: number;
  state: RiskState;
  ticks: { pct: number; ms: number }[];
}

const clamp = (x: number) => Math.min(100, Math.max(0, x));

export function layoutTimeline(s: RiskSnapshot): TimelineLayout {
  const a1s = Date.parse(s.leg1.scheduled);
  const a1p = Date.parse(s.leg1.projected);
  const d2s = Date.parse(s.leg2.scheduled);
  const d2p = Date.parse(s.leg2.projected);
  const u1 = s.uncertaintyMin.leg1 * MIN;
  const u2 = s.uncertaintyMin.leg2 * MIN;

  const start = Math.min(a1s, a1p - u1) - AXIS_PAD_MIN * MIN;
  const end = Math.max(d2s, d2p + u2) + AXIS_PAD_MIN * MIN;
  const span = end - start;
  const pct = (ms: number) => clamp(((ms - start) / span) * 100);

  const transferEnd = a1p + s.transferMin * MIN;
  const gapFrom = Math.min(transferEnd, d2p);
  const gapTo = Math.max(transferEnd, d2p);

  const ticks: { pct: number; ms: number }[] = [];
  const firstHour = Math.ceil((start + IST_OFFSET) / HOUR) * HOUR - IST_OFFSET;
  const stepHours = span > 8 * HOUR ? 2 : 1;
  for (let t = firstHour; t <= end; t += stepHours * HOUR) ticks.push({ pct: pct(t), ms: t });

  return {
    axisStartMs: start,
    axisEndMs: end,
    leg1: { from: 0, to: pct(a1p) },
    leg1Late: a1p > a1s ? { from: pct(a1s), to: pct(a1p) } : null,
    leg1ScheduledAt: pct(a1s),
    leg1ProjectedAt: pct(a1p),
    leg1Uncertainty: { from: pct(a1p - u1), to: pct(a1p + u1) },
    leg2Uncertainty: { from: pct(d2p - u2), to: pct(d2p + u2) },
    transferZone: { from: pct(a1p), to: pct(transferEnd) },
    leg2: { from: pct(d2p), to: 100 },
    leg2ScheduledAt: pct(d2s),
    leg2ProjectedAt: pct(d2p),
    gap: { from: pct(gapFrom), to: pct(gapTo) },
    gapMinutes: s.bufferMin,
    state: s.state,
    ticks,
  };
}
