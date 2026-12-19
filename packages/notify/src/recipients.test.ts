import { describe, expect, it } from 'vitest';
import { alertEvent } from './fixtures.js';
import {
  emailDecision,
  needsEmailFallback,
  targets,
  whatsappDecision,
  type Target,
} from './recipients.js';

const now = Date.parse('2026-12-20T05:00:00Z');
const verified = { verified: true, optedIn: true, lastInboundAt: '2026-12-20T00:00:00Z' };

describe('targets', () => {
  it('takes the traveller from the event and opt-ins from the profile', () => {
    const [t] = targets(alertEvent(), { whatsapp: verified });
    expect(t).toMatchObject({
      role: 'traveller',
      email: 'prachi@example.com',
      phone: '+919876543210',
      whatsapp: verified,
      emailOptedOut: false,
    });
  });

  it('uses the profile family contact, ignoring the journey-level opt-in', () => {
    const ts = targets(alertEvent(), {
      familyContact: {
        name: 'Papa',
        phone: '+919811122333',
        email: 'papa@example.com',
        whatsapp: verified,
      },
    });
    expect(ts[1]).toMatchObject({
      role: 'family',
      name: 'Papa',
      wants: { email: true, whatsapp: true },
      whatsapp: verified,
    });
  });

  it('falls back to the journey family recipient when the profile has none', () => {
    expect(targets(alertEvent(), {})[1]).toMatchObject({
      role: 'family',
      wants: { email: false, whatsapp: false },
    });
  });

  it('sends replay alerts to the traveller only', () => {
    const e = alertEvent({
      mode: 'replay',
      replay: { recordedDate: '2026-12-18', virtualNow: '2026-12-20T05:00:00Z', speed: 60 },
    });
    expect(
      targets(e, { familyContact: { name: 'Papa', phone: '+919811122333' } }).map((t) => t.role),
    ).toEqual(['traveller']);
  });

  it('marks email opt-outs', () => {
    expect(targets(alertEvent(), { emailAlerts: false })[0]!.emailOptedOut).toBe(true);
    const fam = targets(alertEvent(), {
      familyContact: { name: 'P', email: 'p@x.com', emailOptedOut: true },
    })[1]!;
    expect(fam).toMatchObject({ emailOptedOut: true, wants: { email: false } });
  });
});

const base: Target = {
  role: 'traveller',
  email: 'a@x.com',
  phone: '+919876543210',
  wants: { email: true, whatsapp: true },
  whatsapp: verified,
  emailOptedOut: false,
};

describe('whatsappDecision', () => {
  it('sends to a verified, opted-in number', () => {
    expect(whatsappDecision(base, 'template', now)).toEqual({ send: true });
  });
  it('gives every skip reason', () => {
    expect(
      whatsappDecision({ ...base, wants: { email: true, whatsapp: false } }, 'template', now),
    ).toEqual({ send: false, reason: 'channel_disabled' });
    expect(whatsappDecision({ ...base, phone: undefined }, 'template', now)).toEqual({
      send: false,
      reason: 'no_address',
    });
    expect(
      whatsappDecision({ ...base, whatsapp: { verified: true, optedIn: false } }, 'template', now),
    ).toEqual({ send: false, reason: 'not_opted_in' });
    expect(whatsappDecision({ ...base, whatsapp: undefined }, 'template', now)).toEqual({
      send: false,
      reason: 'not_opted_in',
    });
  });
  it('checks the 24 h window only for free-form messages', () => {
    const stale = { ...base, whatsapp: { ...verified, lastInboundAt: '2026-12-18T00:00:00Z' } };
    expect(whatsappDecision(stale, 'template', now)).toEqual({ send: true });
    expect(whatsappDecision(stale, 'freeform', now)).toEqual({
      send: false,
      reason: 'whatsapp_skipped_window_closed',
    });
  });
});

describe('email decisions', () => {
  it('respects preference, opt-out and address', () => {
    expect(emailDecision(base)).toEqual({ send: true });
    expect(emailDecision({ ...base, wants: { email: false, whatsapp: true } })).toEqual({
      send: false,
      reason: 'channel_disabled',
    });
    expect(emailDecision({ ...base, emailOptedOut: true })).toEqual({
      send: false,
      reason: 'channel_disabled',
    });
    expect(emailDecision({ ...base, email: undefined })).toEqual({
      send: false,
      reason: 'no_address',
    });
  });
  it('falls back to email only when the email notifier will not already send', () => {
    expect(needsEmailFallback(base)).toBe(false); // email notifier covers it
    expect(needsEmailFallback({ ...base, wants: { email: false, whatsapp: true } })).toBe(true);
    expect(
      needsEmailFallback({ ...base, wants: { email: false, whatsapp: true }, emailOptedOut: true }),
    ).toBe(false);
    expect(needsEmailFallback({ ...base, wants: { email: false, whatsapp: false } })).toBe(false);
  });
});
