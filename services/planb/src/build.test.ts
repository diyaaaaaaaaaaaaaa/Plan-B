import {
  istInstant,
  type Journey,
  type LiveStatus,
  type RiskSnapshot,
  type Schedule,
  type TrainDataProvider,
  type TrainSummary,
} from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import { BOOK_URL, buildPlanB, type BuildDeps } from './build.js';

const D = '2026-12-19';
const OBS = '2026-12-19T08:00:00+05:30';
const src = { source: 'irctcdev' as const, observedAt: OBS };

const journey = {
  id: 'j1',
  leg1: { trainNo: '12006', from: 'KLK', to: 'NDLS' },
  leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO' },
  interchange: 'NDLS',
  minTransferMin: 30,
} as unknown as Journey;

const snapshot = (over: Partial<RiskSnapshot> = {}): RiskSnapshot =>
  ({
    at: '2026-12-19T09:00:00+05:30',
    state: 'LIKELY_MISSED',
    reasons: [],
    uncertaintyMin: { leg1: 10, leg2: 5, total: 15 },
    leg1: { projected: '2026-12-19T11:05:00+05:30' },
    ...over,
  }) as unknown as RiskSnapshot;

const summary = (trainNo: string, departure: string, durationMin: number): TrainSummary => ({
  ...src,
  trainNo,
  name: `Train ${trainNo}`,
  from: 'NDLS',
  to: 'LKO',
  departure,
  arrival: '00:00',
  durationMin,
  runningDays: [],
});

const schedule = (trainNo: string): Schedule => ({
  ...src,
  trainNo,
  name: `Train ${trainNo}`,
  runningDays: [],
  stops: [
    {
      code: 'NDLS',
      name: 'New Delhi',
      sequence: 1,
      departure: '12:00',
      departureDay: 1,
      isHalt: true,
      distanceKm: 0,
    },
    { code: 'CNB', name: 'Kanpur', sequence: 2, isHalt: true, distanceKm: 400 },
    { code: 'LKO', name: 'Lucknow', sequence: 3, isHalt: true, distanceKm: 500 },
  ],
});

const live = (
  trainNo: string,
  delay: number | null,
  runStatus: LiveStatus['runStatus'] = 'running',
): LiveStatus => ({
  ...src,
  trainNo,
  startDate: D,
  runStatus,
  delayMinutes: delay,
  stops: [],
  exceptions: [],
});

interface Opts {
  trains?: TrainSummary[];
  delays?: Record<string, number | null>;
  cancelled?: string[];
  gateAllows?: number;
  failFares?: boolean;
  noCoach?: boolean;
  boardEmpty?: boolean;
  coachPlatform?: string;
  /** 'train:class' pairs whose availability call fails with SEAT_AVAILABILITY_ERROR */
  seatErrors?: string[];
  /** adds a third (dearest) class to every train's fares */
  threeClasses?: boolean;
  /** cancelled-trains list (no list function when undefined) */
  cancelledList?: { trainNo: string; type: string; cancelledFrom?: string; cancelledTo?: string }[];
}

