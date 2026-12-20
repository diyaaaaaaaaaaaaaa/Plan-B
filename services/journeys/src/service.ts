import {
  applyReplay,
  clockOf,
  initialReplayState,
  istDate,
  REPLAY_SPEEDS,
  type ReplayAction,
  type ReplayState,
  type ReplaySpeed,
  type SetReplayResponse,
  type ChooseAlternativeCommand,
  type ChooseAlternativeRequest,
  type ChooseAlternativeResponse,
  type ChooseAlternativeResult,
  type ChosenAlternative,
  type ErrorResponse,
  type FamilyContact,
  type GetJourneyResponse,
  type Journey,
  type JourneyStatus,
  type JourneySummary,
  type ListJourneysResponse,
  type NotifyRecord,
  type PlanB,
  type RiskSnapshot,
  type RouteResponse,
  type Schedule,
  type TrainDataProvider,
} from '@fogmode/core';
import { recordingWindow, type RecordingStore } from '@fogmode/providers';
import { arrivalAt, departureFrom, runsOn, segmentOf } from './schedule.js';
import { validateCreate } from './validate.js';

export interface Store {
  /** Replay journeys carry their clock state (written with the journey so the two never disagree). */
  putJourney(j: Journey, replayState?: ReplayState): Promise<void>;
  getReplayState(id: string): Promise<ReplayState | undefined>;
  /** Also keeps Journey.replay.speed in step. */
  setReplayState(id: string, s: ReplayState, nowIso: string): Promise<void>;
  /** Clears READING#/STATE#/PLANB# history and the poller's progress; status back to active. NOTIFY# is kept. */
  resetReplay(id: string, nowIso: string): Promise<void>;
  getJourney(id: string): Promise<Journey | undefined>;
  /** Newest first. */
  listByUser(sub: string): Promise<Journey[]>;
  setStatus(id: string, status: JourneyStatus, nowIso: string): Promise<void>;
  /** Stores (or replaces) the traveller's Plan B choice on the journey. */
  setChosen(id: string, chosen: ChosenAlternative, nowIso: string): Promise<void>;
  /** History and notifications newest first; planB is the latest snapshot. */
  detail(
    id: string,
  ): Promise<{ history: RiskSnapshot[]; planB: PlanB | null; notifications: NotifyRecord[] }>;
}

/** Starts/stops polling a live journey. The poller Lambda owns the EventBridge schedule. */
export interface Monitor {
  start(journeyId: string): Promise<void>;
  stop(journeyId: string): Promise<void>;
}

export interface Deps {
  store: Store;
  monitor: Monitor;
  recordings: RecordingStore;
  provider: TrainDataProvider;
  now(): number;
  newId(): string;
}

export interface Req {
  routeKey: string;
  pathId?: string;
  trainNo?: string;
  claims: Record<string, unknown> | undefined;
  body: string | undefined;
}
export interface Res {
  statusCode: number;
  body: string;
}

const json = (statusCode: number, data: unknown): Res => ({
  statusCode,
  body: JSON.stringify(data),
});
const err = (statusCode: number, message: string, code?: string): Res =>
  json(statusCode, { message, code } satisfies ErrorResponse);
const NOT_FOUND = () => err(404, 'Journey not found', 'NOT_FOUND');

/** Live journeys must be for a run that left its source within [yesterday, +60 days] (IST). */
const LIVE_WINDOW_DAYS = 60;

async function loadSchedule(provider: TrainDataProvider, trainNo: string): Promise<Schedule | Res> {
  try {
    return await provider.getSchedule(trainNo, { critical: true });
  } catch (e) {
    const causes = (e as { causes?: { status?: number }[] }).causes ?? [];
    if (causes.length > 0 && causes.some((c) => c.status === 404))
      return err(400, `Train ${trainNo} was not found`, 'UNKNOWN_TRAIN');
    return err(
      502,
      `We couldn't check train ${trainNo} right now. Please try again in a minute.`,
      'PROVIDER_UNAVAILABLE',
    );
  }
}

