import { istInstant, type TrainSummary } from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import { searchDates, selectCandidates } from './candidates.js';

const t = (trainNo: string, departure: string, durationMin: number): TrainSummary => ({
  source: 'irctcdev',
  observedAt: '2026-12-19T00:00:00+05:30',
  trainNo,
  name: `T${trainNo}`,
  from: 'NDLS',
  to: 'LKO',
  departure,
  arrival: '00:00',
  durationMin,
  runningDays: [],
});
const D = '2026-12-19';
const at = (hhmm: string, date = D) => istInstant(date, hhmm);

describe('searchDates', () => {
  it('covers the next calendar day when the 12 h window crosses midnight', () => {
    expect(searchDates(at('10:00'))).toEqual(['2026-12-19']);
    expect(searchDates(at('15:00'))).toEqual(['2026-12-19', '2026-12-20']);
  });
});

describe('selectCandidates (F2.1)', () => {
  const from = at('11:05'); // leg 1 projected arrival + minimum transfer
  it('keeps trains departing at or after the earliest departure and within 12 h, best five by arrival', () => {
    const trains = [
      t('1', '10:50', 480), // too early
      t('2', '11:05', 500), // exactly at the earliest: allowed
      t('3', '12:00', 400),
      t('4', '13:00', 300),
      t('5', '15:00', 250),
      t('6', '17:00', 240),
      t('7', '19:00', 200),
      t('8', '23:30', 200), // beyond 12 h of 11:05
    ];
    const c = selectCandidates([{ date: D, trains }], from, []);
    expect(c.map((x) => x.summary.trainNo)).toEqual(['4', '3', '5', '2', '6']); // arrivals 18:00, 18:40, 19:10, 19:25, 21:00 (7 is sixth)
  });
  it('sorts by scheduled arrival, not departure', () => {
    const c = selectCandidates(
      [{ date: D, trains: [t('A', '12:00', 600), t('B', '14:00', 200)] }],
      from,
      [],
    );
    expect(c.map((x) => x.summary.trainNo)).toEqual(['B', 'A']); // B arrives 17:20, A 22:00
  });
  it('never offers the journey trains, and dedupes a train listed on two dates to its earliest run', () => {
    const c = selectCandidates(
      [
        {
          date: D,
          trains: [t('12006', '12:00', 100), t('15128', '13:00', 100), t('9', '20:00', 100)],
        },
        { date: '2026-12-20', trains: [t('9', '20:00', 100)] },
      ],
      from,
      ['12006', '15128'],
    );
    expect(c.map((x) => [x.summary.trainNo, x.date])).toEqual([['9', D]]);
  });
  it('arrival is departure + the provider duration (overnight trains roll over)', () => {
    const [c] = selectCandidates([{ date: D, trains: [t('N', '22:00', 505)] }], at('16:00'), []);
    expect(c!.arrivalMs).toBe(at('22:00') + 505 * 60_000);
  });
  it('returns nothing when nothing qualifies', () => {
    expect(selectCandidates([{ date: D, trains: [] }], from, [])).toEqual([]);
  });
});

describe('selectCandidates: duplicate listings', () => {
  it('treats two numbers with identical times as one train and keeps the lower number', () => {
    const c = selectCandidates(
      [
        {
          date: D,
          trains: [t('13292', '13:10', 490), t('12392', '13:10', 490), t('12420', '12:55', 515)],
        },
      ],
      at('11:05'),
      [],
    );
    expect(c.map((x) => x.summary.trainNo)).toEqual(['12392', '12420']);
  });
  it('does not merge trains that merely depart together', () => {
    const c = selectCandidates(
      [{ date: D, trains: [t('1', '13:10', 490), t('2', '13:10', 400)] }],
      at('11:05'),
      [],
    );
    expect(c).toHaveLength(2);
  });
});
