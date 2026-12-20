import { describe, expect, it } from 'vitest';
import type { AlertEvent, NotifyRecord } from '@fogmode/core';
import { notifyEmail, notifyWhatsApp, type NotifyConfig, type WhatsAppDeps } from './dispatch.js';
import { alertEvent, planBOption } from './fixtures.js';
import type { NotifyProfile } from './recipients.js';

const cfg: NotifyConfig = {
  mode: 'template',
  sender: '+17372508034',
  joinPhrase: 'join twilio-trial',
};
const verified = { verified: true, optedIn: true, lastInboundAt: '2026-12-20T00:00:00Z' };

function deps(
  profile: NotifyProfile | undefined,
  opts: { waFails?: boolean; emailFails?: boolean } = {},
) {
  const records = new Map<string, NotifyRecord>();
  const emails: { to: string; subject: string; text: string }[] = [];
  const was: { to: string; vars: Record<string, string> }[] = [];
  let slots = 0;
  const d: WhatsAppDeps = {
    now: () => new Date('2026-12-20T05:00:00Z'),
    getProfile: async () => profile,
    hasRecord: async (k) => records.has(k.SK),
    putRecord: async (k, r) => void records.set(k.SK, r),
    sendEmail: async (to, r) => {
      if (opts.emailFails) throw new Error('Email address is not verified.');
      emails.push({ to, subject: r.subject, text: r.text });
      return `ses-${emails.length}`;
    },
    optOutUrl: async (sub, role) => `https://api/email/optout?t=${sub}-${role}`,
    sendWhatsApp: async (to, r) => {
      if (opts.waFails) throw new Error('ContentSid Required');
      was.push({ to, vars: r.vars });
      return `SM${was.length}`;
    },
    waitForSlot: async () => void slots++,
  };
  return { d, records, emails, was, slots: () => slots };
}

const withFamily = (e: AlertEvent = alertEvent()) => e;
/** Event with no journey-level family recipient. */
const solo = () => {
  const e = alertEvent();
  e.recipients = e.recipients.filter((r) => r.role === 'traveller');
  return e;
};
const famProfile: NotifyProfile = {
  whatsapp: verified,
  familyContact: {
    name: 'Papa',
    phone: '+919811122333',
    email: 'papa@example.com',
    whatsapp: verified,
  },
};

describe('notifyEmail', () => {
  it('emails the traveller and the opted-in family contact, with opt-out links, and records each send', async () => {
    const m = deps(famProfile);
    const recs = await notifyEmail(withFamily(), m.d, cfg);
    expect(m.emails.map((x) => x.to)).toEqual(['prachi@example.com', 'papa@example.com']);
    expect(m.emails[1]!.subject).toContain('Prachi: Connection at risk');
    expect(m.emails[0]!.text).toContain('https://api/email/optout?t=u1-traveller');
    expect(recs.map((r) => [r.recipientRole, r.status, r.providerMessageId])).toEqual([
      ['traveller', 'sent', 'ses-1'],
      ['family', 'sent', 'ses-2'],
    ]);
    expect([...m.records.keys()]).toEqual([
      'NOTIFY#2026-12-20T04:51:00.000Z#email#traveller',
      'NOTIFY#2026-12-20T04:51:00.000Z#email#family',
    ]);
  });

  it('sends nothing again on an SNS redelivery', async () => {
    const m = deps(famProfile);
    await notifyEmail(alertEvent(), m.d, cfg);
    expect(await notifyEmail(alertEvent(), m.d, cfg)).toEqual([]);
    expect(m.emails).toHaveLength(2);
  });

  it('records an SES failure instead of throwing', async () => {
    const m = deps(undefined, { emailFails: true });
    const [r] = await notifyEmail(alertEvent(), m.d, cfg);
    expect(r).toMatchObject({ status: 'failed', error: 'Email address is not verified.' });
  });

  it('leaves email to the WhatsApp notifier when email is off but WhatsApp is wanted', async () => {
    const e = solo();
    e.recipients[0]!.channels = { email: false, whatsapp: true };
    const m = deps({ whatsapp: verified });
    expect(await notifyEmail(e, m.d, cfg)).toEqual([]);
  });

  it('records the skip when both channels are off', async () => {
    const e = alertEvent();
    e.recipients[0]!.channels = { email: false, whatsapp: false };
    const [r] = await notifyEmail(e, deps({}).d, cfg);
    expect(r).toMatchObject({ status: 'skipped', skipReason: 'channel_disabled' });
  });

  it('sends window reminders only in free-form mode when the window closes before the connection', async () => {
    const e = alertEvent({ kind: 'WINDOW_REMINDER' });
    const closed = { whatsapp: { ...verified, lastInboundAt: '2026-12-18T00:00:00Z' } };
    expect(await notifyEmail(e, deps(closed).d, cfg)).toEqual([]);
    const m = deps(closed);
    const [r] = await notifyEmail(e, m.d, { ...cfg, mode: 'freeform' });
    expect(r!.status).toBe('sent');
    expect(m.emails[0]!.text).toContain('https://wa.me/17372508034?text=ON');
    // window open well past the interchange departure: no reminder
    expect(
      await notifyEmail(
        e,
        deps({ whatsapp: { ...verified, lastInboundAt: '2026-12-20T04:00:00Z' } }).d,
        { ...cfg, mode: 'freeform' },
      ),
    ).toEqual([]);
  });
});

