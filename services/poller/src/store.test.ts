import { marshall } from '@aws-sdk/util-dynamodb';
import { describe, expect, it } from 'vitest';
import { MARSHALL_OPTIONS } from './store.js';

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