export async function createJourney(req: Req, d: Deps): Promise<Res> {
  const sub = req.claims?.sub;
  const email = req.claims?.email;
  const phone = req.claims?.phone_number;
  if (typeof sub !== 'string' || !sub) return err(401, 'Unauthorized');
  if (typeof email !== 'string' || typeof phone !== 'string' || !email || !phone) {
    return err(
      400,
      'Your profile needs an email and mobile number before creating a journey',
      'PROFILE_INCOMPLETE',
    );
  }

  let raw: unknown;
  try {
    raw = req.body ? JSON.parse(req.body) : undefined;
  } catch {
    return err(400, 'Body is not valid JSON');
  }
  const v = validateCreate(raw);
  if (!v.ok) return err(400, v.message, 'VALIDATION');
  const { leg1, leg2, minTransferMin, mode, replay } = v.value;

  const nowMs = d.now();
  if (mode === 'live') {
    const today = istDate(nowMs);
    const yesterday = istDate(nowMs - 86_400_000);
    const last = istDate(nowMs + LIVE_WINDOW_DAYS * 86_400_000);
    for (const l of [leg1, leg2]) {
      if (l.startDate < yesterday || l.startDate > last) {
        return err(
          400,
          `${l.trainNo}: startDate must be between ${yesterday} and ${last} for a live journey (today is ${today})`,
          'VALIDATION',
        );
      }
    }
  }

  const [s1, s2] = await Promise.all([
    loadSchedule(d.provider, leg1.trainNo),
    loadSchedule(d.provider, leg2.trainNo),
  ]);
  if ('statusCode' in s1) return s1;
  if ('statusCode' in s2) return s2;

  for (const [l, s] of [
    [leg1, s1],
    [leg2, s2],
  ] as const) {
    if (!runsOn(s, l.startDate))
      return err(
        400,
        `${l.trainNo} does not leave its source on ${l.startDate}`,
        'TRAIN_NOT_RUNNING',
      );
  }
  const seg1 = segmentOf(s1, leg1.from, leg1.to);
  if (!seg1.ok) return err(400, seg1.error, 'BAD_ROUTE');
  const seg2 = segmentOf(s2, leg2.from, leg2.to);
  if (!seg2.ok) return err(400, seg2.error, 'BAD_ROUTE');

  const arrival = arrivalAt(seg1.to, leg1.startDate);
  const departure = departureFrom(seg2.from, leg2.startDate);
  if (arrival === null || departure === null)
    return err(400, 'The timetable has no usable times at the interchange', 'BAD_ROUTE');
  if (departure < arrival) {
    return err(
      400,
      `${leg2.trainNo} leaves ${leg2.from} before ${leg1.trainNo} arrives (check the dates)`,
      'LEG2_BEFORE_LEG1',
    );
  }

  const names: Record<string, string> = {};
  for (const stop of [seg1.from, seg1.to, seg2.to]) names[stop.code] = stop.name;

  const nowIso = new Date(nowMs).toISOString();
  const familyContact: FamilyContact | undefined = v.value.familyContact && {
    ...v.value.familyContact,
    id: d.newId(),
    optIn: { whatsapp: 'not-requested', email: 'not-requested' },
  };
  const journey: Journey = {
    id: d.newId(),
    traveller: { userSub: sub, email, phone },
    ...(familyContact && { familyContact }),
    leg1,
    leg2,
    interchange: leg1.to,
    stationNames: names,
    minTransferMin,
    status: 'active',
    mode,
    ...(replay && { replay }),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  let replayState: ReplayState | undefined;
  if (mode === 'replay' && replay) {
    let win;
    try {
      win = await recordingWindow(d.recordings, [leg1.trainNo, leg2.trainNo], replay.recordedDate);
    } catch {
      return err(502, 'Could not read the recordings. Please try again.', 'RECORDINGS_UNAVAILABLE');
    }
    if (!win)
      return err(
        400,
        `No recordings of ${leg1.trainNo} on ${replay.recordedDate}, so there is nothing to replay`,
        'NO_RECORDINGS',
      );
    replayState = initialReplayState(replay.speed, win.startMs, win.endMs);
  }
  await d.store.putJourney(journey, replayState);
  // Replay journeys are driven by the replay clock (F1.7), not by the live poller.
  if (mode === 'live') {
    try {
      await d.monitor.start(journey.id);
    } catch {
      // A journey nobody is watching is worse than no journey: undo it and say so.
      await d.store.setStatus(journey.id, 'cancelled', nowIso);
      return err(
        502,
        'Could not start monitoring this journey. Please try again.',
        'MONITOR_FAILED',
      );
    }
  }
  return json(201, { journey });
}

export async function listJourneys(req: Req, d: Deps): Promise<Res> {
  const sub = req.claims?.sub;
  if (typeof sub !== 'string' || !sub) return err(401, 'Unauthorized');
  const journeys = await d.store.listByUser(sub);
  const summaries: JourneySummary[] = journeys.map((j) => ({
    id: j.id,
    leg1: j.leg1,
    leg2: j.leg2,
    interchange: j.interchange,
    mode: j.mode,
    status: j.status,
    currentState: j.currentState,
    currentStateAt: j.currentStateAt,
    familyContactName: j.familyContact?.name,
    createdAt: j.createdAt,
  }));
  return json(200, { journeys: summaries } satisfies ListJourneysResponse);
}

/** A journey that is not yours is reported as not found, so ids cannot be probed. */
async function owned(req: Req, d: Deps): Promise<Journey | Res> {
  const sub = req.claims?.sub;
  if (typeof sub !== 'string' || !sub) return err(401, 'Unauthorized');
  const j = req.pathId ? await d.store.getJourney(req.pathId) : undefined;
  return j && j.traveller.userSub === sub ? j : NOT_FOUND();
}

export async function getJourney(req: Req, d: Deps): Promise<Res> {
  const j = await owned(req, d);
  if ('statusCode' in j) return j;
  const detail = await d.store.detail(j.id);
  const { notifications } = detail;
  let { history, planB } = detail;
  const rs = j.mode === 'replay' && j.replay ? await d.store.getReplayState(j.id) : undefined;
  const replayClock = rs && j.replay ? clockOf(rs, d.now(), j.replay.recordedDate) : undefined;
  if (replayClock) {
    // Nothing from the replay's future: items are stamped in virtual time, and a stale one (e.g. written by a tick that
    // was still running when the replay was reset) must not show state or a Plan B from after the clock.
    const vNow = Date.parse(replayClock.virtualNow);
    history = history.filter((h) => Date.parse(h.at) <= vNow);
    if (planB && Date.parse(planB.generatedAt) > vNow) planB = null;
  }
  return json(200, {
    ...(replayClock && { replayClock }),
    journey: j,
    latest: history[0] ?? null,
    history,
    planB,
    notifications,
  } satisfies GetJourneyResponse);
}

/** Stops monitoring (status 'cancelled'). The record and its history stay. */
export async function deleteJourney(req: Req, d: Deps): Promise<Res> {
  const j = await owned(req, d);
  if ('statusCode' in j) return j;
  if (j.status === 'active') {
    await d.store.setStatus(j.id, 'cancelled', new Date(d.now()).toISOString());
    // Best effort: if this fails the next poll sees the cancelled status and removes the schedule itself.
    await d.monitor.stop(j.id).catch(() => undefined);
  }
  return { statusCode: 204, body: '' };
}

/** POST /journeys/{id}/replay: start, pause, reset and/or change speed of a replay journey's virtual clock. */
export async function setReplay(req: Req, d: Deps): Promise<Res> {
  const j = await owned(req, d);
  if ('statusCode' in j) return j;
  if (j.mode !== 'replay' || !j.replay)
    return err(400, 'Only replay journeys have a replay clock', 'NOT_REPLAY');
  let raw: { speed?: unknown; action?: unknown };
  try {
    raw = req.body ? JSON.parse(req.body) : {};
  } catch {
    return err(400, 'Body is not valid JSON');
  }
  const { speed, action } = raw ?? {};
  if (speed !== undefined && !REPLAY_SPEEDS.includes(speed as ReplaySpeed))
    return err(400, `speed must be one of ${REPLAY_SPEEDS.join(', ')}`, 'VALIDATION');
  if (action !== undefined && !['start', 'pause', 'reset'].includes(action as string))
    return err(400, 'action must be start, pause or reset', 'VALIDATION');
  if (speed === undefined && action === undefined)
    return err(400, 'Send an action (start, pause, reset) and/or a speed', 'VALIDATION');

  const state = await d.store.getReplayState(j.id);
  if (!state) return err(409, 'This replay journey has no clock yet', 'REPLAY_NOT_READY');
  const now = d.now();
  const nowIso = new Date(now).toISOString();
  const next = applyReplay(state, now, {
    action: action as ReplayAction | undefined,
    speed: speed as ReplaySpeed | undefined,
  });
  if (action === 'reset') await d.store.resetReplay(j.id, nowIso);
  await d.store.setReplayState(j.id, next, nowIso);
  try {
    if (action === 'start') await d.monitor.start(j.id);
    else if (action === 'pause' || action === 'reset') await d.monitor.stop(j.id);
  } catch {
    return err(502, 'Could not update the replay runner. Please try again.', 'MONITOR_FAILED');
  }
  return json(200, {
    replayClock: clockOf(next, now, j.replay.recordedDate),
  } satisfies SetReplayResponse);
}

/**
 * GET /journeys/{id}/planb/{trainNo}/route: the line and stops to draw for one Plan B option. Only trains in this
 * journey's latest Plan B are served (the route data costs a RailRadar call the first time, then it is cached).
 */
export async function getRoute(req: Req, d: Deps): Promise<Res> {
  const j = await owned(req, d);
  if ('statusCode' in j) return j;
  const trainNo = req.trainNo ?? '';
  const { planB } = await d.store.detail(j.id);
  const option = planB?.options.find((o) => o.trainNo === trainNo);
  if (!option) return err(404, `${trainNo} is not in this journey's Plan B`, 'NOT_IN_PLAN_B');
  let feature;
  try {
    feature = await d.provider.getRouteGeometry(trainNo);
  } catch {
    return err(502, 'The route could not be loaded. Please try again.', 'ROUTE_UNAVAILABLE');
  }
  if (!feature) return json(200, { trainNo, geometry: null, stops: [] } satisfies RouteResponse);
  // Only the part the traveller rides: the Plan B option's boarding-to-destination stops, in order.
  const all = (feature.properties?.stops ?? []) as RouteResponse['stops'];
  const byCode = new Map(all.map((s) => [s.code, s]));
  const stops = option.stops.flatMap((s) => {
    const p = byCode.get(s.code);
    return p ? [{ code: s.code, name: s.name || p.name, lat: p.lat, lng: p.lng }] : [];
  });
  const { stops: _all, ...properties } = feature.properties ?? {};
  void _all;
  return json(200, {
    trainNo,
    geometry: { ...feature, properties },
    stops,
  } satisfies RouteResponse);
}

/** The journey's latest Plan B and the time to stamp a choice with (a replay's own virtual clock, never the wall clock). */
async function planBAndNow(j: Journey, d: Deps): Promise<{ planB: PlanB | null; nowIso: string }> {
  const { planB } = await d.store.detail(j.id);
  const rs = j.mode === 'replay' && j.replay ? await d.store.getReplayState(j.id) : undefined;
  if (rs && j.replay) {
    const vNow = clockOf(rs, d.now(), j.replay.recordedDate).virtualNow;
    return {
      planB: planB && Date.parse(planB.generatedAt) <= Date.parse(vNow) ? planB : null,
      nowIso: vNow,
    };
  }
  return { planB, nowIso: new Date(d.now()).toISOString() };
}

/**
 * A7: the traveller picked Plan B option 1/2/3 (web button or a WhatsApp reply). Without a journeyId the user's newest
 * active journey that currently has a Plan B is meant (WhatsApp replies don't name one). Re-choosing replaces the
 * earlier choice. Booking stays with the traveller on IRCTC.
 */
export async function chooseAlternative(
  cmd: ChooseAlternativeCommand,
  d: Deps,
): Promise<ChooseAlternativeResult> {
  if (!Number.isInteger(cmd.option) || cmd.option < 1 || cmd.option > 10)
    return { ok: false, reason: 'invalid_option' };
  let journey: Journey | undefined;
  let plan: { planB: PlanB | null; nowIso: string } | undefined;
  if (cmd.journeyId) {
    const j = await d.store.getJourney(cmd.journeyId);
    if (j && j.traveller.userSub === cmd.userSub && j.status === 'active') {
      journey = j;
      plan = await planBAndNow(j, d);
    }
  } else {
    for (const j of await d.store.listByUser(cmd.userSub)) {
      if (j.status !== 'active') continue;
      const p = await planBAndNow(j, d);
      if (p.planB?.options.length) {
        journey = j;
        plan = p;
        break;
      }
    }
  }
  if (!journey || !plan) return { ok: false, reason: 'journey_not_found' };
  if (!plan.planB?.options.length) return { ok: false, journeyId: journey.id, reason: 'no_plan_b' };
  const picked = plan.planB.options.find((o) => o.rank === cmd.option);
  if (!picked) return { ok: false, journeyId: journey.id, reason: 'invalid_option' };
  const chosen: ChosenAlternative = {
    option: cmd.option,
    trainNo: picked.trainNo,
    chosenAt: plan.nowIso,
    via: cmd.via,
  };
  await d.store.setChosen(journey.id, chosen, plan.nowIso);
  return { ok: true, journeyId: journey.id, chosen };
}

/** POST /journeys/{id}/choose */
export async function choose(req: Req, d: Deps): Promise<Res> {
  const j = await owned(req, d);
  if ('statusCode' in j) return j;
  let body: Partial<ChooseAlternativeRequest>;
  try {
    body = JSON.parse(req.body ?? '{}') as Partial<ChooseAlternativeRequest>;
  } catch {
    return err(400, 'Body must be JSON', 'INVALID_JSON');
  }
  const option = body.option;
  if (typeof option !== 'number' || !Number.isInteger(option) || option < 1 || option > 10)
    return err(400, 'option must be a whole number from 1 to 10', 'INVALID_OPTION');
  const r = await chooseAlternative(
    { journeyId: j.id, userSub: String(req.claims?.sub), option, via: 'web' },
    d,
  );
  if (r.ok && r.chosen) return json(200, { chosen: r.chosen } satisfies ChooseAlternativeResponse);
  if (r.reason === 'no_plan_b')
    return err(409, 'There is no Plan B to choose from yet', 'NO_PLAN_B');
  if (r.reason === 'invalid_option')
    return err(400, `There is no option ${option} in the current Plan B`, 'INVALID_OPTION');
  return NOT_FOUND();
}

export async function route(req: Req, d: Deps): Promise<Res> {
  switch (req.routeKey) {
    case 'POST /journeys':
      return createJourney(req, d);
    case 'GET /journeys':
      return listJourneys(req, d);
    case 'GET /journeys/{id}':
      return getJourney(req, d);
    case 'DELETE /journeys/{id}':
      return deleteJourney(req, d);
    case 'POST /journeys/{id}/replay':
      return setReplay(req, d);
    case 'GET /journeys/{id}/planb/{trainNo}/route':
      return getRoute(req, d);
    case 'POST /journeys/{id}/choose':
      return choose(req, d);
    default:
      return err(404, 'Not found');
  }
}
