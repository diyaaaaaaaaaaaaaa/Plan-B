// SAMPLE Plan B for the dev preview, built ONLY from our recorded API responses in /fixtures.
// Times, seats, fares, platform, coach formation and stops are real; the scores are placeholders
// until Track A's ranking (A4) exists, and the preview page says so.
import type { GeoJsonFeature, PlanB, PlanBOption, RouteResponse, SourceAge } from '@fogmode/core';
import availability12420 from '../../../fixtures/irctcdev/availability_12420.json';
import between from '../../../fixtures/railradar/between_NDLS_LKO.json';
import coach12420 from '../../../fixtures/railradar/coach_position_12420_NDLS.json';
import fare12420 from '../../../fixtures/irctcdev/fare_12420.json';
import route12420 from '../../../fixtures/railradar/route_12420.json';

const DATE = '2026-12-19';
/** "13:10" on day 1/2 of the run → ISO instant (IST). */
const at = (hhmm: string, day: number) => {
  const d = new Date(`${DATE}T${hhmm}:00+05:30`);
  return new Date(d.getTime() + (day - 1) * 86_400_000).toISOString();
};
const rr = (fetchedAt: string): SourceAge => ({ source: 'railradar', observedAt: fetchedAt });
const ir = (fetchedAt: string): SourceAge => ({ source: 'irctcdev', observedAt: fetchedAt });

// Placeholder weights for the sample only: arrival counts most, then seats, fare, transfer.
const W = { arrival: 0.5, seats: 0.25, fare: 0.15, transfer: 0.1 };
const score = (arrival: number, seats: number, fare: number, transfer: number) => ({
  arrival,
  seats,
  fare,
  transfer,
  total:
    Math.round(
      (arrival * W.arrival + seats * W.seats + fare * W.fare + transfer * W.transfer) * 100,
    ) / 100,
});

function option(trainNo: string, rank: number, extra: Partial<PlanBOption>): PlanBOption {
  const t = between.body.data.trains.find((x) => x.train.number === trainNo)!;
  const dep = at(t.from.departure!, t.from.day);
  const arr = at(t.to.arrival!, t.to.day);
  return {
    rank,
    trainNo,
    trainName: t.train.name,
    boardAt: t.from.code,
    alightAt: t.to.code,
    departure: { scheduled: dep, projected: dep, delayMin: 0, ...rr(between.fetchedAt) },
    arrival: { scheduled: arr, projected: arr },
    durationMin: t.duration,
    seats: [],
    fares: [],
    stops: [],
    bookUrl: 'https://www.irctc.co.in/nget/train-search',
    score: score(0.5, 0.5, 0.5, 1),
    why: [],
    warnings: ['No live seat or fare data recorded for this train.'],
    ...extra,
  };
}

const a = availability12420.body;
const c = coach12420.body.data;

export const samplePlanB: PlanB = {
  generatedAt: between.fetchedAt,
  trigger: { state: 'LIKELY_MISSED', at: between.fetchedAt },
  options: [
    option('12392', 1, {
      score: score(1, 0.5, 0.5, 1),
      why: ['Earliest arrival in Lucknow.'],
    }),
    option('12420', 2, {
      seats: [
        {
          class: a.class,
          status: a.availability[0]!.status,
          type: a.availability[0]!.type,
          ...ir(availability12420.fetchedAt),
        },
      ],
      fares: fare12420.body.fares.map((f) => ({
        class: f.class,
        totalFare: f.totalFare,
        tatkal: false,
        ...ir(fare12420.fetchedAt),
      })),
      platform: { number: c.station.platform, tentative: true, ...rr(coach12420.fetchedAt) },
      coach: { formation: c.formation, platform: c.station.platform, ...rr(coach12420.fetchedAt) },
      stops: route12420.body.data.stops.map((s) => ({ code: s.code, name: s.name })),
      score: score(0.97, 0.3, 0.8, 1),
      why: ['Arrives 10 min after the fastest option.', 'Cheapest fare ₹210 (2S).'],
      warnings: [
        `${a.class} is waitlisted (${a.availability[0]!.status}) for ${a.availability[0]!.date}.`,
      ],
    }),
    option('12230', 3, {
      score: score(0.2, 0.5, 0.5, 1),
      why: ['Overnight: arrives next morning.'],
    }),
    option('12430', 4, {
      score: score(0.1, 0.5, 0.5, 1),
      why: ['Overnight: arrives next morning.'],
    }),
  ],
};

/** Real RailRadar route (GeoJSON line + stop coordinates) for 12420; the only route we recorded. */
export const sampleRoutes: Record<string, RouteResponse> = {
  '12420': {
    trainNo: '12420',
    // JSON imports type coordinates as number[][]; the recorded file is a GeoJSON LineString Feature.
    geometry: route12420.body.data.geojson as unknown as GeoJsonFeature,
    stops: route12420.body.data.stops.map((s) => ({
      code: s.code,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
    })),
  },
};
