import {
  assessRisk,
  cadenceMin,
  HOURLY_REMINDER_MIN,
  istIso,
  journeyFinished,
  POLL_LEAD_MIN,
  scheduleInstant,
  type AlertEvent,
  type AlertKind,
  type AlertRecipient,
  type DelayReading,
  type HysteresisState,
  type Journey,
  type LiveStatus,
  type PlanB,
  type ReplayState,
  type RiskAssessment,
  type RiskSnapshot,
  type RiskState,
  type Schedule,
  type TrainDataProvider,
} from '@fogmode/core';
import { checkCancellations, type CancellationCheck } from './cancel.js';
import { CRITICAL_WINDOW_MIN, fetchLeg, type LegLive } from './live.js';

const MIN = 60_000;

/** Per-journey bookkeeping the poller keeps on the META item (not part of the shared Journey contract). */
export interface PollMeta {
  pollEveryMin?: number;
  lastAlertAt?: string;
}

export interface StoredReading {
  at: string;
  leg1: LegReading;
  leg2: LegReading;
}
export interface LegReading {
  trainNo: string;
  source: string;
  runStatus: LiveStatus['runStatus'] | 'unavailable';
  delayMinutes: number | null;
  lastReportedAt: string | null;
  lastReportedStation?: string;
  railradarReason?: string;
}

export interface PollStore {
  getJourney(id: string): Promise<{ journey: Journey; meta: PollMeta } | undefined>;
  recentLeg1Delays(id: string, n: number): Promise<DelayReading[]>;
  lastHysteresis(id: string): Promise<HysteresisState | undefined>;
  latestPlanB(id: string): Promise<PlanB | null>;
  profile(sub: string): Promise<{ emailAlerts: boolean; whatsappAlerts: boolean } | undefined>;
  save(
    id: string,
    r: {
      reading: StoredReading;
      snapshot: RiskSnapshot;
      hysteresis: HysteresisState;
      meta: PollMeta;
      nowIso: string;
      /** Replay only: reject the whole save if the journey was reset since this tick began. */
      epoch?: number;
    },
  ): Promise<void>;
  setStatus(id: string, status: 'completed', nowIso: string): Promise<void>;
  /** Replay journeys: the clock and how far (virtual ms) the runner has evaluated. */
  getReplay(
    id: string,
  ): Promise<{ state: ReplayState; processedMs: number | null; epoch: number } | undefined>;
  /** `epoch` fences out a tick that was running when the journey was reset (see resetReplay). */
  setReplayProcessed(id: string, virtualMs: number, epoch?: number): Promise<void>;
}

export interface PollDeps {
  store: PollStore;
  /** Default routing, used for schedules (cached 7 days). */
  schedules: TrainDataProvider;
  irctc: TrainDataProvider;
  railradar: TrainDataProvider;
  publish(e: AlertEvent): Promise<void>;
  /** Create or replace the journey's recurring schedule. startMs only on creation; endMs always (updates replace it). */
  upsertSchedule(
    journeyId: string,
    o: { rateMin: number; startMs?: number; endMs: number },
  ): Promise<void>;
  removeSchedule(journeyId: string): Promise<void>;
  now(): number;
  newId(): string;
  journeyUrl(id: string): string;
  log(e: Record<string, unknown>): void;
  /**
   * Build a fresh Plan B (the planb Lambda; it stores the result). Absent in tests that don't need one.
   * Throws or returns null on failure: the alert then falls back to the stored Plan B, or goes without one.
   */
  buildPlanB?(input: {
    journeyId: string;
    snapshot: RiskSnapshot;
    replay?: { recordedDate: string; virtualNowMs: number };
  }): Promise<PlanB | null>;
  /** True only for deps built by the replay runner: they poll replay journeys, live deps poll live ones. */
  replayMode?: boolean;
  /** Replay runner only: the journey's reset epoch when this tick started; saves are rejected if it has changed. */
  replayEpoch?: number;
}

