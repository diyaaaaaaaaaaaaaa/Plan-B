import { readFileSync } from 'node:fs';
import {
  IrctcDevProvider,
  QuotaExceededError,
  RailRadarProvider,
  RateLimitedError,
} from '@fogmode/providers';
import type {
  AlertEvent,
  CancellationInfo,
  HysteresisState,
  Journey,
  LiveStatus,
  PlanB,
  RiskSnapshot,
  Schedule,
  TrainDataProvider,
} from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import {
  alertKindFor,
  pollJourney,
  recipientsFor,
  shortTerminated,
  startMonitoring,
  thisRunOnly,
  withCurrentReading,
  pollLagRatio,
  type PollDeps,
  type PollMeta,
  type PollStore,
  type StoredReading,
} from './poll.js';

const fx = (p: string, n: string) =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/${p}/${n}.json`, import.meta.url), 'utf8'))
    .body;
const fetchOf = (body: unknown) =>
  (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
const s12006 = await new RailRadarProvider({
  apiKey: 'k',
  fetch: fetchOf(fx('railradar', 'train_12006')),
}).getSchedule('12006');
const s15128 = await new IrctcDevProvider({
  apiKey: 'k',
  fetch: fetchOf(fx('irctcdev', 'train_15128')),
}).getSchedule('15128');
const SCHEDULES: Record<string, Schedule> = { '12006': s12006, '15128': s15128 };

const T = (hhmm: string) => Date.parse(`2026-12-19T${hhmm}:00+05:30`);
const iso = (hhmm: string) => `2026-12-19T${hhmm}:00+05:30`;

const JOURNEY: Journey = {
  id: 'j1',
  traveller: { userSub: 'u1', name: 'Prachi', email: 'p@example.com', phone: '+919876543210' },
  familyContact: {
    id: 'f1',
    name: 'Papa',
    phone: '+919811111111',
    email: 'papa@example.com',
    optIn: { whatsapp: 'verified', email: 'pending' },
  },
  leg1: { trainNo: '12006', from: 'CDG', to: 'NDLS', startDate: '2026-12-19' },
  leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO', startDate: '2026-12-19' },
  interchange: 'NDLS',
  stationNames: {},
  minTransferMin: 30,
  status: 'active',
  mode: 'live',
  createdAt: iso('05:00'),
  updatedAt: iso('05:00'),
};

function live(
  trainNo: string,
  o: Partial<LiveStatus> & { source?: LiveStatus['source'] },
): LiveStatus {
  return {
    source: 'irctcdev',
    observedAt: iso('09:00'),
    trainNo,
    startDate: '2026-12-19',
    runStatus: 'running',
    delayMinutes: 0,
    stops: [],
    exceptions: [],
    ...o,
  };
}

function setup(opts: {
  journey?: Journey;
  meta?: PollMeta;
  irctc?: Record<string, LiveStatus | Error>;
  rr?: Record<string, LiveStatus | Error>;
  planB?: PlanB | null;
  buildPlanB?: PollDeps['buildPlanB'];
  hyst?: HysteresisState;
  /** cancelled-trains list served by irctc.dev (an Error = the lookup fails) */
  cancelled?: CancellationInfo[] | Error;
  prior?: { at: number; delayMinutes: number }[];
  now: string;
}) {
  const state = { journey: { ...(opts.journey ?? JOURNEY) }, meta: { ...(opts.meta ?? {}) } };
  const saved: { snapshot: RiskSnapshot; reading: StoredReading }[] = [];
  const readings: { at: number; delayMinutes: number }[] = [...(opts.prior ?? [])];
  let hyst: HysteresisState | undefined = opts.hyst;
  const published: AlertEvent[] = [];
  const schedule: { id: string; rateMin: number; startMs?: number; endMs: number }[] = [];
  const removed: string[] = [];
  const calls = { irctc: [] as string[], rr: [] as string[], cancel: [] as string[] };
  let nowMs = T(opts.now);
  let id = 0;
  const provider = (
    m: Record<string, LiveStatus | Error> | undefined,
    log: string[],
    name: string,
  ) =>
    ({
      name,
      getLiveStatus: async (n: string) => {
        log.push(n);
        const r = m?.[n];
        if (!r) throw new Error(`${name}: no data`);
        if (r instanceof Error) throw r;
        return r;
      },
    }) as unknown as TrainDataProvider;
  const store: PollStore = {
    getJourney: async (jid) =>
      jid === state.journey.id ? { journey: state.journey, meta: state.meta } : undefined,
    recentLeg1Delays: async (_id, n) => readings.slice(-n),
    lastHysteresis: async () => hyst,
    latestPlanB: async () => opts.planB ?? null,
    profile: async () => ({ emailAlerts: true, whatsappAlerts: true }),
    save: async (_id, r) => {
      saved.push({ snapshot: r.snapshot, reading: r.reading });
      if (r.reading.leg1.delayMinutes !== null)
        readings.push({
          at: Date.parse(r.reading.leg1.lastReportedAt ?? r.reading.at),
          delayMinutes: r.reading.leg1.delayMinutes,
        });
      hyst = r.hysteresis;
      state.meta = { ...state.meta, ...r.meta };
      state.journey = {
        ...state.journey,
        currentState: r.snapshot.state,
        currentStateAt: r.snapshot.at,
      };
    },
    setStatus: async (_id, status) => void (state.journey = { ...state.journey, status }),
  };
  const deps: PollDeps = {
    store,
    schedules: {
      name: 'sched',
      getSchedule: async (n: string) => SCHEDULES[n]!,
    } as unknown as TrainDataProvider,
    irctc: {
      ...provider(opts.irctc, calls.irctc, 'irctc'),
      getCancellations: async (d: string) => {
        calls.cancel.push(d);
        if (opts.cancelled instanceof Error) throw opts.cancelled;
        return (opts.cancelled ?? []).filter((c) => c.startDate === d);
      },
    } as unknown as TrainDataProvider,
    railradar: provider(opts.rr, calls.rr, 'rr'),
    publish: async (e) => void published.push(e),
    upsertSchedule: async (jid, o) => void schedule.push({ id: jid, ...o }),
    removeSchedule: async (jid) => void removed.push(jid),
    now: () => nowMs,
    newId: () => `e${++id}`,
    journeyUrl: (jid) => `https://app.test/journeys/${jid}`,
    log: () => {},
    ...(opts.buildPlanB && { buildPlanB: opts.buildPlanB }),
  };
  return {
    deps,
    saved,
    published,
    schedule,
    removed,
    calls,
    state,
    at: (hhmm: string) => void (nowMs = T(hhmm)),
    setLive: (irctc: Record<string, LiveStatus | Error>) => void (opts.irctc = irctc),
  };
}

