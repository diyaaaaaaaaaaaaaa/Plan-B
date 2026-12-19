import { describe, expect, it } from 'vitest';
import {
  parseSeatStatus,
  PLANB_WEIGHTS,
  rankOrder,
  scoreCandidates,
  seatLikelihood,
  SEATS_UNKNOWN,
  type ScoreInput,
} from './planb.js';

const H = 3_600_000;
const base = 1_000 * H;
const c = (trainNo: string, o: Partial<ScoreInput> = {}): ScoreInput => ({
  trainNo,
  arrivalMs: base,
  slackMin: 30,
  fare: 500,
  seatStatuses: ['AVAILABLE-0010'],
  ...o,
});

describe('parseSeatStatus', () => {
  it.each([
    ['AVAILABLE-0042', { kind: 'available', n: 42 }],
    ['AVL 7', { kind: 'available', n: 7 }],
    ['RAC 12/RAC 5', { kind: 'rac', n: 5 }],
    ['GNWL 30/WL 24', { kind: 'waitlist', n: 24 }],
    ['RLWL 5/WL 3', { kind: 'waitlist', n: 3 }],
    ['WL 9', { kind: 'waitlist', n: 9 }],
    ['REGRET', { kind: 'unknown' }],
    ['', { kind: 'unknown' }],
  ])('%s', (s, want) => expect(parseSeatStatus(s)).toEqual(want));
});

describe('seatLikelihood', () => {
  it('orders confirmed > RAC > short waitlist > long waitlist > unknown-ish', () => {
    const v = (s: string) => seatLikelihood([s]);
    expect(v('AVAILABLE-0003')).toBe(1);
    expect(v('RAC 4')).toBe(0.6);
    expect(v('GNWL 5/WL 2')).toBeGreaterThan(v('GNWL 40/WL 30'));
    expect(v('GNWL 40/WL 30')).toBeGreaterThan(0);
    expect(v('WL 200')).toBe(0);
    expect(v('AVAILABLE-0000')).toBe(0);
  });
  it('takes the best class; no data is a neutral low value, not zero', () => {
    expect(seatLikelihood(['WL 30', 'AVAILABLE-0002'])).toBe(1);
    expect(seatLikelihood([])).toBe(SEATS_UNKNOWN);
    expect(seatLikelihood(['???'])).toBe(SEATS_UNKNOWN);
  });
});

describe('scoreCandidates', () => {
  it('weights sum to 1 and a perfect option scores 1', () => {
    expect(Object.values(PLANB_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(scoreCandidates([c('A')]).get('A')!.total).toBe(1);
  });
  it('arrival counts most: a much earlier train beats a cheaper, better-seated later one', () => {
    const s = scoreCandidates([
      c('EARLY', { arrivalMs: base, fare: 900, seatStatuses: ['GNWL 30/WL 20'] }),
      c('LATE', { arrivalMs: base + 5 * H, fare: 300, seatStatuses: ['AVAILABLE-0010'] }),
    ]);
    expect(s.get('EARLY')!.total).toBeGreaterThan(s.get('LATE')!.total);
  });
  it('arrival score falls linearly to 0 at 6 h behind the earliest', () => {
    const s = scoreCandidates([
      c('A'),
      c('B', { arrivalMs: base + 3 * H }),
      c('C', { arrivalMs: base + 9 * H }),
    ]);
    expect(s.get('A')!.arrival).toBe(1);
    expect(s.get('B')!.arrival).toBe(0.5);
    expect(s.get('C')!.arrival).toBe(0);
  });
  it('transfer feasibility: tight slack scores low, 30+ spare minutes scores 1, negative clamps to 0', () => {
    const s = scoreCandidates([
      c('A', { slackMin: 45 }),
      c('B', { slackMin: 15 }),
      c('C', { slackMin: -10 }),
    ]);
    expect([s.get('A')!.transfer, s.get('B')!.transfer, s.get('C')!.transfer]).toEqual([1, 0.5, 0]);
  });
  it('fare: cheapest 1, dearest 0, unknown neutral', () => {
    const s = scoreCandidates([
      c('A', { fare: 300 }),
      c('B', { fare: 900 }),
      c('C', { fare: null }),
    ]);
    expect([s.get('A')!.fare, s.get('B')!.fare, s.get('C')!.fare]).toEqual([1, 0, 0.5]);
  });
  it('is deterministic and the breakdown adds up to the total', () => {
    const inputs = [
      c('A', { arrivalMs: base + H, fare: 400 }),
      c('B', { fare: 800, seatStatuses: [] }),
    ];
    const a = scoreCandidates(inputs);
    expect(scoreCandidates([...inputs].reverse())).toEqual(a);
    for (const [, s] of a) {
      const sum =
        PLANB_WEIGHTS.arrival * s.arrival +
        PLANB_WEIGHTS.seats * s.seats +
        PLANB_WEIGHTS.transfer * s.transfer +
        PLANB_WEIGHTS.fare * s.fare;
      expect(Math.abs(sum - s.total)).toBeLessThan(0.002);
    }
  });
});

describe('rankOrder', () => {
  const sc = (total: number) => ({ total, arrival: 0, seats: 0, fare: 0, transfer: 0 });
  it('best score first; ties by earlier arrival then train number', () => {
    const r = rankOrder([
      { trainNo: '2', arrivalMs: 5, score: sc(0.5) },
      { trainNo: '1', arrivalMs: 5, score: sc(0.5) },
      { trainNo: '3', arrivalMs: 1, score: sc(0.5) },
      { trainNo: '4', arrivalMs: 9, score: sc(0.9) },
    ]);
    expect(r.map((x) => x.trainNo)).toEqual(['4', '3', '1', '2']);
  });
});
