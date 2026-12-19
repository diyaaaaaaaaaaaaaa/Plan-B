import { describe, expect, it } from 'vitest';
import { addDays, dateAtStop, deriveStartDate, istDate } from './dates.js';

describe('start date (date the train left its source)', () => {
  it('same-day run: start date equals date at stop', () => {
    expect(deriveStartDate('2026-12-19', 1)).toBe('2026-12-19');
  });
  it('overnight: reaching LKO on the 20th on run day 2 means it started on the 19th', () => {
    expect(deriveStartDate('2026-12-20', 2)).toBe('2026-12-19');
  });
  it('crosses month and year boundaries', () => {
    expect(deriveStartDate('2027-01-01', 2)).toBe('2026-12-31');
    expect(deriveStartDate('2026-03-01', 3)).toBe('2026-02-27');
  });
  it('round-trips with dateAtStop', () => {
    expect(deriveStartDate(dateAtStop('2026-12-19', 3), 3)).toBe('2026-12-19');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('istDate uses IST', () => {
    expect(istDate(Date.parse('2026-12-19T19:00:00Z'))).toBe('2026-12-20');
  });
});
