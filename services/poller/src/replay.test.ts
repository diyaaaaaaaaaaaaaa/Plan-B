import { readFileSync } from 'node:fs';
import {
  initialReplayState,
  applyReplay,
  type AlertEvent,
  type HysteresisState,
  type Journey,
  type ReplayState,
  type RiskSnapshot,
  type Schedule,
  type TrainDataProvider,
} from '@fogmode/core';
import {
  IrctcDevProvider,
  RailRadarProvider,
  type Recording,
  type RecordingStore,
} from '@fogmode/providers';
import { describe, expect, it } from 'vitest';
import { pollJourney, type PollDeps, type PollMeta, type PollStore } from './poll.js';
import { ReplayProvider, withPreStart } from '@fogmode/providers';
import { replayTick } from './replay.js';

const fx = (p: string, n: string) =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/${p}/${n}.json`, import.meta.url), 'utf8'));
const fetchOf = (body: unknown) =>
  (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
const SCHEDULES: Record<string, Schedule> = {
  '12006': await new RailRadarProvider({
    apiKey: 'k',
    fetch: fetchOf(fx('railradar', 'train_12006').body),
  }).getSchedule('12006'),
  '15128': await new IrctcDevProvider({
    apiKey: 'k',
    fetch: fetchOf(fx('irctcdev', 'train_15128').body),
  }).getSchedule('15128'),
};

const T = (hhmm: string) => Date.parse(`2026-12-19T${hhmm}:00+05:30`);
const DATE = '2026-12-19';

/** A recording of 12006 built from the real RailRadar live fixture with the fields a test cares about overridden. */
function rr12006(
  at: string,
  status: string,
  delay: number | null,
  reported: string,
): { atMs: number; rec: Recording } {
  const body = structuredClone(fx('railradar', 'live_12006').body);
  body.data.status = status;
  body.data.delayMinutes = delay;
  body.data.currentLocation.delayMinutes = delay;
  body.data.lastUpdatedAt = `${DATE}T${reported}:00+05:30`;
  return {
    atMs: T(at),
    rec: {
      provider: 'railradar',
      trainNo: '12006',
      startDate: DATE,
      fetchedAt: new Date(T(at)).toISOString(),
      status: 200,
      body,
    },
  };
}

const RECS = [
  rr12006('06:00', 'not-started', null, '06:00'),
  rr12006('08:00', 'running', 5, '07:58'),
  rr12006('09:00', 'running', 45, '08:58'),
  rr12006('09:30', 'running', 70, '09:28'),
  rr12006('09:40', 'running', 75, '09:38'), // a second bad reading confirms LIKELY_MISSED (needs 2 in a row)
];
const recordings: RecordingStore = {
  list: async (t, d) =>
    t === '12006' && d === DATE ? RECS.map((r, i) => ({ key: `k${i}`, atMs: r.atMs })) : [],
  get: async (k) => RECS[Number(k.slice(1))]!.rec,
};

const JOURNEY: Journey = {
  id: 'r1',
  traveller: { userSub: 'u1', email: 'p@example.com', phone: '+919876543210' },
  familyContact: {
    id: 'f',
    name: 'Papa',
    phone: '+919811111111',
    optIn: { whatsapp: 'verified', email: 'not-requested' },
  },
  leg1: { trainNo: '12006', from: 'CDG', to: 'NDLS', startDate: '2026-10-01' }, // deliberately not the recorded date
  leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO', startDate: '2026-10-01' },
  interchange: 'NDLS',
  stationNames: {},
  minTransferMin: 30,
  status: 'active',
  mode: 'replay',
  replay: { recordedDate: DATE, speed: 60 },
  createdAt: '2026-12-25T10:00:00.000Z',
  updatedAt: '2026-12-25T10:00:00.000Z',
};

const REAL0 = Date.parse('2026-12-25T10:00:00Z');

function setup(j: Journey = JOURNEY, state?: ReplayState) {
  const st = {
    journey: j,
    meta: {} as PollMeta,
    replay: state ?? initialReplayState(60, T('06:00'), T('09:40')),
    processed: null as number | null,
  };
  let hyst: HysteresisState | undefined;
  const readings: { at: number; delayMinutes: number }[] = [];
  const snaps: RiskSnapshot[] = [];
  const published: AlertEvent[] = [];
  const removed: string[] = [];
  let realNow = REAL0;
  let id = 0;
  const store: PollStore = {
    getJourney: async (i) =>
      i === st.journey.id ? { journey: st.journey, meta: st.meta } : undefined,
    recentLeg1Delays: async (_i, n) => readings.slice(-n),
    lastHysteresis: async () => hyst,
    latestPlanB: async () => null,
    profile: async () => undefined,
    save: async (_i, r) => {
      snaps.push(r.snapshot);
      const d = r.reading.leg1.delayMinutes;
      if (d !== null)
        readings.push({
          at: Date.parse(r.reading.leg1.lastReportedAt ?? r.reading.at),
          delayMinutes: d,
        });
      hyst = r.hysteresis;
      st.meta = { ...st.meta, ...r.meta };
      st.journey = { ...st.journey, currentState: r.snapshot.state, currentStateAt: r.snapshot.at };
    },
    setStatus: async (_i, s) => void (st.journey = { ...st.journey, status: s }),
    getReplay: async () => ({ state: st.replay, processedMs: st.processed, epoch: 0 }),
    setReplayProcessed: async (_i, ms) => void (st.processed = ms),
  };
  const base: PollDeps = {
    store,
    schedules: {
      name: 's',
      getSchedule: async (n: string) => SCHEDULES[n]!,
    } as unknown as TrainDataProvider,
    irctc: {} as TrainDataProvider,
    railradar: {} as TrainDataProvider,
    publish: async (e) => void published.push(e),
    upsertSchedule: async () => {
      throw new Error('replay must not touch the live cadence');
    },
    removeSchedule: async (i) => void removed.push(i),
    now: () => realNow,
    newId: () => `e${++id}`,
    journeyUrl: (i) => `https://app.test/journeys/${i}`,
    log: () => {},
  };
  return {
    st,
    base,
    snaps,
    published,
    removed,
    tick: () => replayTick(base, recordings, 'r1'),
    realAt: (ms: number) => void (realNow = ms),
  };
}

