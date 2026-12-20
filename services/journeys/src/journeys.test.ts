import { readFileSync } from 'node:fs';
import { IrctcDevProvider, RailRadarProvider } from '@fogmode/providers';
import type {
  Journey,
  PlanB,
  ReplayState,
  RiskSnapshot,
  Schedule,
  TrainDataProvider,
} from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import { chooseAlternative, route, type Deps, type Req, type Store } from './service.js';
import { validateCreate } from './validate.js';

// ---------- fixtures: real schedules mapped through the real providers ----------
const fx = (p: string, n: string) =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/${p}/${n}.json`, import.meta.url), 'utf8'))
    .body;
const fetchOf = (body: unknown) =>
  (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
const rr12006 = await new RailRadarProvider({
  apiKey: 'k',
  fetch: fetchOf(fx('railradar', 'train_12006')),
}).getSchedule('12006');
const ir15128 = await new IrctcDevProvider({
  apiKey: 'k',
  fetch: fetchOf(fx('irctcdev', 'train_15128')),
}).getSchedule('15128');

const schedules: Record<string, Schedule> = { '12006': rr12006, '15128': ir15128 };
function providerOf(map: Record<string, Schedule | Error>): TrainDataProvider {
  return {
    name: 'fake',
    getSchedule: async (n: string) => {
      const s = map[n];
      if (!s) throw Object.assign(new Error('all failed'), { causes: [{ status: 404 }] });
      if (s instanceof Error) throw s;
      return s;
    },
  } as unknown as TrainDataProvider;
}

function memStore() {
  const m = new Map<string, Journey>();
  const replayStates = new Map<string, ReplayState>();
  const resets: string[] = [];
  const detail = new Map<string, { history: RiskSnapshot[] }>();
  const plans = new Map<string, PlanB>();
  const store: Store = {
    putJourney: async (j, rs) => {
      m.set(j.id, j);
      if (rs) replayStates.set(j.id, rs);
    },
    getReplayState: async (id) => replayStates.get(id),
    setReplayState: async (id, st) => {
      replayStates.set(id, st);
      const j = m.get(id)!;
      m.set(id, { ...j, replay: { ...j.replay!, speed: st.speed } });
    },
    resetReplay: async (id) => void resets.push(id),
    getJourney: async (id) => m.get(id),
    listByUser: async (sub) => [...m.values()].filter((j) => j.traveller.userSub === sub).reverse(),
    setStatus: async (id, status) => void (m.get(id)!.status = status),
    setChosen: async (id, chosen) => void (m.get(id)!.chosenAlternative = chosen),
    detail: async (id) => ({
      history: detail.get(id)?.history ?? [],
      planB: plans.get(id) ?? null,
      notifications: [],
    }),
  };
  return { m, store, detail, plans, replayStates, resets };
}

const NOW = Date.parse('2026-12-19T10:00:00+05:30');
let n = 0;
function deps(over: Partial<Deps> = {}, map: Record<string, Schedule | Error> = schedules) {
  const s = memStore();
  const monitorCalls: string[] = [];
  const d: Deps = {
    store: s.store,
    recordings: {
      list: async (t, dt) =>
        t === '12006' || t === '15128'
          ? [
              { key: `recordings/${t}/${dt}/a.json`, atMs: Date.parse(`${dt}T00:30:00Z`) },
              { key: `recordings/${t}/${dt}/b.json`, atMs: Date.parse(`${dt}T05:30:00Z`) },
            ]
          : [],
      get: async () => {
        throw new Error('not used');
      },
    },
    monitor: {
      start: async (id) => void monitorCalls.push(`start ${id}`),
      stop: async (id) => void monitorCalls.push(`stop ${id}`),
    },
    provider: providerOf(map),
    now: () => NOW,
    newId: () => `id${++n}`,
    ...over,
  };
  return { ...s, d, monitorCalls };
}
const claims = (sub = 'u1') => ({
  sub,
  email: `${sub}@example.com`,
  phone_number: '+919876543210',
});
const create = (body: unknown, c: Record<string, unknown> | undefined = claims()): Req => ({
  routeKey: 'POST /journeys',
  claims: c,
  body: JSON.stringify(body),
});
const GOOD = {
  leg1: { trainNo: '12006', from: 'CDG', to: 'NDLS', startDate: '2026-12-19' },
  leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO', startDate: '2026-12-19' },
};
const body = (r: { body: string }) => JSON.parse(r.body);

describe('validateCreate', () => {
  it('accepts the demo journey and normalises station codes', () => {
    const v = validateCreate({ ...GOOD, leg1: { ...GOOD.leg1, from: ' cdg ', to: 'ndls' } });
    expect(v.ok && v.value.leg1).toMatchObject({ from: 'CDG', to: 'NDLS' });
    expect(v.ok && v.value.minTransferMin).toBe(30);
    expect(v.ok && v.value.mode).toBe('live');
  });
  it.each([
    ['legs not connected', { ...GOOD, leg2: { ...GOOD.leg2, from: 'DLI' } }, 'must end where'],
    ['same train', { ...GOOD, leg2: { ...GOOD.leg2, trainNo: '12006' } }, 'different trains'],
    ['bad train number', { ...GOOD, leg1: { ...GOOD.leg1, trainNo: '1200' } }, 'trainNo'],
    ['bad date', { ...GOOD, leg1: { ...GOOD.leg1, startDate: '2026-02-30' } }, 'startDate'],
    ['transfer too small', { ...GOOD, minTransferMin: 1 }, 'minTransferMin'],
    ['replay without date', { ...GOOD, mode: 'replay' }, 'recordedDate'],
    [
      'bad replay speed',
      { ...GOOD, mode: 'replay', replay: { recordedDate: '2026-12-19', speed: 5 } },
      'speed',
    ],
    ['replay on live', { ...GOOD, replay: { recordedDate: '2026-12-19' } }, 'only allowed'],
    [
      'contact without address',
      { ...GOOD, familyContact: { name: 'Papa' } },
      'phone number or an email',
    ],
    ['contact bad phone', { ...GOOD, familyContact: { name: 'Papa', phone: '123' } }, 'phone'],
    ['contact bad email', { ...GOOD, familyContact: { name: 'Papa', email: 'nope' } }, 'email'],
    ['contact no name', { ...GOOD, familyContact: { name: ' ', phone: '9876543210' } }, 'name'],
    ['not an object', 'x', 'object'],
  ])('rejects %s', (_n, input, fragment) => {
    const v = validateCreate(input);
    expect(v.ok).toBe(false);
    expect(!v.ok && v.message).toContain(fragment);
  });
  it('normalises the family contact phone and defaults replay speed to 1', () => {
    const v = validateCreate({
      ...GOOD,
      familyContact: { name: 'Papa', phone: '98765 43210' },
      mode: 'replay',
      replay: { recordedDate: '2026-12-19' },
    });
    expect(v.ok && v.value.familyContact).toEqual({ name: 'Papa', phone: '+919876543210' });
    expect(v.ok && v.value.replay).toEqual({ recordedDate: '2026-12-19', speed: 1 });
  });
});

describe('POST /journeys', () => {
  it('creates the demo journey (12006 -> 15128 at NDLS) with names, traveller and family contact', async () => {
    const t = deps();
    const r = await route(
      create({
        ...GOOD,
        familyContact: { name: 'Papa', phone: '9876500000', email: 'Papa@Example.com' },
      }),
      t.d,
    );
    expect(r.statusCode).toBe(201);
    const j: Journey = body(r).journey;
    expect(j).toMatchObject({
      interchange: 'NDLS',
      status: 'active',
      mode: 'live',
      minTransferMin: 30,
      traveller: { userSub: 'u1', email: 'u1@example.com', phone: '+919876543210' },
      familyContact: {
        name: 'Papa',
        phone: '+919876500000',
        email: 'papa@example.com',
        optIn: { whatsapp: 'not-requested', email: 'not-requested' },
      },
    });
    expect(j.stationNames).toEqual({
      CDG: 'Chandigarh',
      NDLS: 'New Delhi',
      LKO: expect.any(String),
    });
    expect(t.m.get(j.id)).toEqual(j);
    expect(t.monitorCalls).toEqual([`start ${j.id}`]); // polling is scheduled by the poller
  });

  it('does not start the live poller for replay journeys', async () => {
    const t = deps();
    await route(
      create({
        ...GOOD,
        mode: 'replay',
        replay: { recordedDate: '2026-12-19', speed: 10 },
        leg1: { ...GOOD.leg1, startDate: '2026-10-01' },
        leg2: { ...GOOD.leg2, startDate: '2026-10-01' },
      }),
      t.d,
    );
    expect(t.monitorCalls).toEqual([]);
  });

  it('if monitoring cannot be started the journey is cancelled and the caller gets 502', async () => {
    const t = deps({
      monitor: {
        start: async () => {
          throw new Error('lambda down');
        },
        stop: async () => {},
      },
    });
    const r = await route(create(GOOD), t.d);
    expect(r.statusCode).toBe(502);
    expect(body(r).code).toBe('MONITOR_FAILED');
    expect([...t.m.values()].map((j) => j.status)).toEqual(['cancelled']);
  });

  it('works without a family contact, and in replay mode with an old leg date', async () => {
    const t = deps();
    const r = await route(
      create({
        ...GOOD,
        mode: 'replay',
        replay: { recordedDate: '2026-12-19', speed: 60 },
        leg1: { ...GOOD.leg1, startDate: '2026-10-01' },
        leg2: { ...GOOD.leg2, startDate: '2026-10-01' },
      }),
      t.d,
    );
    expect(r.statusCode).toBe(201);
    expect(body(r).journey).toMatchObject({
      mode: 'replay',
      replay: { recordedDate: '2026-12-19', speed: 60 },
    });
    expect(body(r).journey.familyContact).toBeUndefined();
  });

  it('rejects a live journey whose date is outside the window', async () => {
    const r = await route(
      create({ ...GOOD, leg1: { ...GOOD.leg1, startDate: '2026-11-01' } }),
      deps().d,
    );
    expect(r.statusCode).toBe(400);
    expect(body(r).message).toContain('between');
  });

  it('rejects stations not on the train, a reversed segment, and a leg 2 that leaves before leg 1 arrives', async () => {
    const t = deps();
    const bad = async (patch: object) => body(await route(create({ ...GOOD, ...patch }), t.d));
    expect((await bad({ leg2: { ...GOOD.leg2, to: 'DLI' } })).code).toBe('BAD_ROUTE');
    expect(
      (
        await bad({
          leg1: { ...GOOD.leg1, from: 'NDLS', to: 'CDG' },
          leg2: { ...GOOD.leg2, from: 'CDG', to: 'LKO' },
        })
      ).code,
    ).toBe('BAD_ROUTE');
    // leg 1 a day later than leg 2: leg 2 would already have left
    expect((await bad({ leg1: { ...GOOD.leg1, startDate: '2026-12-20' } })).code).toBe(
      'LEG2_BEFORE_LEG1',
    );
  });

  it('rejects a date the train does not run on', async () => {
    const mon = { ...rr12006, runningDays: ['mon'] };
    const r = await route(create(GOOD), deps({}, { ...schedules, '12006': mon }).d); // 2026-12-19 is a Saturday
    expect(body(r).code).toBe('TRAIN_NOT_RUNNING');
  });

  it('overnight leg 1: arrival on run day 2 is compared on the next calendar date', async () => {
    const overnight: Schedule = {
      source: 'railradar',
      observedAt: 'x',
      trainNo: '12230',
      name: 'Lucknow Mail',
      runningDays: ['sat'],
      stops: [
        {
          code: 'NDLS',
          name: 'New Delhi',
          sequence: 1,
          departure: '22:00',
          departureDay: 1,
          isHalt: true,
          distanceKm: 0,
        },
        {
          code: 'LKO',
          name: 'Lucknow',
          sequence: 2,
          arrival: '06:40',
          arrivalDay: 2,
          departure: '06:50',
          departureDay: 2,
          isHalt: true,
          distanceKm: 500,
        },
      ],
    };
    const onward: Schedule = {
      source: 'railradar',
      observedAt: 'x',
      trainNo: '12554',
      name: 'Onward',
      runningDays: ['sat'],
      stops: [
        {
          code: 'LKO',
          name: 'Lucknow',
          sequence: 1,
          departure: '08:10',
          departureDay: 1,
          isHalt: true,
          distanceKm: 0,
        },
        {
          code: 'GKP',
          name: 'Gorakhpur',
          sequence: 2,
          arrival: '14:00',
          arrivalDay: 1,
          isHalt: true,
          distanceKm: 270,
        },
      ],
    };
    const map = { '12230': overnight, '12554': onward };
    const mk = (leg2Date: string) =>
      create({
        leg1: { trainNo: '12230', from: 'NDLS', to: 'LKO', startDate: '2026-12-19' },
        leg2: { trainNo: '12554', from: 'LKO', to: 'GKP', startDate: leg2Date },
      });
    // leg 1 arrives 2026-12-20 06:40; an onward train leaving 2026-12-20 08:10 (startDate 12-20, a Sunday) is the right one
    expect(
      (
        await route(
          mk('2026-12-20'),
          deps({}, { ...map, '12554': { ...onward, runningDays: ['sun'] } }).d,
        )
      ).statusCode,
    ).toBe(201);
    // the 12-19 08:10 onward train left before leg 1 arrived
    expect(body(await route(mk('2026-12-19'), deps({}, map).d)).code).toBe('LEG2_BEFORE_LEG1');
  });

  it('maps provider failures: unknown train 400, outage 502', async () => {
    expect(body(await route(create(GOOD), deps({}, { '12006': rr12006 }).d)).code).toBe(
      'UNKNOWN_TRAIN',
    );
    const down = deps({}, { '12006': rr12006, '15128': new Error('boom') });
    const r = await route(create(GOOD), down.d);
    expect(r.statusCode).toBe(502);
    expect(body(r).code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('needs a verified sub and a complete profile', async () => {
    const t = deps();
    expect((await route({ ...create(GOOD), claims: undefined }, t.d)).statusCode).toBe(401);
    expect(body(await route(create(GOOD, { sub: 'u1', email: 'a@b.c' }), t.d)).code).toBe(
      'PROFILE_INCOMPLETE',
    );
    expect((await route({ ...create(GOOD), body: '{bad' }, t.d)).statusCode).toBe(400);
  });
});

describe('list / get / delete', () => {
  async function setup() {
    const t = deps();
    const a = body(await route(create(GOOD), t.d)).journey as Journey;
    const b = body(await route(create(GOOD, claims('u2')), t.d)).journey as Journey;
    return { t, a, b };
  }
  const req = (routeKey: string, sub: string, id?: string): Req => ({
    routeKey,
    pathId: id,
    claims: claims(sub),
    body: undefined,
  });

  it("lists only the caller's journeys", async () => {
    const { t, a } = await setup();
    const r = body(await route(req('GET /journeys', 'u1'), t.d));
    expect(r.journeys.map((j: { id: string }) => j.id)).toEqual([a.id]);
    expect(r.journeys[0]).toMatchObject({ interchange: 'NDLS', mode: 'live', status: 'active' });
  });

  it('get returns the journey with latest state, history, plan B and notifications', async () => {
    const { t, a } = await setup();
    const snap = { state: 'AT_RISK', at: 'x' } as unknown as RiskSnapshot;
    t.detail.set(a.id, { history: [snap, { ...snap, state: 'SAFE' } as RiskSnapshot] });
    const r = body(await route(req('GET /journeys/{id}', 'u1', a.id), t.d));
    expect(r.journey.id).toBe(a.id);
    expect(r.latest.state).toBe('AT_RISK');
    expect(r.history).toHaveLength(2);
    expect(r.planB).toBeNull();
    expect(r.notifications).toEqual([]);
  });

  it('a replay journey never shows state or a Plan B from after the replay clock', async () => {
    const t = deps();
    const a = body(
      await route(
        create({ ...GOOD, mode: 'replay', replay: { recordedDate: '2026-12-19', speed: 10 } }),
        t.d,
      ),
    ).journey as Journey;
    // Clock is not started: virtual now = the first recording, 06:00 IST. Items stamped later are leftovers.
    const at = (hhmm: string) => `2026-12-19T${hhmm}:00.000+05:30`;
    t.detail.set(a.id, {
      history: [
        { state: 'LIKELY_MISSED', at: at('09:05') },
        { state: 'AT_RISK', at: at('06:00') },
      ] as unknown as RiskSnapshot[],
    });
    t.plans.set(a.id, { generatedAt: at('09:05'), options: [] } as unknown as PlanB);
    const r = body(await route(req('GET /journeys/{id}', 'u1', a.id), t.d));
    expect(r.replayClock.virtualNow).toBe(at('06:00'));
    expect(r.history.map((h: { at: string }) => h.at)).toEqual([at('06:00')]);
    expect(r.latest.state).toBe('AT_RISK');
    expect(r.planB).toBeNull();
  });

  describe('route for a Plan B option', () => {
    const feature = {
      type: 'Feature',
      properties: {
        trainNumber: '12420',
        stops: [
          { sequence: 1, code: 'NDLS', name: 'New Delhi', lat: 28.64, lng: 77.22 },
          { sequence: 2, code: 'CNB', name: 'Kanpur', lat: 26.45, lng: 80.35 },
          { sequence: 3, code: 'LKO', name: 'Lucknow', lat: 26.83, lng: 80.92 },
          { sequence: 4, code: 'GKP', name: 'Gorakhpur', lat: 26.76, lng: 83.37 },
        ],
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [77.2, 28.6],
          [80.9, 26.8],
        ],
      },
    };
    const withRoute = async (geo: () => Promise<unknown>) => {
      const t = deps({
        provider: {
          ...providerOf(schedules),
          getRouteGeometry: geo,
        } as unknown as TrainDataProvider,
      });
      const a = body(await route(create(GOOD), t.d)).journey as Journey;
      t.plans.set(a.id, {
        generatedAt: 'x',
        trigger: { state: 'CANCELLED', at: 'x' },
        options: [
          {
            trainNo: '12420',
            stops: [
              { code: 'NDLS', name: 'New Delhi' },
              { code: 'CNB', name: 'Kanpur' },
              { code: 'LKO', name: 'Lucknow Charbagh' },
            ],
          },
        ],
      } as unknown as PlanB);
      return { t, a };
    };
    const get = (t: { d: Deps }, a: Journey, no: string, sub = 'u1') =>
      route(
        {
          routeKey: 'GET /journeys/{id}/planb/{trainNo}/route',
          pathId: a.id,
          trainNo: no,
          claims: claims(sub),
          body: undefined,
        },
        t.d,
      );

    it('returns the line and only the stops the traveller rides, without the full stop list in properties', async () => {
      const { t, a } = await withRoute(async () => feature);
      const r = await get(t, a, '12420');
      expect(r.statusCode).toBe(200);
      const b = body(r);
      expect(b.stops.map((s: { code: string }) => s.code)).toEqual(['NDLS', 'CNB', 'LKO']);
      expect(b.stops[2]).toMatchObject({ name: 'Lucknow Charbagh', lat: 26.83, lng: 80.92 });
      expect(b.geometry.geometry.type).toBe('LineString');
      expect(b.geometry.properties.stops).toBeUndefined();
    });
    it("only serves trains in this journey's Plan B, and only to its owner", async () => {
      const { t, a } = await withRoute(async () => feature);
      expect((await get(t, a, '99999')).statusCode).toBe(404);
      expect((await get(t, a, '12420', 'u2')).statusCode).toBe(404);
    });
    it('no route data: 200 with an empty route; provider failure: 502', async () => {
      const none = await withRoute(async () => null);
      expect(body(await get(none.t, none.a, '12420'))).toEqual({
        trainNo: '12420',
        geometry: null,
        stops: [],
      });
      const bad = await withRoute(async () => {
        throw new Error('quota');
      });
      expect((await get(bad.t, bad.a, '12420')).statusCode).toBe(502);
    });
  });

  it("another user's journey (or an unknown id) is 404, never 403", async () => {
    const { t, a } = await setup();
    expect((await route(req('GET /journeys/{id}', 'u2', a.id), t.d)).statusCode).toBe(404);
    expect((await route(req('GET /journeys/{id}', 'u1', 'nope'), t.d)).statusCode).toBe(404);
    expect((await route(req('DELETE /journeys/{id}', 'u2', a.id), t.d)).statusCode).toBe(404);
    expect(t.m.get(a.id)!.status).toBe('active');
  });

  it('delete stops monitoring, returns 204, and is idempotent', async () => {
    const { t, a } = await setup();
    expect((await route(req('DELETE /journeys/{id}', 'u1', a.id), t.d)).statusCode).toBe(204);
    expect(t.m.get(a.id)!.status).toBe('cancelled');
    expect(t.monitorCalls).toContain(`stop ${a.id}`);
    expect((await route(req('DELETE /journeys/{id}', 'u1', a.id), t.d)).statusCode).toBe(204);
  });

  it('unauthenticated and unknown routes', async () => {
    const t = deps();
    expect(
      (await route({ routeKey: 'GET /journeys', claims: undefined, body: undefined }, t.d))
        .statusCode,
    ).toBe(401);
    expect(
      (await route({ routeKey: 'PATCH /journeys', claims: claims(), body: undefined }, t.d))
        .statusCode,
    ).toBe(404);
  });
});

describe('replay journeys and POST /journeys/{id}/replay', () => {
  const REPLAY = {
    ...GOOD,
    mode: 'replay',
    replay: { recordedDate: '2026-12-19', speed: 10 },
  };
  const call = (routeKey: string, sub: string, id: string, b?: unknown): Req => ({
    routeKey,
    pathId: id,
    claims: claims(sub),
    body: b === undefined ? undefined : JSON.stringify(b),
  });
  async function made() {
    const t = deps();
    const j: Journey = body(await route(create(REPLAY), t.d)).journey;
    return { t, j };
  }

  it('creation stores a paused clock spanning the recordings, and does not start the poller', async () => {
    const { t, j } = await made();
    const s = t.replayStates.get(j.id)!;
    expect(s).toMatchObject({
      speed: 10,
      virtualStartMs: Date.parse('2026-12-19T00:30:00Z'),
      virtualEndMs: Date.parse('2026-12-19T05:30:00Z'),
      startedRealMs: null,
    });
    expect(t.monitorCalls).toEqual([]);
    const g = body(await route(call('GET /journeys/{id}', 'u1', j.id), t.d));
    expect(g.replayClock).toMatchObject({
      recordedDate: '2026-12-19',
      speed: 10,
      running: false,
      finished: false,
      virtualNow: '2026-12-19T06:00:00.000+05:30',
    });
  });

  it('refuses to create a replay with no recordings of the first train', async () => {
    const t = deps({
      recordings: {
        list: async () => [],
        get: async () => {
          throw new Error('x');
        },
      },
    });
    const r = await route(create(REPLAY), t.d);
    expect(r.statusCode).toBe(400);
    expect(body(r).code).toBe('NO_RECORDINGS');
    expect(t.m.size).toBe(0);
  });

  it('start runs the clock and starts the runner; pause stops both', async () => {
    const { t, j } = await made();
    const r = await route(call('POST /journeys/{id}/replay', 'u1', j.id, { action: 'start' }), t.d);
    expect(r.statusCode).toBe(200);
    expect(body(r).replayClock).toMatchObject({ running: true, speed: 10 });
    expect(t.monitorCalls).toEqual([`start ${j.id}`]);
    const p = await route(call('POST /journeys/{id}/replay', 'u1', j.id, { action: 'pause' }), t.d);
    expect(body(p).replayClock.running).toBe(false);
    expect(t.monitorCalls).toEqual([`start ${j.id}`, `stop ${j.id}`]);
  });

  it('speed can change alone; reset clears history and stops the runner', async () => {
    const { t, j } = await made();
    const sp = await route(call('POST /journeys/{id}/replay', 'u1', j.id, { speed: 60 }), t.d);
    expect(body(sp).replayClock.speed).toBe(60);
    expect(t.m.get(j.id)!.replay!.speed).toBe(60);
    const rs = await route(
      call('POST /journeys/{id}/replay', 'u1', j.id, { action: 'reset' }),
      t.d,
    );
    expect(body(rs).replayClock).toMatchObject({
      running: false,
      virtualNow: '2026-12-19T06:00:00.000+05:30',
    });
    expect(t.resets).toEqual([j.id]);
    expect(t.monitorCalls).toEqual([`stop ${j.id}`]);
  });

  it('validates input, ownership and mode', async () => {
    const { t, j } = await made();
    const post = (sub: string, b: unknown, id = j.id) =>
      route(call('POST /journeys/{id}/replay', sub, id, b), t.d);
    expect((await post('u1', { speed: 5 })).statusCode).toBe(400);
    expect((await post('u1', { action: 'rewind' })).statusCode).toBe(400);
    expect((await post('u1', {})).statusCode).toBe(400);
    expect((await post('u2', { action: 'start' })).statusCode).toBe(404);
    const live: Journey = body(await route(create(GOOD), t.d)).journey;
    const r = await post('u1', { action: 'start' }, live.id);
    expect(r.statusCode).toBe(400);
    expect(body(r).code).toBe('NOT_REPLAY');
  });
});

describe('A7: choosing a Plan B option', () => {
  const PLAN = {
    generatedAt: '2026-12-19T09:30:00+05:30',
    trigger: { state: 'LIKELY_MISSED', at: '2026-12-19T09:30:00+05:30' },
    options: [1, 2, 3].map((rank) => ({ rank, trainNo: `T${rank}`, trainName: `Train ${rank}` })),
  } as unknown as PlanB;
  async function setup(plan: PlanB | null = PLAN) {
    const t = deps();
    const a = body(await route(create(GOOD), t.d)).journey as Journey;
    if (plan) t.plans.set(a.id, plan);
    return { t, a };
  }
  const post = (id: string, option: unknown, sub = 'u1'): Req => ({
    routeKey: 'POST /journeys/{id}/choose',
    pathId: id,
    claims: claims(sub),
    body: JSON.stringify({ option }),
  });

  it('web: stores the choice on the journey and get returns it', async () => {
    const { t, a } = await setup();
    const r = await route(post(a.id, 2), t.d);
    expect(r.statusCode).toBe(200);
    expect(body(r).chosen).toMatchObject({ option: 2, trainNo: 'T2', via: 'web' });
    const g = body(
      await route(
        { routeKey: 'GET /journeys/{id}', pathId: a.id, claims: claims(), body: undefined },
        t.d,
      ),
    );
    expect(g.journey.chosenAlternative).toMatchObject({ option: 2, trainNo: 'T2' });
  });
  it('choosing again replaces the earlier choice', async () => {
    const { t, a } = await setup();
    await route(post(a.id, 1), t.d);
    await route(post(a.id, 3), t.d);
    expect(t.m.get(a.id)!.chosenAlternative).toMatchObject({ option: 3, trainNo: 'T3' });
  });
  it('rejects a bad option, an option the Plan B does not have, no Plan B, and other users', async () => {
    const { t, a } = await setup();
    expect((await route(post(a.id, 4), t.d)).statusCode).toBe(400);
    expect((await route(post(a.id, 'x'), t.d)).statusCode).toBe(400);
    expect((await route(post(a.id, 1, 'u2'), t.d)).statusCode).toBe(404);
    const two = await setup({ ...PLAN, options: PLAN.options.slice(0, 2) });
    expect((await route(post(two.a.id, 3), two.t.d)).statusCode).toBe(400);
    const none = await setup(null);
    const r = await route(post(none.a.id, 1), none.t.d);
    expect(r.statusCode).toBe(409);
    expect(body(r).code).toBe('NO_PLAN_B');
    expect(t.m.get(a.id)!.chosenAlternative).toBeUndefined();
  });
  it('WhatsApp: no journeyId means the newest active journey that has a Plan B', async () => {
    const { t, a } = await setup();
    const r = await chooseAlternative({ userSub: 'u1', option: 1, via: 'whatsapp' }, t.d);
    expect(r).toMatchObject({
      ok: true,
      journeyId: a.id,
      chosen: { trainNo: 'T1', via: 'whatsapp' },
    });
    expect(
      await chooseAlternative({ userSub: 'nobody', option: 1, via: 'whatsapp' }, t.d),
    ).toMatchObject({ ok: false, reason: 'journey_not_found' });
  });
  it("WhatsApp: reports no_plan_b / invalid_option for the user's own journey", async () => {
    const none = await setup(null);
    expect(
      await chooseAlternative({ userSub: 'u1', option: 1, via: 'whatsapp' }, none.t.d),
    ).toMatchObject({ ok: false, reason: 'journey_not_found' }); // no active journey has a Plan B
    expect(
      await chooseAlternative(
        { journeyId: none.a.id, userSub: 'u1', option: 1, via: 'whatsapp' },
        none.t.d,
      ),
    ).toMatchObject({ ok: false, reason: 'no_plan_b' });
    expect(
      await chooseAlternative({ userSub: 'u1', option: 7 as 1, via: 'whatsapp' }, none.t.d),
    ).toMatchObject({ ok: false, reason: 'invalid_option' });
  });
  it('a replay choice is stamped with the replay clock, and ignores a Plan B from its future', async () => {
    const t = deps();
    const a = body(
      await route(
        create({ ...GOOD, mode: 'replay', replay: { recordedDate: '2026-12-19', speed: 10 } }),
        t.d,
      ),
    ).journey as Journey;
    t.plans.set(a.id, { ...PLAN, generatedAt: '2026-12-19T09:05:00.000+05:30' });
    // virtual now is 06:00 (clock not started): the 09:05 plan belongs to a previous run
    expect(
      await chooseAlternative({ journeyId: a.id, userSub: 'u1', option: 1, via: 'web' }, t.d),
    ).toMatchObject({ ok: false, reason: 'no_plan_b' });
    t.plans.set(a.id, { ...PLAN, generatedAt: '2026-12-19T05:30:00.000+05:30' });
    const r = await chooseAlternative(
      { journeyId: a.id, userSub: 'u1', option: 1, via: 'web' },
      t.d,
    );
    expect(r.chosen?.chosenAt).toBe('2026-12-19T06:00:00.000+05:30');
  });
});
