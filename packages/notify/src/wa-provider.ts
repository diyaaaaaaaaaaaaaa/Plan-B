import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Rendered } from './templates/alert.js';
import { sendWhatsApp, type TwilioCreds } from './twilio.js';

/**
 * 3.3: one interface for sending WhatsApp, so the notifier and the inbound replies don't care who delivers.
 * Twilio stays as the fallback; Meta's Cloud API is the cheaper, sandbox-free default once templates are approved.
 */
export interface WhatsAppProvider {
  readonly name: 'twilio' | 'meta';
  /** True when sends must be spaced out (the Twilio trial allows 1 message / 3 s). */
  readonly rateLimited: boolean;
  /** Free-form text; WhatsApp allows it only inside the 24 h customer-service window. */
  sendText(toE164: string, body: string): Promise<string>;
  /** Pre-approved template (allowed any time), filled from the rendered alert. */
  sendTemplate(toE164: string, r: Rendered): Promise<string>;
  /** Audio message from a public (presigned) URL; free-form, so window only. */
  sendAudio(toE164: string, url: string): Promise<string>;
}

// ---- Twilio ---------------------------------------------------------------------------------

export function twilioProvider(opts: {
  creds: () => Promise<TwilioCreds>;
  sender: string;
  /** Content template SID (HX...) for template sends; empty = templates not set up. */
  contentSid: string;
}): WhatsAppProvider {
  return {
    name: 'twilio',
    rateLimited: true,
    async sendText(to, body) {
      return sendWhatsApp(await opts.creds(), opts.sender, to, { body });
    },
    async sendTemplate(to, r) {
      if (!opts.contentSid) throw new Error('No WhatsApp Content template configured');
      return sendWhatsApp(await opts.creds(), opts.sender, to, {
        contentSid: opts.contentSid,
        contentVariables: r.vars,
      });
    },
    async sendAudio(to, url) {
      return sendWhatsApp(await opts.creds(), opts.sender, to, { mediaUrl: url });
    },
  };
}

// ---- Meta WhatsApp Cloud API ----------------------------------------------------------------

export const META_GRAPH = 'https://graph.facebook.com/v21.0';

export interface MetaConfig {
  accessToken: string;
  phoneNumberId: string;
}

export interface MetaTemplate {
  /** Approved utility template with two body variables: {{1}} headline, {{2}} details. */
  name: string;
  language: string;
}

/** Template variables may not contain newlines, tabs or long runs of spaces. */
export const metaParam = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 1000);

export function metaProvider(opts: {
  config: () => Promise<MetaConfig>;
  template: MetaTemplate;
  fetch?: typeof fetch;
}): WhatsAppProvider {
  const f = opts.fetch ?? fetch;
  async function send(to: string, payload: Record<string, unknown>): Promise<string> {
    const cfg = await opts.config();
    const res = await f(`${META_GRAPH}/${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: to.replace(/^\+/, ''),
        ...payload,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string; code?: number };
    };
    const id = json.messages?.[0]?.id;
    if (!res.ok || !id)
      throw new Error(
        `Meta WhatsApp send failed: ${json.error?.code ?? res.status} ${json.error?.message ?? ''}`.trim(),
      );
    return id;
  }
  return {
    name: 'meta',
    rateLimited: false,
    sendText: (to, body) => send(to, { type: 'text', text: { body, preview_url: false } }),
    sendTemplate: (to, r) =>
      send(to, {
        type: 'template',
        template: {
          name: opts.template.name,
          language: { code: opts.template.language },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: metaParam(r.vars['1']) },
                { type: 'text', text: metaParam(r.vars['2']) },
              ],
            },
          ],
        },
      }),
    sendAudio: (to, url) => send(to, { type: 'audio', audio: { link: url } }),
  };
}

/** Meta signs every webhook POST: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body). */
export function isValidMetaSignature(
  appSecret: string,
  rawBody: string,
  header: string | undefined,
): boolean {
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const want = Buffer.from(createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex'));
  const got = Buffer.from(header.slice('sha256='.length));
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The GET handshake when the webhook is registered: echo hub.challenge if the verify token matches. */
export function metaVerifyChallenge(
  query: Record<string, string | undefined>,
  verifyToken: string,
): string | null {
  if (!verifyToken) return null;
  return query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === verifyToken
    ? (query['hub.challenge'] ?? null)
    : null;
}

export interface MetaInboundMessage {
  phone: string;
  text: string;
}

interface MetaPayload {
  entry?: {
    changes?: {
      value?: {
        messages?: {
          from?: string;
          type?: string;
          text?: { body?: string };
          button?: { text?: string; payload?: string };
          interactive?: {
            button_reply?: { id?: string; title?: string };
            list_reply?: { id?: string; title?: string };
          };
        }[];
      };
    }[];
  }[];
}

/** Every text-like inbound message in a webhook payload; delivery statuses and media are ignored. */
export function parseMetaInbound(body: unknown): MetaInboundMessage[] {
  const out: MetaInboundMessage[] = [];
  for (const e of (body as MetaPayload)?.entry ?? [])
    for (const c of e.changes ?? [])
      for (const m of c.value?.messages ?? []) {
        if (!m.from || !/^[1-9]\d{7,14}$/.test(m.from)) continue;
        const text =
          m.text?.body ??
          m.button?.payload ??
          m.button?.text ??
          m.interactive?.button_reply?.id ??
          m.interactive?.list_reply?.id;
        if (typeof text === 'string') out.push({ phone: `+${m.from}`, text });
      }
  return out;
}

/** Settings both WhatsApp Lambdas read from their environment; secrets come through `secret()` (SSM). */
export interface WhatsAppProviderSettings {
  provider: string | undefined; // 'twilio' (default) | 'meta'
  twilioSender: string;
  twilioContentSid: string;
  metaPhoneNumberId: string;
  metaTemplateName: string;
  metaTemplateLanguage: string;
  /** Reads a secret by name relative to the stage prefix, e.g. "twilio/authToken", "meta/accessToken". */
  secret(name: string): Promise<string>;
}

export function whatsappProvider(s: WhatsAppProviderSettings): WhatsAppProvider {
  if (s.provider === 'meta') {
    if (!s.metaPhoneNumberId) throw new Error('WHATSAPP_PROVIDER=meta needs META_PHONE_NUMBER_ID');
    let cfg: MetaConfig | undefined;
    return metaProvider({
      template: { name: s.metaTemplateName, language: s.metaTemplateLanguage },
      config: async () =>
        (cfg ??= {
          accessToken: await s.secret('meta/accessToken'),
          phoneNumberId: s.metaPhoneNumberId,
        }),
    });
  }
  let creds: TwilioCreds | undefined;
  return twilioProvider({
    sender: s.twilioSender,
    contentSid: s.twilioContentSid,
    creds: async () =>
      (creds ??= {
        accountSid: await s.secret('twilio/accountSid'),
        authToken: await s.secret('twilio/authToken'),
      }),
  });
}