export type PollOutcome =
  | { kind: 'skipped'; reason: 'not-found' | 'inactive' | 'replay' | 'before-window' }
  | { kind: 'completed' }
  | { kind: 'error'; message: string }
  | { kind: 'polled'; state: RiskState; alert: AlertKind | null; pollEveryMin: number };

const ACTIVE: RiskState[] = ['AT_RISK', 'LIKELY_MISSED'];

/** Pure: should this reading produce an alert, and which kind? */
export function alertKindFor(a: {
  previous: RiskState | null;
  assessment: Pick<RiskAssessment, 'state'>;
  lastAlertAt: number | null;
  now: number;
  hasPlanB: boolean;
}): AlertKind | null {
  const { previous, assessment, lastAlertAt, now, hasPlanB } = a;
  // Compare with the journey's recorded state (what people were last told), not only the engine's own flag.
  // A journey's first reading (previous === null) alerts only if it is not SAFE.
  if (previous !== assessment.state && !(previous === null && assessment.state === 'SAFE'))
    return 'STATE_CHANGE';
  if (
    assessment.state === 'LIKELY_MISSED' &&
    hasPlanB &&
    lastAlertAt !== null &&
    (now - lastAlertAt) / MIN >= HOURLY_REMINDER_MIN
  )
    return 'LIKELY_MISSED_REMINDER';
  return null;
}

export function recipientsFor(
  j: Journey,
  prefs: { emailAlerts: boolean; whatsappAlerts: boolean } | undefined,
): AlertRecipient[] {
  const out: AlertRecipient[] = [
    {
      role: 'traveller',
      name: j.traveller.name,
      userSub: j.traveller.userSub,
      email: j.traveller.email,
      phone: j.traveller.phone,
      // Preference only: the notifier re-checks the WhatsApp join and 24 h window.
      channels: {
        email: prefs?.emailAlerts ?? true,
        whatsapp: prefs?.whatsappAlerts ?? true,
      },
    },
  ];
  const f = j.familyContact;
  if (f) {
    out.push({
      role: 'family',
      name: f.name,
      email: f.email,
      phone: f.phone,
      channels: {
        email: Boolean(f.email) && f.optIn.email === 'verified',
        whatsapp: Boolean(f.phone) && f.optIn.whatsapp === 'verified',
      },
    });
  }
  return out;
}

/** A replay journey's legs ran on the recorded date, whatever dates the journey record carries. */
export function effective(j: Journey): Journey {
  const d = j.mode === 'replay' ? j.replay?.recordedDate : undefined;
  return d ? { ...j, leg1: { ...j.leg1, startDate: d }, leg2: { ...j.leg2, startDate: d } } : j;
}

const stopOf = (s: Schedule, code: string) => s.stops.find((x) => x.code === code);
const at = (hhmm: string | undefined, day: number | undefined, startDate: string) =>
  hhmm ? scheduleInstant(startDate, hhmm, day ?? 1) : null;

const RECENT_READINGS = 20; // raw rows to look back over; distinct observations are what count

/**
 * The trend term is a slope over the last 3 readings, so a reading must be one OBSERVATION of the train, timed when the
 * train reported (not when we polled). Polling the same stale report again must not add a point, or a single jump would
 * look like a steep climb. Same report time as the newest stored one replaces it (a revised value), a new one appends.
 */
export function withCurrentReading(
  stored: DelayReading[],
  cur: DelayReading | null,
): DelayReading[] {
  const distinct: DelayReading[] = [];
  for (const r of stored) {
    if (distinct.at(-1)?.at === r.at) distinct[distinct.length - 1] = r;
    else distinct.push(r);
  }
  const prior = distinct.slice(-2);
  if (!cur) return prior;
  return prior.at(-1)?.at === cur.at ? [...prior.slice(0, -1), cur] : [...prior, cur];
}

