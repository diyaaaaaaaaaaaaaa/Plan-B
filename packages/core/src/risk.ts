// Connection-risk engine. Pure functions only: same input, same output, no I/O, no clock reads.
// All times are epoch ms; all durations are minutes unless named otherwise.

export type RiskState = 'SAFE' | 'AT_RISK' | 'LIKELY_MISSED' | 'CANCELLED';

export interface DelayReading {
  /** When the reading was taken (ms). */
  at: number;
  delayMinutes: number;
}

export interface Leg1Input {
  trainNo: string;
  /** Timetable arrival at the interchange. */
  scheduledArrival: number;
  /** Delay readings at the leg's last reported station, oldest first; the last one is "current". */
  readings: DelayReading[];
  /** When the train last reported (ms). null = unknown, treated as maximally stale. */
  lastReportedAt: number | null;
  cancelled: boolean;
  /** Run ends before the interchange. */
  shortTerminated: boolean;
}

export interface Leg2Input {
  trainNo: string;
  /** Timetable departure from the interchange. */
  scheduledDeparture: number;
  /** Current delay; null = no reading (treated as 0 and flagged). */
  delayMinutes: number | null;
  /** Leg 2 starts at the interchange and has not yet left its source. */
  startsAtInterchange: boolean;
  hasDepartedSource: boolean;
  /** Provider's expected-departure delay, only meaningful before it departs its source. */
  expectedDepartureDelay: number | null;
  lastReportedAt: number | null;
  cancelled: boolean;
  /** Run ends before the destination (cancelled short of the interchange or beyond). */
  shortTerminated: boolean;
}

export interface RiskInput {
  now: number;
  /** Minimum transfer time (default 30 in the journey record). */
  transferMin: number;
  leg1: Leg1Input;
  leg2: Leg2Input;
}

export interface HysteresisState {
  state: RiskState;
  /** A different raw state seen on consecutive readings but not yet acted on. */
  pending?: { state: RiskState; count: number };
}

export type ReasonCode =
  | 'LEG1_CANCELLED'
  | 'LEG1_SHORT_TERMINATED'
  | 'LEG2_CANCELLED'
  | 'LEG2_SHORT_TERMINATED'
  | 'MISSED_EVEN_IF_OPTIMISTIC'
  | 'BUFFER_BELOW_MARGIN'
  | 'BUFFER_OK'
  | 'LEG1_LATE'
  | 'LEG1_TREND_WORSENING'
  | 'LEG1_TREND_RECOVERING'
  | 'LEG2_LATE'
  | 'LEG1_NO_LIVE_DATA'
  | 'LEG2_NO_LIVE_DATA'
  | 'LEG1_STALE'
  | 'LEG2_STALE'
  | 'HELD_PENDING_CONFIRMATION'
  | 'HELD_WHILE_BUFFER_NEGATIVE'
  | 'STATE_FROZEN'
  | 'ESCALATED_IMMEDIATELY'
  /** Set by the poller (not the engine): a fresh call was held back by our quota/rate guard (Phase 2.2). */
  | 'DATA_LIMITED';

export interface Reason {
  code: ReasonCode;
  text: string;
}

export interface RiskAssessment {
  /** The state to act on (after hysteresis). */
  state: RiskState;
  /** What this single reading says before hysteresis. */
  rawState: RiskState;
  /** True when `state` differs from the previous state (never true for the first reading). */
  changed: boolean;
  /** leg2ProjectedDeparture - leg1ProjectedArrival - transferMin, in minutes. */
  bufferMin: number;
  uncertaintyMin: { leg1: number; leg2: number; total: number };
  leg1ProjectedArrival: number;
  leg2ProjectedDeparture: number;
  inputs: {
    now: number;
    transferMin: number;
    leg1: {
      trainNo: string;
      scheduledArrival: number;
      currentDelayMin: number;
      readingsUsed: number;
      slopeMinPerHour: number;
      hoursRemaining: number;
      trendTermMin: number;
      lastReportedAt: number | null;
      stalenessMin: number | null;
    };
    leg2: {
      trainNo: string;
      scheduledDeparture: number;
      delayMin: number;
      lastReportedAt: number | null;
      stalenessMin: number | null;
    };
  };
  reasons: Reason[];
  /** Pass back as `prev` on the next reading. */
  hysteresis: HysteresisState;
}