const CANC = (o: Partial<CancellationInfo>): CancellationInfo => ({
  source: 'irctcdev',
  observedAt: '2026-12-19T02:30:00Z',
  trainNo: '15128',
  trainName: 'X',
  startDate: '2026-12-19',
  type: 'fully_cancelled',
  ...o,
});

describe('F2.6 cancelled-trains list', () => {
  const fine = {
    '12006': live('12006', { delayMinutes: 0, lastReportedAt: iso('07:58') }),
    '15128': live('15128', { delayMinutes: 0 }),
  };
  it('a leg on the list is CANCELLED immediately with the list as the reason, and a Plan B is built', async () => {
    const built: unknown[] = [];
    const t = setup({
      now: '08:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      irctc: fine,
      cancelled: [CANC({})],
      buildPlanB: async (i) => (built.push(i), null),
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out).toMatchObject({ state: 'CANCELLED', alert: 'STATE_CHANGE' });
    expect(built).toHaveLength(1);
    const reason = t.saved[0]!.snapshot.reasons.find((r) => r.code === 'LEG2_CANCELLED')!;
    expect(reason.text).toContain("15128 appears on today's cancelled-trains list");
    expect(reason.text).toContain('irctc.dev');
  });
  it('a partial cancellation covering the interchange counts as short-terminated; one beyond it does not', async () => {
    const run = async (from: string, to: string) => {
      const t = setup({
        now: '08:00',
        journey: { ...JOURNEY, currentState: 'SAFE' },
        irctc: fine,
        cancelled: [
          CANC({
            trainNo: '15128',
            type: 'partially_cancelled',
            cancelledFrom: from,
            cancelledTo: to,
          }),
        ],
      });
      return pollJourney(t.deps, 'j1');
    };
    expect(await run('NDLS', 'LKO')).toMatchObject({ state: 'CANCELLED' });
    expect(await run('XXXX', 'YYYY')).not.toMatchObject({ state: 'CANCELLED' }); // unknown stations: never guessed
  });
  it('another train on the list, or a failed lookup, changes nothing', async () => {
    const other = setup({
      now: '08:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      irctc: fine,
      cancelled: [CANC({ trainNo: '99999' })],
    });
    expect(await pollJourney(other.deps, 'j1')).not.toMatchObject({ state: 'CANCELLED' });
    const failed = setup({
      now: '08:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      irctc: fine,
      cancelled: new Error('boom'),
    });
    expect(await pollJourney(failed.deps, 'j1')).not.toMatchObject({ state: 'CANCELLED' });
  });
  it('asks the list once per leg date per poll (the provider caches it for an hour)', async () => {
    const t = setup({ now: '08:00', journey: { ...JOURNEY, currentState: 'SAFE' }, irctc: fine });
    await pollJourney(t.deps, 'j1');
    expect(t.calls.cancel).toEqual(['2026-12-19', '2026-12-19']);
  });
  it('replay never calls the list', async () => {
    const t = setup({
      now: '08:00',
      journey: {
        ...JOURNEY,
        mode: 'replay',
        replay: { recordedDate: '2026-12-19', speed: 60 },
        currentState: 'SAFE',
      },
      irctc: fine,
      cancelled: [CANC({})],
    });
    await pollJourney({ ...t.deps, replayMode: true }, 'j1');
    expect(t.calls.cancel).toEqual([]);
    expect(t.saved[0]!.snapshot.state).not.toBe('CANCELLED');
  });
});

describe('previous-run reports and the final outcome', () => {
  const leg = (lastReportedAt: number | null, o: Partial<LiveStatus> = {}) => ({
    live: live('12006', {
      delayMinutes: 25,
      lastReportedAt: 'x',
      lastReportedStation: { name: 'KLK' },
      ...o,
    }),
    notes: [] as string[],
    lastReportedAt,
  });
  it('a report from before the leg departed its origin means "not started": no delay, no position, no report time', () => {
    const l = thisRunOnly(leg(T('06:17') - 24 * 3_600_000), T('06:15'));
    expect(l.lastReportedAt).toBeNull();
    expect(l.live).toMatchObject({ runStatus: 'not-started', delayMinutes: 0 });
    expect(l.live?.lastReportedStation).toBeUndefined();
  });
  it('a report from this run, or none at all, is left alone', () => {
    const fresh = leg(T('06:40'));
    expect(thisRunOnly(fresh, T('06:15'))).toBe(fresh);
    const none = leg(null);
    expect(thisRunOnly(none, T('06:15'))).toBe(none);
  });
  it('after leg 2 is due to have left, no alert is sent, not even the hourly reminder', async () => {
    const t = setup({
      now: '11:40',
      journey: { ...JOURNEY, currentState: 'LIKELY_MISSED' },
      meta: { lastAlertAt: iso('09:00') },
      hyst: { state: 'LIKELY_MISSED' },
      planB: {
        generatedAt: iso('09:00'),
        trigger: { state: 'LIKELY_MISSED', at: iso('09:00') },
        options: [],
      },
      irctc: {
        '12006': live('12006', { delayMinutes: 60, lastReportedAt: iso('11:38') }),
        '15128': live('15128', { delayMinutes: 0, lastReportedAt: iso('11:38') }),
      },
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out).toMatchObject({ state: 'LIKELY_MISSED', alert: null });
    expect(t.published).toHaveLength(0);
  });
});

describe('pollJourney: normal path', () => {
  it('SAFE morning: irctc.dev only, no alert, schedule set to the 15-minute cadence', async () => {
    const t = setup({
      now: '08:00',
      irctc: {
        '12006': live('12006', { delayMinutes: 0, lastReportedAt: iso('07:58') }),
        '15128': live('15128', { runStatus: 'not-started', delayMinutes: null }),
      },
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out).toMatchObject({ kind: 'polled', state: 'SAFE', alert: null, pollEveryMin: 15 });
    expect(t.calls.rr).toEqual([]);
    expect(t.published).toEqual([]);
    expect(t.saved).toHaveLength(1);
    expect(t.saved[0]!.snapshot.leg1.source).toBe('irctcdev');
    expect(t.schedule).toEqual([{ id: 'j1', rateMin: 15, endMs: T('14:35') }]);
    expect(t.state.journey.currentState).toBe('SAFE');
  });

  it('SAFE -> AT_RISK needs two consecutive readings, then alerts both the traveller and the family contact', async () => {
    const late = (rep: string) => ({
      '12006': live('12006', { delayMinutes: 40, lastReportedAt: iso(rep) }),
      '15128': live('15128', { runStatus: 'not-started', delayMinutes: null }),
    });
    const t = setup({
      now: '09:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      hyst: { state: 'SAFE' },
      prior: [
        { at: T('08:50'), delayMinutes: 40 },
        { at: T('08:55'), delayMinutes: 40 },
      ],
      irctc: late('08:59'),
    });
    const first = await pollJourney(t.deps, 'j1');
    expect(first).toMatchObject({ kind: 'polled', state: 'SAFE', alert: null }); // held pending confirmation
    t.setLive(late('09:04'));
    t.at('09:05');
    const second = await pollJourney(t.deps, 'j1');
    expect(second).toMatchObject({ kind: 'polled', state: 'AT_RISK', alert: 'STATE_CHANGE' });
    const e = t.published[0]!;
    expect(e).toMatchObject({
      journeyId: 'j1',
      previousState: 'SAFE',
      state: 'AT_RISK',
      mode: 'live',
    });
    expect(e.recipients.map((r) => r.role)).toEqual(['traveller', 'family']);
    // family: WhatsApp verified, email still pending -> only WhatsApp on.
    expect(e.recipients[1]!.channels).toEqual({ email: false, whatsapp: true });
    expect(e.recipients[0]!.channels).toEqual({ email: true, whatsapp: true });
    expect(e.journeyUrl).toBe('https://app.test/journeys/j1');
    expect(t.state.meta.lastAlertAt).toBe(e.createdAt);
  });

  it('cancelled leg 2 escalates to CANCELLED immediately and alerts', async () => {
    const t = setup({
      now: '08:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      irctc: {
        '12006': live('12006', { delayMinutes: 0, lastReportedAt: iso('07:58') }),
        '15128': live('15128', { runStatus: 'cancelled', delayMinutes: null }),
      },
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out).toMatchObject({ state: 'CANCELLED', alert: 'STATE_CHANGE' });
  });

  it('a first reading that is not SAFE alerts (nothing to compare with)', async () => {
    const t = setup({
      now: '09:30',
      irctc: {
        '12006': live('12006', { delayMinutes: 120, lastReportedAt: iso('09:29') }),
        '15128': live('15128', { runStatus: 'not-started', delayMinutes: null }),
      },
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out).toMatchObject({ state: 'LIKELY_MISSED', alert: 'STATE_CHANGE' });
    expect(t.published[0]!.previousState).toBeNull();
  });
});

describe('pollJourney: trend uses this run only', () => {
  it("ignores readings reported before the run's origin departure (the previous day's run)", async () => {
    // Old-run reports at 05:00 and 05:30 (before 12006 leaves at 06:15) would make a steep slope with today's 40.
    const t = setup({
      now: '09:05',
      prior: [
        { at: T('05:00'), delayMinutes: 0 },
        { at: T('05:30'), delayMinutes: 20 },
      ],
      irctc: {
        '12006': live('12006', { delayMinutes: 40, lastReportedAt: iso('09:04') }),
        '15128': live('15128', { runStatus: 'not-started', delayMinutes: null }),
      },
    });
    await pollJourney(t.deps, 'j1');
    const s = t.saved[0]!.snapshot;
    expect(s.reasons.map((r) => r.code)).not.toContain('LEG1_TREND_WORSENING');
    expect(Date.parse(s.leg1.projected)).toBe(T('10:55')); // scheduled 10:15 + 40, no trend
  });
});

describe('pollJourney: Plan B on alert (F2.1)', () => {
  const FRESH = {
    generatedAt: 'fresh',
    trigger: { state: 'CANCELLED', at: 'x' },
    options: [],
  } as unknown as PlanB;
  const OLD = {
    generatedAt: 'old',
    trigger: { state: 'LIKELY_MISSED', at: 'x' },
    options: [],
  } as unknown as PlanB;
  const cancelled = {
    '12006': live('12006', { delayMinutes: 0, lastReportedAt: iso('07:58') }),
    '15128': live('15128', { runStatus: 'cancelled', delayMinutes: null }),
  };
  const base = {
    now: '08:00',
    journey: { ...JOURNEY, currentState: 'SAFE' as const },
    irctc: cancelled,
  };

  it('builds a fresh Plan B for a CANCELLED alert and attaches it', async () => {
    const calls: unknown[] = [];
    const t = setup({ ...base, planB: OLD, buildPlanB: async (i) => (calls.push(i), FRESH) });
    await pollJourney(t.deps, 'j1');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ journeyId: 'j1' });
    expect(calls[0]).not.toHaveProperty('replay');
    expect(t.published[0]!.planB).toBe(FRESH);
  });

  it('falls back to the stored Plan B when the build fails, and still alerts', async () => {
    const t = setup({
      ...base,
      planB: OLD,
      buildPlanB: async () => Promise.reject(new Error('boom')),
    });
    await pollJourney(t.deps, 'j1');
    expect(t.published).toHaveLength(1);
    expect(t.published[0]!.planB).toBe(OLD);
  });

  it('alerts without a Plan B when the build fails and none is stored', async () => {
    const t = setup({ ...base, buildPlanB: async () => null });
    await pollJourney(t.deps, 'j1');
    expect(t.published[0]!.planB).toBeUndefined();
  });

  it('does not build when there is no alert', async () => {
    let n = 0;
    const t = setup({
      now: '08:00',
      irctc: {
        '12006': live('12006', { delayMinutes: 0, lastReportedAt: iso('07:58') }),
        '15128': live('15128', { runStatus: 'not-started', delayMinutes: null }),
      },
      buildPlanB: async () => (n++, FRESH),
    });
    await pollJourney(t.deps, 'j1');
    expect(n).toBe(0);
  });

  it('does not build for AT_RISK (no Plan B until the connection is lost)', async () => {
    let n = 0;
    const late = {
      '12006': live('12006', { delayMinutes: 40, lastReportedAt: iso('09:04') }),
      '15128': live('15128', { runStatus: 'not-started', delayMinutes: null }),
    };
    const t = setup({
      now: '09:05',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      hyst: { state: 'SAFE', pending: { state: 'AT_RISK', count: 1 } } as HysteresisState,
      prior: [
        { at: T('08:50'), delayMinutes: 40 },
        { at: T('08:55'), delayMinutes: 40 },
      ],
      irctc: late,
      buildPlanB: async () => (n++, FRESH),
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out).toMatchObject({ state: 'AT_RISK', alert: 'STATE_CHANGE' });
    expect(n).toBe(0);
  });

  it('passes the recorded day and virtual now for replay journeys', async () => {
    const calls: { replay?: { recordedDate: string; virtualNowMs: number } }[] = [];
    const t = setup({
      ...base,
      journey: {
        ...JOURNEY,
        mode: 'replay',
        currentState: 'SAFE',
        replay: { recordedDate: '2026-12-19', speed: 1 },
      } as Journey,
      buildPlanB: async (i) => (calls.push(i), FRESH),
    });
    t.deps.replayMode = true;
    await pollJourney(t.deps, 'j1');
    expect(calls[0]!.replay).toEqual({ recordedDate: '2026-12-19', virtualNowMs: T('08:00') });
  });
});

describe('pollJourney: RailRadar budget rules', () => {
  const running = (rep: string) => live('12006', { delayMinutes: 5, lastReportedAt: iso(rep) });
  const l2 = live('15128', { runStatus: 'not-started', delayMinutes: null });

  it('falls back to RailRadar (critical) when irctc.dev fails', async () => {
    const t = setup({
      now: '08:00',
      irctc: { '12006': new Error('500'), '15128': l2 },
      rr: {
        '12006': live('12006', {
          source: 'railradar',
          delayMinutes: 5,
          lastReportedAt: iso('07:58'),
        }),
      },
    });
    await pollJourney(t.deps, 'j1');
    expect(t.calls.rr).toEqual(['12006']);
    expect(t.saved[0]!.reading.leg1.railradarReason).toBe('irctcdev-failed');
  });

  it('falls back to RailRadar when irctc.dev data is older than 30 minutes', async () => {
    const t = setup({
      now: '08:00',
      irctc: { '12006': running('07:20'), '15128': l2 },
      rr: {
        '12006': live('12006', {
          source: 'railradar',
          delayMinutes: 6,
          lastReportedAt: iso('07:59'),
        }),
      },
    });
    await pollJourney(t.deps, 'j1');
    expect(t.saved[0]!.reading.leg1.railradarReason).toBe('irctcdev-stale');
    expect(t.saved[0]!.snapshot.leg1.source).toBe('railradar');
  });

  it('does NOT use RailRadar for fresh irctc.dev data outside the critical window', async () => {
    const t = setup({ now: '08:00', irctc: { '12006': running('07:58'), '15128': l2 } });
    await pollJourney(t.deps, 'j1');
    expect(t.calls.rr).toEqual([]);
  });

  it('uses RailRadar for leg 1 when AT_RISK and within 90 min of the interchange, even if irctc.dev is fresh', async () => {
    const t = setup({
      now: '09:00',
      journey: { ...JOURNEY, currentState: 'AT_RISK' },
      irctc: { '12006': running('08:58'), '15128': l2 },
      rr: {
        '12006': live('12006', {
          source: 'railradar',
          delayMinutes: 7,
          lastReportedAt: iso('08:59'),
        }),
      },
    });
    await pollJourney(t.deps, 'j1');
    expect(t.calls.rr).toEqual(['12006']); // leg 2 never uses the critical call
    expect(t.saved[0]!.reading.leg1.railradarReason).toBe('critical-window');
  });

  it('not-started trains are never "stale"', async () => {
    const t = setup({
      now: '06:00',
      irctc: {
        '12006': live('12006', { runStatus: 'not-started', delayMinutes: null }),
        '15128': l2,
      },
    });
    await pollJourney(t.deps, 'j1');
    expect(t.calls.rr).toEqual([]);
  });

  it('keeps irctc.dev data when the RailRadar call itself fails (quota or error)', async () => {
    const t = setup({
      now: '08:00',
      irctc: { '12006': running('07:20'), '15128': l2 },
      rr: { '12006': new Error('quota') },
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out.kind).toBe('polled');
    expect(t.saved[0]!.snapshot.leg1.source).toBe('irctcdev');
    expect(t.saved[0]!.reading.leg1.railradarReason).toBeUndefined();
  });

  it('with no live data at all it still produces a (cautious) reading with the NO_LIVE_DATA reason', async () => {
    const t = setup({ now: '08:00', irctc: {}, rr: {} });
    const out = await pollJourney(t.deps, 'j1');
    expect(out.kind).toBe('polled');
    expect(t.saved[0]!.snapshot.reasons.map((r) => r.code)).toContain('LEG1_NO_LIVE_DATA');
  });
});

describe('pollJourney: lifecycle', () => {
  it('skips replay journeys (A3 drives them) and removes the schedule of unknown or inactive ones', async () => {
    const r = setup({
      now: '08:00',
      journey: { ...JOURNEY, mode: 'replay', replay: { recordedDate: '2026-12-19', speed: 10 } },
    });
    expect(await pollJourney(r.deps, 'j1')).toEqual({ kind: 'skipped', reason: 'replay' });
    expect(await pollJourney(r.deps, 'nope')).toEqual({ kind: 'skipped', reason: 'not-found' });
    expect(r.removed).toEqual(['nope']);
    const c = setup({ now: '08:00', journey: { ...JOURNEY, status: 'cancelled' } });
    expect(await pollJourney(c.deps, 'j1')).toEqual({ kind: 'skipped', reason: 'inactive' });
    expect(c.removed).toEqual(['j1']);
  });

  it('does nothing before the polling window (1 h before leg 1 leaves its origin)', async () => {
    const t = setup({ now: '04:00' });
    expect(await pollJourney(t.deps, 'j1')).toEqual({ kind: 'skipped', reason: 'before-window' });
    expect(t.calls.irctc).toEqual([]);
  });

  it('completes the journey and deletes its schedule an hour after leg 2 departs', async () => {
    const t = setup({ now: '12:36' });
    expect(await pollJourney(t.deps, 'j1')).toEqual({ kind: 'completed' });
    expect(t.state.journey.status).toBe('completed');
    expect(t.removed).toEqual(['j1']);
  });

  it('startMonitoring creates the schedule from the window start, then takes a first reading', async () => {
    const t = setup({ now: '04:00' });
    const out = await startMonitoring(t.deps, 'j1');
    expect(out).toEqual({ kind: 'skipped', reason: 'before-window' });
    expect(t.schedule).toEqual([{ id: 'j1', rateMin: 30, startMs: T('05:15'), endMs: T('14:35') }]);
  });

  it('startMonitoring inside the window omits StartDate', async () => {
    const t = setup({
      now: '08:00',
      irctc: {
        '12006': live('12006', { lastReportedAt: iso('07:59') }),
        '15128': live('15128', { runStatus: 'not-started', delayMinutes: null }),
      },
    });
    await startMonitoring(t.deps, 'j1');
    expect(t.schedule[0]).toMatchObject({ rateMin: 30, startMs: undefined });
    expect(t.saved).toHaveLength(1);
  });
});

describe('withCurrentReading', () => {
  it('does not add a point when the same report is polled again', () => {
    const stored = [
      { at: 1, delayMinutes: 5 },
      { at: 2, delayMinutes: 9 },
      { at: 2, delayMinutes: 9 },
      { at: 2, delayMinutes: 9 },
    ];
    expect(withCurrentReading(stored, { at: 2, delayMinutes: 9 })).toEqual([
      { at: 1, delayMinutes: 5 },
      { at: 2, delayMinutes: 9 },
    ]);
  });
  it('appends a newer report, keeps the two latest distinct, and replaces a revised value', () => {
    const stored = [
      { at: 1, delayMinutes: 5 },
      { at: 2, delayMinutes: 9 },
      { at: 3, delayMinutes: 12 },
    ];
    expect(withCurrentReading(stored, { at: 4, delayMinutes: 20 }).map((r) => r.at)).toEqual([
      2, 3, 4,
    ]);
    expect(withCurrentReading(stored, { at: 3, delayMinutes: 14 })).toEqual([
      { at: 2, delayMinutes: 9 },
      { at: 3, delayMinutes: 14 },
    ]);
    expect(withCurrentReading(stored, null).map((r) => r.at)).toEqual([2, 3]);
  });
});

describe('alertKindFor', () => {
  const base = { lastAlertAt: null, now: T('10:00'), hasPlanB: false, previous: 'SAFE' as const };
  it('alerts on change', () => {
    expect(alertKindFor({ ...base, assessment: { state: 'AT_RISK' } })).toBe('STATE_CHANGE');
  });
  it('stays quiet when nothing changed', () => {
    expect(alertKindFor({ ...base, assessment: { state: 'SAFE' } })).toBeNull();
    expect(
      alertKindFor({
        ...base,
        previous: 'AT_RISK',
        assessment: { state: 'AT_RISK' },
      }),
    ).toBeNull();
  });
  it('first reading alerts only if not SAFE', () => {
    expect(alertKindFor({ ...base, previous: null, assessment: { state: 'SAFE' } })).toBeNull();
    expect(alertKindFor({ ...base, previous: null, assessment: { state: 'AT_RISK' } })).toBe(
      'STATE_CHANGE',
    );
  });
  it('hourly reminder only while LIKELY_MISSED, after an hour, with a Plan B', () => {
    const lm = { state: 'LIKELY_MISSED' as const };
    const args = { ...base, previous: 'LIKELY_MISSED' as const, assessment: lm, hasPlanB: true };
    expect(alertKindFor({ ...args, lastAlertAt: T('09:30') })).toBeNull();
    expect(alertKindFor({ ...args, lastAlertAt: T('09:00') })).toBe('LIKELY_MISSED_REMINDER');
    expect(alertKindFor({ ...args, lastAlertAt: T('08:00') })).toBe('LIKELY_MISSED_REMINDER');
    expect(alertKindFor({ ...args, lastAlertAt: T('08:00'), hasPlanB: false })).toBeNull();
    expect(
      alertKindFor({
        ...args,
        previous: 'AT_RISK',
        assessment: { state: 'AT_RISK' },
        lastAlertAt: T('08:00'),
      }),
    ).toBeNull();
  });
});

describe('recipientsFor / shortTerminated', () => {
  it('respects the traveller preferences and requires the family contact to have opted in per channel', () => {
    const r = recipientsFor(JOURNEY, { emailAlerts: false, whatsappAlerts: true });
    expect(r[0]!.channels).toEqual({ email: false, whatsapp: true });
    expect(r[1]!.channels).toEqual({ email: false, whatsapp: true });
    const none = recipientsFor({ ...JOURNEY, familyContact: undefined }, undefined);
    expect(none).toHaveLength(1);
  });
  it('no family channel is on without an address, even if "verified"', () => {
    const j = {
      ...JOURNEY,
      familyContact: {
        ...JOURNEY.familyContact!,
        phone: undefined,
        optIn: { whatsapp: 'verified' as const, email: 'verified' as const },
      },
    };
    expect(recipientsFor(j, undefined)[1]!.channels).toEqual({ email: true, whatsapp: false });
  });
  it('detects a short-termination notice in exceptions', () => {
    expect(
      shortTerminated(live('1', { exceptions: [{ type: 'SHORT_TERMINATED', message: 'x' }] })),
    ).toBe(true);
    expect(shortTerminated(live('1', { exceptions: [{ type: 'DIVERTED', message: 'x' }] }))).toBe(
      false,
    );
    expect(shortTerminated(null)).toBe(false);
  });
});

describe('2.2 data may be old instead of failing', () => {
  it('an older shared reading served under our limits adds DATA_LIMITED; the poll still completes', async () => {
    const t = setup({
      now: '08:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      irctc: {
        '12006': live('12006', {
          delayMinutes: 5,
          lastReportedAt: iso('07:55'),
          servedStale: { reason: 'rate', fetchedAt: '2026-12-19T02:20:00Z' },
        }),
        '15128': live('15128', { delayMinutes: 0 }),
      },
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out.kind).toBe('polled');
    const r = t.saved[0]!.snapshot.reasons.find((x) => x.code === 'DATA_LIMITED')!;
    expect(r.text).toBe(
      'Live data for 12006 may be a few minutes old: we are pacing calls to our train-data provider.',
    );
  });

  it('both sources refused and nothing shared: DATA_LIMITED plus the usual no-live-data reason', async () => {
    const t = setup({
      now: '08:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      irctc: {
        '12006': new RateLimitedError('irctcdev', 'live', 9, 60),
        '15128': live('15128', { delayMinutes: 0 }),
      },
      rr: { '12006': new QuotaExceededError('railradar', 20, 20, true) },
    });
    const out = await pollJourney(t.deps, 'j1');
    expect(out.kind).toBe('polled');
    const codes = t.saved[0]!.snapshot.reasons.map((x) => x.code);
    expect(codes).toContain('DATA_LIMITED');
    expect(codes).toContain('LEG1_NO_LIVE_DATA');
  });

  it('a real provider failure is not reported as limited', async () => {
    const t = setup({
      now: '08:00',
      journey: { ...JOURNEY, currentState: 'SAFE' },
      irctc: { '12006': new Error('504'), '15128': live('15128', { delayMinutes: 0 }) },
      rr: { '12006': new Error('down') },
    });
    await pollJourney(t.deps, 'j1');
    expect(t.saved[0]!.snapshot.reasons.map((x) => x.code)).not.toContain('DATA_LIMITED');
  });
});

describe('2.5 poller lag', () => {
  const origin = T('06:00');
  it('is the gap since the previous reading over the cadence', () => {
    expect(pollLagRatio(T('09:05'), iso('09:00'), 5, origin)).toBe(1);
    expect(pollLagRatio(T('09:15'), iso('09:00'), 5, origin)).toBe(3);
  });
  it('is not measured without a previous in-window reading', () => {
    expect(pollLagRatio(T('09:00'), undefined, 5, origin)).toBeNull();
    expect(pollLagRatio(T('09:00'), iso('08:00'), undefined, origin)).toBeNull();
    // the reading taken at creation, long before the polling window opened
    expect(pollLagRatio(T('09:00'), '2026-12-18T20:00:00+05:30', 30, origin)).toBeNull();
  });
});
