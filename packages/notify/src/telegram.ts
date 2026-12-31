import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { TelegramButton } from './dispatch.js';

/** Telegram Bot API (3.2): plain HTTPS, free, no SDK. The bot token is only ever read from SSM. */
const API = 'https://api.telegram.org';

export type Fetch = typeof fetch;

async function call<T>(
  token: string,
  method: string,
  body: Record<string, unknown>,
  f: Fetch = fetch,
): Promise<T> {
  const res = await f(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: T;
    description?: string;
    error_code?: number;
  };
  // Never put the URL (it contains the token) into the error.
  if (!json.ok)
    throw new Error(
      `Telegram ${method} failed: ${json.error_code ?? res.status} ${json.description ?? ''}`.trim(),
    );
  return json.result as T;
}

/** Sends a message (with optional one-row inline buttons); returns Telegram's message id. */
export async function sendTelegramMessage(
  token: string,
  chatId: string,
  text: string,
  buttons: TelegramButton[] = [],
  f: Fetch = fetch,
): Promise<string> {
  const r = await call<{ message_id: number }>(
    token,
    'sendMessage',
    {
      chat_id: chatId,
      text: text.slice(0, 4000),
      link_preview_options: { is_disabled: true },
      ...(buttons.length
        ? {
            reply_markup: {
              inline_keyboard: [buttons.map((b) => ({ text: b.text, callback_data: b.data }))],
            },
          }
        : {}),
    },
    f,
  );
  return String(r.message_id);
}

/** Stops the spinner on a tapped inline button (and shows a short toast). */
export async function answerTelegramCallback(
  token: string,
  callbackId: string,
  text?: string,
  f: Fetch = fetch,
): Promise<void> {
  await call(token, 'answerCallbackQuery', { callback_query_id: callbackId, text }, f);
}

/** Registers the webhook with the secret Telegram must echo in X-Telegram-Bot-Api-Secret-Token. */
export async function setTelegramWebhook(
  token: string,
  url: string,
  secret: string,
  f: Fetch = fetch,
): Promise<void> {
  await call(
    token,
    'setWebhook',
    { url, secret_token: secret, allowed_updates: ['message', 'callback_query'] },
    f,
  );
}

/** Constant-time check of the webhook secret header. */
export function isValidTelegramSecret(expected: string, got: string | undefined): boolean {
  if (!expected || !got) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Deep-link tokens may use A–Z, a–z, 0–9, _ and - and be at most 64 characters. */
export function newTelegramLinkToken(): string {
  return randomBytes(18).toString('base64url');
}

export const telegramStartLink = (botUsername: string, token: string) =>
  `https://t.me/${botUsername.replace(/^@/, '')}?start=${token}`;

export const TELEGRAM_LINK_TTL_MS = 24 * 60 * 60 * 1000;

/** Pending deep-link token: issued for the traveller (self) or their family contact. */
export interface TelegramLinkToken {
  token: string;
  sub: string;
  who: 'self' | 'family';
  expiresAt: string;
}

/** The parts of a Telegram update the webhook acts on. */
export type TelegramInbound =
  | { kind: 'text'; chatId: string; text: string; username?: string }
  | { kind: 'button'; chatId: string; callbackId: string; data: string; username?: string };

interface RawUpdate {
  message?: { chat?: { id?: number; type?: string }; text?: string; from?: { username?: string } };
  callback_query?: {
    id?: string;
    data?: string;
    from?: { username?: string };
    message?: { chat?: { id?: number } };
  };
}

/** Private chats only: a group must never be able to link itself to someone's account. */
export function parseTelegramUpdate(u: unknown): TelegramInbound | null {
  const up = (u ?? {}) as RawUpdate;
  const m = up.message;
  if (m?.chat?.id !== undefined && m.chat.type === 'private' && typeof m.text === 'string')
    return { kind: 'text', chatId: String(m.chat.id), text: m.text, username: m.from?.username };
  const c = up.callback_query;
  if (c?.id && typeof c.data === 'string' && c.message?.chat?.id !== undefined)
    return {
      kind: 'button',
      chatId: String(c.message.chat.id),
      callbackId: c.id,
      data: c.data,
      username: c.from?.username,
    };
  return null;
}
