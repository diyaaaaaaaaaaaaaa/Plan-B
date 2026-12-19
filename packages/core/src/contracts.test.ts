import { describe, expect, it } from 'vitest';
import {
  ApiRoutes,
  CHANNELS,
  DEFAULT_MIN_TRANSFER_MIN,
  Keys,
  REPLAY_SPEEDS,
  SkPrefix,
  type AlertEvent,
  type CreateJourneyRequest,
  type GetJourneyResponse,
  type Journey,
} from './contracts.js';

describe('contracts: keys', () => {
  const at = '2026-12-19T10:00:00.000+05:30';
  it('journey items share one partition and sort by timestamp within a prefix', () => {
    const id = 'j1';
    const pk = Keys.journeyPartition(id);
    for (const k of [
      Keys.journeyMeta(id),
      Keys.reading(id, at),
      Keys.state(id, at),
      Keys.planB(id, at),
      Keys.notify(id, at, 'email', 'family'),
    ]) {
      expect(k.PK).toBe(pk);
    }
    expect(Keys.reading(id, at).SK.startsWith(SkPrefix.reading)).toBe(true);
    expect(Keys.state(id, at).SK.startsWith(SkPrefix.state)).toBe(true);
    expect(Keys.notify(id, at, 'whatsapp', 'traveller').SK.startsWith(SkPrefix.notify)).toBe(true);
    expect(Keys.state(id, '2026-12-19T09:00:00.000+05:30').SK < Keys.state(id, at).SK).toBe(true);
  });
  it('a user is reachable by profile key and by GSI1', () => {
    expect(Keys.userProfile('abc')).toEqual({ PK: 'USER#abc', SK: 'PROFILE' });
    expect(Keys.journeyByUser('abc', at)).toEqual({ GSI1PK: 'USER#abc', GSI1SK: `JOURNEY#${at}` });
  });
  it('profile keys match the F1.1 profile API', () => {
    expect(Keys.userProfile('x')).toEqual({ PK: 'USER#x', SK: 'PROFILE' });
  });
});

describe('contracts: shapes compile and carry the agreed fields', () => {
  it('a create request, journey and alert can be written down', () => {
    const req: CreateJourneyRequest = {
      leg1: { trainNo: '12006', from: 'CDG', to: 'NDLS', startDate: '2026-12-19' },
      leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO', startDate: '2026-12-19' },
      familyContact: { name: 'Papa', phone: '+919876543210', email: 'papa@example.com' },
      mode: 'replay',
      replay: { recordedDate: '2026-12-19', speed: 60 },
    };
    const j: Pick<Journey, 'mode' | 'minTransferMin' | 'interchange'> = {
      mode: req.mode!,
      minTransferMin: DEFAULT_MIN_TRANSFER_MIN,
      interchange: req.leg1.to,
    };
    const partial: Partial<AlertEvent> = {
      kind: 'STATE_CHANGE',
      previousState: 'SAFE',
      state: 'AT_RISK',
    };
    const res: Pick<GetJourneyResponse, 'latest' | 'history' | 'planB'> = {
      latest: null,
      history: [],
      planB: null,
    };
    expect(j.interchange).toBe('NDLS');
    expect(partial.state).toBe('AT_RISK');
    expect(res.latest).toBeNull();
  });
  it('constants', () => {
    expect(REPLAY_SPEEDS).toEqual([1, 10, 60]);
    expect(CHANNELS).toEqual(['whatsapp', 'email']);
    expect(DEFAULT_MIN_TRANSFER_MIN).toBe(30);
    expect(Object.keys(ApiRoutes)).toContain('choose');
  });
});