export async function pollJourney(deps: PollDeps, journeyId: string): Promise<PollOutcome> {
  const { store, log } = deps;
  const now = deps.now();
  const found = await store.getJourney(journeyId);
  if (!found) {
    await deps.removeSchedule(journeyId);
    return { kind: 'skipped', reason: 'not-found' };
  }
  const { journey: stored, meta } = found;
  const j = effective(stored);
  if (j.status !== 'active') {
    await deps.removeSchedule(journeyId);
    return { kind: 'skipped', reason: 'inactive' };
  }
  if ((j.mode === 'replay') !== Boolean(deps.replayMode))
    return { kind: 'skipped', reason: 'replay' };

  const t = await resolveTimes(deps, j);
  if ('error' in t) return { kind: 'error', message: t.error };
  const { s1, s2, scheduledArrival, scheduledDeparture, originDeparture } = t;

  if (now < originDeparture - POLL_LEAD_MIN * MIN)
    return { kind: 'skipped', reason: 'before-window' };
  const prevState = j.currentState ?? null;
  if (journeyFinished(now, scheduledDeparture, scheduledDeparture)) {
    await store.setStatus(j.id, 'completed', istIso(now));
    await deps.removeSchedule(j.id);
    return { kind: 'completed' };
  }

  const critical =
    prevState !== null &&
    ACTIVE.includes(prevState) &&
    (scheduledArrival - now) / MIN <= CRITICAL_WINDOW_MIN;
  const [raw1, raw2] = await Promise.all([
    fetchLeg(deps.irctc, deps.railradar, s1, j.leg1.trainNo, j.leg1.startDate, { now, critical }),
    fetchLeg(deps.irctc, deps.railradar, s2, j.leg2.trainNo, j.leg2.startDate, {
      now,
      critical: false,
    }),
  ]);
  // A report older than the leg's own origin departure belongs to the previous run of that train: this run has not started.
  const origin2 = stopOf(s2, s2.stops[0]?.code ?? '');
  const l1 = thisRunOnly(raw1, originDeparture);
  const l2 = thisRunOnly(raw2, at(origin2?.departure, origin2?.departureDay, j.leg2.startDate));
  for (const n of [...l1.notes, ...l2.notes]) log({ event: 'poll_note', journeyId: j.id, note: n });
  // F2.6: the cancelled-trains list. Replay has no recorded lists (nothing records them), so it relies on live-status
  // exceptions and never calls the live provider.
  const canc: CancellationCheck = deps.replayMode
    ? {}
    : await checkCancellations(deps.irctc, j, s1, s2, now, log);

  const nowIso = istIso(now);
  const d1 = l1.live?.delayMinutes ?? null;
  // A train that has not started has no report to go stale: the "yet to start" status is itself a fresh observation.
  const lastRep = (l: LegLive): number | null =>
    l.lastReportedAt ?? (l.live?.runStatus === 'not-started' ? now : null);
  // Only reports from THIS run feed the trend: a report older than the run's origin departure belongs to the previous
  // day's run of the same train (or is a "yet to start" placeholder) and says nothing about today's delay.
  const thisRun = (await store.recentLeg1Delays(j.id, RECENT_READINGS)).filter(
    (r) => r.at >= originDeparture,
  );
  const readings = withCurrentReading(
    thisRun,
    l1.live && (d1 !== null || l1.live.runStatus === 'not-started')
      ? { at: lastRep(l1) ?? now, delayMinutes: d1 ?? 0 }
      : null,
  );
  const leg2Departed = l2.live?.runStatus === 'running' || l2.live?.runStatus === 'completed';
  const assessment = assessRisk(
    {
      now,
      transferMin: j.minTransferMin,
      leg1: {
        trainNo: j.leg1.trainNo,
        scheduledArrival,
        readings,
        lastReportedAt: lastRep(l1),
        cancelled: l1.live?.runStatus === 'cancelled' || canc.leg1?.effect === 'cancelled',
        shortTerminated: shortTerminated(l1.live) || canc.leg1?.effect === 'short-terminated',
      },
      leg2: {
        trainNo: j.leg2.trainNo,
        scheduledDeparture,
        delayMinutes: l2.live?.delayMinutes ?? null,
        startsAtInterchange: s2.stops[0]?.code === j.interchange,
        hasDepartedSource: leg2Departed,
        expectedDepartureDelay: leg2Departed ? null : (l2.live?.delayMinutes ?? null),
        lastReportedAt: lastRep(l2),
        cancelled: l2.live?.runStatus === 'cancelled' || canc.leg2?.effect === 'cancelled',
        shortTerminated: shortTerminated(l2.live) || canc.leg2?.effect === 'short-terminated',
      },
    },
    await store.lastHysteresis(j.id),
  );

  const snapshot = toSnapshot(nowIso, assessment, j, l1, l2, scheduledArrival, scheduledDeparture);
  // 2.2: when our own limits held back a fresh reading, say so instead of failing. The engine already widens the
  // uncertainty for an old report; this tells people why.
  const limitedTrains = [
    ...(l1.limited ? [j.leg1.trainNo] : []),
    ...(l2.limited ? [j.leg2.trainNo] : []),
  ];
  if (limitedTrains.length)
    snapshot.reasons.push({
      code: 'DATA_LIMITED',
      text: `Live data for ${limitedTrains.join(' and ')} may be a few minutes old: we are pacing calls to our train-data provider.`,
    });
  // The list's wording replaces the engine's generic "is cancelled" reason for the same code.
  for (const lc of [canc.leg1, canc.leg2]) {
    if (!lc) continue;
    snapshot.reasons = [...snapshot.reasons.filter((r) => r.code !== lc.reason.code), lc.reason];
  }
  const lastAlertMs = meta.lastAlertAt ? Date.parse(meta.lastAlertAt) : null;
  let planB =
    assessment.state === 'LIKELY_MISSED' ||
    assessment.state === 'AT_RISK' ||
    assessment.state === 'CANCELLED'
      ? await store.latestPlanB(j.id)
      : null;
  // Once leg 2 is due to have left, the outcome is final: no alerts (the engine also freezes the state).
  const departed = now >= assessment.leg2ProjectedDeparture;
  const kind = departed
    ? null
    : alertKindFor({
        previous: prevState,
        assessment,
        lastAlertAt: lastAlertMs,
        now,
        hasPlanB: planB !== null,
      });
  // F2.1: a Plan B is built fresh whenever someone is about to be told the connection is lost.
  if (
    kind &&
    (assessment.state === 'LIKELY_MISSED' || assessment.state === 'CANCELLED') &&
    deps.buildPlanB
  ) {
    try {
      const fresh = await deps.buildPlanB({
        journeyId: j.id,
        snapshot,
        ...(j.mode === 'replay' &&
          j.replay && { replay: { recordedDate: j.replay.recordedDate, virtualNowMs: now } }),
      });
      if (fresh) planB = fresh;
    } catch (e) {
      log({ event: 'planb_failed', journeyId: j.id, message: (e as Error).message.slice(0, 200) });
    }
  }
  const pollEveryMin = cadenceMin(assessment.leg1ProjectedArrival - now);
  const lagRatio = pollLagRatio(now, j.currentStateAt, meta.pollEveryMin, originDeparture);
  const newMeta: PollMeta = { pollEveryMin, lastAlertAt: kind ? nowIso : meta.lastAlertAt };

  // Store first, publish second: a failed publish is retried by the next poll's alert rules only for reminders,
  // but the audit trail is never lost.
  await store.save(j.id, {
    reading: {
      at: nowIso,
      leg1: legReading(j.leg1.trainNo, l1),
      leg2: legReading(j.leg2.trainNo, l2),
    },
    snapshot,
    hysteresis: assessment.hysteresis,
    meta: newMeta,
    nowIso,
    epoch: deps.replayEpoch,
  });

  if (kind) {
    const prefs = await store.profile(j.traveller.userSub);
    await deps.publish({
      id: deps.newId(),
      kind,
      journeyId: j.id,
      createdAt: nowIso,
      mode: j.mode,
      ...(j.mode === 'replay' &&
        j.replay && {
          replay: {
            recordedDate: j.replay.recordedDate,
            virtualNow: nowIso,
            speed: j.replay.speed,
          },
        }),
      previousState: prevState,
      state: assessment.state,
      snapshot,
      planB: planB ?? undefined,
      chosen: j.chosenAlternative,
      recipients: recipientsFor(j, prefs),
      journeyUrl: deps.journeyUrl(j.id),
    });
  }
  if (pollEveryMin !== meta.pollEveryMin)
    await deps.upsertSchedule(j.id, {
      rateMin: pollEveryMin,
      endMs: scheduledDeparture + 3 * 60 * MIN,
    });
  log({
    event: 'polled',
    journeyId: j.id,
    state: assessment.state,
    raw: assessment.rawState,
    buffer: assessment.bufferMin,
    alert: kind,
    pollEveryMin,
    leg1Src: l1.live?.source ?? 'none',
    leg2Src: l2.live?.source ?? 'none',
    railradar: [l1.railradarReason, l2.railradarReason].filter(Boolean),
    ...(limitedTrains.length && { limited: limitedTrains }),
    ...(lagRatio !== null && !deps.replayMode && { lagRatio }),
  });
  return { kind: 'polled', state: assessment.state, alert: kind, pollEveryMin };
}

