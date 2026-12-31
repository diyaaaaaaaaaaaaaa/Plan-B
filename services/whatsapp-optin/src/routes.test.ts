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

// ---- 3.2 Telegram linking and 3.4 family channels ----------------------------------------------
import type { TelegramChannel, TelegramLinkToken } from '@fogmode/notify';
import type { TelegramDeps } from './routes.js';

function tgDeps(profile: ProfileView, bot = 'FogModeBot') {
  const tokens: TelegramLinkToken[] = [];
  const unlinked: string[] = [];
  const tg: TelegramDeps = {
    bot,
    putLinkToken: async (t) => void tokens.push(t),
    setTelegram: async (_sub, who, ch: TelegramChannel | null) => {
      if (who === 'self') {
        if (ch) profile.telegram = ch;
        else delete profile.telegram;
      } else if (profile.familyContact) {
        if (ch) profile.familyContact.telegram = ch;
        else delete profile.familyContact.telegram;
      }
    },
    deleteChatLink: async (chatId, _sub, who) => void unlinked.push(`${chatId}:${who}`),
  };
  return { tg, tokens, unlinked };
}

const callTg = (store: Store, tg: TelegramDeps, routeKey: string, body?: unknown) =>
  route(
    { routeKey, sub: 'u1', body: body === undefined ? undefined : JSON.stringify(body) },
    store,
    cfg,
    now,
    tg,
  ).then((r) => ({ status: r.statusCode, data: JSON.parse(r.body) }));

describe('telegram routes (3.2)', () => {
  it('reports "not set up" without a bot, and the link state with one', async () => {
    const p: ProfileView = { phone: '+919876543210' };
    const { store } = memStore(p);
    const off = await callTg(store, tgDeps(p, '').tg, 'GET /telegram');
    expect(off.data).toMatchObject({ configured: false, bot: null });
    expect(
      (await callTg(store, tgDeps(p, '').tg, 'POST /telegram/link', { who: 'self', consent: true }))
        .status,
    ).toBe(503);
    const on = await callTg(store, tgDeps(p).tg, 'GET /telegram');
    expect(on.data).toEqual({
      configured: true,
      bot: 'FogModeBot',
      self: { linked: false, optedIn: false },
      family: null,
    });
  });

  it('issues a one-day deep link for self, and for the family contact only if one exists', async () => {
    const p: ProfileView = { phone: '+919876543210' };
    const { store } = memStore(p);
    const t = tgDeps(p);
    expect((await callTg(store, t.tg, 'POST /telegram/link', { who: 'self' })).status).toBe(400); // no consent
    const r = await callTg(store, t.tg, 'POST /telegram/link', { who: 'self', consent: true });
    expect(r.status).toBe(200);
    expect(r.data.link).toBe(`https://t.me/FogModeBot?start=${t.tokens[0]!.token}`);
    expect(t.tokens[0]).toMatchObject({
      sub: 'u1',
      who: 'self',
      expiresAt: '2026-12-21T10:00:00.000Z',
    });
    expect(
      (await callTg(store, t.tg, 'POST /telegram/link', { who: 'family', consent: true })).status,
    ).toBe(400);
  });

  it('unlinks: deletes the chat mapping and the channel', async () => {
    const p: ProfileView = {
      phone: '+919876543210',
      telegram: { chatId: '555', linkedAt: now.toISOString(), optedIn: true },
    };
    const { store } = memStore(p);
    const t = tgDeps(p);
    expect((await callTg(store, t.tg, 'DELETE /telegram', { who: 'self' })).status).toBe(200);
    expect(t.unlinked).toEqual(['555:self']);
    expect(p.telegram).toBeUndefined();
  });
});

describe('family channels (3.4)', () => {
  const famProfile = (): ProfileView => ({
    phone: '+919876543210',
    familyContact: {
      name: 'Papa',
      phone: '+919811122333',
      telegram: { chatId: '777', linkedAt: now.toISOString(), optedIn: true },
    },
  });

  it('saves channel switches and keeps them on later edits', async () => {
    const p = famProfile();
    const { store } = memStore(p);
    const t = tgDeps(p);
    const r = await callTg(store, t.tg, 'PUT /family', {
      name: 'Papa',
      phone: '+919811122333',
      channels: { whatsapp: false },
    });
    expect(r.status).toBe(200);
    expect(p.familyContact!.channels).toEqual({ whatsapp: false });
    expect(p.familyContact!.telegram?.chatId).toBe('777'); // same person: Telegram kept
    await callTg(store, t.tg, 'PUT /family', { name: 'Papa', email: 'papa@example.com' });
    expect(p.familyContact!.channels).toEqual({ whatsapp: false });
    expect(
      (
        await callTg(store, t.tg, 'PUT /family', {
          name: 'Papa',
          phone: '+919811122333',
          channels: { sms: true },
        })
      ).status,
    ).toBe(400);
  });

  it('unlinks Telegram when the contact is replaced or removed', async () => {
    const p = famProfile();
    const { store } = memStore(p);
    const t = tgDeps(p);
    await callTg(store, t.tg, 'PUT /family', { name: 'Mummy', phone: '+919811122333' });
    expect(t.unlinked).toEqual(['777:family']);
    expect(p.familyContact!.telegram).toBeUndefined();

    const p2 = famProfile();
    const s2 = memStore(p2);
    const t2 = tgDeps(p2);
    await callTg(s2.store, t2.tg, 'DELETE /family');
    expect(t2.unlinked).toEqual(['777:family']);
  });
});
