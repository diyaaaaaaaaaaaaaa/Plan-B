import { idToken } from './auth';

export interface Profile {
  email: string;
  phone: string;
  emailAlerts: boolean;
  whatsappAlerts: boolean;
  /** Absent on profiles made before web push = on. */
  pushAlerts?: boolean;
  /** 3.4: alerts to the linked Telegram chat. Absent = on. */
  telegramAlerts?: boolean;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${import.meta.env.VITE_API_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await idToken()}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error((data as { message?: string }).message ?? `Request failed (${res.status})`);
  return data as T;
}

export const getProfile = () => call<Profile>('GET', '/profile');
export const saveProfile = (
  p: Pick<Profile, 'emailAlerts' | 'whatsappAlerts'> &
    Pick<Partial<Profile>, 'pushAlerts' | 'telegramAlerts'>,
) => call<Profile>('PUT', '/profile', p);

// 1.5 web push
export const getPushKey = () => call<{ publicKey: string }>('GET', '/push/key');
export const subscribePush = (s: PushSubscriptionJSON) =>
  call<{ ok: true }>('POST', '/push/subscribe', s);
export const unsubscribePush = (endpoint: string) =>
  call<{ ok: true }>('DELETE', '/push/subscribe', { endpoint });

// 1.7 delete my account
export const deleteMe = () =>
  call<{ deleted: { journeys: number; items: number; voiceNotes: number } }>('DELETE', '/me', {
    confirm: 'DELETE',
  });

export interface Channel {
  consentAt?: string;
  verified: boolean;
  optedIn: boolean;
  lastInboundAt?: string;
  window: { open: boolean; closesAt?: string };
}
/** 3.4: which channels the family contact gets alerts on (absent = on). */
export interface FamilyChannels {
  email?: boolean;
  whatsapp?: boolean;
  telegram?: boolean;
}
export interface Family {
  name: string;
  phone?: string;
  email?: string;
  whatsapp: Channel;
  channels?: FamilyChannels;
}
export interface WhatsAppState {
  sender: string;
  joinPhrase: string;
  joinLink: string;
  self: Channel & { phone: string };
  family: Family | null;
}
export interface OptinCode {
  code: string;
  expiresAt: string;
  phone: string;
  joinLink: string;
  startLink: string;
}
export type Who = 'self' | 'family';

export const getWhatsApp = () => call<WhatsAppState>('GET', '/whatsapp');
export const requestOptin = (who: Who) =>
  call<OptinCode>('POST', '/whatsapp/optin', { who, consent: true });
export const optOut = (who: Who) => call<{ ok: true }>('POST', '/whatsapp/optout', { who });
export const saveFamily = (f: {
  name: string;
  phone: string;
  email: string;
  channels?: FamilyChannels;
}) => call<Family>('PUT', '/family', f);
export const deleteFamily = () => call<{ ok: true }>('DELETE', '/family');

// 3.2 Telegram
export interface TelegramLinkState {
  linked: boolean;
  optedIn: boolean;
  username?: string;
  linkedAt?: string;
}
export interface TelegramState {
  configured: boolean;
  bot: string | null;
  self: TelegramLinkState;
  family: (TelegramLinkState & { name: string }) | null;
}
export const getTelegram = () => call<TelegramState>('GET', '/telegram');
export const linkTelegram = (who: Who) =>
  call<{ link: string; expiresAt: string }>('POST', '/telegram/link', { who, consent: true });
export const unlinkTelegram = (who: Who) => call<{ ok: true }>('DELETE', '/telegram', { who });