/**
 * 2.5 poller lag: time since this journey's previous saved reading divided by the cadence it was told to keep.
 * 1 = on time. Null when there is no previous in-window reading to compare with (the first tick of the window, or the
 * reading taken when the journey was created hours earlier).
 */
export function pollLagRatio(
  now: number,
  previousAt: string | undefined,
  cadenceMin: number | undefined,
  originDeparture: number,
): number | null {
  if (!previousAt || !cadenceMin) return null;
  const prev = Date.parse(previousAt);
  if (Number.isNaN(prev) || prev < originDeparture - POLL_LEAD_MIN * MIN) return null;
  return Math.round(((now - prev) / (cadenceMin * MIN)) * 100) / 100;
}

interface Times {
  s1: Schedule;
  s2: Schedule;
  scheduledArrival: number;
  scheduledDeparture: number;
  originDeparture: number;
}

async function resolveTimes(deps: PollDeps, j: Journey): Promise<Times | { error: string }> {
  let s1: Schedule, s2: Schedule;
  try {
    [s1, s2] = await Promise.all([
      deps.schedules.getSchedule(j.leg1.trainNo),
      deps.schedules.getSchedule(j.leg2.trainNo),
    ]);
  } catch (e) {
    return { error: `schedule unavailable: ${(e as Error).message}` };
  }
  const arr = stopOf(s1, j.interchange);
  const dep = stopOf(s2, j.interchange);
  const origin1 = s1.stops[0];
  if (!arr || !dep || !origin1) return { error: 'interchange missing from a schedule' };
  const scheduledArrival = at(arr.arrival, arr.arrivalDay, j.leg1.startDate);
  const scheduledDeparture = at(dep.departure, dep.departureDay, j.leg2.startDate);
  const originDeparture = at(origin1.departure, origin1.departureDay, j.leg1.startDate);
  if (scheduledArrival === null || scheduledDeparture === null || originDeparture === null)
    return { error: 'schedule lacks a time at the interchange' };
  return { s1, s2, scheduledArrival, scheduledDeparture, originDeparture };
}

