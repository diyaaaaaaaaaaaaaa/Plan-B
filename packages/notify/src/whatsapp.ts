import { Keys } from '@fogmode/core';

/** WhatsApp channel state stored on the profile (traveller) and on familyContact. */
export interface WhatsAppChannel {
  consentAt?: string;
  verified: boolean;
  optedIn: boolean;
  lastInboundAt?: string;
}

/** A linked Telegram chat (3.2), on the profile (traveller) and on familyContact. */
export interface TelegramChannel {
  chatId: string;
  linkedAt: string;
  /** Off after STOP in the chat; back on after ON. */
  optedIn: boolean;
  username?: string;
}

/** 3.4: which channels the family contact gets alerts on. Absent or undefined = on. */
export interface FamilyChannels {
  email?: boolean;
  whatsapp?: boolean;
  telegram?: boolean;
}

/** Family contact as stored on the profile (core's FamilyContact is the per-journey copy). */
export interface ProfileFamilyContact {
  name: string;
  phone?: string;
  email?: string;
  whatsapp?: WhatsAppChannel;
  telegram?: TelegramChannel;
  channels?: FamilyChannels;
}

export type Who = 'self' | 'family';

export const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Free-form messages are allowed only within 24 h of the user's last inbound message. */
export function windowStatus(
  ch: Pick<WhatsAppChannel, 'lastInboundAt'> | undefined,
  nowMs: number,
): { open: boolean; closesAt?: string } {
  if (!ch?.lastInboundAt) return { open: false };
  const closes = Date.parse(ch.lastInboundAt) + WINDOW_MS;
  return { open: nowMs < closes, closesAt: new Date(closes).toISOString() };
}

/** wa.me link that opens a chat with `senderE164` pre-filled with `text`. */
export function waLink(senderE164: string, text: string): string {
  return `https://wa.me/${senderE164.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

/** "whatsapp:+919876543210" → "+919876543210"; null for anything else (e.g. a BSUID). */
export function phoneFromAddress(address: string | undefined): string | null {
  const m = /^whatsapp:(\+[1-9]\d{7,14})$/.exec(address?.trim() ?? '');
  return m ? m[1]! : null;
}

/**
 * DynamoDB keys. Profile, traveller phone and pending code come from the shared contracts.
 * A family contact's number has no contract key yet, so it is linked per traveller under the same PHONE# partition.
 */
export const keys = {
  profile: Keys.userProfile,
  optin: Keys.waOptIn,
  phone: (phone: string, sub: string, who: Who) =>
    who === 'self' ? Keys.phone(phone) : { PK: Keys.phone(phone).PK, SK: `FAMILY#${sub}` },
};

/** Pending START code: issued for one number, valid for a day. */
export interface OptinCode {
  code: string;
  sub: string;
  who: Who;
  phone: string;
  expiresAt: string;
}

export const OPTIN_TTL_MS = 24 * 60 * 60 * 1000;
