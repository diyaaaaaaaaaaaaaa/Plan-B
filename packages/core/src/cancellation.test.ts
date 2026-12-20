import { describe, expect, it } from 'vitest';
import { cancellationEffect } from './cancellation.js';

const stops = ['A', 'B', 'C', 'D'].map((code, i) => ({ code, sequence: i + 1 }));
const info = (o: object) => ({
  source: 'irctcdev' as const,
  observedAt: '2026-12-20T00:00:00Z',
  trainNo: '1',
  trainName: 'T',
  startDate: '2026-12-20',
  type: 'fully_cancelled',
  ...o,
});

describe('cancellationEffect', () => {
  const s = { board: 'A', alight: 'C' };
  it('full cancellation (either provider wording)', () => {
    expect(cancellationEffect(info({}), s, stops)).toBe('cancelled');
    expect(cancellationEffect(info({ type: 'cancelled' }), s, stops)).toBe('cancelled');
  });
  it('partial: short-terminated only when the cancelled stretch covers board or alight', () => {
    const p = (cancelledFrom: string, cancelledTo: string) =>
      info({ type: 'partially_cancelled', cancelledFrom, cancelledTo });
    expect(cancellationEffect(p('C', 'D'), s, stops)).toBe('short-terminated');
    expect(cancellationEffect(p('D', 'D'), s, stops)).toBeNull();
    expect(cancellationEffect(p('Z', 'D'), s, stops)).toBeNull();
    expect(cancellationEffect(info({ type: 'partially_cancelled' }), s, stops)).toBeNull();
  });
  it('diverted, rescheduled and other types are ignored', () => {
    expect(cancellationEffect(info({ type: 'diverted' }), s, stops)).toBeNull();
  });
});