/** Called once when a live journey is created: schedule polling for its window, then take a first reading. */
export async function startMonitoring(deps: PollDeps, journeyId: string): Promise<PollOutcome> {
  const found = await deps.store.getJourney(journeyId);
  if (!found || found.journey.status !== 'active' || found.journey.mode === 'replay')
    return {
      kind: 'skipped',
      reason: found ? (found.journey.mode === 'replay' ? 'replay' : 'inactive') : 'not-found',
    };
  const t = await resolveTimes(deps, found.journey);
  if ('error' in t) return { kind: 'error', message: t.error };
  const startMs = t.originDeparture - POLL_LEAD_MIN * MIN;
  await deps.upsertSchedule(journeyId, {
    rateMin: 30,
    startMs: startMs > deps.now() ? startMs : undefined,
    endMs: t.scheduledDeparture + 3 * 60 * MIN,
  });
  return pollJourney(deps, journeyId);
}

/** A leg whose last report predates its origin departure has not started this run: no delay, no staleness, no position. */
export function thisRunOnly(l: LegLive, originMs: number | null): LegLive {
  if (l.lastReportedAt === null || originMs === null || l.lastReportedAt >= originMs) return l;
  return {
    ...l,
    lastReportedAt: null,
    notes: [...l.notes, 'last report predates this run: treated as not started'],
    live: l.live && {
      ...l.live,
      runStatus: l.live.runStatus === 'cancelled' ? 'cancelled' : 'not-started',
      delayMinutes: l.live.runStatus === 'cancelled' ? null : 0,
      lastReportedAt: undefined,
      lastReportedStation: undefined,
    },
  };
}

