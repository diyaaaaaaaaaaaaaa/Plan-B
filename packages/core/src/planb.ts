// Plan B ranking: deterministic, pure. Weights: arrival counts most, then seats, transfer feasibility, fare.
import type { ScoreBreakdown } from './contracts.js';

export const PLANB_WEIGHTS = { arrival: 0.5, seats: 0.25, transfer: 0.15, fare: 0.1 } as const;
/** An option that gets you in this much later than the earliest candidate scores 0 on arrival. */
export const ARRIVAL_SPREAD_MIN = 360;
/** Spare minutes (after leg-1 uncertainty) at which transfer feasibility reaches 1. */
export const TRANSFER_FULL_SLACK_MIN = 30;
/** What "no seat data" scores: not zero (we do not know it is bad), but below any real seat. */
export const SEATS_UNKNOWN = 0.3;
export const FARE_UNKNOWN = 0.5;

export type SeatKind = 'available' | 'rac' | 'waitlist' | 'unknown';
export interface SeatParse {
  kind: SeatKind;
  /** Seats available, RAC number, or waitlist position. */
  n?: number;
}

/**
 * Reads provider seat strings: 'AVAILABLE-0042', 'RAC 12/RAC 5', 'GNWL 30/WL 24', 'RLWL 5/WL 3'.
 * For a waitlist the number after the last "WL" is the CURRENT position; that is what decides the chance.
 */
export function parseSeatStatus(status: string): SeatParse {
  const s = status.trim().toUpperCase();
  const avail = /^(?:AVAILABLE|AVL)[\s-]*(\d+)/.exec(s);
  if (avail) return { kind: 'available', n: Number(avail[1]) };
  if (/^RAC/.test(s)) {
    const m = /RAC\s*(\d+)\s*$/.exec(s);
    return { kind: 'rac', n: m ? Number(m[1]) : undefined };
  }
  if (/WL/.test(s)) {
    const m = /WL\s*(\d+)\s*$/.exec(s);
    return { kind: 'waitlist', n: m ? Number(m[1]) : undefined };
  }
  return { kind: 'unknown' };
}

/** 0..1: any confirmed seat = 1; RAC 0.6; a waitlist falls from 0.4 (position 1) to 0 (position 60+). */
export function seatLikelihood(statuses: string[]): number {
  let best = -1;
  for (const st of statuses) {
    const p = parseSeatStatus(st);
    let v = -1;
    if (p.kind === 'available') v = p.n === 0 ? 0 : 1;
    else if (p.kind === 'rac') v = 0.6;
    else if (p.kind === 'waitlist')
      v = p.n === undefined ? 0.1 : 0.4 * Math.max(0, 1 - (p.n - 1) / 59);
    best = Math.max(best, v);
  }
  return best < 0 ? SEATS_UNKNOWN : best;
}

export interface ScoreInput {
  trainNo: string;
  /** Projected arrival at the destination (ms). */
  arrivalMs: number;
  /** Spare minutes at the interchange: projected departure - leg-1 projected arrival - min transfer - leg-1 uncertainty. */
  slackMin: number;
  /** Cheapest known fare, or null. */
  fare: number | null;
  /** Seat strings for the classes we looked up (empty = no data). */
  seatStatuses: string[];
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function scoreCandidates(cands: ScoreInput[]): Map<string, ScoreBreakdown> {
  const out = new Map<string, ScoreBreakdown>();
  if (cands.length === 0) return out;
  const earliest = Math.min(...cands.map((c) => c.arrivalMs));
  const fares = cands.map((c) => c.fare).filter((f): f is number => f !== null);
  const minFare = fares.length ? Math.min(...fares) : 0;
  const maxFare = fares.length ? Math.max(...fares) : 0;
  for (const c of cands) {
    const arrival = clamp01(1 - (c.arrivalMs - earliest) / (ARRIVAL_SPREAD_MIN * 60_000));
    const seats = seatLikelihood(c.seatStatuses);
    const transfer = clamp01(c.slackMin / TRANSFER_FULL_SLACK_MIN);
    const fare =
      c.fare === null
        ? FARE_UNKNOWN
        : maxFare === minFare
          ? 1
          : clamp01(1 - (c.fare - minFare) / (maxFare - minFare));
    const total =
      PLANB_WEIGHTS.arrival * arrival +
      PLANB_WEIGHTS.seats * seats +
      PLANB_WEIGHTS.transfer * transfer +
      PLANB_WEIGHTS.fare * fare;
    out.set(c.trainNo, {
      total: r3(total),
      arrival: r3(arrival),
      seats: r3(seats),
      fare: r3(fare),
      transfer: r3(transfer),
    });
  }
  return out;
}

/** Best first. Ties: earlier arrival, then train number (stable and explainable). */
export function rankOrder<T extends { score: ScoreBreakdown; arrivalMs: number; trainNo: string }>(
  items: T[],
): T[] {
  return [...items].sort(
    (a, b) =>
      b.score.total - a.score.total ||
      a.arrivalMs - b.arrivalMs ||
      a.trainNo.localeCompare(b.trainNo),
  );
}
