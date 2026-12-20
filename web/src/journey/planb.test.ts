import { describe, expect, it } from 'vitest';
import type { FareInfo, PlanBOption } from '@fogmode/core';
import {
  cheapestFare,
  chipsFor,
  dayShift,
  durationLabel,
  durationShort,
  filterSort,
  platformLine,
  scorePct,
  seatsLine,
  spareLine,
  seatLabel,
  seatTone,
  spareMin,
} from './planb';

const src = { source: 'irctcdev' as const, observedAt: '2026-12-19T07:14:46.498Z' };

describe('planb helpers', () => {
  it('colours seats from the provider type', () => {
    expect(seatTone('AVAILABLE')).toBe('available');
    expect(seatTone('RAC')).toBe('rac');
    expect(seatTone('WAITLIST')).toBe('waitlist');
    expect(seatTone('NOT AVAILABLE')).toBe('none');
    expect(seatTone('REGRET')).toBe('none');
    expect(seatTone('something new')).toBe('unknown');
  });
  it('finds the cheapest regular fare, ignoring Tatkal', () => {
    const fares: FareInfo[] = [
      { class: '2A', totalFare: 1270, tatkal: false, ...src },
      { class: '2S', totalFare: 210, tatkal: false, ...src },
      { class: '2S', totalFare: 150, tatkal: true, ...src },
    ];
    expect(cheapestFare(fares)?.class).toBe('2S');
    expect(cheapestFare(fares)?.totalFare).toBe(210);
    expect(cheapestFare([])).toBeUndefined();
  });
  it('formats scores, durations and overnight arrivals', () => {
    expect(scorePct(0.834)).toBe(83);
    expect(scorePct(1.4)).toBe(100);
    expect(durationLabel(515)).toBe('8 h 35 min');
    expect(durationLabel(480)).toBe('8 h');
    expect(durationLabel(45)).toBe('45 min');
    // 22:00 IST departure, 06:40 IST arrival next day
    expect(dayShift('2026-12-19T16:30:00Z', '2026-12-20T01:10:00Z')).toBe('+1 day');
    expect(dayShift('2026-12-19T07:25:00Z', '2026-12-19T16:00:00Z')).toBe('');
  });
});

const fare = (cls: string, totalFare: number, tatkal = false): FareInfo => ({
  class: cls,
  totalFare,
  tatkal,
  ...src,
});
const seat = (cls: string, status: string, type: string) => ({
  class: cls,
  status,
  type,
  ...src,
});
const opt = (
  rank: number,
  dep: string,
  fares: FareInfo[],
  seats: ReturnType<typeof seat>[],
): PlanBOption =>
  ({
    rank,
    trainNo: `T${rank}`,
    departure: { projected: dep },
    fares,
    seats,
  }) as unknown as PlanBOption;

describe('class chips', () => {
  it('labels seat status in words, never colour alone', () => {
    expect(seatLabel({ status: 'AVAILABLE-0042', type: 'AVAILABLE' })).toEqual({
      tone: 'available',
      text: 'AVL 42',
      note: 'Available',
    });
    expect(seatLabel({ status: 'RAC 6/RAC 2', type: 'RAC' }).text).toBe('RAC 6');
    expect(seatLabel({ status: 'GNWL 30/WL 24', type: 'WAITLIST' })).toEqual({
      tone: 'waitlist',
      text: 'GNWL 30',
      note: 'Waitlist',
    });
    expect(seatLabel({ status: 'REGRET', type: 'REGRET' })).toMatchObject({
      text: 'Regret',
      note: 'No more booking',
    });
    expect(seatLabel({ status: 'NOT AVAILABLE', type: 'NOT AVAILABLE' }).text).toBe(
      'Not available',
    );
    expect(seatLabel({ status: '??', type: 'weird' })).toEqual({
      tone: 'unknown',
      text: '—',
      note: 'No seat data',
    });
  });
  it('one chip per fare class, cheapest first; classes without a seat answer have no seat', () => {
    const chips = chipsFor(
      opt(
        1,
        'x',
        [fare('3A', 1400), fare('SL', 300), fare('SL', 200, true), fare('CC', 900)],
        [seat('SL', 'AVAILABLE-0010', 'AVAILABLE')],
      ),
    );
    expect(chips.map((c) => c.class)).toEqual(['SL', 'CC', '3A']);
    expect(chips[0]).toMatchObject({ fare: 300, tatkal: false });
    expect(chips[0]!.seat?.label.text).toBe('AVL 10');
    expect(chips[1]!.seat).toBeUndefined();
  });
  it('keeps a Tatkal-only fare marked as Tatkal', () => {
    expect(chipsFor(opt(1, 'x', [fare('3A', 1700, true)], []))[0]).toMatchObject({ tatkal: true });
  });
});

