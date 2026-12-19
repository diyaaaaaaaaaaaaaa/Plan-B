import { describe, expect, it } from 'vitest';
import { istIso, istInstant, parseIrctcTimestamp } from './dates.js';
import {
  cadenceMin,
  journeyFinished,
  rateExpression,
  scheduleName,
} from './polling.js';

const MIN = 60_000;
describe('poll cadence', () => {
  it('30 min beyond 3 h, 15 min between 1.5 and 3 h, 5 min in the final 90 min and after', () => {
    expect(cadenceMin(5 * 60 * MIN)).toBe(30);
    expect(cadenceMin(181 * MIN)).toBe(30);
    expect(cadenceMin(180 * MIN)).toBe(15);
    expect(cadenceMin(91 * MIN)).toBe(15);
    expect(cadenceMin(90 * MIN)).toBe(5);
    expect(cadenceMin(10 * MIN)).toBe(5);
    expect(cadenceMin(-20 * MIN)).toBe(5);
  });
});
describe('schedule expressions', () => {
  it('formats rate and one-time expressions', () => {
    expect(rateExpression(5)).toBe('rate(5 minutes)');
    expect(rateExpression(1)).toBe('rate(1 minute)');
    expect(scheduleName('abc')).toBe('poll-abc');
  });
});
describe('journeyFinished', () => {
  it('ends an hour after leg 2 departs (scheduled or projected, whichever is later)', () => {
    const dep = Date.parse('2026-12-19T11:35:00+05:30');
    expect(journeyFinished(dep + 59 * MIN, dep, dep)).toBe(false);
    expect(journeyFinished(dep + 61 * MIN, dep, dep)).toBe(true);
    expect(journeyFinished(dep + 61 * MIN, dep, dep + 30 * MIN)).toBe(false);
  });
});
describe('time helpers', () => {
  it('istIso formats with +05:30', () => {
    expect(istIso(Date.parse('2026-12-19T04:45:00Z'))).toBe('2026-12-19T10:15:00.000+05:30');
    expect(Date.parse(istIso(istInstant('2026-12-19', '10:15')))).toBe(
      istInstant('2026-12-19', '10:15'),
    );
  });
  it('parses irctc.dev timestamps as IST and rejects junk', () => {
    expect(parseIrctcTimestamp('18 Dec 2026 00:05')).toBe(Date.parse('2026-12-18T00:05:00+05:30'));
    expect(parseIrctcTimestamp('5 Jan 2027 9:30')).toBe(Date.parse('2027-01-05T09:30:00+05:30'));
    expect(parseIrctcTimestamp('nonsense')).toBeNull();
    expect(parseIrctcTimestamp('18 Foo 2026 00:05')).toBeNull();
  });
});
