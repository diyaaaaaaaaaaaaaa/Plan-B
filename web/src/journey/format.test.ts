import { describe, expect, it } from 'vitest';
import type { LegSnapshot, RiskSnapshot } from '@fogmode/core';
import {
  ageLabel,
  delayLabel,
  istTime,
  connectionSummary,
  legStopped,
  tidyReason,
  SOURCE_LABEL,
  STATE_LABEL,
  trendLabel,
  trendMin,
} from './format';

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

  it('splits the projection into current delay and trend (10:15 + 36 late + 36 trend = 11:26)', () => {
    const leg = {
      scheduled: '2026-12-19T04:45:00Z',
      projected: '2026-12-19T05:56:00Z',
      delayMin: 36,
    } as LegSnapshot;
    expect(trendMin(leg)).toBe(35);
    expect(trendMin({ ...leg, projected: '2026-12-19T05:21:00Z' })).toBe(0);
    expect(trendLabel(35)).toBe('+35 min if the delay keeps growing');
    expect(trendLabel(-5)).toBe('5 min sooner if it keeps recovering');
    expect(trendLabel(0)).toBe('');
  });
  it('reads cancelled and short-terminated legs from the reasons', () => {
    const s = (codes: string[]) =>
      ({ reasons: codes.map((code) => ({ code, text: '' })) }) as unknown as RiskSnapshot;
    expect(legStopped(s(['LEG2_CANCELLED', 'LEG1_LATE']), 2)).toBe('cancelled');
    expect(legStopped(s(['LEG2_CANCELLED']), 1)).toBeNull();
    expect(legStopped(s(['LEG1_SHORT_TERMINATED']), 1)).toBe('short-terminated');
  });

  it('tidies risk-engine reason text', () => {
    expect(tidyReason("12006's delay is growing; trend adds 35.9 min by the interchange.")).toBe(
      "12006's delay is growing; trend adds 36 min by the interchange.",
    );
    expect(tidyReason('15128 last reported 380.9 min ago.')).toBe(
      '15128 last reported 6 h 21 min ago.',
    );
    expect(tidyReason('12006 last reported 28.2 min ago.')).toBe('12006 last reported 28 min ago.');
  });
  it('sums up the connection in one sentence', () => {
    const snap = {
      transferMin: 30,
      reasons: [],
      leg1: { trainNo: '12006', projected: '2026-12-19T05:56:00Z' },
      leg2: { trainNo: '12420', projected: '2026-12-19T06:05:00Z' },
    } as unknown as RiskSnapshot;
    const none = { 1: null, 2: null };
    expect(connectionSummary(snap, none, 'New Delhi')).toBe(
      '12006 should reach New Delhi at 11:26 and 12420 should leave at 11:35. That leaves 9 min to change trains; you need 30.',
    );
    expect(
      connectionSummary(
        { ...snap, leg2: { ...snap.leg2, projected: '2026-12-19T05:46:00Z' } },
        none,
        'New Delhi',
      ),
    ).toContain('12420 would leave 10 min before 12006 arrives.');
    expect(connectionSummary(snap, { 1: null, 2: 'cancelled' }, 'New Delhi')).toBe(
      "12420 is cancelled, so you can't make this connection.",
    );
  });
});
