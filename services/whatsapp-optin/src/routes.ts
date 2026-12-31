import { randomInt } from 'node:crypto';
import { normalizePhone } from '@fogmode/core';
import {
  OPTIN_TTL_MS,
  TELEGRAM_LINK_TTL_MS,
  newTelegramLinkToken,
  telegramStartLink,
  waLink,
  windowStatus,
  type FamilyChannels,
  type ProfileFamilyContact,
  type OptinCode,
  type TelegramChannel,
  type TelegramLinkToken,
  type WhatsAppChannel,
  type Who,
} from '@fogmode/notify';

export interface ProfileView {
  phone: string;
  whatsapp?: WhatsAppChannel;
  telegram?: TelegramChannel;
  familyContact?: ProfileFamilyContact;
}

/** 3.2 Telegram linking. Optional so the WhatsApp routes work (and test) on their own. */
export interface TelegramDeps {
  /** Bot username without @; empty = Telegram not set up on this stage. */
  bot: string;
  putLinkToken(t: TelegramLinkToken): Promise<void>;
  setTelegram(sub: string, who: Who, ch: TelegramChannel | null): Promise<void>;
  deleteChatLink(chatId: string, sub: string, who: Who): Promise<void>;
}

export interface Store {
  getProfile(sub: string): Promise<ProfileView | undefined>;
  setChannel(sub: string, who: Who, ch: WhatsAppChannel): Promise<void>;
  setFamily(sub: string, family: ProfileFamilyContact | null): Promise<void>;
  /** Conditional put; false if the code is already taken. */
  putOptinCode(c: OptinCode): Promise<boolean>;
  deletePhoneLink(phone: string, sub: string, who: Who): Promise<void>;
}

export interface Config {
  sender: string;
  joinPhrase: string;
}

export interface Req {
  routeKey: string;
  sub: string | undefined;
  body: string | undefined;
}
export interface Res {
  statusCode: number;
  body: string;
}

const json = (statusCode: number, data: unknown): Res => ({
  statusCode,
  body: JSON.stringify(data),
});
const bad = (message: string) => json(400, { message });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const blank = (): WhatsAppChannel => ({ verified: false, optedIn: false });