/**
 * Best-effort: RailRadar's exception list can name a short termination; no recorded sample of the wording exists
 * yet, so this matches on the word "short". Logged in NOTES as unverified.
 */
export function shortTerminated(live: LiveStatus | null): boolean {
  return Boolean(live?.exceptions.some((e) => /short/i.test(e.type) || /short/i.test(e.message)));
}

function legReading(trainNo: string, l: LegLive): LegReading {
  return {
    trainNo,
    source: l.live?.source ?? 'none',
    runStatus: l.live?.runStatus ?? 'unavailable',
    delayMinutes: l.live?.delayMinutes ?? null,
    lastReportedAt: l.lastReportedAt === null ? null : istIso(l.lastReportedAt),
    lastReportedStation: l.live?.lastReportedStation?.code ?? l.live?.lastReportedStation?.name,
    railradarReason: l.railradarReason,
  };
}

function toSnapshot(
  nowIso: string,
  a: RiskAssessment,
  j: Journey,
  l1: LegLive,
  l2: LegLive,
  scheduledArrival: number,
  scheduledDeparture: number,
): RiskSnapshot {
  const src = (l: LegLive) => ({
    // With no live data at all the source is the primary we tried; the NO_LIVE_DATA reason carries the truth.
    source: l.live?.source ?? ('irctcdev' as const),
    observedAt: l.live?.observedAt ?? nowIso,
  });
  const station = (l: LegLive) =>
    l.live?.lastReportedStation?.code ?? l.live?.lastReportedStation?.name;
  return {
    at: nowIso,
    state: a.state,
    rawState: a.rawState,
    changed: a.changed,
    bufferMin: a.bufferMin,
    transferMin: j.minTransferMin,
    uncertaintyMin: a.uncertaintyMin,
    leg1: {
      ...src(l1),
      trainNo: j.leg1.trainNo,
      scheduled: istIso(scheduledArrival),
      projected: istIso(a.leg1ProjectedArrival),
      delayMin: a.inputs.leg1.currentDelayMin,
      lastReportedAt: l1.lastReportedAt === null ? undefined : istIso(l1.lastReportedAt),
      lastReportedStation: station(l1),
    },
    leg2: {
      ...src(l2),
      trainNo: j.leg2.trainNo,
      scheduled: istIso(scheduledDeparture),
      projected: istIso(a.leg2ProjectedDeparture),
      delayMin: a.inputs.leg2.delayMin,
      lastReportedAt: l2.lastReportedAt === null ? undefined : istIso(l2.lastReportedAt),
      lastReportedStation: station(l2),
    },
    reasons: a.reasons,
  };
}
