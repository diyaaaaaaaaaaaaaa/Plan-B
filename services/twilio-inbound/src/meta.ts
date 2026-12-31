import { isValidMetaSignature, metaVerifyChallenge, parseMetaInbound } from '@fogmode/notify';
import { rawBody, type InboundEvent } from './request.js';

/** 3.3: Meta WhatsApp Cloud API webhook. Same commands as the Twilio route (START code, ON, STOP, 1–3). */
export interface MetaDeps {
  appSecret(): Promise<string>;
  verifyToken(): Promise<string>;
  /** handleInbound(): the reply to send, or null. */
  handle(phone: string, text: string): Promise<string | null>;
  reply(phone: string, text: string): Promise<void>;
}

export interface Res {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

export async function handleMeta(e: InboundEvent, d: MetaDeps): Promise<Res> {
  const method = e.requestContext.http?.method ?? 'POST';
  if (method === 'GET') {
    // One-off handshake when the webhook URL is saved in the Meta app dashboard.
    const q = Object.fromEntries(new URLSearchParams(e.rawQueryString ?? ''));
    const challenge = metaVerifyChallenge(q, await d.verifyToken());
    return challenge === null
      ? { statusCode: 403, body: 'Forbidden' }
      : { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: challenge };
  }
  const body = rawBody(e);
  if (!isValidMetaSignature(await d.appSecret(), body, e.headers['x-hub-signature-256'])) {
    console.warn(JSON.stringify({ msg: 'meta_signature_rejected' }));
    return { statusCode: 403, body: 'Forbidden' };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return { statusCode: 400, body: 'Bad JSON' };
  }
  for (const m of parseMetaInbound(payload)) {
    const reply = await d.handle(m.phone, m.text);
    if (!reply) continue;
    try {
      await d.reply(m.phone, reply);
    } catch (err) {
      console.error(JSON.stringify({ msg: 'meta_reply_failed', error: (err as Error).message }));
    }
  }
  // Always 200 once the signature is good, or Meta keeps retrying the same delivery.
  return { statusCode: 200, body: 'ok' };
}
