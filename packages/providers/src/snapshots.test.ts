import { describe, expect, it } from 'vitest';
import {
  parseStamp,
  SnapshotFetcher,
  withSnapshots,
  type SnapshotRecord,
  type SnapshotStore,
} from './snapshots.js';
import { fixture } from './testing.js';

const DATE = '2026-12-20';
const ist = (hhmm: string) => Date.parse(`${DATE}T${hhmm}:00+05:30`);
const stampKey = (hhmm: string) => ist(hhmm);

function rec(
  kind: SnapshotRecord['kind'],
  fx: string,
  at: string,
  extra: Partial<SnapshotRecord> = {},
): SnapshotRecord {
  const f = fixture('irctcdev', fx);
  return {
    kind,
    path: '',
    fetchedAt: new Date(ist(at)).toISOString(),
    status: f.status,
    body: f.body,
    ...extra,
  };
}

/** In-memory store: files[stampHHmm][file] */
function memStore(files: Record<string, Record<string, SnapshotRecord>>): SnapshotStore {
  return {
    stamps: async () =>
      Object.keys(files)
        .map(stampKey)
        .sort((a, b) => a - b),
    get: async (_d, ms, file) => {
      const k = Object.keys(files).find((h) => stampKey(h) === ms)!;
      return files[k]![file] ?? null;
    },
  };
}
const base = {} as never; // never called in these tests

describe('parseStamp', () => {
  it('parses the compact UTC stamp', () => {
    expect(parseStamp('20261219T192339Z')).toBe(Date.parse('2026-12-19T19:23:39Z'));
    expect(parseStamp('meta.json')).toBeNull();
  });
});

describe('SnapshotFetcher / withSnapshots', () => {
  const files = {
    '09:00': {
      'board.json': rec('board', 'station_board_NDLS', '09:00'),
      'fare_12420.json': rec('fare', 'fare_12420', '09:00', { trainNo: '12420' }),
      'availability_12420_CC.json': rec('availability', 'availability_12420', '09:00', {
        trainNo: '12420',
        class: 'CC',
      }),
      'availability_12420_2S.json': {
        kind: 'availability',
        trainNo: '12420',
        class: '2S',
        path: '',
        fetchedAt: new Date(ist('09:00')).toISOString(),
        status: 400,
        body: { code: 'SEAT_AVAILABILITY_ERROR', message: 'Unable to process your request.' },
      } as SnapshotRecord,
    },
    '09:30': {
      'board.json': rec('board', 'station_board_NDLS', '09:30'),
    },
  };
  const make = (nowHHmm: string) => {
    const snaps = new SnapshotFetcher(memStore(files), DATE, () => ist(nowHHmm));
    return { snaps, p: withSnapshots(base, snaps) };
  };

  it('uses the newest snapshot at or before the virtual time', async () => {
    const early = make('09:10');
    await early.p.getStationBoard('NDLS', { hours: 8 });
    expect(early.snaps.notes()[0]).toContain('platforms as recorded at 09:00');
    const late = make('09:30'); // exactly at the snapshot counts
    await late.p.getStationBoard('NDLS', { hours: 8 });
    expect(late.snaps.notes()[0]).toContain('platforms as recorded at 09:30');
  });

  it("never serves a snapshot from the replay's future", async () => {
    const { p } = make('08:59');
    await expect(p.getStationBoard('NDLS', { hours: 8 })).rejects.toThrow(/NOT_RECORDED/);
  });

  it('falls back to an earlier snapshot for a file that was not taken every time', async () => {
    const { p, snaps } = make('09:40'); // 09:30 has only the board; fares come from 09:00
    const fares = await p.getFare('12420', 'NDLS', 'LKO', []);
    expect(fares.length).toBeGreaterThan(0);
    expect(snaps.notes()[0]).toContain('fares (fixed for the day) as recorded at 09:00');
  });

  it('serves fares from whichever snapshot of the day has them, even one after the virtual time', async () => {
    const { p, snaps } = make('08:00'); // before the only fare snapshot (09:00)
    const fares = await p.getFare('12420', 'NDLS', 'LKO', []);
    expect(fares.length).toBeGreaterThan(0);
    expect(snaps.notes()[0]).toContain('fares (fixed for the day) as recorded at 09:00');
    // ...but seats never come from the future
    await expect(p.getAvailability('12420', 'NDLS', 'LKO', '2026-12-20', ['CC'])).rejects.toThrow(
      /NOT_RECORDED/,
    );
  });

  it('maps recorded seats through the real mapper and replays recorded errors', async () => {
    const { p, snaps } = make('09:10');
    const ok = await p.getAvailability('12420', 'NDLS', 'LKO', '2026-12-22', ['CC']);
    expect(ok[0]).toMatchObject({ trainNo: '12420', class: 'CC' });
    await expect(p.getAvailability('12420', 'NDLS', 'LKO', '2026-12-20', ['2S'])).rejects.toThrow(
      /SEAT_AVAILABILITY_ERROR/,
    );
    expect(snaps.notes()[0]).toContain('seats as recorded at 09:00');
  });

  it('says so when a class was not recorded', async () => {
    const { p } = make('09:10');
    await expect(p.getAvailability('12420', 'NDLS', 'LKO', '2026-12-20', ['1A'])).rejects.toThrow(
      /NOT_RECORDED/,
    );
  });

  it('reports whether the day has any snapshots', async () => {
    expect(await new SnapshotFetcher(memStore({}), DATE, () => 0).hasData()).toBe(false);
    expect(await make('09:00').snaps.hasData()).toBe(true);
  });
});
