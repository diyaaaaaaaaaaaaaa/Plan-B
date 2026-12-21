import {
  cancellationEffect,
  deriveStartDate,
  istIso,
  rankOrder,
  scoreCandidates,
  type Availability,
  type CancellationInfo,
  type Fare,
  type FareInfo,
  type Journey,
  type LiveStatus,
  type PlanB,
  type PlanBOption,
  type RiskSnapshot,
  type Schedule,
  type ScoreInput,
  type SeatInfo,
  type StationBoardEntry,
  type TrainDataProvider,
  type VacantBerths,
} from '@fogmode/core';
import { MAX_CANDIDATES, selectCandidates, searchDates, type Candidate } from './candidates.js';

const MIN = 60_000;
/** The chart is prepared a few hours before departure; asking earlier only costs a call. */
const CHART_WINDOW_H = 5;
/** Top options get up to this many more classes (so at most 3 per option) for the class chips; own time budget. */
const EXTRA_CLASSES = 2;
const EXTRA_OPTIONS = 3;
const EXTRA_BUDGET_MS = 40_000;
export const BOOK_URL = 'https://www.irctc.co.in/nget/train-search'; // IRCTC has no public deep link; we only link out

export interface BuildInput {
  journey: Journey;
  /** The assessment that triggered the Plan B (leg 1 projected arrival and uncertainty come from here). */
  snapshot: RiskSnapshot;
  /** Real now, or the replay's virtual now. */
  nowMs: number;
  replay?: { recordedDate: string };
}

export interface BuildDeps {
  /** Search, schedule, seats, fares, board, chart, coach (default routing, cached, quota-guarded). */
  data: TrainDataProvider;
  /** Where each candidate's own current delay comes from (irctc.dev live, or the replay). */
  live: TrainDataProvider;
  /** Gate for irctc.dev's 10-per-minute endpoints. false = skip the call. */
  gate: { acquire(): Promise<boolean>; extendBudget?(budgetMs: number): void };
  log(e: Record<string, unknown>): void;
  /** Replay with recorded snapshots: what was served and when it was recorded (replaces the "fetched now" warning). */
  replayNotes?(): string[];
  /** Cancelled-trains list for a run start date (provider-cached 1 h). Absent in replay: no lists are recorded. */
  cancellations?(date: string): Promise<CancellationInfo[]>;
  /**
   * Phase 2.3: per-corridor cache shared across users. Each candidate's fares, seats and chart (and the interchange's
   * station board) are kept for CORRIDOR_TTL_SEC, so a repeat Plan B on the same corridor makes no 10/min calls and
   * waits on no gate. Absent in replay (virtual time, recorded snapshots).
   */
  corridor?: CorridorCache;
}

export interface CorridorCache {
  get(key: string): Promise<{ v: unknown } | undefined>;
  set(key: string, value: unknown, ttlSec: number): Promise<void>;
}

/** Same as the provider cache's availability TTL: seat numbers older than this are not worth reusing. */
export const CORRIDOR_TTL_SEC = 600;

/** What one Plan B learned about one candidate train on one corridor and date; reused by the next user's Plan B. */
interface CorridorEntry {
  fares: Fare[];
  seats: Availability[];
  tried: string[];
  vacant?: VacantBerths | null;
  /** Warnings from the fetches above (never rate-limit skips: those entries are not stored). */
  warnings: string[];
}

export const corridorKey = (from: string, to: string, date: string, trainNo: string) =>
  `CORRIDOR#${from}#${to}#${date}#${trainNo}`;
const boardKey = (station: string) => `CORRIDOR#${station}#BOARD`;

/** Plain words for the provider errors people actually see. */
function say(msg: string): string {
  // Our own guard (Phase 2.2): the "rate limit" wording also keeps the entry out of the corridor cache.
  if (/rate window full|daily budget reached|monthly allowance/.test(msg))
    return 'skipped to stay within our rate limit';
  if (/SEAT_AVAILABILITY_ERROR/.test(msg))
    return 'irctc.dev has no seat answer for this train and date';
  if (/NOT_RECORDED/.test(msg)) return 'not in the recorded snapshots at that time';
  if (/TRAIN_NOT_FOUND/.test(msg)) return 'irctc.dev lists no fare for this train';
  return msg.slice(0, 80);
}

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

