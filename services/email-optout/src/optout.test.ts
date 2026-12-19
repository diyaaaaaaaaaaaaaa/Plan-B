import { describe, expect, it } from 'vitest';
import { optOut, type OptOutToken, type Store } from './optout.js';

function mem(tokens: Record<string, OptOutToken>) {
  const done: OptOutToken[] = [];
  const store: Store = {
    getToken: async (t) => tokens[t],
    optOut: async (t) => void done.push(t),
  };
  return { store, done };
}
const TOKEN = 'abcdefghijklmnopqrstuvwx';

describe('optOut', () => {
  it('turns email off for the token owner', async () => {
    const m = mem({ [TOKEN]: { sub: 'u1', role: 'family' } });
    const r = await optOut(TOKEN, m.store);
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('no longer get these journey alerts');
    expect(m.done).toEqual([{ sub: 'u1', role: 'family' }]);
  });
  it('is safe to click twice', async () => {
    const m = mem({ [TOKEN]: { sub: 'u1', role: 'traveller' } });
    await optOut(TOKEN, m.store);
    expect((await optOut(TOKEN, m.store)).statusCode).toBe(200);
  });
  it('rejects malformed and unknown tokens', async () => {
    const m = mem({});
    expect((await optOut(undefined, m.store)).statusCode).toBe(400);
    expect((await optOut('<script>', m.store)).statusCode).toBe(400);
    expect((await optOut(TOKEN, m.store)).statusCode).toBe(404);
    expect(m.done).toEqual([]);
  });
});
