import { describe, expect, it } from 'vitest';
import { ageLabel, delayLabel, istTime, SOURCE_LABEL, STATE_LABEL } from './format';

describe('format', () => {
  const now = Date.parse('2026-12-20T10:00:00+05:30');
  it('ages', () => {
    expect(ageLabel('2026-12-20T10:00:00+05:30', now)).toBe('just now');
    expect(ageLabel('2026-12-20T09:57:00+05:30', now)).toBe('3 min ago');
    expect(ageLabel('2026-12-20T07:55:00+05:30', now)).toBe('2 h 5 min ago');
    expect(ageLabel('garbage', now)).toBe('time unknown');
    expect(ageLabel('2026-12-20T10:05:00+05:30', now)).toBe('just now'); // clock skew never shows a negative age
  });
  it('shows IST regardless of the browser timezone', () => {
    expect(istTime('2026-12-20T04:45:00Z')).toBe('10:15');
    expect(istTime('nope')).toBe('--:--');
  });
  it('delays and labels', () => {
    expect(delayLabel(0)).toBe('on time');
    expect(delayLabel(40.4)).toBe('40 min late');
    expect(delayLabel(-3)).toBe('3 min early');
    expect(SOURCE_LABEL.replay).toBe('REPLAY');
    expect(STATE_LABEL.LIKELY_MISSED).toBe('Likely to miss');
  });
});
