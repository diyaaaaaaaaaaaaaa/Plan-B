/** WhatsApp channel state stored on the profile (traveller) and on familyContact. */
export interface WhatsAppChannel {
  consentAt?: string;
  verified: boolean;
  optedIn: boolean;
  lastInboundAt?: string;
}

export interface FamilyContact {
  name: string;
  phone?: string;
  email?: string;
  whatsapp?: WhatsAppChannel;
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

/** DynamoDB keys shared by the opt-in API, the inbound webhook and (later) the notifiers. */
export const keys = {
  profile: (sub: string) => ({ PK: `USER#${sub}`, SK: 'PROFILE' }),
  optin: (code: string) => ({ PK: `WAOPTIN#${code}`, SK: 'CODE' }),
  /** Traveller numbers use SK USER (brief §8); a family contact's number is linked per traveller. */
  phone: (phone: string, sub: string, who: Who) => ({
    PK: `PHONE#${phone}`,
    SK: who === 'self' ? 'USER' : `FAMILY#${sub}`,
  }),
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
