import { createHash } from 'node:crypto';

/** What the browser's PushSubscription.toJSON() gives, reduced to what sending needs. */
export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Stable id for a subscription: the same browser subscribing again overwrites its own item. */
export const subscriptionId = (endpoint: string) =>
  createHash('sha256').update(endpoint).digest('hex').slice(0, 32);

const B64URL = /^[A-Za-z0-9_-]+=*$/;

export function parseSubscription(
  body: unknown,
): { ok: true; value: PushSubscriptionInput } | { ok: false; error: string } {
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (typeof b !== 'object' || b === null)
    return { ok: false, error: 'Body must be a JSON object' };
  let url: URL;
  try {
    url = new URL(String(b.endpoint));
  } catch {
    return { ok: false, error: 'endpoint must be a URL' };
  }
  if (url.protocol !== 'https:' || String(b.endpoint).length > 1000)
    return { ok: false, error: 'endpoint must be an https URL' };
  const { p256dh, auth } = b.keys ?? {};
  if (
    typeof p256dh !== 'string' ||
    typeof auth !== 'string' ||
    !B64URL.test(p256dh) ||
    !B64URL.test(auth) ||
    p256dh.length > 200 ||
    auth.length > 100
  )
    return { ok: false, error: 'keys.p256dh and keys.auth are required' };
  return { ok: true, value: { endpoint: url.href, keys: { p256dh, auth } } };
}