/** The trend term never adds more than this, nor more than the delay the train already has. */
export const TREND_CAP_MIN = 30;
export const TREND_FLOOR_MIN = -15;
export const UNCERTAINTY_BASE_MIN = 5;
export const UNCERTAINTY_PER_STALE_MIN = 0.5;
export const UNCERTAINTY_CAP_MIN = 45;
export const AT_RISK_MARGIN_MIN = 10;
const MIN = 60_000;
const HOUR = 3_600_000;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const r1 = (x: number) => Math.round(x * 10) / 10;

/** A trend needs this many readings spanning at least this long; fewer or closer readings say nothing about a slope. */
export const TREND_MIN_READINGS = 3;
export const TREND_MIN_SPAN_MIN = 30;

/**
 * Least-squares slope of delay over time, in minutes of delay per hour, using the last 3 readings.
 * Fewer than 3 readings, or readings spanning under 30 minutes, give slope 0: two close points once extrapolated a
 * 15 min delay to +60 (replay 2026-12-20).
 */
export function delaySlopePerHour(readings: DelayReading[]): { slope: number; used: number } {
  const pts = readings.slice(-3);
  if (pts.length < TREND_MIN_READINGS) return { slope: 0, used: pts.length };
  if (pts[pts.length - 1]!.at - pts[0]!.at < TREND_MIN_SPAN_MIN * 60_000)
    return { slope: 0, used: pts.length };
  const t0 = pts[0]!.at;
  const xs = pts.map((p) => (p.at - t0) / HOUR);
  const ys = pts.map((p) => p.delayMinutes);
  const n = pts.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (sxx === 0) return { slope: 0, used: n };
  const sxy = xs.reduce((a, x, i) => a + (x - mx) * (ys[i]! - my), 0);
  return { slope: sxy / sxx, used: n };
}

/** Minutes since the last report; null when unknown. */
function staleness(now: number, lastReportedAt: number | null): number | null {
  return lastReportedAt === null ? null : Math.max(0, (now - lastReportedAt) / MIN);
}

/** 5 + 0.5 x staleness, capped at 45. Unknown staleness is treated as the cap. */
export function legUncertainty(stalenessMin: number | null): number {
  if (stalenessMin === null) return UNCERTAINTY_CAP_MIN;
  return Math.min(
    UNCERTAINTY_CAP_MIN,
    UNCERTAINTY_BASE_MIN + UNCERTAINTY_PER_STALE_MIN * stalenessMin,
  );
}

export function rawStateFor(
  bufferMin: number,
  uncertaintyTotal: number,
): Exclude<RiskState, 'CANCELLED'> {
  if (bufferMin + uncertaintyTotal < 0) return 'LIKELY_MISSED';
  if (bufferMin - uncertaintyTotal < AT_RISK_MARGIN_MIN) return 'AT_RISK';
  return 'SAFE';
}

const RANK: Record<RiskState, number> = { SAFE: 0, AT_RISK: 1, LIKELY_MISSED: 2, CANCELLED: 3 };

/**
 * Escalate immediately to CANCELLED or by two levels (SAFE -> LIKELY_MISSED). Any other change,
 * up or down, needs the same new raw state on 2 consecutive readings.
 */
export function applyHysteresis(
  prev: HysteresisState | undefined,
  raw: RiskState,
  /** True when only the trend term (not the measured delay) produced a two-level jump: that needs the usual 2 readings. */
  trendOnlyJump = false,
): HysteresisState & { immediate: boolean } {
  if (!prev) return { state: raw, immediate: false };
  if (raw === prev.state) return { state: prev.state, immediate: false };
  const up = RANK[raw] - RANK[prev.state];
  if (raw === 'CANCELLED' || (up >= 2 && !trendOnlyJump)) return { state: raw, immediate: true };
  const count = prev.pending?.state === raw ? prev.pending.count + 1 : 1;
  if (count >= 2) return { state: raw, immediate: false };
  return { state: prev.state, pending: { state: raw, count }, immediate: false };
}

