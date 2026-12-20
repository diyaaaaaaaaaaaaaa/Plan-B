import { compactTs, istDate } from './plan.js';

/**
 * Plan B corridor snapshots: the irctc.dev data a Plan B is built from (station board, NDLS->LKO search, seats, fares, chart),
 * recorded raw all day so a replay can later show what the traveller would really have seen. Live status is NOT here:
 * the recorder already records it (unchanged).
 */
export const SNAP_FROM = 'NDLS';
export const SNAP_TO = 'LKO';
/** NDLS departure (IST) of each corridor train; all four start at New Delhi. */
export const SNAP_TRAINS = [
  { trainNo: '12420', dep: '12:55' },
  { trainNo: '12392', dep: '13:10' },
  { trainNo: '12230', dep: '22:00' },
  { trainNo: '12430', dep: '23:25' },
] as const;
/** Chart-vacant is only useful once the chart is being prepared. */
export const CHART_LEAD_MIN = 300;
export const CHART_TAIL_MIN = 30;
/** Snapshots run inside this window only (2026-12-20, IST). */
export const SNAP_START_MS = Date.parse('2026-12-20T00:00:00+05:30');
export const SNAP_END_MS = Date.parse('2026-12-20T22:05:00+05:30');
/** irctc.dev allows 10/min on these endpoints; search has its own, larger limit. */
export const SNAP_GAP_MS = 7_000;

export type SnapKind = 'board' | 'search' | 'fare' | 'availability' | 'chart';

const ddmmyyyy = (d: string) => d.split('-').reverse().join('-');
const depMs = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);

export const paths = {
  board: () => `/api/v1/live/station/${SNAP_FROM}?hours=8`,
  search: (date: string) => `/api/v1/trains/search?from=${SNAP_FROM}&to=${SNAP_TO}&date=${date}`,
  fare: (t: string) =>
    `/api/v1/trains/${t}/fare?from=${SNAP_FROM}&to=${SNAP_TO}&class=all&quota=GN`,
  availability: (t: string, date: string, cls: string) =>
    `/api/v1/trains/${t}/availability?from=${SNAP_FROM}&to=${SNAP_TO}&date=${ddmmyyyy(date)}&class=${cls}&quota=GN`,
  chart: (t: string, date: string) =>
    `/api/v1/trains/${t}/chart-vacant?boardingStation=${SNAP_FROM}&date=${date}&class=ALL`,
};

/** Trains whose chart is worth asking for at `nowMs`. */
export function chartTrains(nowMs: number, date: string): string[] {
  return SNAP_TRAINS.filter((t) => {
    const d = depMs(date, t.dep);
    return nowMs >= d - CHART_LEAD_MIN * 60_000 && nowMs <= d + CHART_TAIL_MIN * 60_000;
  }).map((t) => t.trainNo);
}

/** Number of irctc.dev calls one snapshot makes (board + search + availability per train + charts [+ fares on first run]). */
export function callsPerSnapshot(nowMs: number, date: string, farePending: number): number {
  return 2 + SNAP_TRAINS.length + chartTrains(nowMs, date).length + farePending;
}

/** The train's classes, cheapest first. */
export function classesByFare(fareBody: unknown): string[] {
  const fares = (fareBody as { fares?: { class?: string; totalFare?: number }[] } | null)?.fares;
  return [...(fares ?? [])]
    .filter((f) => f.class && typeof f.totalFare === 'number')
    .sort((a, b) => a.totalFare! - b.totalFare!)
    .map((f) => f.class!);
}

/** irctc.dev answers 400 SEAT_AVAILABILITY_ERROR for some train/class pairs; the next class may work. */
export const isSeatError = (r: { status: number; body: unknown } | undefined) =>
  r?.status === 400 && (r.body as { code?: string } | null)?.code === 'SEAT_AVAILABILITY_ERROR';

export interface SnapDeps {
  now(): number;
  /** Classes cheapest first, preferred (last known working) class first after a fallback. */
  getClasses(date: string, trainNo: string): Promise<string[] | undefined>;
  setClasses(date: string, trainNo: string, classes: string[]): Promise<void>;
  /** Count one irctc.dev call in the recorder's own counter (QUOTA#irctcdev#<date>, SK COUNT). */
  countCall(date: string): Promise<void>;
  fetchPath(path: string): Promise<{ status: number; body: unknown; ms: number }>;
  put(key: string, json: unknown): Promise<void>;
  sleep(ms: number): Promise<void>;
  log(e: Record<string, unknown>): void;
}