function parseBody(body: string | undefined): Record<string, unknown> | null {
  try {
    const v: unknown = body ? JSON.parse(body) : {};
    return typeof v === 'object' && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function channelView(ch: WhatsAppChannel | undefined, nowMs: number) {
  const c = ch ?? blank();
  return { ...c, window: windowStatus(c, nowMs) };
}

function telegramView(ch: TelegramChannel | undefined) {
  return ch
    ? { linked: true, optedIn: ch.optedIn, username: ch.username, linkedAt: ch.linkedAt }
    : { linked: false, optedIn: false };
}

/** 3.4: only booleans for the known channels; absent keys keep their default (on). */
function parseChannels(v: unknown): FamilyChannels | null | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: FamilyChannels = {};
  for (const [k, b] of Object.entries(v)) {
    if (k !== 'email' && k !== 'whatsapp' && k !== 'telegram') return null;
    if (typeof b !== 'boolean') return null;
    out[k] = b;
  }
  return out;
}

export async function route(
  req: Req,
  store: Store,
  cfg: Config,
  now: Date,
  tg?: TelegramDeps,
): Promise<Res> {
  if (!req.sub) return json(401, { message: 'Unauthorized' });
  const sub = req.sub;
  const nowMs = now.getTime();
  const profile = await store.getProfile(sub);
  if (!profile) return json(409, { message: 'Profile not found; load your profile first' });
  const body = parseBody(req.body);
  if (body === null) return bad('Body must be a JSON object');
  const fam = profile.familyContact;

  if (req.routeKey === 'GET /whatsapp') {
    return json(200, {
      sender: cfg.sender,
      joinPhrase: cfg.joinPhrase,
      joinLink: waLink(cfg.sender, cfg.joinPhrase),
      self: { phone: profile.phone, ...channelView(profile.whatsapp, nowMs) },
      family: fam ? { ...fam, whatsapp: channelView(fam.whatsapp, nowMs) } : null,
    });
  }

  const who = body.who;
  if (req.routeKey === 'POST /whatsapp/optin' || req.routeKey === 'POST /whatsapp/optout') {
    if (who !== 'self' && who !== 'family') return bad('who must be "self" or "family"');
    const phone = who === 'self' ? normalizePhone(profile.phone) : fam?.phone;
    if (!phone)
      return bad(
        who === 'self'
          ? 'Your profile has no valid mobile number'
          : 'Add a family contact phone first',
      );
    const current = (who === 'self' ? profile.whatsapp : fam?.whatsapp) ?? blank();

    if (req.routeKey === 'POST /whatsapp/optout') {
      await store.setChannel(sub, who, { ...current, optedIn: false });
      return json(200, { ok: true });
    }

    if (body.consent !== true) return bad('consent must be true');
    const expiresAt = new Date(nowMs + OPTIN_TTL_MS).toISOString();
    let code: string | undefined;
    for (let i = 0; i < 5 && !code; i++) {
      const c = String(randomInt(1000, 10000));
      if (await store.putOptinCode({ code: c, sub, who, phone, expiresAt })) code = c;
    }
    if (!code) return json(503, { message: 'Could not issue a code, try again' });
    await store.setChannel(sub, who, {
      ...current,
      consentAt: current.consentAt ?? now.toISOString(),
    });
    return json(200, {
      code,
      expiresAt,
      phone,
      joinLink: waLink(cfg.sender, cfg.joinPhrase),
      startLink: waLink(cfg.sender, `START ${code}`),
    });
  }

  if (req.routeKey === 'GET /telegram') {
    return json(200, {
      configured: Boolean(tg?.bot),
      bot: tg?.bot || null,
      self: telegramView(profile.telegram),
      family: fam ? { name: fam.name, ...telegramView(fam.telegram) } : null,
    });
  }

  if (req.routeKey === 'POST /telegram/link' || req.routeKey === 'DELETE /telegram') {
    if (!tg?.bot) return json(503, { message: 'Telegram is not set up yet' });
    if (who !== 'self' && who !== 'family') return bad('who must be "self" or "family"');
    if (who === 'family' && !fam) return bad('Add a family contact first');
    const current = who === 'self' ? profile.telegram : fam?.telegram;

    if (req.routeKey === 'DELETE /telegram') {
      if (current) await tg.deleteChatLink(current.chatId, sub, who);
      await tg.setTelegram(sub, who, null);
      return json(200, { ok: true });
    }

    // For the family contact this is the traveller confirming the contact agreed; the contact still has to
    // open the link and press Start themselves before anything is sent to them.
    if (body.consent !== true) return bad('consent must be true');
    const token = newTelegramLinkToken();
    const expiresAt = new Date(nowMs + TELEGRAM_LINK_TTL_MS).toISOString();
    await tg.putLinkToken({ token, sub, who, expiresAt });
    return json(200, { link: telegramStartLink(tg.bot, token), expiresAt });
  }

  if (req.routeKey === 'PUT /family') {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 60) return bad('Name is required (max 60 characters)');
    let phone: string | undefined;
    if (body.phone !== undefined && body.phone !== '') {
      phone =
        typeof body.phone === 'string' ? (normalizePhone(body.phone) ?? undefined) : undefined;
      if (!phone) return bad('Phone is not a valid mobile number');
    }
    let email: string | undefined;
    if (body.email !== undefined && body.email !== '') {
      email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : undefined;
      if (!email || !EMAIL.test(email)) return bad('Email is not valid');
    }
    if (!phone && !email) return bad('Give a phone number or an email');
    const channels = parseChannels(body.channels);
    if (channels === null) return bad('channels must map email/whatsapp/telegram to true or false');
    if (phone && phone === normalizePhone(profile.phone))
      return bad("The family contact's phone must differ from yours");
    const samePhone = fam?.phone === phone;
    if (fam?.phone && !samePhone) await store.deletePhoneLink(fam.phone, sub, 'family');
    const next: ProfileFamilyContact = { name, phone, email };
    // A new number has to opt in again; keep WhatsApp state only if the number is unchanged.
    if (samePhone && fam?.whatsapp) next.whatsapp = fam.whatsapp;
    // Telegram is linked to the person: keep it while the name stays the same, else unlink.
    if (fam?.telegram) {
      if (fam.name.trim().toLowerCase() === name.toLowerCase()) next.telegram = fam.telegram;
      else await tg?.deleteChatLink(fam.telegram.chatId, sub, 'family');
    }
    const ch = channels ?? fam?.channels;
    if (ch && Object.keys(ch).length) next.channels = ch;
    await store.setFamily(sub, next);
    return json(200, next);
  }

  if (req.routeKey === 'DELETE /family') {
    if (fam?.phone) await store.deletePhoneLink(fam.phone, sub, 'family');
    if (fam?.telegram) await tg?.deleteChatLink(fam.telegram.chatId, sub, 'family');
    await store.setFamily(sub, null);
    return json(200, { ok: true });
  }

  return json(404, { message: 'Not found' });
}
