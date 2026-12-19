import { describe, expect, it } from 'vitest';
import type { ProfileFamilyContact, OptinCode, WhatsAppChannel, Who } from '@fogmode/notify';
import { route, type ProfileView, type Store } from './routes.js';

const cfg = { sender: '+17372508034', joinPhrase: 'join twilio-trial' };
const now = new Date('2026-12-20T10:00:00Z');

function memStore(profile?: ProfileView) {
  const codes = new Map<string, OptinCode>();
  const deleted: string[] = [];
  const store: Store = {
    async getProfile() {
      return profile;
    },
    async setChannel(_sub, who: Who, ch: WhatsAppChannel) {
      if (who === 'self') profile!.whatsapp = ch;
      else profile!.familyContact!.whatsapp = ch;
    },
    async setFamily(_sub, f: ProfileFamilyContact | null) {
      if (f) profile!.familyContact = f;
      else delete profile!.familyContact;
    },
    async putOptinCode(c) {
      if (codes.has(c.code)) return false;
      codes.set(c.code, c);
      return true;
    },
    async deletePhoneLink(phone, _sub, who) {
      deleted.push(`${phone}:${who}`);
    },
  };
  return { store, codes, deleted, profile: () => profile };
}

const call = (store: Store, routeKey: string, body?: unknown, sub: string | null = 'u1') =>
  route(
    {
      routeKey,
      sub: sub ?? undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    store,
    cfg,
    now,
  ).then((r) => ({ status: r.statusCode, data: JSON.parse(r.body) }));

describe('whatsapp opt-in routes', () => {
  it('rejects callers without a sub, and users without a profile', async () => {
    expect(
      (await call(memStore({ phone: '+919876543210' }).store, 'GET /whatsapp', undefined, null))
        .status,
    ).toBe(401);
    expect((await call(memStore().store, 'GET /whatsapp')).status).toBe(409);
  });

  it('shows a blank, closed channel before opt-in', async () => {
    const { data } = await call(memStore({ phone: '+919876543210' }).store, 'GET /whatsapp');
    expect(data.self).toMatchObject({
      phone: '+919876543210',
      verified: false,
      optedIn: false,
      window: { open: false },
    });
    expect(data.joinLink).toBe('https://wa.me/17372508034?text=join%20twilio-trial');
    expect(data.family).toBeNull();
  });

  it('needs consent, then issues a START code for the profile phone and stores consentAt', async () => {
    const m = memStore({ phone: '+919876543210' });
    expect((await call(m.store, 'POST /whatsapp/optin', { who: 'self' })).status).toBe(400);
    const { status, data } = await call(m.store, 'POST /whatsapp/optin', {
      who: 'self',
      consent: true,
    });
    expect(status).toBe(200);
    expect(data.code).toMatch(/^\d{4}$/);
    expect(data.startLink).toBe(`https://wa.me/17372508034?text=START%20${data.code}`);
    expect(m.codes.get(data.code)).toMatchObject({
      sub: 'u1',
      who: 'self',
      phone: '+919876543210',
      expiresAt: '2026-12-21T10:00:00.000Z',
    });
    expect(m.profile()!.whatsapp).toEqual({
      verified: false,
      optedIn: false,
      consentAt: now.toISOString(),
    });
  });

  it('keeps the first consent time when a new code is requested', async () => {
    const m = memStore({
      phone: '+919876543210',
      whatsapp: { verified: true, optedIn: true, consentAt: '2026-12-01T00:00:00Z' },
    });
    await call(m.store, 'POST /whatsapp/optin', { who: 'self', consent: true });
    expect(m.profile()!.whatsapp).toMatchObject({
      verified: true,
      consentAt: '2026-12-01T00:00:00Z',
    });
  });

  it('opt-out keeps verification but stops alerts', async () => {
    const m = memStore({ phone: '+919876543210', whatsapp: { verified: true, optedIn: true } });
    await call(m.store, 'POST /whatsapp/optout', { who: 'self' });
    expect(m.profile()!.whatsapp).toEqual({ verified: true, optedIn: false });
  });

  it('family opt-in needs a family phone first', async () => {
    const m = memStore({ phone: '+919876543210' });
    expect(
      (await call(m.store, 'POST /whatsapp/optin', { who: 'family', consent: true })).data.message,
    ).toMatch(/family contact phone/);
    expect(
      (await call(m.store, 'POST /whatsapp/optin', { who: 'dad', consent: true })).status,
    ).toBe(400);
  });

  it('saves a family contact with a normalised phone and issues a code for it', async () => {
    const m = memStore({ phone: '+919876543210' });
    const r = await call(m.store, 'PUT /family', {
      name: 'Papa',
      phone: '98111 22333',
      email: 'Papa@Example.com',
    });
    expect(r.data).toEqual({ name: 'Papa', phone: '+919811122333', email: 'papa@example.com' });
    const opt = await call(m.store, 'POST /whatsapp/optin', { who: 'family', consent: true });
    expect(m.codes.get(opt.data.code)).toMatchObject({ who: 'family', phone: '+919811122333' });
  });

  it('validates the family contact', async () => {
    const m = memStore({ phone: '+919876543210' });
    expect((await call(m.store, 'PUT /family', { phone: '9811122333' })).status).toBe(400);
    expect((await call(m.store, 'PUT /family', { name: 'Papa' })).data.message).toMatch(
      /phone number or an email/,
    );
    expect(
      (await call(m.store, 'PUT /family', { name: 'Papa', phone: '12345' })).data.message,
    ).toMatch(/not a valid/);
    expect(
      (await call(m.store, 'PUT /family', { name: 'Papa', email: 'nope' })).data.message,
    ).toMatch(/Email/);
    expect(
      (await call(m.store, 'PUT /family', { name: 'Papa', phone: '9876543210' })).data.message,
    ).toMatch(/differ/);
  });

  it('changing the family phone drops its WhatsApp verification and old phone link', async () => {
    const m = memStore({
      phone: '+919876543210',
      familyContact: {
        name: 'Papa',
        phone: '+919811122333',
        whatsapp: { verified: true, optedIn: true },
      },
    });
    await call(m.store, 'PUT /family', { name: 'Papa', phone: '+919811122333' });
    expect(m.profile()!.familyContact!.whatsapp).toEqual({ verified: true, optedIn: true });
    await call(m.store, 'PUT /family', { name: 'Papa', phone: '+919822233444' });
    expect(m.profile()!.familyContact!.whatsapp).toBeUndefined();
    expect(m.deleted).toEqual(['+919811122333:family']);
  });

  it('deletes the family contact and its phone link', async () => {
    const m = memStore({
      phone: '+919876543210',
      familyContact: { name: 'Papa', phone: '+919811122333' },
    });
    expect((await call(m.store, 'DELETE /family')).status).toBe(200);
    expect(m.profile()!.familyContact).toBeUndefined();
    expect(m.deleted).toEqual(['+919811122333:family']);
  });
});
