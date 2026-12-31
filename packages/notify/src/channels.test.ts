import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  isValidTelegramSecret,
  newTelegramLinkToken,
  parseTelegramUpdate,
  sendTelegramMessage,
  telegramStartLink,
} from './telegram.js';
import {
  isValidMetaSignature,
  metaParam,
  metaProvider,
  metaVerifyChallenge,
  parseMetaInbound,
  whatsappProvider,
} from './wa-provider.js';
import type { Rendered } from './templates/alert.js';

const ok = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('Telegram client (3.2)', () => {
  it('sends text with one row of inline buttons', async () => {
    const f = vi.fn(() => ok({ ok: true, result: { message_id: 42 } }));
    const id = await sendTelegramMessage(
      'T0K',
      '111',
      'hello',
      [{ text: 'Take 1', data: 'choose:1' }],
      f as never,
    );
    expect(id).toBe('42');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.telegram.org/botT0K/sendMessage');
    expect(JSON.parse(init.body as string)).toMatchObject({
      chat_id: '111',
      text: 'hello',
      reply_markup: { inline_keyboard: [[{ text: 'Take 1', callback_data: 'choose:1' }]] },
    });
  });

  it('never puts the token in an error', async () => {
    const f = vi.fn(() =>
      ok({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked' }, 403),
    );
    await expect(sendTelegramMessage('SECRET-TOKEN', '1', 'x', [], f as never)).rejects.toThrow(
      /403 Forbidden: bot was blocked/,
    );
    await sendTelegramMessage('SECRET-TOKEN', '1', 'x', [], f as never).catch((e: Error) =>
      expect(e.message).not.toContain('SECRET-TOKEN'),
    );
  });

  it('accepts private-chat messages and button taps only', () => {
    expect(
      parseTelegramUpdate({
        message: { chat: { id: 5, type: 'private' }, text: '/start abc', from: { username: 'om' } },
      }),
    ).toEqual({ kind: 'text', chatId: '5', text: '/start abc', username: 'om' });
    expect(
      parseTelegramUpdate({ message: { chat: { id: -9, type: 'group' }, text: '/start abc' } }),
    ).toBeNull();
    expect(
      parseTelegramUpdate({
        callback_query: { id: 'cb1', data: 'choose:2', message: { chat: { id: 5 } } },
      }),
    ).toEqual({
      kind: 'button',
      chatId: '5',
      callbackId: 'cb1',
      data: 'choose:2',
      username: undefined,
    });
    expect(parseTelegramUpdate({ edited_message: {} })).toBeNull();
  });

  it('checks the webhook secret and makes valid deep-link tokens', () => {
    expect(isValidTelegramSecret('abc', 'abc')).toBe(true);
    expect(isValidTelegramSecret('abc', 'abd')).toBe(false);
    expect(isValidTelegramSecret('abc', undefined)).toBe(false);
    expect(isValidTelegramSecret('', '')).toBe(false);
    const t = newTelegramLinkToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{20,64}$/);
    expect(telegramStartLink('@FogModeBot', t)).toBe(`https://t.me/FogModeBot?start=${t}`);
  });
});

const rendered: Rendered = {
  subject: 'Connection at risk',
  text: '',
  html: '',
  short: 'Connection at risk\nline two',
  vars: { '1': 'Connection at risk', '2': 'Line one\nLine\ttwo    spaced' },
};

describe('Meta WhatsApp Cloud API (3.3)', () => {
  it('sends the approved template with clean variables', async () => {
    const f = vi.fn(() => ok({ messages: [{ id: 'wamid.1' }] }));
    const p = metaProvider({
      config: async () => ({ accessToken: 'tok', phoneNumberId: '123' }),
      template: { name: 'fogmode_alert', language: 'en' },
      fetch: f as never,
    });
    expect(p.rateLimited).toBe(false);
    expect(await p.sendTemplate('+919876543210', rendered)).toBe('wamid.1');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v21.0/123/messages');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    const body = JSON.parse(init.body as string);
    expect(body.to).toBe('919876543210');
    expect(body.template.name).toBe('fogmode_alert');
    expect(body.template.components[0].parameters).toEqual([
      { type: 'text', text: 'Connection at risk' },
      { type: 'text', text: 'Line one Line two spaced' },
    ]);
    expect(metaParam('a\n\nb')).toBe('a b');
  });

  it('throws a readable error on failure', async () => {
    const f = vi.fn(() => ok({ error: { code: 131026, message: 'Message undeliverable' } }, 400));
    const p = metaProvider({
      config: async () => ({ accessToken: 't', phoneNumberId: '1' }),
      template: { name: 'x', language: 'en' },
      fetch: f as never,
    });
    await expect(p.sendText('+919876543210', 'hi')).rejects.toThrow(/131026 Message undeliverable/);
  });

  it('verifies webhook signatures and the GET handshake', () => {
    const body = '{"entry":[]}';
    const sig = `sha256=${createHmac('sha256', 'appsecret').update(body).digest('hex')}`;
    expect(isValidMetaSignature('appsecret', body, sig)).toBe(true);
    expect(isValidMetaSignature('appsecret', `${body} `, sig)).toBe(false);
    expect(isValidMetaSignature('appsecret', body, undefined)).toBe(false);
    expect(isValidMetaSignature('', body, sig)).toBe(false);
    const q = { 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '777' };
    expect(metaVerifyChallenge(q, 'vt')).toBe('777');
    expect(metaVerifyChallenge(q, 'other')).toBeNull();
    expect(metaVerifyChallenge(q, '')).toBeNull();
  });

  it('extracts text, quick-reply and button messages; ignores statuses', () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: 'x' }],
                messages: [
                  { from: '919876543210', type: 'text', text: { body: 'START 1234' } },
                  {
                    from: '919876543210',
                    type: 'button',
                    button: { payload: '2', text: 'Option 2' },
                  },
                  {
                    from: '919876543210',
                    type: 'interactive',
                    interactive: { button_reply: { id: '1', title: 'One' } },
                  },
                  { from: '919876543210', type: 'image' },
                  { from: 'abc', type: 'text', text: { body: 'x' } },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(parseMetaInbound(payload)).toEqual([
      { phone: '+919876543210', text: 'START 1234' },
      { phone: '+919876543210', text: '2' },
      { phone: '+919876543210', text: '1' },
    ]);
  });

  it('picks the provider from settings', () => {
    const base = {
      twilioSender: '+1',
      twilioContentSid: '',
      metaPhoneNumberId: '123',
      metaTemplateName: 'fogmode_alert',
      metaTemplateLanguage: 'en',
      secret: async () => 's',
    };
    expect(whatsappProvider({ ...base, provider: undefined }).name).toBe('twilio');
    expect(whatsappProvider({ ...base, provider: 'twilio' }).rateLimited).toBe(true);
    expect(whatsappProvider({ ...base, provider: 'meta' }).name).toBe('meta');
    expect(() => whatsappProvider({ ...base, provider: 'meta', metaPhoneNumberId: '' })).toThrow(
      /META_PHONE_NUMBER_ID/,
    );
  });
});
