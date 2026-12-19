import { describe, expect, it } from 'vitest';
import type { FareInfo } from '@fogmode/core';
import { cheapestFare, dayShift, durationLabel, scorePct, seatTone } from './planb';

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
