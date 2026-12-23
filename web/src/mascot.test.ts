import { describe, expect, it } from 'vitest';
import type { RiskSnapshot, RiskState } from '@fogmode/core';
import { FRUSTRATED_WITHIN_MIN, moodFor, moodForSnapshot } from './Mascot';

const NOW = Date.parse('2026-12-20T05:00:00Z');
const at = (minFromNow: number) => new Date(NOW + minFromNow * 60_000).toISOString();

function snap(state: RiskState, leg2InMin: number, reasons: string[] = []): RiskSnapshot {
  return {
    state,
    leg2: { projected: at(leg2InMin) },
    reasons: reasons.map((code) => ({ code })),
  } as unknown as RiskSnapshot;
}

describe('moodFor (state only)', () => {
  it('maps each risk state', () => {
    expect(moodFor('SAFE')).toBe('happy');
    expect(moodFor('AT_RISK')).toBe('worried');
    expect(moodFor('LIKELY_MISSED')).toBe('sad');
    expect(moodFor('CANCELLED')).toBe('shocked');
    expect(moodFor(undefined)).toBe('happy');
  });
});

describe('moodForSnapshot', () => {
  it('is frustrated when a shaky connection leaves soon', () => {
    expect(moodForSnapshot(snap('AT_RISK', 20), NOW)).toBe('frustrated');
    expect(moodForSnapshot(snap('LIKELY_MISSED', FRUSTRATED_WITHIN_MIN), NOW)).toBe('frustrated');
  });

  it('stays calm far ahead of time or when the connection is safe', () => {
    expect(moodForSnapshot(snap('AT_RISK', 120), NOW)).toBe('worried');
    expect(moodForSnapshot(snap('LIKELY_MISSED', 120), NOW)).toBe('sad');
    expect(moodForSnapshot(snap('SAFE', 10), NOW)).toBe('happy');
  });

  it('thinks when data is limited or held', () => {
    expect(moodForSnapshot(snap('SAFE', 90, ['DATA_LIMITED']), NOW)).toBe('thinking');
    expect(moodForSnapshot(snap('SAFE', 90, ['HELD_LEG1']), NOW)).toBe('thinking');
  });

  it('is shocked by a cancellation and reacts to the final outcome', () => {
    expect(moodForSnapshot(snap('CANCELLED', 10), NOW)).toBe('shocked');
    expect(moodForSnapshot(snap('SAFE', -5), NOW, { kind: 'made' })).toBe('celebrating');
    expect(moodForSnapshot(snap('AT_RISK', -5), NOW, { kind: 'missed' })).toBe('sad');
  });
});
