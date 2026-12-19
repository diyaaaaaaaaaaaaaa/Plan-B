const IST_MS = 5.5 * 3600_000;

/** YYYY-MM-DD of the IST calendar day containing `ms`. */
export function istDate(ms: number): string {
  return new Date(ms + IST_MS).toISOString().slice(0, 10);
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * A train's "date" is the date it left its SOURCE station. Given the calendar date the train is at a
 * stop and that stop's 1-based run day (1 = day it left the source), return the run's start date.
 * e.g. an overnight train reaching its destination on the 20th on run day 2 started on the 19th.
 */
export function deriveStartDate(dateAtStop: string, runDayAtStop: number): string {
  return addDays(dateAtStop, -(runDayAtStop - 1));
}

/** Inverse: the calendar date a run reaches a stop on. */
export function dateAtStop(startDate: string, runDayAtStop: number): string {
  return addDays(startDate, runDayAtStop - 1);
}

/** Epoch ms of `HH:mm` IST on IST date `date`. */
export function istInstant(date: string, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return Date.parse(`${date}T00:00:00Z`) - IST_MS + (h! * 60 + m!) * 60_000;
}

/**
 * Instant of a timetable time for a run: `startDate` is the date the run left its source and
 * `runDay` the 1-based day of the run the stop falls on (2 = after the first midnight).
 */
export function scheduleInstant(startDate: string, hhmm: string, runDay: number): number {
  return istInstant(addDays(startDate, runDay - 1), hhmm);
}

/** ISO 8601 with the +05:30 offset, e.g. 2026-12-19T10:15:00+05:30 (what the contracts use for display times). */
export function istIso(ms: number): string {
  return new Date(ms + IST_MS).toISOString().replace('Z', '+05:30');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * irctc.dev `lastUpdated` looks like "18 Dec 2026 00:05" with no timezone. ASSUMPTION: IST (Indian Railways data).
 * If it were UTC we would read it 5.5 h too old, which only makes data look stale (safe direction).
 */
export function parseIrctcTimestamp(s: string): number | null {
  const m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const mon = MONTHS.indexOf(m[2]!.toLowerCase());
  if (mon < 0) return null;
  return Date.UTC(Number(m[3]), mon, Number(m[1]), Number(m[4]), Number(m[5])) - IST_MS;
}
