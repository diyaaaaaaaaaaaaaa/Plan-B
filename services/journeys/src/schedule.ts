import { scheduleInstant, type Schedule, type ScheduleStop } from '@fogmode/core';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Does the train leave its source on this date? (startDate is the date it left the source.) */
export function runsOn(schedule: Schedule, startDate: string): boolean {
  const day = WEEKDAYS[new Date(`${startDate}T00:00:00Z`).getUTCDay()]!;
  return schedule.runningDays.includes(day);
}

export type Segment =
  { ok: true; from: ScheduleStop; to: ScheduleStop } | { ok: false; error: string };

/** `from` must come before `to` on the train's route. */
export function segmentOf(schedule: Schedule, from: string, to: string): Segment {
  const a = schedule.stops.find((s) => s.code === from);
  const b = schedule.stops.find((s) => s.code === to);
  if (!a) return { ok: false, error: `${schedule.trainNo} does not stop at ${from}` };
  if (!b) return { ok: false, error: `${schedule.trainNo} does not stop at ${to}` };
  if (a.sequence >= b.sequence)
    return { ok: false, error: `${schedule.trainNo} reaches ${to} before ${from}, not after` };
  return { ok: true, from: a, to: b };
}

/** Timetable arrival of a run at a stop (the instant uses the run day, so overnight trains roll over). */
export function arrivalAt(stop: ScheduleStop, startDate: string): number | null {
  if (!stop.arrival) return null;
  return scheduleInstant(startDate, stop.arrival, stop.arrivalDay ?? 1);
}

export function departureFrom(stop: ScheduleStop, startDate: string): number | null {
  if (!stop.departure) return null;
  return scheduleInstant(startDate, stop.departure, stop.departureDay ?? 1);
}
