import { describe, expect, it } from 'vitest';
import { listVoiceNotes, parseKey, type Store } from './notes.js';

const mem = (owner: string | undefined, keys: string[]): Store => ({
  ownerOf: async () => owner,
  listKeys: async () => keys,
  signedUrl: async (k) => `https://signed/${k}`,
});

describe('voice notes API', () => {
  it('parses alert time and state from the file name', () => {
    expect(parseKey('voice/j1/2026-12-20T04-51-00-000Z_LIKELY_MISSED.mp3')).toEqual({
      at: '2026-12-20T04:51:00.000Z',
      state: 'LIKELY_MISSED',
    });
    expect(parseKey('voice/j1/2026-12-20T04-51-00-000Z_LIKELY_MISSED.ogg')).toBeNull();
  });

  it("lists the caller's MP3 notes newest first with signed links", async () => {
    const r = await listVoiceNotes(
      'u1',
      'j1',
      mem('u1', [
        'voice/j1/2026-12-20T04-51-00-000Z_LIKELY_MISSED.mp3',
        'voice/j1/2026-12-20T04-51-00-000Z_LIKELY_MISSED.ogg',
        'voice/j1/2026-12-20T05-51-00-000Z_CANCELLED.mp3',
      ]),
    );
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body).notes).toEqual([
      {
        at: '2026-12-20T05:51:00.000Z',
        state: 'CANCELLED',
        url: 'https://signed/voice/j1/2026-12-20T05-51-00-000Z_CANCELLED.mp3',
      },
      {
        at: '2026-12-20T04:51:00.000Z',
        state: 'LIKELY_MISSED',
        url: 'https://signed/voice/j1/2026-12-20T04-51-00-000Z_LIKELY_MISSED.mp3',
      },
    ]);
  });

  it("never reveals someone else's journey", async () => {
    expect((await listVoiceNotes('u2', 'j1', mem('u1', ['x.mp3']))).statusCode).toBe(404);
    expect((await listVoiceNotes('u1', 'j9', mem(undefined, []))).statusCode).toBe(404);
    expect((await listVoiceNotes(undefined, 'j1', mem('u1', []))).statusCode).toBe(401);
  });
});
