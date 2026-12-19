import { istDate, istInstant, type TrainSummary } from '@fogmode/core';

export const WINDOW_HOURS = 12;
export const MAX_CANDIDATES = 5;

export interface Candidate {
  summary: TrainSummary;
  /** Date (IST) the train leaves the interchange. */
  date: string;
  departureMs: number;
  /** Scheduled arrival at the destination (departure + the provider's journey duration). */
  arrivalMs: number;
}

/** Dates the search must cover: the window can cross midnight. */
export function searchDates(fromMs: number): string[] {
  const a = istDate(fromMs);
  const b = istDate(fromMs + WINDOW_HOURS * 3_600_000);
  return a === b ? [a] : [a, b];
}

/**
 * F2.1: trains from the interchange departing at or after (leg 1 projected arrival + minimum transfer), within 12 h,
 * best five by scheduled arrival at the destination. `exclude` = the two journey trains (the missed/cancelled leg 2 is
 * never its own Plan B). One entry per train+date.
 */
export function selectCandidates(
  found: { date: string; trains: TrainSummary[] }[],
  earliestDepartureMs: number,
  exclude: string[],
): Candidate[] {
  const latest = earliestDepartureMs + WINDOW_HOURS * 3_600_000;
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const { date, trains } of found) {
    for (const t of trains) {
      if (exclude.includes(t.trainNo)) continue;
      const k = `${t.trainNo}@${date}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const departureMs = istInstant(date, t.departure);
      if (Number.isNaN(departureMs) || departureMs < earliestDepartureMs || departureMs > latest)
        continue;
      out.push({ summary: t, date, departureMs, arrivalMs: departureMs + t.durationMin * 60_000 });
    }
  }
  // A train listed on both dates keeps only its earliest valid run.
  const best = new Map<string, Candidate>();
  for (const c of out.sort((a, b) => a.departureMs - b.departureMs))
    if (!best.has(c.summary.trainNo)) best.set(c.summary.trainNo, c);
  return [...best.values()]
    .sort((a, b) => a.arrivalMs - b.arrivalMs || a.summary.trainNo.localeCompare(b.summary.trainNo))
    .slice(0, MAX_CANDIDATES);
}
