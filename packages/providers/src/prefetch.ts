import type { TrainSummary } from '@fogmode/core';
import { cacheKey } from './cache.js';

/** One cache entry the prefetch would write: the provider call that fills it and the key it lands under. */
export interface PrefetchTask {
  train: string;
  provider: 'railradar' | 'irctcdev';
  method: 'getSchedule' | 'getCoachPosition' | 'getRouteGeometry' | 'getFare';
  args: unknown[];
  key: string;
  label: string;
}

export interface CorridorSpec {
  interchange: string;
  dest: string;
  /** The journey's own trains: only their schedule is needed (the poller reads it). */
  legTrains: string[];
}

/**
 * Every train the search returned over the days asked, one entry per service: a train listed on several days is one,
 * and two numbers with identical departure, arrival and duration are one service (13292 / 12392: keep the lower number,
 * the one the booking system knows), the same rule the Plan B builder uses.
 */
export function corridorTrains(found: TrainSummary[][], exclude: string[] = []): TrainSummary[] {
  const byNo = new Map<string, TrainSummary>();
  for (const day of found)
    for (const t of day)
      if (!exclude.includes(t.trainNo) && !byNo.has(t.trainNo)) byNo.set(t.trainNo, t);
  const byTimes = new Map<string, TrainSummary>();
  for (const t of [...byNo.values()].sort((a, b) => a.trainNo.localeCompare(b.trainNo))) {
    const k = `${t.departure}|${t.arrival}|${t.durationMin}`;
    if (!byTimes.has(k)) byTimes.set(k, t);
  }
  return [...byTimes.values()].sort((a, b) => a.departure.localeCompare(b.departure));
}

/**
 * What the Plan B builder and the poller read, in the order that matters most when the RailRadar budget runs out:
 * 1 the journey trains' schedules, 2 every corridor train's schedule, 3 fares (irctc.dev, no RailRadar budget),
 * 4 coach layouts, 5 route geometry. Keys match the calls those services make, so they hit the cache.
 */
export function planPrefetch(spec: CorridorSpec, candidates: TrainSummary[]): PrefetchTask[] {
  const { interchange: ic, dest } = spec;
  const t = (
    train: string,
    provider: PrefetchTask['provider'],
    method: PrefetchTask['method'],
    args: unknown[],
    what: string,
  ): PrefetchTask => ({
    train,
    provider,
    method,
    args,
    key: cacheKey(provider, method, args),
    label: `${what} ${train}`,
  });
  const nos = candidates.map((c) => c.trainNo);
  return [
    ...spec.legTrains.map((n) => t(n, 'railradar', 'getSchedule', [n], 'schedule')),
    ...nos.map((n) => t(n, 'railradar', 'getSchedule', [n], 'schedule')),
    ...nos.map((n) => t(n, 'irctcdev', 'getFare', [n, ic, dest, []], 'fares')),
    ...nos.map((n) => t(n, 'railradar', 'getCoachPosition', [n, ic], `coach layout at ${ic}`)),
    ...nos.map((n) => t(n, 'railradar', 'getRouteGeometry', [n], 'route')),
  ].filter((x, i, all) => all.findIndex((y) => y.key === x.key) === i);
}

export interface PrefetchDeps {
  isCached(key: string): Promise<boolean>;
  /** Makes the real call through the cached provider (this writes the cache). */
  exec(task: PrefetchTask): Promise<void>;
  /** RailRadar calls we have counted today / this month (our own counters, not RailRadar's). */
  railradarUsed: { today: number; month: number };
  limits: {
    /** Most RailRadar calls in one run. */
    perRun: number;
    daily: number;
    /** Plan allowance for the month and the part of it that must stay unspent. */
    monthly: number;
    monthlyReserve: number;
  };
  /** irctc.dev: milliseconds between calls (10/min). */
  irctcGapMs: number;
  sleep(ms: number): Promise<void>;
  dryRun: boolean;
  log(line: string): void;
}

export interface PrefetchReport {
  cached: number;
  fetched: { railradar: number; irctcdev: number };
  failed: { task: PrefetchTask; message: string }[];
  /** Not fetched this run because the RailRadar allowance ran out; run again later, cached items are skipped. */
  deferred: PrefetchTask[];
  /** Calls this run would make (dry run) or made. */
  calls: { railradar: number; irctcdev: number };
  railradarAllowance: number;
  stoppedBy?: string;
}

/** How many RailRadar calls this run may make: the lowest of the per-run cap, today's room and the monthly room. */
export function railradarAllowance(d: Pick<PrefetchDeps, 'railradarUsed' | 'limits'>): {
  n: number;
  reason: string;
} {
  const { railradarUsed: u, limits: l } = d;
  const room = {
    'per-run cap': l.perRun,
    'daily budget': Math.max(0, l.daily - u.today),
    'monthly reserve': Math.max(0, l.monthly - l.monthlyReserve - u.month),
  };
  const [reason, n] = Object.entries(room).sort((a, b) => a[1] - b[1])[0]!;
  return { n, reason };
}

export async function runPrefetch(tasks: PrefetchTask[], d: PrefetchDeps): Promise<PrefetchReport> {
  const allow = railradarAllowance(d);
  const r: PrefetchReport = {
    cached: 0,
    fetched: { railradar: 0, irctcdev: 0 },
    failed: [],
    deferred: [],
    calls: { railradar: 0, irctcdev: 0 },
    railradarAllowance: allow.n,
  };
  let lastIrctc = 0;
  for (const task of tasks) {
    if (await d.isCached(task.key)) {
      r.cached++;
      d.log(`  cached     ${task.label}`);
      continue;
    }
    if (task.provider === 'railradar' && r.calls.railradar >= allow.n) {
      r.deferred.push(task);
      r.stoppedBy ??= allow.reason;
      d.log(`  deferred   ${task.label}`);
      continue;
    }
    r.calls[task.provider]++;
    if (d.dryRun) {
      d.log(`  would fetch ${task.label} (${task.provider})`);
      continue;
    }
    if (task.provider === 'irctcdev') {
      const wait = lastIrctc + d.irctcGapMs - Date.now();
      if (lastIrctc && wait > 0) await d.sleep(wait);
      lastIrctc = Date.now();
    }
    try {
      await d.exec(task);
      r.fetched[task.provider]++;
      d.log(`  fetched    ${task.label} (${task.provider})`);
    } catch (e) {
      const message = (e as Error).message.slice(0, 120);
      r.failed.push({ task, message });
      d.log(`  FAILED     ${task.label} (${task.provider}): ${message}`);
    }
  }
  return r;
}
