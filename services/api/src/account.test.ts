import { describe, expect, it } from 'vitest';
import { deleteAccount, type AccountDeps } from './account.js';
import { route, type MoreDeps, type Store } from './routes.js';

function fakeAccount() {
  const calls: string[] = [];
  const d: AccountDeps = {
    journeyIds: async () => ['j1', 'j2'],
    deleteJourneyItems: async (id) => (calls.push(`items:${id}`), 5),
    deleteSchedule: async (id) => void calls.push(`schedule:${id}`),
    deleteVoiceNotes: async (id) => (calls.push(`voice:${id}`), 2),
    getProfile: async () => ({
      phone: '+919876543210',
      telegram: { chatId: '555' },
      familyContact: { phone: '+919811111111', telegram: { chatId: '777' } },
    }),
    deletePhoneLinks: async (_s, p) => void calls.push(`phones:${p.self},${p.family}`),
    deleteTelegramLinks: async (_s, c) => void calls.push(`telegram:${c.self},${c.family}`),
    deleteUserItems: async (sub) => (calls.push(`user:${sub}`), 3),
    deleteLogin: async (u) => void calls.push(`login:${u}`),
  };
  return { d, calls };
}

describe('delete my account (1.7)', () => {
  it('removes journeys (schedule first), voice notes, phone links, the user partition, then the login', async () => {
    const { d, calls } = fakeAccount();
    expect(await deleteAccount('u1', 'cog-u1', d)).toEqual({
      journeys: 2,
      items: 13,
      voiceNotes: 4,
    });
    expect(calls).toEqual([
      'schedule:j1',
      'voice:j1',
      'items:j1',
      'schedule:j2',
      'voice:j2',
      'items:j2',
      'phones:+919876543210,+919811111111',
      'telegram:555,777',
      'user:u1',
      'login:cog-u1',
    ]);
  });

  it('a failure stops before the login is deleted, so the user can sign in and retry', async () => {
    const { d, calls } = fakeAccount();
    d.deleteUserItems = async () => {
      throw new Error('ddb');
    };
    await expect(deleteAccount('u1', 'cog-u1', d)).rejects.toThrow('ddb');
    expect(calls).not.toContain('login:cog-u1');
  });
});

describe('push and account routes', () => {
  const store = {} as Store;
  const setup = () => {
    const saved: unknown[] = [];
    const removed: string[] = [];
    const { d } = fakeAccount();
    const more: MoreDeps = {
      pushPublicKey: async () => 'BPUB',
      savePush: async (sub, id, s) => void saved.push({ sub, id, s }),
      deletePush: async (_s, id) => void removed.push(id),
      account: d,
    };
    const call = (routeKey: string, body?: unknown, claims: Record<string, unknown> = {}) =>
      route(
        {
          routeKey,
          claims: { sub: 'u1', 'cognito:username': 'cog-u1', ...claims },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        store,
        '2026-12-22T10:00:00.000Z',
        more,
      );
    return { call, saved, removed };
  };
  const SUB = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: {
      p256dh:
        'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    },
  };

  it('serves the public VAPID key', async () => {
    const r = await setup().call('GET /push/key');
    expect(JSON.parse(r.body)).toEqual({ publicKey: 'BPUB' });
  });

  it('stores a subscription under a stable id; the same endpoint maps to the same id', async () => {
    const t = setup();
    expect((await t.call('POST /push/subscribe', SUB)).statusCode).toBe(201);
    await t.call('POST /push/subscribe', SUB);
    const ids = t.saved.map((x) => (x as { id: string }).id);
    expect(ids[0]).toHaveLength(32);
    expect(ids[0]).toBe(ids[1]);
    expect((await t.call('DELETE /push/subscribe', { endpoint: SUB.endpoint })).statusCode).toBe(
      200,
    );
    expect(t.removed).toEqual([ids[0]]);
  });

  it('rejects bad subscriptions', async () => {
    const t = setup();
    for (const b of [
      { ...SUB, endpoint: 'http://insecure.example/x' },
      { ...SUB, endpoint: 'not a url' },
      { endpoint: SUB.endpoint, keys: { p256dh: 'x y', auth: 'a' } },
      { endpoint: SUB.endpoint },
    ])
      expect((await t.call('POST /push/subscribe', b)).statusCode).toBe(400);
    expect(t.saved).toEqual([]);
  });

  it('DELETE /me needs the confirm word and the cognito user name', async () => {
    const t = setup();
    expect((await t.call('DELETE /me')).statusCode).toBe(400);
    expect((await t.call('DELETE /me', { confirm: 'yes' })).statusCode).toBe(400);
    expect(
      (await t.call('DELETE /me', { confirm: 'DELETE' }, { 'cognito:username': undefined }))
        .statusCode,
    ).toBe(400);
    const r = await t.call('DELETE /me', { confirm: 'DELETE' });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body).deleted).toMatchObject({ journeys: 2 });
  });
});
