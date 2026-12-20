import { readFileSync } from 'node:fs';
import {
  applyReplay,
  initialReplayState,
  type AlertEvent,
  type HysteresisState,
  type Journey,
  type RiskSnapshot,
  type Schedule,
  type TrainDataProvider,
} from '@fogmode/core';
import {
  IrctcDevProvider,
  RailRadarProvider,
  ReplayProvider,
  type Recording,
  type RecordingStore,
} from '@fogmode/providers';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script helper, no types
import { buildRecordings } from '../../../scripts/backfill-lib.mjs';
import type { PollDeps, PollMeta, PollStore } from './poll.js';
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
type Rec = { key: string; rec: Recording };
const rec12006: Rec[] = buildRecordings(fx('railradar', 'live_12006'));
const rec15128: Rec[] = buildRecordings(fx('railradar', 'live_15128'));

const storeOf = (items: Rec[]): RecordingStore => ({
  list: async (t, d) =>
    items
      .filter((i) => i.key.startsWith(`recordings/${t}/${d}/`))
      .map((i) => ({ key: i.key, atMs: Date.parse(i.rec.fetchedAt) }))
      .sort((a, b) => a.atMs - b.atMs),
  get: async (k) => items.find((i) => i.key === k)!.rec,
});

describe('backfilled 12006 run (2026-12-19), reconstructed from per-station actuals', () => {
  it('has one recording per actual arrival/departure, in time order, all tagged backfilled', () => {
    expect(rec12006).toHaveLength(9);
    const times = rec12006.map((r) => Date.parse(r.rec.fetchedAt));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    for (const r of rec12006) {
      expect(r.rec).toMatchObject({
        backfilled: true,
        provider: 'railradar',
        trainNo: '12006',
        startDate: '2026-12-19',
        status: 200,
      });
      expect(r.rec.reconstructedFrom as string).toMatch(/RailRadar live response/);
      expect(r.key).toMatch(/^recordings\/12006\/2026-12-19\/\d{8}T\d{6}Z\.json$/);
    }
  });

  it('reads back through the ReplayProvider with exactly the recorded delays and times, and nothing from the future', async () => {
    const store = storeOf(rec12006);
    const delays: (number | null)[] = [];
    const reported: string[] = [];
    for (const r of rec12006) {
      const at = Date.parse(r.rec.fetchedAt);
      const live = await new ReplayProvider(store, '2026-12-19', () => at).getLiveStatus(
        '12006',
        '2026-12-19',
      );
      expect(live.source).toBe('replay');
      delays.push(live.delayMinutes);
      reported.push(live.lastReportedAt!);
      for (const s of live.stops)
        for (const t of [s.actualArrival, s.actualDeparture])
          if (t) expect(Date.parse(t)).toBeLessThanOrEqual(at);
    }
    expect(delays).toEqual([-19, 3, 19, 29, 30, 33, 32, 36, 24]); // as RailRadar reported at each station
    expect(Date.parse(reported[0]!)).toBe(Date.parse('2026-12-19T06:25:55+05:30'));
    const last = await new ReplayProvider(store, '2026-12-19', () =>
      Date.parse('2026-12-19T11:00:00+05:30'),
    ).getLiveStatus('12006', '');
    expect(last.runStatus).toBe('completed');
  });

  it("a cancelled run becomes a single recording at the response's own lastUpdatedAt", async () => {
    expect(rec15128).toHaveLength(1);
    expect(rec15128[0]!.rec.fetchedAt).toBe(new Date('2026-12-19T03:35:04+05:30').toISOString());
    const live = await new ReplayProvider(storeOf(rec15128), '2026-12-19', () =>
      Date.parse('2026-12-19T09:00:00+05:30'),
    ).getLiveStatus('15128', '');
    expect(live.runStatus).toBe('cancelled');
    expect(live.exceptions[0]!.type).toBe('CANCELLED');
  });

  it('refuses to reconstruct when there are no per-station actuals', () => {
    const bad = fx('railradar', 'live_12006');
    for (const s of bad.body.data.route) {
      s.actualArrival = null;
      s.actualDeparture = null;
    }
    expect(() => buildRecordings(bad)).toThrow(/no per-station actuals/);
  });
});