export function assessRisk(input: RiskInput, prev?: HysteresisState): RiskAssessment {
  const { now, transferMin, leg1, leg2 } = input;
  const reasons: Reason[] = [];
  const add = (code: ReasonCode, text: string) => reasons.push({ code, text });

  // Leg 1: scheduled arrival + current delay + trend term.
  const lastReading = leg1.readings.at(-1);
  const currentDelay = lastReading?.delayMinutes ?? 0;
  if (!lastReading)
    add('LEG1_NO_LIVE_DATA', `No live delay reading for ${leg1.trainNo}; assuming it is on time.`);
  const { slope, used } = delaySlopePerHour(leg1.readings);
  const hoursRemaining = Math.max(0, (leg1.scheduledArrival + currentDelay * MIN - now) / HOUR);
  // Cap: at most the delay the train already has (never negative) and at most TREND_CAP_MIN.
  const trendCap = Math.max(0, Math.min(currentDelay, TREND_CAP_MIN));
  const trend = clamp(slope * hoursRemaining, TREND_FLOOR_MIN, trendCap);
  const leg1Arrival = leg1.scheduledArrival + (currentDelay + trend) * MIN;

  // Leg 2: scheduled departure + its own delay (the fog insight: it is often late too).
  let leg2Delay = leg2.delayMinutes ?? 0;
  if (leg2.startsAtInterchange && !leg2.hasDepartedSource)
    leg2Delay = leg2.expectedDepartureDelay ?? 0;
  else if (leg2.delayMinutes === null)
    add('LEG2_NO_LIVE_DATA', `No live delay reading for ${leg2.trainNo}; assuming it is on time.`);
  const leg2Departure = leg2.scheduledDeparture + leg2Delay * MIN;

  const s1 = staleness(now, leg1.lastReportedAt);
  const s2 = staleness(now, leg2.lastReportedAt);
  const u1 = legUncertainty(s1);
  const u2 = legUncertainty(s2);
  const uTotal = u1 + u2;

  const bufferMin = (leg2Departure - leg1Arrival) / MIN - transferMin;

  let rawState: RiskState;
  if (leg1.cancelled || leg1.shortTerminated || leg2.cancelled || leg2.shortTerminated) {
    rawState = 'CANCELLED';
    if (leg1.cancelled) add('LEG1_CANCELLED', `${leg1.trainNo} is cancelled.`);
    if (leg1.shortTerminated)
      add('LEG1_SHORT_TERMINATED', `${leg1.trainNo} terminates before the interchange.`);
    if (leg2.cancelled) add('LEG2_CANCELLED', `${leg2.trainNo} is cancelled.`);
    if (leg2.shortTerminated)
      add('LEG2_SHORT_TERMINATED', `${leg2.trainNo} terminates before its destination.`);
  } else {
    rawState = rawStateFor(bufferMin, uTotal);
    if (rawState === 'LIKELY_MISSED') {
      add(
        'MISSED_EVEN_IF_OPTIMISTIC',
        `Buffer is ${r1(bufferMin)} min; even with ${r1(uTotal)} min of uncertainty in the traveller's favour it is negative.`,
      );
    } else if (rawState === 'AT_RISK') {
      add(
        'BUFFER_BELOW_MARGIN',
        `Buffer is ${r1(bufferMin)} min; with ${r1(uTotal)} min of uncertainty it could fall below ${AT_RISK_MARGIN_MIN} min.`,
      );
    } else {
      add(
        'BUFFER_OK',
        `Buffer is ${r1(bufferMin)} min and stays at least ${AT_RISK_MARGIN_MIN} min even after ${r1(uTotal)} min of uncertainty.`,
      );
    }
  }

  if (currentDelay > 0) add('LEG1_LATE', `${leg1.trainNo} is ${r1(currentDelay)} min late.`);
  if (trend > 0.05)
    add(
      'LEG1_TREND_WORSENING',
      `${leg1.trainNo}'s delay is growing; trend adds ${r1(trend)} min by the interchange.`,
    );
  if (trend < -0.05)
    add(
      'LEG1_TREND_RECOVERING',
      `${leg1.trainNo} is recovering time; trend removes ${r1(-trend)} min by the interchange.`,
    );
  if (leg2Delay > 0)
    add(
      'LEG2_LATE',
      `${leg2.trainNo} is also running ${r1(leg2Delay)} min late, which gives more time.`,
    );
  if (s1 === null || s1 > 15)
    add(
      'LEG1_STALE',
      s1 === null
        ? `${leg1.trainNo} has no known last report.`
        : `${leg1.trainNo} last reported ${r1(s1)} min ago.`,
    );
  if (s2 === null || s2 > 15)
    add(
      'LEG2_STALE',
      s2 === null
        ? `${leg2.trainNo} has no known last report.`
        : `${leg2.trainNo} last reported ${r1(s2)} min ago.`,
    );

  // Would the measured delay alone (trend 0) have made the same jump? If not, the trend term caused it.
  const rawWithoutTrend =
    rawState === 'CANCELLED' ? rawState : rawStateFor(bufferMin + trend, uTotal);
  const trendOnlyJump =
    prev !== undefined &&
    rawState !== 'CANCELLED' &&
    RANK[rawState] - RANK[prev.state] >= 2 &&
    RANK[rawWithoutTrend] - RANK[prev.state] < 2;
  // Leg 2 is due to have left: nothing a later reading says can change the outcome, so the state is final.
  const frozen = prev !== undefined && now >= leg2Departure;
  // Once LIKELY_MISSED, only a positive buffer (on 2 consecutive readings, via the usual hysteresis) lets it relax:
  // uncertainty alone must not talk a negative buffer back down to AT_RISK.
  const heldNegative =
    !frozen &&
    prev?.state === 'LIKELY_MISSED' &&
    rawState !== 'CANCELLED' &&
    RANK[rawState] < RANK.LIKELY_MISSED &&
    bufferMin <= 0;
  const h: HysteresisState & { immediate: boolean } = frozen
    ? { state: prev.state, immediate: false }
    : heldNegative
      ? { state: prev.state, immediate: false }
      : applyHysteresis(prev, rawState, trendOnlyJump);
  if (frozen)
    add('STATE_FROZEN', `${leg2.trainNo} is due to have left: the state stays ${h.state}.`);
  else if (heldNegative)
    add(
      'HELD_WHILE_BUFFER_NEGATIVE',
      `Buffer is still ${r1(bufferMin)} min; staying LIKELY_MISSED until it is positive on 2 readings in a row.`,
    );
  if (h.immediate) add('ESCALATED_IMMEDIATELY', `Moved straight to ${h.state}.`);
  else if (h.pending)
    add(
      'HELD_PENDING_CONFIRMATION',
      `Reading says ${h.pending.state}; staying at ${h.state} until a second consecutive reading confirms it.`,
    );

  return {
    state: h.state,
    rawState,
    changed: prev !== undefined && h.state !== prev.state,
    bufferMin,
    uncertaintyMin: { leg1: u1, leg2: u2, total: uTotal },
    leg1ProjectedArrival: leg1Arrival,
    leg2ProjectedDeparture: leg2Departure,
    inputs: {
      now,
      transferMin,
      leg1: {
        trainNo: leg1.trainNo,
        scheduledArrival: leg1.scheduledArrival,
        currentDelayMin: currentDelay,
        readingsUsed: used,
        slopeMinPerHour: slope,
        hoursRemaining,
        trendTermMin: trend,
        lastReportedAt: leg1.lastReportedAt,
        stalenessMin: s1,
      },
      leg2: {
        trainNo: leg2.trainNo,
        scheduledDeparture: leg2.scheduledDeparture,
        delayMin: leg2Delay,
        lastReportedAt: leg2.lastReportedAt,
        stalenessMin: s2,
      },
    },
    reasons,
    hysteresis: h.pending ? { state: h.state, pending: h.pending } : { state: h.state },
  };
}
