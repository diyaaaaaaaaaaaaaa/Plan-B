import type { AlertEvent, AlertRecipient, Channel, SkipReason } from '@fogmode/core';
import {
  windowStatus,
  type ProfileFamilyContact,
  type TelegramChannel,
  type WhatsAppChannel,
} from './whatsapp.js';

/** The parts of the traveller's PROFILE item the notifiers need. */
export interface NotifyProfile {
  emailAlerts?: boolean;
  whatsappAlerts?: boolean;
  /** 3.4: Telegram alerts for the traveller. Absent = on (only matters once a chat is linked). */
  telegramAlerts?: boolean;
  whatsapp?: WhatsAppChannel;
  telegram?: TelegramChannel;
  familyContact?: ProfileFamilyContact & { emailOptedOut?: boolean };
}

export interface Target {
  role: 'traveller' | 'family';
  name?: string;
  email?: string;
  phone?: string;
  wants: Record<Channel | 'telegram', boolean>;
  whatsapp?: WhatsAppChannel;
  telegram?: TelegramChannel;
  /** Unsubscribed via the email link: never email, not even as a WhatsApp fallback. */
  emailOptedOut: boolean;
}

export type WhatsAppMode = 'template' | 'freeform';
export type Decision = { send: true } | { send: false; reason: SkipReason };

/**
 * Who to notify. The traveller comes from the event (Track A reads the channel preferences).
 * The family contact and every WhatsApp opt-in come from the profile, where B1 stores them;
 * the journey-level family opt-in is ignored (agreed default). Replay alerts go to the traveller only.
 */
export function targets(e: AlertEvent, profile: NotifyProfile | undefined): Target[] {
  const t = e.recipients.find((r) => r.role === 'traveller');
  const out: Target[] = [];
  if (t)
    out.push({
      role: 'traveller',
      name: t.name,
      email: t.email,
      phone: t.phone,
      wants: { ...t.channels, telegram: profile?.telegramAlerts !== false },
      whatsapp: profile?.whatsapp,
      telegram: profile?.telegram,
      emailOptedOut: profile?.emailAlerts === false,
    });
  if (e.mode === 'replay') return out;
  const fc = profile?.familyContact;
  if (fc) {
    out.push({
      role: 'family',
      name: fc.name,
      email: fc.email,
      phone: fc.phone,
      // 3.4: the traveller can switch each of the family contact's channels off.
      wants: {
        email: Boolean(fc.email) && !fc.emailOptedOut && fc.channels?.email !== false,
        whatsapp: Boolean(fc.phone) && fc.channels?.whatsapp !== false,
        telegram: fc.channels?.telegram !== false,
      },
      whatsapp: fc.whatsapp,
      telegram: fc.telegram,
      emailOptedOut: Boolean(fc.emailOptedOut),
    });
  } else {
    // No profile-level contact: fall back to whatever the journey carries (Track A's gating).
    const f = e.recipients.find((r: AlertRecipient) => r.role === 'family');
    if (f)
      out.push({
        role: 'family',
        name: f.name,
        email: f.email,
        phone: f.phone,
        wants: { ...f.channels, telegram: false },
        emailOptedOut: false,
      });
  }
  return out;
}

export function whatsappDecision(t: Target, mode: WhatsAppMode, nowMs: number): Decision {
  if (!t.wants.whatsapp) return { send: false, reason: 'channel_disabled' };
  if (!t.phone) return { send: false, reason: 'no_address' };
  if (!t.whatsapp?.verified || !t.whatsapp.optedIn) return { send: false, reason: 'not_opted_in' };
  // Templates may be sent outside the 24 h window; free-form messages may not.
  if (mode === 'freeform' && !windowStatus(t.whatsapp, nowMs).open)
    return { send: false, reason: 'whatsapp_skipped_window_closed' };
  return { send: true };
}

export function telegramDecision(t: Target): Decision {
  if (!t.wants.telegram) return { send: false, reason: 'channel_disabled' };
  if (!t.telegram?.chatId) return { send: false, reason: 'not_opted_in' };
  if (!t.telegram.optedIn) return { send: false, reason: 'channel_disabled' };
  return { send: true };
}

export function emailDecision(t: Target): Decision {
  if (t.emailOptedOut || !t.wants.email) return { send: false, reason: 'channel_disabled' };
  if (!t.email) return { send: false, reason: 'no_address' };
  return { send: true };
}

/** After WhatsApp was wanted but not delivered: email it, unless the email notifier already does. */
export function needsEmailFallback(t: Target): boolean {
  return t.wants.whatsapp && !emailDecision(t).send && !t.emailOptedOut && Boolean(t.email);
}

/** The traveller's user id; all opt-in state lives under their profile. */
export const travellerSub = (e: AlertEvent) =>
  e.recipients.find((r) => r.role === 'traveller')?.userSub;
