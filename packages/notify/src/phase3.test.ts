import { describe, expect, it } from 'vitest';
import type { NotifyRecord } from '@fogmode/core';
import {
  chooseData,
  notifyEmail,
  notifyTelegram,
  notifyWhatsApp,
  type NotifyConfig,
  type TelegramDeps,
  type WhatsAppDeps,
} from './dispatch.js';
import { alertEvent, planBOption } from './fixtures.js';
import type { NotifyProfile } from './recipients.js';
import { targets } from './recipients.js';
import { parseSesFeedback } from './suppression.js';

const cfg: NotifyConfig = { mode: 'template', sender: '+17372508034', joinPhrase: 'join x' };
const verified = { verified: true, optedIn: true, lastInboundAt: '2026-12-20T00:00:00Z' };
const tg = (chatId: string, optedIn = true) => ({
  chatId,
  linkedAt: '2026-12-20T00:00:00Z',
  optedIn,
});

function tgDeps(profile: NotifyProfile | undefined, fail = false) {
  const records = new Map<string, NotifyRecord>();
  const sent: { chatId: string; text: string; buttons: { text: string; data: string }[] }[] = [];
  const d: TelegramDeps = {
    now: () => new Date('2026-12-20T05:00:00Z'),
    getProfile: async () => profile,
    hasRecord: async (k) => records.has(k.SK),
    putRecord: async (k, r) => void records.set(k.SK, r),
    sendTelegram: async (chatId, text, buttons) => {
      if (fail) throw new Error('Telegram sendMessage failed: 403 Forbidden: bot was blocked');
      sent.push({ chatId, text, buttons });
      return String(sent.length);
    },
  };
  return { d, records, sent };
}

describe('notifyTelegram (3.2)', () => {
  it('sends to linked chats; only the traveller gets Plan B buttons', async () => {
    const e = alertEvent({
      kind: 'PLAN_B',
      planB: {
        builtAt: '2026-12-20T05:00:00Z',
        options: [planBOption(1), planBOption(2)],
      } as never,
    });
    const { d, sent } = tgDeps({
      telegram: tg('111'),
      familyContact: { name: 'Papa', telegram: tg('222') },
    });
    const recs = await notifyTelegram(e, d);
    expect(recs.map((r) => [r.recipientRole, r.status])).toEqual([
      ['traveller', 'sent'],
      ['family', 'sent'],
    ]);
    expect(sent[0]!.chatId).toBe('111');
    expect(sent[0]!.buttons.map((b) => b.data)).toEqual([chooseData(1), chooseData(2)]);
    expect(sent[1]!.chatId).toBe('222');
    expect(sent[1]!.buttons).toEqual([]);
  });

  it('skips unlinked, paused and switched-off chats with a reason', async () => {
    const { d, sent } = tgDeps({
      telegramAlerts: false,
      telegram: tg('111'),
      familyContact: { name: 'Papa', telegram: tg('222', false) },
    });
    const recs = await notifyTelegram(alertEvent(), d);
    expect(sent).toHaveLength(0);
    expect(recs.map((r) => r.skipReason)).toEqual(['channel_disabled', 'channel_disabled']);
    const none = await notifyTelegram(
      alertEvent({ id: 'x2', createdAt: '2026-12-20T06:00:00Z' }),
      tgDeps({}).d,
    );
    expect(none[0]!.skipReason).toBe('not_opted_in');
  });

  it('records a failure (e.g. bot blocked) and never resends on SNS redelivery', async () => {
    const { d, records } = tgDeps({ telegram: tg('111') }, true);
    const e = alertEvent();
    const first = await notifyTelegram(e, d);
    expect(first[0]!.status).toBe('failed');
    expect(first[0]!.error).toContain('blocked');
    expect(await notifyTelegram(e, d)).toEqual([]);
    // one record per recipient (the fixture's family contact is skipped), nothing added on redelivery
    expect(records.size).toBe(2);
  });

  it('ignores WINDOW_REMINDER (a WhatsApp-only alert)', async () => {
    const { d } = tgDeps({ telegram: tg('111') });
    expect(await notifyTelegram(alertEvent({ kind: 'WINDOW_REMINDER' }), d)).toEqual([]);
  });
});