function fake(o: Opts = {}) {
  const calls: string[] = [];
  const trains = o.trains ?? [
    summary('A', '12:00', 360), // arrives 18:00
    summary('B', '12:30', 300), // arrives 17:30
    summary('C', '13:00', 420), // arrives 20:00
  ];
  const data = {
    name: 'data',
    searchBetween: async () => {
      calls.push('search');
      return trains;
    },
    getSchedule: async (n: string) => schedule(n),
    getStationBoard: async () => {
      calls.push('board');
      if (o.boardEmpty) return [];
      return [
        {
          ...src,
          trainNo: 'B',
          trainName: 'Train B',
          delayMinutes: 0,
          platform: '9',
          platformTentative: true as const,
        },
      ];
    },
    getFare: async (n: string) => {
      calls.push(`fare:${n}`);
      if (o.failFares) throw new Error('boom');
      return [
        {
          ...src,
          trainNo: n,
          from: 'NDLS',
          to: 'LKO',
          class: 'SL',
          className: 'Sleeper',
          quota: 'GN',
          tatkal: false,
          totalFare: n === 'B' ? 500 : 300,
        },
        {
          ...src,
          trainNo: n,
          from: 'NDLS',
          to: 'LKO',
          class: 'CC',
          className: 'Chair',
          quota: 'GN',
          tatkal: false,
          totalFare: 900,
        },
        ...(o.threeClasses
          ? [
              {
                ...src,
                trainNo: n,
                from: 'NDLS',
                to: 'LKO',
                class: '3A',
                className: 'AC 3 Tier',
                quota: 'GN',
                tatkal: false,
                totalFare: 1400,
              },
            ]
          : []),
      ];
    },
    getAvailability: async (n: string, _f: string, _t: string, _d: string, cls: string[]) => {
      calls.push(`avail:${n}:${cls[0]}`);
      if (o.seatErrors?.includes(`${n}:${cls[0]}`))
        throw new Error(
          'getAvailability failed on every provider: irctcdev 400 SEAT_AVAILABILITY_ERROR: x',
        );
      return [
        {
          ...src,
          trainNo: n,
          from: 'NDLS',
          to: 'LKO',
          class: cls[0],
          quota: 'GN',
          entries: [{ date: D, status: 'AVAILABLE-0042', type: 'AVAILABLE' }],
        },
      ];
    },
    getVacantBerths: async (n: string) => {
      calls.push(`vacant:${n}`);
      return {
        ...src,
        trainNo: n,
        date: D,
        from: 'NDLS',
        to: 'LKO',
        phase: 'chart-prepared',
        total: 12,
        byClass: { SL: 12 },
      };
    },
    getCoachPosition: async (n: string) => {
      calls.push(`coach:${n}`);
      if (o.noCoach) throw new Error('none');
      return {
        ...src,
        source: 'railradar' as const,
        trainNo: n,
        stationCode: 'NDLS',
        platform: o.coachPlatform ?? '9',
        formation: 'L S1 S2 B1',
        coaches: [],
      };
    },
  } as unknown as TrainDataProvider;
  const liveP = {
    name: 'live',
    getLiveStatus: async (n: string) => {
      if (o.cancelled?.includes(n)) return live(n, null, 'cancelled');
      return live(n, o.delays?.[n] ?? 0);
    },
  } as unknown as TrainDataProvider;
  let allowed = o.gateAllows ?? Infinity;
  const deps: BuildDeps = {
    data,
    live: liveP,
    gate: { acquire: async () => allowed-- > 0 },
    ...(o.cancelledList && {
      cancellations: async (d: string) =>
        o.cancelledList!.map((c) => ({ ...src, trainName: c.trainNo, startDate: d, ...c })),
    }),
    log: () => undefined,
  };
  return { deps, calls };
}

const NOW = istInstant(D, '09:00');
const run = (o: Opts = {}, snap = snapshot(), replay?: { recordedDate: string }) => {
  const f = fake(o);
  return buildPlanB(f.deps, { journey, snapshot: snap, nowMs: NOW, replay }).then((p) => ({
    p,
    ...f,
  }));
};

