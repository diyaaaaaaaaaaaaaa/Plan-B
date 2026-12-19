import type { AlertEvent, AlertRecipient, Channel, SkipReason } from '@fogmode/core';
import { windowStatus, type ProfileFamilyContact, type WhatsAppChannel } from './whatsapp.js';

/** The parts of the traveller's PROFILE item the notifiers need. */
export interface NotifyProfile {
  emailAlerts?: boolean;
  whatsappAlerts?: boolean;
  whatsapp?: WhatsAppChannel;
  familyContact?: ProfileFamilyContact & { emailOptedOut?: boolean };
}

export interface Target {
  role: 'traveller' | 'family';
  name?: string;
  email?: string;
  phone?: string;
  wants: Record<Channel, boolean>;
  whatsapp?: WhatsAppChannel;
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
      wants: t.channels,
      whatsapp: profile?.whatsapp,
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
      wants: { email: Boolean(fc.email) && !fc.emailOptedOut, whatsapp: Boolean(fc.phone) },
      whatsapp: fc.whatsapp,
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
        wants: f.channels,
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