describe('filters and sort', () => {
  const a = opt(
    1,
    '2026-12-20T13:00:00+05:30',
    [fare('SL', 300), fare('3A', 800)],
    [seat('SL', 'GNWL 5/WL 3', 'WAITLIST'), seat('3A', 'AVAILABLE-0003', 'AVAILABLE')],
  );
  const b = opt(
    2,
    '2026-12-20T12:00:00+05:30',
    [fare('SL', 250)],
    [seat('SL', 'AVAILABLE-0020', 'AVAILABLE')],
  );
  const c = opt(3, '2026-12-20T14:00:00+05:30', [fare('CC', 900)], []);
  const all = [c, b, a];
  const f = { availableOnly: false, acOnly: false, sort: 'best' as const };
  it('sorts by best match, departure and fare', () => {
    expect(filterSort(all, f).map((o) => o.rank)).toEqual([1, 2, 3]);
    expect(filterSort(all, { ...f, sort: 'departure' }).map((o) => o.rank)).toEqual([2, 1, 3]);
    expect(filterSort(all, { ...f, sort: 'fare' }).map((o) => o.rank)).toEqual([2, 1, 3]);
  });
  it('available only drops waitlisted and unknown trains; AC only needs an AC class', () => {
    expect(filterSort(all, { ...f, availableOnly: true }).map((o) => o.rank)).toEqual([1, 2]);
    expect(filterSort(all, { ...f, acOnly: true }).map((o) => o.rank)).toEqual([1, 3]);
    expect(filterSort(all, { ...f, acOnly: true, availableOnly: true }).map((o) => o.rank)).toEqual(
      [1],
    );
  });
  it('spare time at the interchange', () => {
    expect(spareMin('2026-12-20T10:55:00+05:30', '2026-12-20T12:55:00+05:30')).toBe(120);
  });
});

describe('fixed card lines', () => {
  const o = (seats: ReturnType<typeof seat>[]) => ({ seats, platform: undefined });
  const NOW = Date.parse('2026-12-20T10:00:00+05:30');
  it('the seats line says what the data is, or that there is none', () => {
    const at = (t: string) => ({
      ...seat('SL', 'AVAILABLE-0001', 'AVAILABLE'),
      observedAt: `2026-12-20T${t}:00+05:30`,
    });
    expect(seatsLine(o([]), NOW, false)).toBe(
      'Seats: no answer from irctc.dev for this train today',
    );
    expect(seatsLine(o([at('09:59')]), NOW, false)).toBe('Seats fetched just now');
    expect(seatsLine(o([at('09:20')]), NOW, false)).toBe('Seats as of 09:20 IST');
    expect(seatsLine(o([at('09:20'), at('09:31')]), NOW, true)).toBe('Seats as recorded at 09:31');
  });
  it('platform and time-at-interchange rows always have text', () => {
    expect(platformLine({ platform: undefined })).toBe('Platform not announced yet');
    expect(platformLine({ platform: { number: '12', tentative: true, ...src } })).toBe(
      'Platform 12 (expected)',
    );
    expect(spareLine('New Delhi', undefined, 'x')).toBe('Time at New Delhi: not available');
    expect(spareLine('New Delhi', '2026-12-20T10:55:00+05:30', '2026-12-20T12:55:00+05:30')).toBe(
      '120 min at New Delhi after train 1',
    );
    expect(spareLine('New Delhi', '2026-12-20T13:00:00+05:30', '2026-12-20T12:55:00+05:30')).toBe(
      'Leaves 5 min before train 1 reaches New Delhi',
    );
  });
});

it('compact duration', () => {
  expect(durationShort(515)).toBe('8h 35m');
  expect(durationShort(480)).toBe('8h');
  expect(durationShort(45)).toBe('45m');
});
