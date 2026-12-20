import { marshall } from '@aws-sdk/util-dynamodb';
import { describe, expect, it } from 'vitest';
import { docClient as journeysDocClient } from '../../journeys/src/store.js';
import { docClient, MARSHALL_OPTIONS } from './store.js';

describe('poller store marshalling', () => {
  // A reading before the train has reported anywhere has no station and no RailRadar reason.
  const reading = {
    leg1: { delayMinutes: null, lastReportedStation: undefined, railradarReason: undefined },
  };
  it('would throw on undefined optional fields without the option', () => {
    expect(() => marshall(reading)).toThrow(/removeUndefinedValues/);
  });
  it('drops them with the store options', () => {
    expect(marshall(reading, MARSHALL_OPTIONS)).toEqual({
      leg1: { M: { delayMinutes: { NULL: true } } },
    });
  });
});

// A snapshot before the train has reported: optional fields are undefined.
const snapshot = {
  at: '2026-12-19T01:00:00.000Z',
  leg1: { trainNo: '12006', delayMin: 0, lastReportedAt: undefined },
};

describe('DynamoDB clients', () => {
  it('drop undefined optional fields instead of failing the write (live replay crash, 2026-12-19)', () => {
    for (const make of [docClient, journeysDocClient]) {
      const opts = make().config.translateConfig?.marshallOptions;
      expect(opts?.removeUndefinedValues).toBe(true);
      expect(() => marshall(snapshot, opts)).not.toThrow();
    }
    expect(() => marshall(snapshot)).toThrow(/removeUndefinedValues/);
  });
});