interface Work {
  c: Candidate;
  schedule?: Schedule;
  startDate?: string;
  live?: LiveStatus;
  delayMin: number;
  fares: Fare[];
  seats: Availability[];
  /** classes already asked for (answered or failed) */
  tried: string[];
  vacant?: VacantBerths | null;
  warnings: string[];
  /** Filled from the corridor cache: skip every gated call for it. */
  cached?: boolean;
  /** w.warnings length before the gated fetches; what follows is stored with the corridor entry. */
  warnMark?: number;
  /** Corridor hit: its stored warnings, and how many classes it had already tried. */
  cacheWarnings?: string[];
  triedAtLoad?: number;
}

async function attempt<T>(w: Work, what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    w.warnings.push(`${what} unavailable (${say((e as Error).message)})`);
    return undefined;
  }
}

export async function buildPlanB(deps: BuildDeps, input: BuildInput): Promise<PlanB> {
  const { journey: j, snapshot: s, nowMs } = input;
  const dest = j.leg2.to;
  const leg1Arr = Date.parse(s.leg1.projected);
  const earliestDep = leg1Arr + j.minTransferMin * MIN;

  // ---- F2.1 candidates ----
  const searchFailed: string[] = [];
  const found = await Promise.all(
    searchDates(earliestDep).map(async (date) => ({
      date,
      trains: await deps.data
        .searchBetween(j.interchange, dest, date, { critical: true })
        .catch(() => (searchFailed.push(date), [])),
    })),
  );
  const cands = selectCandidates(found, earliestDep, [j.leg1.trainNo, j.leg2.trainNo]);

  const work: Work[] = cands.map((c) => ({
    c,
    delayMin: 0,
    fares: [],
    seats: [],
    tried: [],
    warnings: [],
  }));
  // A failed next-day search only matters when today's trains did not already fill the list.
  const global: string[] =
    cands.length < MAX_CANDIDATES
      ? searchFailed.map((d) => `Train search for ${d} unavailable.`)
      : [];
  if (
    s.state === 'CANCELLED' &&
    s.reasons.some((r) => r.code === 'LEG1_CANCELLED' || r.code === 'LEG1_SHORT_TERMINATED')
  )
    global.push(
      `${j.leg1.trainNo} is cancelled or short of ${j.interchange}: these options assume you reach ${j.interchange} another way.`,
    );
  // ---- F2.2 enrichment: schedule + own live delay (no 10/min limit) ----
  await Promise.all(
    work.map(async (w) => {
      w.schedule = await attempt(w, 'Timetable', () => deps.data.getSchedule(w.c.summary.trainNo));
      const stop = w.schedule?.stops.find((x) => x.code === j.interchange);
      if (stop) w.startDate = deriveStartDate(w.c.date, stop.departureDay ?? 1);
      if (w.startDate) {
        w.live = await attempt(w, 'Live status', () =>
          deps.live.getLiveStatus(w.c.summary.trainNo, w.startDate!),
        );
      }
      if (w.live && w.live.runStatus !== 'cancelled') w.delayMin = w.live.delayMinutes ?? 0;
      if (!w.live) w.warnings.push('No live delay data: shown on time, which may not be true.');
    }),
  );
  // F2.6: a candidate on the cancelled-trains list for its run date (fully, or partly over our stretch) is not an option.
  const lists = new Map<string, CancellationInfo[]>();
  if (deps.cancellations)
    for (const d of new Set(work.flatMap((w) => (w.startDate ? [w.startDate] : [])))) {
      try {
        lists.set(d, await deps.cancellations(d));
      } catch {
        /* no list: live status still drops cancelled trains */
      }
    }
  const onCancelList = (w: Work) =>
    (lists.get(w.startDate ?? '') ?? []).some(
      (i) =>
        i.trainNo === w.c.summary.trainNo &&
        w.schedule &&
        cancellationEffect(i, { board: j.interchange, alight: dest }, w.schedule.stops) !== null,
    );
  // A cancelled train is not an option.
  const live = work.filter((w) => w.live?.runStatus !== 'cancelled' && !onCancelList(w));

  // ---- 2.3 corridor cache: what another Plan B on this corridor fetched in the last few minutes ----
  const corridor = deps.corridor;
  const readCache = async <T>(key: string): Promise<T | undefined> => {
    try {
      return (await corridor?.get(key))?.v as T | undefined;
    } catch {
      return undefined; // a cache problem only costs calls
    }
  };
  await Promise.all(
    live.map(async (w) => {
      const e = await readCache<CorridorEntry>(
        corridorKey(j.interchange, dest, w.c.date, w.c.summary.trainNo),
      );
      if (e) {
        Object.assign(w, {
          fares: e.fares,
          seats: e.seats,
          tried: [...e.tried],
          vacant: e.vacant,
          cached: true,
          cacheWarnings: e.warnings,
          triedAtLoad: e.tried.length,
        });
        w.warnings.push(...e.warnings);
      }
      w.warnMark = w.warnings.length;
    }),
  );

  // ---- irctc.dev 10/min endpoints, in priority order, each gated ----
  let board = await readCache<StationBoardEntry[]>(boardKey(j.interchange));
  const boardCached = board !== undefined;
  if (boardCached) {
    /* shared */
  } else if (await deps.gate.acquire()) {
    try {
      board = await deps.data.getStationBoard(j.interchange, { hours: 8 });
    } catch (e) {
      global.push(`Platform info unavailable (${(e as Error).message.slice(0, 60)}).`);
    }
  } else global.push('Platform info skipped (rate limit).');

  for (const w of live) {
    if (w.cached) continue;
    if (!(await deps.gate.acquire())) {
      w.warnings.push('Fare not fetched (rate limit).');
      continue;
    }
    w.fares =
      (await attempt(w, 'Fare', () =>
        deps.data.getFare(w.c.summary.trainNo, j.interchange, dest, []),
      )) ?? [];
  }
  const byFare = (w: Work) =>
    [...w.fares].sort((a, b) => a.totalFare - b.totalFare).map((f) => f.class);
  for (const w of live) {
    if (w.cached) continue;
    const classes = byFare(w);
    if (!classes.length) continue;
    // Cheapest class first; irctc.dev answers SEAT_AVAILABILITY_ERROR for some pairs, so retry once with the next one.
    for (const [i, cls] of classes.slice(0, 2).entries()) {
      if (!(await deps.gate.acquire())) {
        w.warnings.push('Seat availability not fetched (rate limit).');
        break;
      }
      w.tried.push(cls);
      try {
        w.seats = await deps.data.getAvailability(
          w.c.summary.trainNo,
          j.interchange,
          dest,
          w.c.date,
          [cls],
        );
        break;
      } catch (e) {
        const msg = (e as Error).message;
        if (i === 0 && classes.length > 1 && /SEAT_AVAILABILITY_ERROR/.test(msg)) continue;
        w.warnings.push(`Seat availability unavailable (${say(msg)})`);
        break;
      }
    }
  }
  for (const w of live) {
    if (w.cached) continue;
    if (w.c.departureMs + w.delayMin * MIN - nowMs > CHART_WINDOW_H * 3_600_000) continue;
    if (!(await deps.gate.acquire())) continue;
    w.vacant = await attempt(w, 'Chart', () =>
      deps.data.getVacantBerths(w.c.summary.trainNo, w.c.date, j.interchange, dest),
    );
  }

  // ---- F2.3 score and rank ----
  const seatStatuses = (w: Work) =>
    w.seats.flatMap((a) => {
      const e = a.entries.find((x) => x.date === w.c.date) ?? a.entries[0];
      return e ? [e.status] : [];
    });
  const inputs: ScoreInput[] = live.map((w) => {
    const depProj = w.c.departureMs + w.delayMin * MIN;
    const fare = w.fares.length ? Math.min(...w.fares.map((f) => f.totalFare)) : null;
    return {
      trainNo: w.c.summary.trainNo,
      arrivalMs: w.c.arrivalMs + w.delayMin * MIN,
      slackMin: (depProj - leg1Arr) / MIN - j.minTransferMin - s.uncertaintyMin.leg1,
      fare,
      seatStatuses: seatStatuses(w),
    };
  });
  const scores = scoreCandidates(inputs);
  const ranked = rankOrder(
    live.map((w) => ({
      w,
      trainNo: w.c.summary.trainNo,
      arrivalMs: w.c.arrivalMs + w.delayMin * MIN,
      score: scores.get(w.c.summary.trainNo)!,
    })),
  );

  // ---- class chips: more classes for the top options only, in a separate pass with its own budget ----
  deps.gate.extendBudget?.(EXTRA_BUDGET_MS);
  for (const { w } of ranked.slice(0, EXTRA_OPTIONS)) {
    if (!w.seats.length) continue; // the train has no seat answer at all: more classes would fail too
    const have = new Set([...w.seats.map((a) => a.class), ...w.tried]);
    const more = byFare(w)
      .filter((c) => !have.has(c))
      .slice(0, Math.min(EXTRA_CLASSES, 3 - have.size));
    for (const cls of more) {
      if (!(await deps.gate.acquire())) break;
      w.tried.push(cls); // stored with the corridor entry, so the next Plan B does not ask again
      try {
        w.seats.push(
          ...(await deps.data.getAvailability(w.c.summary.trainNo, j.interchange, dest, w.c.date, [
            cls,
          ])),
        );
      } catch {
        /* that class's chip shows Unknown */
      }
    }
  }

  // ---- 2.3 store what this build fetched, for the next Plan B on this corridor ----
  if (corridor) {
    const writes: Promise<void>[] = [];
    if (board && !boardCached)
      writes.push(corridor.set(boardKey(j.interchange), board, CORRIDOR_TTL_SEC));
    for (const w of live) {
      const fresh = w.warnings.slice(w.warnMark ?? w.warnings.length);
      // An entry with a skipped fetch would hide that train's data from the next build: only complete ones are kept.
      if (fresh.some((x) => /rate limit/.test(x))) continue;
      // A hit is rewritten only when this build asked for more classes; otherwise its age stays honest.
      if (w.cached && w.tried.length === w.triedAtLoad) continue;
      const entry: CorridorEntry = {
        fares: w.fares,
        seats: w.seats,
        tried: w.tried,
        vacant: w.vacant,
        warnings: [...(w.cacheWarnings ?? []), ...fresh],
      };
      writes.push(
        corridor.set(
          corridorKey(j.interchange, dest, w.c.date, w.c.summary.trainNo),
          entry,
          CORRIDOR_TTL_SEC,
        ),
      );
    }
    const failed = (await Promise.allSettled(writes)).filter((r) => r.status === 'rejected').length;
    if (failed) deps.log({ event: 'corridor_cache_write_failed', failed });
  }

  // coach layout: RailRadar (tight budget), only for the three best, failures just omit it
  const top = ranked.slice(0, 3);
  const coach = new Map<string, Awaited<ReturnType<TrainDataProvider['getCoachPosition']>>>();
  await Promise.all(
    top.map(async ({ w }) => {
      try {
        coach.set(
          w.c.summary.trainNo,
          await deps.data.getCoachPosition(w.c.summary.trainNo, j.interchange),
        );
      } catch {
        /* optional */
      }
    }),
  );

  if (input.replay) {
    const notes = deps.replayNotes?.() ?? [];
    global.push(
      ...(notes.length
        ? notes
        : [
            'Replay: seats, fares and platforms are fetched now, not as they were on the replayed day.',
          ]),
    );
  }
  const globalAll = [...global];
  const options: PlanBOption[] = ranked.map(({ w, score }, i) => {
    const sm = w.c.summary;
    const depSched = w.c.departureMs;
    const arrSched = w.c.arrivalMs;
    const seats: SeatInfo[] = w.seats.flatMap((a) => {
      const e = a.entries.find((x) => x.date === w.c.date) ?? a.entries[0];
      return e
        ? [
            {
              source: a.source,
              observedAt: a.observedAt,
              class: a.class,
              status: e.status,
              type: e.type,
            },
          ]
        : [];
    });
    const fares: FareInfo[] = w.fares.map((f) => ({
      source: f.source,
      observedAt: f.observedAt,
      class: f.class,
      totalFare: f.totalFare,
      tatkal: f.tatkal,
    }));
    const row = board?.find((b) => b.trainNo === sm.trainNo);
    const stopsList = (() => {
      const st = w.schedule?.stops ?? [];
      const a = st.find((x) => x.code === j.interchange);
      const b = st.find((x) => x.code === dest);
      return a && b && a.sequence < b.sequence
        ? st
            .filter((x) => x.sequence >= a.sequence && x.sequence <= b.sequence)
            .map((x) => ({ code: x.code, name: x.name }))
        : [];
    })();
    const cp = coach.get(sm.trainNo);
    // One platform per option. The station board (irctc.dev) is preferred; the coach layout (RailRadar) names a platform
    // too, and is used when the board has none. If they disagree, say so rather than show two platforms.
    const platform = row?.platform
      ? {
          number: row.platform,
          tentative: true as const,
          source: row.source,
          observedAt: row.observedAt,
        }
      : cp?.platform
        ? {
            number: cp.platform,
            tentative: true as const,
            source: cp.source,
            observedAt: cp.observedAt,
          }
        : undefined;
    const why: string[] = [];
    if (i === 0 || score.arrival === 1)
      why.push(
        `Arrives ${hhmm(istIso(arrSched + w.delayMin * MIN))} at ${dest}${w.delayMin ? ` (${w.delayMin} min late)` : ''}`,
      );
    else why.push(`Arrives ${hhmm(istIso(arrSched + w.delayMin * MIN))} at ${dest}`);
    const best = seats[0];
    if (best) why.push(`${best.class}: ${best.status}`);
    if (fares.length) why.push(`From Rs ${Math.min(...fares.map((f) => f.totalFare))}`);
    const slack = Math.round((depSched + w.delayMin * MIN - leg1Arr) / MIN - j.minTransferMin);
    why.push(
      `${slack} min spare after the minimum ${j.minTransferMin} min to change at ${j.interchange}`,
    );
    const warnings = [...w.warnings];
    if (row?.platform && cp?.platform && row.platform !== cp.platform)
      warnings.push(
        `Platform ${row.platform} on the station board, but the coach layout is for platform ${cp.platform}.`,
      );
    if (!seats.length && !warnings.some((x) => /availab/i.test(x)))
      warnings.push('No seat information.');
    return {
      rank: i + 1,
      trainNo: sm.trainNo,
      trainName: sm.name,
      boardAt: j.interchange,
      alightAt: dest,
      departure: {
        scheduled: istIso(depSched),
        projected: istIso(depSched + w.delayMin * MIN),
        delayMin: w.delayMin,
        source: w.live?.source ?? sm.source,
        observedAt: w.live?.observedAt ?? sm.observedAt,
      },
      arrival: { scheduled: istIso(arrSched), projected: istIso(arrSched + w.delayMin * MIN) },
      durationMin: sm.durationMin,
      seats,
      ...(w.vacant && {
        vacantBerths: {
          total: w.vacant.total,
          byClass: w.vacant.byClass,
          phase: w.vacant.phase,
          source: w.vacant.source,
          observedAt: w.vacant.observedAt,
        },
      }),
      fares,
      ...(platform && { platform }),
      ...(cp && {
        coach: {
          formation: cp.formation,
          platform: cp.platform,
          source: cp.source,
          observedAt: cp.observedAt,
        },
      }),
      stops: stopsList,
      bookUrl: BOOK_URL,
      score,
      why,
      warnings: [...new Set([...globalAll, ...warnings])],
    };
  });

  return { generatedAt: istIso(nowMs), trigger: { state: s.state, at: s.at }, options };
}