// ---- the replay journeys, end to end through the runner ----
const T = (hhmm: string) => Date.parse(`2026-12-19T${hhmm}:00+05:30`);
const JOURNEY: Journey = {
  id: 'r1',
  traveller: { userSub: 'u1', email: 'p@example.com', phone: '+919876543210' },
  leg1: { trainNo: '12006', from: 'CDG', to: 'NDLS', startDate: '2026-12-19' },
  leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO', startDate: '2026-12-19' },
  interchange: 'NDLS',
  stationNames: {},
  minTransferMin: 30,
  status: 'active',
  mode: 'replay',
  replay: { recordedDate: '2026-12-19', speed: 60 },
  createdAt: '2026-12-25T10:00:00.000Z',
  updatedAt: '2026-12-25T10:00:00.000Z',
};

async function run(items: Rec[], startMs: number, endMs: number) {
  const REAL0 = Date.parse('2026-12-25T10:00:00Z');
  const snaps: RiskSnapshot[] = [];
  const published: AlertEvent[] = [];
  let hyst: HysteresisState | undefined;
  let processed: number | null = null;
  let journey = JOURNEY;
  let meta: PollMeta = {};
  const readings: { at: number; delayMinutes: number }[] = [];
  const state = applyReplay(initialReplayState(60, startMs, endMs), REAL0, { action: 'start' });
  const store: PollStore = {
    getJourney: async () => ({ journey, meta }),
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
      meta = { ...meta, ...r.meta };
      journey = { ...journey, currentState: r.snapshot.state, currentStateAt: r.snapshot.at };
    },
    setStatus: async () => {},
    getReplay: async () => ({ state, processedMs: processed, epoch: 0 }),
    setReplayProcessed: async (_i, ms) => void (processed = ms),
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
    upsertSchedule: async () => {},
    removeSchedule: async () => {},
    now: () => REAL0 + 24 * 3600_000, // far past the end
    newId: () => 'e',
    journeyUrl: (i) => i,
    log: () => {},
  };
  // Several ticks: each is capped at 40 steps.
  for (let i = 0; i < 4; i++) await replayTick(base, storeOf(items), 'r1');
  return { snaps, published };
}

describe('replay journeys on 2026-12-19', () => {
  const start = Date.parse(rec12006[0]!.rec.fetchedAt);
  const end = Date.parse(rec12006.at(-1)!.rec.fetchedAt);

  it('12006 -> 15128: CANCELLED from the first reading, alerted once, labelled replay', async () => {
    const { snaps, published } = await run([...rec12006, ...rec15128], start, end);
    expect(snaps[0]!.at).toBe('2026-12-19T06:25:55.000+05:30'); // the first recorded actual
    expect(new Set(snaps.map((s) => s.state))).toEqual(new Set(['CANCELLED']));
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      kind: 'STATE_CHANGE',
      state: 'CANCELLED',
      previousState: null,
      mode: 'replay',
    });
    expect(published[0]!.snapshot.reasons.map((r) => r.code)).toContain('LEG2_CANCELLED');
  });

  it('12006 alone against an on-time leg 2: the fog delay builds and the state worsens as it does', async () => {
    const { snaps } = await run(rec12006, start, end); // 15128 not recorded: inferred not-started until its 11:35 departure
    const byTime = (hhmm: string) => snaps.filter((s) => Date.parse(s.at) <= T(hhmm)).at(-1)!;
    expect(byTime('07:06').leg1.delayMin).toBe(3);
    expect(byTime('10:00').leg1.delayMin).toBe(36);
    const states = snaps.map((s) => s.state);
    expect(states[0]).toBe('SAFE'); // 19 min early at Chandigarh
    expect(states).toContain('AT_RISK');
    // The 29-33 min delays of the fog morning: AT_RISK. LIKELY_MISSED needs more than the (capped) trend can add.
    expect(states).not.toContain('CANCELLED');
    expect(states.at(-1)).toBe('AT_RISK');
    expect(snaps.at(-1)!.leg1.source).toBe('replay');
  });
});
