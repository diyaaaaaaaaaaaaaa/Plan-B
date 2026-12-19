import { TICK_MIN, type Target } from './config.js';

const IST_MS = 5.5 * 3600_000;

/** YYYY-MM-DD of the IST calendar day containing `ms`. */
export function istDate(ms: number): string {
  return new Date(ms + IST_MS).toISOString().slice(0, 10);
}

/** Epoch ms of `HH:mm` IST on IST date `date`. */
export function istInstant(date: string, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return Date.parse(`${date}T00:00:00Z`) - IST_MS + (h! * 60 + m!) * 60_000;
}

export interface DueCall {
  target: Target;
  startDate: string;
}

/**
 * Calls due at `nowMs`. A run's start date is the IST date of its origin departure; at night the
 * window can belong to yesterday's start date. `terminal` holds "trainNo#startDate" of runs already
 * cancelled/completed. Ticks are matched to the nearest 5-minute slot so scheduler jitter is harmless.
 */
export function dueCalls(nowMs: number, targets: Target[], terminal: Set<string>): DueCall[] {
  const out: DueCall[] = [];
  for (const target of targets) {
    for (const startDate of [istDate(nowMs), istDate(nowMs - 86_400_000)]) {
      if (terminal.has(`${target.trainNo}#${startDate}`)) continue;
      const dep = istInstant(startDate, target.originDep);
      const start = dep - target.preMin * 60_000;
      const end = dep + target.postMin * 60_000;
      if (nowMs < start - (TICK_MIN * 60_000) / 2 || nowMs > end + (TICK_MIN * 60_000) / 2)
        continue;
      const slot = Math.round((nowMs - start) / 60_000 / TICK_MIN) * TICK_MIN;
      if (slot >= 0 && slot % target.everyMin === 0) out.push({ target, startDate });
    }
  }
  return out;
}

/** Compact UTC timestamp for S3 keys, e.g. 20261219T003000Z. */
export function compactTs(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

export function recordingKey(trainNo: string, startDate: string, ms: number): string {
  return `recordings/${trainNo}/${startDate}/${compactTs(ms)}.json`;
}
