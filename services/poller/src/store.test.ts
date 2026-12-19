import { describe, expect, it } from 'vitest';
import { marshall } from '@aws-sdk/util-dynamodb';
import { docClient } from './store.js';
import { docClient as journeysDocClient } from '../../journeys/src/store.js';

// A snapshot before the train has reported: optional fields are undefined.
const reading = {
  at: '2026-12-19T01:00:00.000Z',
  leg1: { trainNo: '12006', delayMin: 0, lastReportedAt: undefined },
};

describe('DynamoDB clients', () => {
  it('drop undefined optional fields instead of failing the write (live replay crash, 2026-12-19)', () => {
    for (const make of [docClient, journeysDocClient]) {
      const opts = make().config.translateConfig?.marshallOptions;
      expect(opts?.removeUndefinedValues).toBe(true);
      expect(() => marshall(reading, opts)).not.toThrow();
    }
    expect(() => marshall(reading)).toThrow(/removeUndefinedValues/);
  });
});