describe('buildPlanB (F2.1-F2.3)', () => {
  it('ranks by projected arrival first and enriches each option', async () => {
    const { p } = await run();
    expect(p.options.map((o) => o.trainNo)).toEqual(['B', 'A', 'C']);
    const b = p.options[0]!;
    expect(b.rank).toBe(1);
    expect(b.seats[0]).toMatchObject({ class: 'SL', status: 'AVAILABLE-0042' });
    expect(b.fares[0]).toMatchObject({ class: 'SL', totalFare: 500, tatkal: false });
    expect(b.platform).toMatchObject({ number: '9', tentative: true });
    expect(b.coach?.formation).toBe('L S1 S2 B1');
    expect(b.stops.map((s) => s.code)).toEqual(['NDLS', 'CNB', 'LKO']);
    expect(b.bookUrl).toBe(BOOK_URL);
    expect(b.score.total).toBeGreaterThan(0);
    expect(p.trigger.state).toBe('LIKELY_MISSED');
  });

  it("applies each train's own delay to projected departure and arrival", async () => {
    const { p } = await run({ delays: { B: 45 } });
    const b = p.options.find((o) => o.trainNo === 'B')!;
    expect(b.departure.delayMin).toBe(45);
    expect(b.departure.projected).toContain('13:15');
    expect(b.arrival.projected).toContain('18:15');
    expect(p.options[0]!.trainNo).toBe('A'); // B now arrives after A
  });

  it('drops cancelled candidates', async () => {
    const { p } = await run({ cancelled: ['B'] });
    expect(p.options.map((o) => o.trainNo)).toEqual(['A', 'C']);
  });

  it('asks for the coach only for the top three', async () => {
    const trains = ['1', '2', '3', '4', '5'].map((n, i) => summary(n, `1${i}:00`, 300 + i * 10));
    const { calls } = await run({ trains });
    expect(calls.filter((c) => c.startsWith('coach:'))).toHaveLength(3);
  });

  it('requests vacant berths only close to departure', async () => {
    const near = await run();
    expect(near.calls.some((c) => c.startsWith('vacant:'))).toBe(true);
    expect(near.p.options[0]!.vacantBerths?.total).toBe(12);
    const far = await buildPlanB(fake().deps, {
      journey,
      snapshot: snapshot(),
      nowMs: istInstant(D, '02:00'),
    });
    expect(far.options[0]!.vacantBerths).toBeUndefined();
  });

  it('drops a candidate on the cancelled-trains list, fully or over its stretch, and keeps the rest', async () => {
    const full = await run({ cancelledList: [{ trainNo: 'B', type: 'fully_cancelled' }] });
    expect(full.p.options.map((o) => o.trainNo).sort()).toEqual(['A', 'C']);
    const partial = await run({
      cancelledList: [
        { trainNo: 'A', type: 'partially_cancelled', cancelledFrom: 'NDLS', cancelledTo: 'LKO' },
      ],
    });
    expect(partial.p.options.map((o) => o.trainNo).sort()).toEqual(['B', 'C']);
    const none = await run({ cancelledList: [] });
    expect(none.p.options).toHaveLength(3);
  });

  it('fetches up to 2 more classes for the top 3 options only, and a failed class does not fail the build', async () => {
    const { p, calls } = await run({ threeClasses: true, seatErrors: ['A:3A'] });
    const avail = calls.filter((c) => c.startsWith('avail:'));
    const byTrain = (t: string) => avail.filter((c) => c.startsWith(`avail:${t}:`)).length;
    // 3 candidates: the cheapest class for each, then the 2 further classes for each of the top 3 (A's 3A errors)
    expect(byTrain('B')).toBe(3);
    expect(
      p.options
        .find((o) => o.trainNo === 'B')!
        .seats.map((x) => x.class)
        .sort(),
    ).toEqual(['3A', 'CC', 'SL']);
    expect(
      p.options
        .find((o) => o.trainNo === 'A')!
        .seats.map((x) => x.class)
        .sort(),
    ).toEqual(['CC', 'SL']);
  });

  it('skips the extra classes for options with no seat answer, and when the gate refuses', async () => {
    const none = await run({ threeClasses: true, seatErrors: ['B:SL', 'B:CC'] });
    expect(none.calls.filter((c) => c.startsWith('avail:B:'))).toHaveLength(2);
    // gate: board + 3 fares + 3 cheapest-class seat calls, then it refuses everything
    const refuse = await run({ threeClasses: true, gateAllows: 7 });
    expect(refuse.calls.filter((c) => c.startsWith('avail:'))).toHaveLength(3);
  });

  it('stops spending irctc.dev calls when the gate refuses, and says so', async () => {
    const { p, calls } = await run({ gateAllows: 1 }); // only the board
    expect(calls.filter((c) => c.startsWith('fare:') || c.startsWith('avail:'))).toHaveLength(0);
    for (const o of p.options) {
      expect(o.fares).toEqual([]);
      expect(o.warnings.join(' ')).toMatch(/rate limit/);
    }
  });

  it("uses the coach layout's platform when the station board has none, so the two never disagree", async () => {
    const { p } = await run({ boardEmpty: true, coachPlatform: '12' });
    const b = p.options.find((o) => o.trainNo === 'B')!;
    expect(b.platform).toMatchObject({ number: '12', tentative: true, source: 'railradar' });
    expect(b.coach?.platform).toBe('12');
  });

  it('prefers the board platform and warns when the coach layout is for another one', async () => {
    const { p } = await run({ coachPlatform: '12' });
    const b = p.options.find((o) => o.trainNo === 'B')!;
    expect(b.platform?.number).toBe('9');
    expect(b.warnings.join(' ')).toMatch(
      /Platform 9 on the station board, but the coach layout is for platform 12/,
    );
  });

  it('retries once with the next-cheapest class on SEAT_AVAILABILITY_ERROR and shows the class used', async () => {
    const { p, calls } = await run({ seatErrors: ['B:SL'] });
    expect(calls.filter((c) => c.startsWith('avail:B'))).toEqual(['avail:B:SL', 'avail:B:CC']);
    const b = p.options.find((o) => o.trainNo === 'B')!;
    expect(b.seats[0]).toMatchObject({ class: 'CC' });
    expect(b.warnings.join(' ')).not.toMatch(/availability/i);
  });

  it('retries only once, and warns when the second class fails too', async () => {
    const { p, calls } = await run({ seatErrors: ['B:SL', 'B:CC'] });
    expect(calls.filter((c) => c.startsWith('avail:B'))).toHaveLength(2);
    const b = p.options.find((o) => o.trainNo === 'B')!;
    expect(b.seats).toEqual([]);
    expect(b.warnings.join(' ')).toMatch(/Seat availability unavailable/);
  });

  it('keeps going with a warning when a call fails', async () => {
    const { p } = await run({ failFares: true });
    expect(p.options).toHaveLength(3);
    expect(p.options[0]!.warnings.join(' ')).toMatch(/Fare unavailable/);
    expect(p.options[0]!.seats).toEqual([]); // no class known, so no availability call
  });

  it('omits the coach when RailRadar fails', async () => {
    const { p } = await run({ noCoach: true });
    expect(p.options[0]!.coach).toBeUndefined();
  });

  it('warns on every option when leg 1 is cancelled', async () => {
    const snap = snapshot({
      state: 'CANCELLED',
      reasons: [{ code: 'LEG1_CANCELLED', text: 'x' }] as RiskSnapshot['reasons'],
    });
    const { p } = await run({}, snap);
    expect(p.trigger.state).toBe('CANCELLED');
    for (const o of p.options) expect(o.warnings.join(' ')).toMatch(/cancelled or short/);
  });

  it('labels replay output', async () => {
    const { p } = await run({}, snapshot(), { recordedDate: D });
    for (const o of p.options) expect(o.warnings.join(' ')).toMatch(/^Replay:|Replay:/);
  });

  it('replay with snapshots: shows "as recorded" notes instead of the fetched-now warning', async () => {
    const f = fake();
    const p = await buildPlanB(
      {
        ...f.deps,
        replayNotes: () => [
          'Replay: seats as recorded at 09:00 (newest snapshot at or before the replay time).',
        ],
      },
      { journey, snapshot: snapshot(), nowMs: NOW, replay: { recordedDate: D } },
    );
    for (const o of p.options) {
      expect(o.warnings.join(' ')).toMatch(/seats as recorded at 09:00/);
      expect(o.warnings.join(' ')).not.toMatch(/fetched now/);
    }
  });

  it('a failed search for one date does not fail the Plan B', async () => {
    const f = fake();
    const data = f.deps.data as unknown as { searchBetween: () => Promise<unknown> };
    data.searchBetween = async () => {
      throw new Error('NOT_RECORDED');
    };
    const p = await buildPlanB(f.deps, { journey, snapshot: snapshot(), nowMs: NOW });
    expect(p.options).toEqual([]);
  });

  describe('next-day search failure', () => {
    const late = snapshot({
      leg1: { projected: '2026-12-19T17:30:00+05:30' } as RiskSnapshot['leg1'],
    }); // window crosses midnight
    const run2 = async (n: number) => {
      const f = fake({
        trains: Array.from({ length: n }, (_, i) => summary(`T${i}`, `${18 + i}:30`, 300)),
      });
      const data = f.deps.data as unknown as {
        searchBetween: (a: string, b: string, d: string) => Promise<TrainSummary[]>;
      };
      const real = data.searchBetween;
      data.searchBetween = async (a, b, d) => {
        if (d === '2026-12-20') throw new Error('NOT_RECORDED');
        return real(a, b, d);
      };
      return buildPlanB(f.deps, { journey, snapshot: late, nowMs: NOW });
    };
    it('is mentioned when it could have supplied more candidates', async () => {
      const p = await run2(2);
      expect(p.options.length).toBe(2);
      expect(p.options[0]!.warnings.join(' ')).toMatch(/Train search for 2026-12-20 unavailable/);
    });
    it('is hidden when today already filled the list', async () => {
      const p = await run2(5);
      expect(p.options.length).toBe(5);
      expect(p.options[0]!.warnings.join(' ')).not.toMatch(/Train search/);
    });
  });

  it('explains a seat failure in plain words', async () => {
    const { p } = await run({ seatErrors: ['B:SL', 'B:CC'] });
    const w = p.options.find((o) => o.trainNo === 'B')!.warnings.join(' ');
    expect(w).toContain('irctc.dev has no seat answer for this train and date');
    expect(w).not.toMatch(/failed on every provider/);
  });

  it('returns no options when nothing qualifies', async () => {
    const { p } = await run({ trains: [] });
    expect(p.options).toEqual([]);
  });
});

