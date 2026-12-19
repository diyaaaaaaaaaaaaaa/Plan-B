// Poll cadence and EventBridge Scheduler expressions. Pure.

export const POLL_LEAD_MIN = 60; // start polling 1 h before leg 1 leaves its origin
export const HOURLY_REMINDER_MIN = 60;

/** Brief: every 30 min beyond 3 h from the interchange, every 15 min at 1.5-3 h, every 5 min in the final 90 min. */
export function cadenceMin(msToInterchange: number): 30 | 15 | 5 {
  const min = msToInterchange / 60_000;
  if (min > 180) return 30;
  if (min > 90) return 15;
  return 5;
}

export const rateExpression = (min: number): string =>
  `rate(${min} ${min === 1 ? 'minute' : 'minutes'})`;
/** One-time schedule, evaluated in UTC. */
export const atExpression = (ms: number): string =>
  `at(${new Date(ms).toISOString().slice(0, 19)})`;
export const scheduleName = (journeyId: string): string => `poll-${journeyId}`;

/** A journey is over an hour after leg 2's later of (scheduled, projected) departure. */
export function journeyFinished(
  nowMs: number,
  leg2ScheduledDeparture: number,
  leg2ProjectedDeparture: number,
): boolean {
  return nowMs > Math.max(leg2ScheduledDeparture, leg2ProjectedDeparture) + 60 * 60_000;
}
