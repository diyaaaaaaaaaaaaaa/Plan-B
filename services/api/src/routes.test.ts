import { describe, expect, it } from 'vitest';
import type { Profile } from './profile.js';
import { route, type Req, type Store } from './routes.js';

function memStore() {
  const m = new Map<string, Profile>();
  const store: Store = {
    getProfile: async (s) => m.get(s),
    createProfile: async (s, p) => (m.has(s) ? m.get(s)! : (m.set(s, p), p)),
    updateProfile: async (s, patch) => {
      const next = { ...m.get(s)!, ...patch };
      m.set(s, next);
      return next;
    },
  };
  return { m, store };
}
const NOW = '2026-12-19T10:00:00.000Z';
const as = (sub: string, routeKey: string, body?: unknown): Req => ({
  routeKey,
  claims: { sub, email: `${sub}@example.com`, phone_number: '+919876543210' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

describe('profile routes', () => {
  it('rejects requests without a verified sub', async () => {
    const { store } = memStore();
    expect(
      (await route({ routeKey: 'GET /profile', claims: undefined, body: undefined }, store, NOW))
        .statusCode,
    ).toBe(401);
    expect(
      (await route({ routeKey: 'GET /profile', claims: {}, body: undefined }, store, NOW))
        .statusCode,
    ).toBe(401);
  });

  it('first GET creates a profile from the token claims with email on, WhatsApp off', async () => {
    const { store, m } = memStore();
    const r = await route(as('u1', 'GET /profile'), store, NOW);
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({
      email: 'u1@example.com',
      phone: '+919876543210',
      emailAlerts: true,
      whatsappAlerts: false,
    });
    expect(m.has('u1')).toBe(true);
  });

  it('PUT updates only the channel preferences', async () => {
    const { store } = memStore();
    await route(as('u1', 'GET /profile'), store, NOW);
    const r = await route(
      as('u1', 'PUT /profile', { whatsappAlerts: true, emailAlerts: false }),
      store,
      '2026-12-19T11:00:00.000Z',
    );
    expect(JSON.parse(r.body)).toMatchObject({
      whatsappAlerts: true,
      emailAlerts: false,
      updatedAt: '2026-12-19T11:00:00.000Z',
      createdAt: NOW,
    });
  });

  it('users only ever see and change their own profile', async () => {
    const { store } = memStore();
    await route(as('u1', 'GET /profile'), store, NOW);
    await route(as('u2', 'PUT /profile', { emailAlerts: false }), store, NOW);
    const u1 = JSON.parse((await route(as('u1', 'GET /profile'), store, NOW)).body);
    const u2 = JSON.parse((await route(as('u2', 'GET /profile'), store, NOW)).body);
    expect(u1.emailAlerts).toBe(true);
    expect(u2.emailAlerts).toBe(false);
    expect(u2.email).toBe('u2@example.com');
  });

  it('validates the body', async () => {
    const { store } = memStore();
    for (const body of [{ email: 'x@y.z' }, { emailAlerts: 'yes' }, {}, [], 'str']) {
      expect((await route(as('u1', 'PUT /profile', body), store, NOW)).statusCode).toBe(400);
    }
    const bad = await route({ ...as('u1', 'PUT /profile'), body: '{not json' }, store, NOW);
    expect(bad.statusCode).toBe(400);
  });

  it('unknown route is 404', async () => {
    expect((await route(as('u1', 'DELETE /profile'), memStore().store, NOW)).statusCode).toBe(404);
  });
});