describe('family channel preferences (3.4)', () => {
  const fam = (channels?: object): NotifyProfile => ({
    familyContact: {
      name: 'Papa',
      phone: '+919811122333',
      email: 'papa@example.com',
      whatsapp: verified,
      telegram: tg('222'),
      ...(channels ? { channels } : {}),
    },
  });

  it('defaults every channel on', () => {
    const f = targets(alertEvent(), fam()).find((t) => t.role === 'family')!;
    expect(f.wants).toEqual({ email: true, whatsapp: true, telegram: true });
  });

  it('respects switched-off channels in every notifier', async () => {
    const profile = fam({ email: false, whatsapp: false, telegram: false });
    const f = targets(alertEvent(), profile).find((t) => t.role === 'family')!;
    expect(f.wants).toEqual({ email: false, whatsapp: false, telegram: false });

    const records = new Map<string, NotifyRecord>();
    const emails: string[] = [];
    const was: string[] = [];
    const d: WhatsAppDeps = {
      now: () => new Date('2026-12-20T05:00:00Z'),
      getProfile: async () => profile,
      hasRecord: async (k) => records.has(k.SK),
      putRecord: async (k, r) => void records.set(k.SK, r),
      sendEmail: async (to) => (emails.push(to), 'ses'),
      optOutUrl: async () => 'https://x',
      sendWhatsApp: async (to) => (was.push(to), 'SM'),
      waitForSlot: async () => {},
    };
    await notifyEmail(alertEvent(), d, cfg);
    await notifyWhatsApp(alertEvent(), d, cfg);
    expect(emails).not.toContain('papa@example.com');
    expect(was).not.toContain('+919811122333');
    expect(records.get(`NOTIFY#${alertEvent().createdAt}#whatsapp#family`)?.skipReason).toBe(
      'channel_disabled',
    );
  });
});

describe('email suppression (3.1)', () => {
  it('skips suppressed addresses with reason "suppressed"', async () => {
    const records = new Map<string, NotifyRecord>();
    const emails: string[] = [];
    const recs = await notifyEmail(
      alertEvent(),
      {
        now: () => new Date('2026-12-20T05:00:00Z'),
        getProfile: async () => ({}),
        hasRecord: async (k) => records.has(k.SK),
        putRecord: async (k, r) => void records.set(k.SK, r),
        sendEmail: async (to) => (emails.push(to), 'ses'),
        optOutUrl: async () => 'https://x',
        isSuppressed: async (email) => email === 'prachi@example.com',
      },
      cfg,
    );
    expect(emails).toEqual([]);
    expect(recs[0]).toMatchObject({ status: 'skipped', skipReason: 'suppressed' });
  });

  it('parses permanent bounces and complaints, ignores soft bounces', () => {
    const bounce = JSON.stringify({
      eventType: 'Bounce',
      bounce: {
        bounceType: 'Permanent',
        bounceSubType: 'NoEmail',
        bouncedRecipients: [{ emailAddress: 'Gone@Example.com ' }],
      },
    });
    expect(parseSesFeedback(bounce)).toEqual([
      { email: 'gone@example.com', reason: 'bounce', detail: 'Permanent/NoEmail' },
    ]);
    const soft = JSON.stringify({
      eventType: 'Bounce',
      bounce: {
        bounceType: 'Transient',
        bouncedRecipients: [{ emailAddress: 'full@example.com' }],
      },
    });
    expect(parseSesFeedback(soft)).toEqual([]);
    const complaint = JSON.stringify({
      notificationType: 'Complaint',
      complaint: {
        complaintFeedbackType: 'abuse',
        complainedRecipients: [{ emailAddress: 'angry@example.com' }],
      },
    });
    expect(parseSesFeedback(complaint)).toEqual([
      { email: 'angry@example.com', reason: 'complaint', detail: 'abuse' },
    ]);
    expect(parseSesFeedback('not json')).toEqual([]);
  });
});
