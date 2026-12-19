import { describe, expect, it } from 'vitest';
import { NotSupportedError } from './errors.js';
import { RailRadarProvider } from './railradar.js';
import { fakeFetch, fixture } from './testing.js';

const make = (routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  return { f, p: new RailRadarProvider({ apiKey: 'test-key', fetch: f.fetch }) };
};

describe('RailRadarProvider', () => {
  it('live status: 12006 completed at NDLS, 24 min late, provider timestamp as observedAt', async () => {
    const { f, p } = make({ '/trains/12006/live': fixture('railradar', 'live_12006') });
    const s = await p.getLiveStatus('12006', '2026-12-19');
    expect(f.calls[0]!.url).toContain('/trains/12006/live?date=2026-12-19');
    expect(f.calls[0]!.headers.Authorization).toBe('Bearer test-key');
    expect(s).toMatchObject({
      source: 'railradar',
      runStatus: 'completed',
      delayMinutes: 24,
      observedAt: '2026-12-19T10:40:23+05:30',
      lastReportedAt: '2026-12-19T10:40:23+05:30',
      lastReportedStation: { code: 'NDLS', name: 'New Delhi' },
    });
    const ndls = s.stops.find((x) => x.code === 'NDLS')!;
    expect(ndls).toMatchObject({
      scheduledArrival: '2026-12-19T10:15:00+05:30',
      actualArrival: '2026-12-19T10:39:00+05:30',
      delayMinutes: 24,
      platform: '1',
    });
  });

  it('live status: cancelled run has exceptions and no stops', async () => {
    const { p } = make({ '/trains/15128/live': fixture('railradar', 'live_15128') });
    const s = await p.getLiveStatus('15128', '2026-12-19');
    expect(s.runStatus).toBe('cancelled');
    expect(s.delayMinutes).toBeNull();
    expect(s.stops).toEqual([]);
    expect(s.exceptions[0]).toMatchObject({ type: 'CANCELLED' });
  });

  it('schedule: CDG stop with 1-based days', async () => {
    const { p } = make({ '/trains/12006': fixture('railradar', 'train_12006') });
    const s = await p.getSchedule('12006');
    const cdg = s.stops.find((x) => x.code === 'CDG')!;
    expect(cdg).toMatchObject({ arrival: '06:45', departure: '06:53', departureDay: 1 });
    expect(s.runningDays.length).toBe(7);
  });

  it('between NDLS and LKO', async () => {
    const { p } = make({ '/trains/between/NDLS/LKO': fixture('railradar', 'between_NDLS_LKO') });
    const t = await p.searchBetween('NDLS', 'LKO', '2026-12-19');
    expect(t.length).toBeGreaterThan(0);
    expect(t[0]).toMatchObject({ from: 'NDLS', to: 'LKO', source: 'railradar' });
  });

  it('station board: expected platforms are tentative', async () => {
    const { p } = make({ '/stations/NDLS/live': fixture('railradar', 'station_live_NDLS') });
    const b = await p.getStationBoard('NDLS', { hours: 2 });
    expect(b.length).toBeGreaterThan(0);
    expect(b.every((e) => e.platformTentative)).toBe(true);
  });

  it('coach position for 12420 at NDLS; 404 gives null', async () => {
    const { p } = make({ '/coaches/NDLS': fixture('railradar', 'coach_position_12420_NDLS') });
    const c = await p.getCoachPosition('12420', 'NDLS');
    expect(c).toMatchObject({ platform: '12', stationCode: 'NDLS' });
    expect(c!.coaches[0]).toMatchObject({ position: 1, code: 'ENG' });
    const { p: p404 } = make({
      '/coaches/': { status: 404, body: { code: 'TRAIN_NOT_FOUND', message: 'x' } },
    });
    expect(await p404.getCoachPosition('99999', 'NDLS')).toBeNull();
  });

  it('route geometry is a GeoJSON LineString; 404 gives null', async () => {
    const { p } = make({ '/route': fixture('railradar', 'route_12420') });
    const g = await p.getRouteGeometry('12420');
    expect(g).toMatchObject({ type: 'Feature', geometry: { type: 'LineString' } });
    const { p: p404 } = make({
      '/route': { status: 404, body: { code: 'TRAIN_NOT_FOUND', message: 'x' } },
    });
    expect(await p404.getRouteGeometry('99999')).toBeNull();
  });

  it('cancellations filtered by start date, type lowercased', async () => {
    const fx = fixture('railradar', 'exceptions_cancelled');
    const { p } = make({ '/trains/exceptions': fx });
    const date = fx.body.data.trains[0].startDate;
    const out = await p.getCancellations(date);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((c) => c.startDate === date && c.type === c.type.toLowerCase())).toBe(true);
  });

  it('availability, vacant berths and fare are not supported', async () => {
    const { p } = make({});
    await expect(p.getAvailability()).rejects.toBeInstanceOf(NotSupportedError);
    await expect(p.getVacantBerths()).rejects.toBeInstanceOf(NotSupportedError);
    await expect(p.getFare()).rejects.toBeInstanceOf(NotSupportedError);
  });
});