describe('replayTick', () => {
  it('does nothing while paused and removes the runner schedule', async () => {
    const t = setup();
    expect(await t.tick()).toEqual({ kind: 'paused' });
    expect(t.removed).toEqual(['r1']);
    expect(t.snaps).toHaveLength(0);
  });

  it('walks the recorded morning on the 10-minute grid and alerts as the state worsens, labelled REPLAY', async () => {
    const t = setup();
    t.st.replay = applyReplay(t.st.replay, REAL0, { action: 'start' });
    t.realAt(REAL0 + 6 * 60_000); // 60x: 6 real minutes = 6 virtual hours -> past the end (09:40)
    const out = await t.tick();
    expect(out).toMatchObject({ kind: 'replayed', steps: 23 }); // 06:00..09:40 every 10 min, inclusive
    expect(t.snaps.map((s) => s.at)[0]).toBe('2026-12-19T06:00:00.000+05:30'); // virtual time, not wall clock
    const states = [...new Set(t.snaps.map((s) => s.state))];
    expect(states[0]).toBe('SAFE');
    expect(states.at(-1)).toBe('LIKELY_MISSED');
    expect(t.published.length).toBeGreaterThanOrEqual(1);
    for (const e of t.published) {
      expect(e.mode).toBe('replay');
      expect(e.replay).toMatchObject({ recordedDate: DATE, speed: 60 });
      expect(e.replay!.virtualNow).toBe(e.snapshot.at);
      expect(e.snapshot.leg1.source).toBe('replay');
    }
    expect(t.published.at(-1)!.state).toBe('LIKELY_MISSED');
    expect(t.published.at(-1)!.recipients.map((r) => r.role)).toEqual(['traveller', 'family']);
    expect(t.st.processed).toBe(T('09:40'));
    expect(t.removed).toEqual(['r1']); // finished: runner schedule deleted
  });

  it('a reset during a tick drops the rest of that tick: nothing more is saved or marked processed', async () => {
    const t = setup();
    t.st.replay = applyReplay(t.st.replay, REAL0, { action: 'start' });
    t.realAt(REAL0 + 6 * 60_000);
    const realSave = t.base.store.save;
    let n = 0;
    t.base.store.save = async (...a) => {
      if (++n === 3)
        throw Object.assign(new Error('cancelled'), { name: 'TransactionCanceledException' });
      return realSave(...a);
    };
    const out = await t.tick();
    expect(out).toEqual({ kind: 'skipped', reason: 'reset' });
    expect(t.snaps).toHaveLength(2); // steps 1-2 were saved before the reset landed
    expect(t.st.processed).toBe(T('06:10')); // never advanced past the last fully saved step
  });

  it("passes the tick's reset epoch to every save and processed marker", async () => {
    const t = setup();
    t.st.replay = applyReplay(t.st.replay, REAL0, { action: 'start' });
    t.realAt(REAL0 + 60_000);
    const seen: (number | undefined)[] = [];
    const realSave = t.base.store.save;
    t.base.store.save = async (i, r) => (seen.push(r.epoch), realSave(i, r));
    await t.tick();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((e) => e === 0)).toBe(true);
  });

  it('is idempotent: a second tick at the same virtual time evaluates nothing new', async () => {
    const t = setup();
    t.st.replay = applyReplay(t.st.replay, REAL0, { action: 'start' });
    t.realAt(REAL0 + 2 * 60_000); // virtual 08:00
    await t.tick();
    const n = t.snaps.length;
    expect(await t.tick()).toMatchObject({ steps: 0 });
    expect(t.snaps).toHaveLength(n);
    t.realAt(REAL0 + 3 * 60_000); // 09:00 virtual: only the new grid points
    expect(await t.tick()).toMatchObject({ steps: 6 });
  });

  it('uses the recording as of each instant, not the latest one', async () => {
    const t = setup();
    t.st.replay = applyReplay(t.st.replay, REAL0, { action: 'start' });
    t.realAt(REAL0 + 2 * 60_000); // virtual 08:00
    await t.tick();
    const last = t.snaps.at(-1)!;
    expect(last.at).toBe('2026-12-19T08:00:00.000+05:30');
    expect(last.leg1.delayMin).toBe(5); // the 08:00 recording, though 70 min is recorded later
  });

  it('cancelled or missing journeys stop the runner; live deps never poll a replay journey', async () => {
    const c = setup({ ...JOURNEY, status: 'cancelled' });
    expect(await c.tick()).toEqual({ kind: 'skipped', reason: 'inactive' });
    expect(c.removed).toEqual(['r1']);
    const t = setup();
    expect(await pollJourney(t.base, 'r1')).toEqual({ kind: 'skipped', reason: 'replay' });
  });
});

describe('withPreStart', () => {
  const sched = { getSchedule: async (n: string) => SCHEDULES[n]! } as unknown as TrainDataProvider;
  const at = (hhmm: string) =>
    withPreStart(new ReplayProvider(recordings, DATE, () => T(hhmm)), sched, DATE, () => T(hhmm));
  it('infers not-started from the timetable while the train has not left and nothing is recorded yet', async () => {
    const live = await at('09:00').getLiveStatus('15128', DATE);
    expect(live).toMatchObject({
      source: 'replay',
      runStatus: 'not-started',
      delayMinutes: null,
      trainNo: '15128',
    });
  });
  it('does not invent anything once the scheduled departure has passed', async () => {
    await expect(at('12:00').getLiveStatus('15128', DATE)).rejects.toThrow(/no recording/);
  });
  it('passes real recordings straight through', async () => {
    expect((await at('08:00').getLiveStatus('12006', DATE)).delayMinutes).toBe(5);
  });
});