describe('2.3 shared corridor cache', () => {
  const memCache = () => {
    const m = new Map<string, unknown>();
    return {
      m,
      cache: {
        get: async (k: string) => (m.has(k) ? { v: structuredClone(m.get(k)) } : undefined),
        set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)),
      },
    };
  };

  it("a second user's Plan B on the same corridor makes no gated calls and waits on no gate", async () => {
    const { cache } = memCache();
    const first = fake({ threeClasses: true });
    const p1 = await buildPlanB(
      { ...first.deps, corridor: cache },
      { journey, snapshot: snapshot(), nowMs: NOW },
    );
    expect(first.calls.some((c) => /^(board|fare|avail|vacant)/.test(c))).toBe(true);

    const second = fake({ threeClasses: true });
    let acquired = 0;
    const p2 = await buildPlanB(
      {
        ...second.deps,
        corridor: cache,
        gate: { acquire: async () => (acquired++, true) },
      },
      { journey: { ...journey, id: 'j2' }, snapshot: snapshot(), nowMs: NOW + 60_000 },
    );
    expect(second.calls.filter((c) => /^(board|fare|avail|vacant)/.test(c))).toEqual([]);
    expect(acquired).toBe(0);
    expect(p2.options.map((o) => [o.trainNo, o.seats, o.fares, o.platform?.number])).toEqual(
      p1.options.map((o) => [o.trainNo, o.seats, o.fares, o.platform?.number]),
    );
  });

  it('entries with a rate-limit skip are not stored, so the next build fetches them', async () => {
    const { cache, m } = memCache();
    const f = fake({ gateAllows: 2 }); // board + one fare, the rest skipped
    await buildPlanB({ ...f.deps, corridor: cache }, { journey, snapshot: snapshot(), nowMs: NOW });
    const stored = [...m.keys()].filter((k) => k.startsWith('CORRIDOR#NDLS#LKO#'));
    expect(stored.length).toBeLessThan(3);
    const again = fake();
    await buildPlanB(
      { ...again.deps, corridor: cache },
      { journey, snapshot: snapshot(), nowMs: NOW },
    );
    expect(again.calls.filter((c) => c.startsWith('fare:')).length).toBeGreaterThan(0);
  });

  it('warnings stored with an entry come back with it', async () => {
    const { cache } = memCache();
    const f = fake({ failFares: true });
    await buildPlanB({ ...f.deps, corridor: cache }, { journey, snapshot: snapshot(), nowMs: NOW });
    const again = fake({ failFares: true });
    const p = await buildPlanB(
      { ...again.deps, corridor: cache },
      { journey, snapshot: snapshot(), nowMs: NOW },
    );
    expect(again.calls.filter((c) => c.startsWith('fare:'))).toEqual([]);
    expect(p.options[0]!.warnings.some((w) => /Fare unavailable/.test(w))).toBe(true);
  });

  it('a broken cache only costs calls', async () => {
    const f = fake();
    const p = await buildPlanB(
      {
        ...f.deps,
        corridor: {
          get: async () => {
            throw new Error('ddb down');
          },
          set: async () => {
            throw new Error('ddb down');
          },
        },
      },
      { journey, snapshot: snapshot(), nowMs: NOW },
    );
    expect(p.options).toHaveLength(3);
  });
});

describe('2.2 guard refusals inside a Plan B', () => {
  it('a refused fare reads as a rate-limit skip and is not cached', async () => {
    const m = new Map<string, unknown>();
    const f = fake();
    const data = {
      ...f.deps.data,
      getFare: async () => {
        throw new Error('irctcdev rate window full (live: 9 per 60 s)');
      },
    } as unknown as TrainDataProvider;
    const p = await buildPlanB(
      {
        ...f.deps,
        data,
        corridor: { get: async () => undefined, set: async (k, v) => void m.set(k, v) },
      },
      { journey, snapshot: snapshot(), nowMs: NOW },
    );
    expect(p.options[0]!.warnings).toContain(
      'Fare unavailable (skipped to stay within our rate limit)',
    );
    expect([...m.keys()].filter((k) => k.includes('#LKO#'))).toEqual([]);
  });
});
