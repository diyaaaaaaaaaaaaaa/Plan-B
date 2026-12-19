import { describe, expect, it } from 'vitest';
import { NotSupportedError, ProviderError } from './errors.js';
import { IrctcDevProvider } from './irctcdev.js';
import { fakeFetch, fixture } from './testing.js';

const NOW = Date.parse('2026-12-19T08:00:00Z');
const make = (routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  return { f, p: new IrctcDevProvider({ apiKey: 'test-key', fetch: f.fetch, now: () => NOW }) };
};

describe('IrctcDevProvider', () => {
  it('live status: not-started train, station names only, observedAt = fetch time', async () => {
    const { f, p } = make({ '/api/v1/live/12420': fixture('irctcdev', 'live_12420') });
    const s = await p.getLiveStatus('12420', '2026-12-19');
    expect(f.calls[0]!.url).toContain('/api/v1/live/12420?date=2026-12-19');
    expect(f.calls[0]!.headers['x-api-key']).toBe('test-key');
    expect(s).toMatchObject({
      source: 'irctcdev',
      runStatus: 'not-started',
      delayMinutes: null,
      observedAt: '2026-12-19T08:00:00.000Z',
    });
    expect(s.lastReportedStation).toEqual({ name: 'New Delhi' });
    expect(s.lastReportedAt).toBe('2026-12-18T00:05:00.000+05:30'); // lastUpdated '18 Dec 2026 00:05' read as IST
    expect(s.stops.length).toBeGreaterThan(10);
    expect(s.stops[0]!.code).toBeUndefined();
  });

  it('live status 404 NO_LIVE_DATA becomes a ProviderError', async () => {
    const { p } = make({ '/api/v1/live/15128': fixture('irctcdev', 'live_15128') });
    await expect(p.getLiveStatus('15128', '2026-12-19')).rejects.toMatchObject({
      name: 'ProviderError',
      status: 404,
      code: 'NO_LIVE_DATA',
    });
  });

  it('station board: platforms are always tentative', async () => {
    const { p } = make({ '/live/station/NDLS': fixture('irctcdev', 'station_board_NDLS') });
    const b = await p.getStationBoard('NDLS', { hours: 2 });
    expect(b.length).toBeGreaterThan(0);
    expect(b.every((e) => e.platformTentative === true && e.source === 'irctcdev')).toBe(true);
    const gomti = b.find((e) => e.trainNo === '12420')!;
    expect(gomti.platform).toBe('12');
  });

  it('search between CDG and NDLS finds 12006', async () => {
    const { p } = make({
      '/trains/search?from=CDG&to=NDLS': fixture('irctcdev', 'search_CDG_NDLS'),
    });
    const t = (await p.searchBetween('CDG', 'NDLS', '2026-12-19')).find(
      (x) => x.trainNo === '12006',
    )!;
    expect(t).toMatchObject({ departure: '06:53', arrival: '10:15', from: 'CDG', to: 'NDLS' });
    expect(t.runningDays).toContain('sat');
  });

  it('schedule: 1-based run days, overnight 15128 rolls to day 2 after midnight', async () => {
    const { p } = make({ '/trains/15128': fixture('irctcdev', 'train_15128') });
    const s = await p.getSchedule('15128');
    const ndls = s.stops.find((x) => x.code === 'NDLS')!;
    expect(ndls).toMatchObject({ departure: '11:35', departureDay: 1, arrival: undefined });
    const mcda = s.stops.find((x) => x.code === 'MCDA')!;
    expect(mcda).toMatchObject({ arrival: '00:01', arrivalDay: 2, departureDay: 2 });
  });

  it('availability: sends DD-MM-YYYY and one call per class', async () => {
    const { f, p } = make({ '/availability': fixture('irctcdev', 'availability_12420') });
    const a = await p.getAvailability('12420', 'NDLS', 'LKO', '2026-12-22', ['CC']);
    expect(f.calls[0]!.url).toContain('date=22-12-2026');
    expect(f.calls[0]!.url).toContain('class=CC');
    expect(a[0]).toMatchObject({ class: 'CC', quota: 'GN', source: 'irctcdev' });
    expect(a[0]!.entries[0]).toMatchObject({ date: '2026-12-22', type: 'WAITLIST' });
  });

  it('vacant berths: summary when the chart is prepared, null otherwise', async () => {
    const fx = fixture('irctcdev', 'chart_vacant_12420');
    const { p } = make({ '/chart-vacant': fx });
    const v = await p.getVacantBerths('12420', '2026-12-19', 'NDLS', 'LKO');
    expect(v).toMatchObject({ phase: 'FIRST_CHART', total: fx.body.totalVacantBerths });
    const notPrepared = structuredClone(fx);
    notPrepared.body.chartStatus.isChartPrepared = false;
    const { p: p2 } = make({ '/chart-vacant': notPrepared });
    expect(await p2.getVacantBerths('12420', '2026-12-19', 'NDLS', 'LKO')).toBeNull();
  });

  it('fare: filters classes, GN is not tatkal', async () => {
    const fx = fixture('irctcdev', 'fare_12420');
    const { p } = make({ '/fare': fx });
    const all = await p.getFare('12420', 'NDLS', 'LKO', []);
    expect(all.length).toBe(fx.body.fares.length);
    const cc = await p.getFare('12420', 'NDLS', 'LKO', ['CC']);
    expect(cc.every((x) => x.class === 'CC' && !x.tatkal)).toBe(true);
  });

  it('cancellations: filtered by run start date (DD-MM-YYYY -> ISO)', async () => {
    const fx = fixture('irctcdev', 'cancelled');
    const { p } = make({ '/trains/cancelled': fx });
    const first = fx.body.trains[0];
    const iso = first.startDate.split('-').reverse().join('-');
    const out = await p.getCancellations(iso);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((c) => c.startDate === iso)).toBe(true);
    expect(await p.getCancellations('1999-01-01')).toEqual([]);
  });

  it('coach position and route geometry are not supported', async () => {
    const { p } = make({});
    await expect(p.getCoachPosition()).rejects.toBeInstanceOf(NotSupportedError);
    await expect(p.getRouteGeometry()).rejects.toBeInstanceOf(NotSupportedError);
  });

  it('network failure becomes ProviderError', async () => {
    const p = new IrctcDevProvider({
      apiKey: 'k',
      fetch: (async () => {
        throw new TypeError('boom');
      }) as typeof fetch,
    });
    await expect(p.getSchedule('12420')).rejects.toBeInstanceOf(ProviderError);
  });
});