describe('notifyWhatsApp', () => {
  it('sends a template to each opted-in number, waiting for a rate-limit slot before each', async () => {
    const m = deps(famProfile);
    const recs = await notifyWhatsApp(alertEvent(), m.d, cfg);
    expect(m.was.map((x) => x.to)).toEqual(['+919876543210', '+919811122333']);
    expect(m.was[0]!.vars['1']).toBe('Fog Mode · Connection at risk (12006 → 15128)');
    expect(m.slots()).toBe(2);
    expect(recs.map((r) => r.status)).toEqual(['sent', 'sent']);
  });

  it('records not_opted_in and does not email when the email notifier already covers it', async () => {
    const m = deps({});
    const recs = await notifyWhatsApp(alertEvent(), m.d, cfg);
    expect(recs[0]).toMatchObject({
      recipientRole: 'traveller',
      status: 'skipped',
      skipReason: 'not_opted_in',
    });
    expect(m.emails).toHaveLength(0);
  });

  it('falls back to email when WhatsApp fails and email is otherwise off', async () => {
    const e = solo();
    e.recipients[0]!.channels = { email: false, whatsapp: true };
    const m = deps({ whatsapp: verified }, { waFails: true });
    const recs = await notifyWhatsApp(e, m.d, cfg);
    expect(recs.map((r) => [r.channel, r.status])).toEqual([
      ['whatsapp', 'failed'],
      ['email', 'sent'],
    ]);
    expect(recs[0]!.error).toBe('ContentSid Required');
    expect(m.emails[0]!.to).toBe('prachi@example.com');
  });

  it('falls back to email when the window is closed in free-form mode', async () => {
    const e = solo();
    e.recipients[0]!.channels = { email: false, whatsapp: true };
    const m = deps({ whatsapp: { ...verified, lastInboundAt: '2026-12-18T00:00:00Z' } });
    const recs = await notifyWhatsApp(e, m.d, { ...cfg, mode: 'freeform' });
    expect(recs.map((r) => [r.channel, r.status, r.skipReason])).toEqual([
      ['whatsapp', 'skipped', 'whatsapp_skipped_window_closed'],
      ['email', 'sent', undefined],
    ]);
  });

  it('never emails someone who unsubscribed', async () => {
    const e = solo();
    const m = deps({ emailAlerts: false, whatsapp: verified }, { waFails: true });
    const recs = await notifyWhatsApp(e, m.d, cfg);
    expect(recs.map((r) => r.channel)).toEqual(['whatsapp']);
    expect(m.emails).toHaveLength(0);
  });

  it('ignores window reminders and redeliveries', async () => {
    const m = deps(famProfile);
    expect(await notifyWhatsApp(alertEvent({ kind: 'WINDOW_REMINDER' }), m.d, cfg)).toEqual([]);
    await notifyWhatsApp(alertEvent(), m.d, cfg);
    expect(await notifyWhatsApp(alertEvent(), m.d, cfg)).toEqual([]);
    expect(m.was).toHaveLength(2);
  });
});

describe('Plan B emails (B7)', () => {
  it('tells WhatsApp-connected recipients they can reply 1, 2 or 3', async () => {
    const e = alertEvent({
      state: 'LIKELY_MISSED',
      planB: {
        generatedAt: '2026-12-20T04:51:00.000Z',
        trigger: { state: 'LIKELY_MISSED', at: '2026-12-20T04:51:00.000Z' },
        options: [planBOption(1), planBOption(2)],
      },
    });
    e.recipients = e.recipients.filter((r) => r.role === 'traveller');
    const on = deps({ whatsapp: verified });
    await notifyEmail(e, on.d, cfg);
    expect(on.emails[0]!.text).toContain(
      'To choose, reply 1, 2 or 3 on WhatsApp, or open the journey page.',
    );
    const off = deps({});
    await notifyEmail(e, off.d, cfg);
    expect(off.emails[0]!.text).toContain('To choose, open the journey page.');
  });
});

describe('Hindi voice notes (B8)', () => {
  const missed = () => {
    const e = alertEvent({ state: 'LIKELY_MISSED' });
    e.recipients = e.recipients.filter((r) => r.role === 'traveller');
    return e;
  };
  const note = { ogg: 'voice/j1/x_LIKELY_MISSED.ogg', mp3: 'voice/j1/x_LIKELY_MISSED.mp3' };

  it('points email readers to the voice note on the journey page', async () => {
    const m = deps({ whatsapp: verified });
    m.d.voiceNote = async () => note;
    await notifyEmail(missed(), m.d, cfg);
    expect(m.emails[0]!.text).toContain('🔊 Hindi voice note: listen on the journey page');
  });

  it('still sends the alert when making the voice note fails', async () => {
    const m = deps({ whatsapp: verified });
    m.d.voiceNote = async () => {
      throw new Error('Polly down');
    };
    const [r] = await notifyEmail(missed(), m.d, cfg);
    expect(r!.status).toBe('sent');
    expect(m.emails[0]!.text).not.toContain('voice note');
  });

  it('sends the OGG as a second WhatsApp message in free-form mode only', async () => {
    const sentVoice: string[] = [];
    const m = deps({ whatsapp: verified });
    m.d.voiceNote = async () => note;
    m.d.sendWhatsAppVoice = async (_to, key) => (sentVoice.push(key), 'MMvoice');
    await notifyWhatsApp(missed(), m.d, { ...cfg, mode: 'freeform' });
    expect(sentVoice).toEqual([note.ogg]);
    expect(m.slots()).toBe(2); // text + voice each wait for a Twilio slot

    const t = deps({ whatsapp: verified });
    let made = 0;
    t.d.voiceNote = async () => (made++, note);
    t.d.sendWhatsAppVoice = async () => 'x';
    await notifyWhatsApp(missed(), t.d, cfg); // template mode
    expect(made).toBe(0);
  });
});