export async function runSnapshot(deps: SnapDeps): Promise<{ calls: number; skipped?: string }> {
  const nowMs = deps.now();
  if (nowMs < SNAP_START_MS || nowMs > SNAP_END_MS) {
    deps.log({ event: 'snapshot_outside_window' });
    return { calls: 0, skipped: 'outside-window' };
  }
  const date = istDate(nowMs);
  const stamp = compactTs(nowMs);
  let calls = 0;
  let lastGated = 0;

  const run = async (
    kind: SnapKind,
    path: string,
    trainNo?: string,
    gated = true,
    cls?: string,
  ) => {
    if (gated && lastGated) {
      const wait = lastGated + SNAP_GAP_MS - deps.now();
      if (wait > 0) await deps.sleep(wait);
    }
    if (gated) lastGated = deps.now();
    calls++;
    await deps.countCall(date);
    const fetchedAt = deps.now();
    try {
      const r = await deps.fetchPath(path);
      await deps.put(
        `snapshots/${date}/${stamp}/${kind}${trainNo ? `_${trainNo}` : ''}${cls ? `_${cls}` : ''}.json`,
        {
          kind,
          trainNo,
          class: cls,
          path, // no key, no headers
          fetchedAt: new Date(fetchedAt).toISOString(),
          status: r.status,
          ms: r.ms,
          body: r.body,
        },
      );
      deps.log({ event: 'snapshot_call', kind, trainNo, status: r.status });
      return r;
    } catch (e) {
      deps.log({ event: 'snapshot_error', kind, trainNo, error: String((e as Error).message) });
      return undefined;
    }
  };

  await run('board', paths.board());
  await run('search', paths.search(date), undefined, false);

  const classes = new Map<string, string[]>();
  for (const { trainNo } of SNAP_TRAINS) {
    let list = await deps.getClasses(date, trainNo);
    if (!list?.length) {
      const r = await run('fare', paths.fare(trainNo), trainNo);
      list = r?.status === 200 ? classesByFare(r.body) : [];
      if (list.length) await deps.setClasses(date, trainNo, list);
    }
    if (list.length) classes.set(trainNo, list);
    else deps.log({ event: 'snapshot_no_class', trainNo });
  }
  // Seats: the cheapest class; if irctc.dev errors on it, one retry with the next-cheapest. Files are per class.
  const used: Record<string, { tried: string[]; used: string | null; extra?: string }> = {};
  for (const [trainNo, list] of classes) {
    const tried: string[] = [];
    let ok: string | null = null;
    for (const cls of list.slice(0, 2)) {
      tried.push(cls);
      const r = await run(
        'availability',
        paths.availability(trainNo, date, cls),
        trainNo,
        true,
        cls,
      );
      if (r?.status === 200) {
        ok = cls;
        break;
      }
      if (!isSeatError(r)) break; // only this specific error is worth a second class
    }
    // A second class, so the Plan B class chips have two classes per train to show when replayed.
    let extra: string | null = null;
    if (ok) {
      const next = list.find((c) => c !== ok && !tried.includes(c));
      if (next) {
        tried.push(next);
        const r = await run(
          'availability',
          paths.availability(trainNo, date, next),
          trainNo,
          true,
          next,
        );
        if (r?.status === 200) extra = next;
      }
    }
    used[trainNo] = { tried, used: ok, ...(extra ? { extra } : {}) };
    if (ok && ok !== list[0])
      await deps.setClasses(date, trainNo, [ok, ...list.filter((c) => c !== ok)]);
  }
  for (const trainNo of chartTrains(nowMs, date))
    await run('chart', paths.chart(trainNo, date), trainNo);
  await deps.put(`snapshots/${date}/${stamp}/meta.json`, {
    at: new Date(nowMs).toISOString(),
    calls,
    classes: used,
  });
  deps.log({ event: 'snapshot_done', calls, classes: used });
  return { calls };
}
