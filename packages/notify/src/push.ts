import { Keys, type AlertEvent, type NotifyRecord } from '@fogmode/core';
import { renderAlert } from './templates/alert.js';

/** One browser's web-push subscription (PK USER#<sub>, SK PUSH#<id>). */
export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** The push service says this subscription no longer exists (HTTP 404/410): delete it. */
export class PushGoneError extends Error {
  constructor(readonly statusCode: number) {
    super(`push subscription gone (${statusCode})`);
    this.name = 'PushGoneError';
  }
}

export interface PushDeps {
  getProfile(sub: string): Promise<{ pushAlerts?: boolean } | undefined>;
  listSubscriptions(sub: string): Promise<PushSubscriptionRecord[]>;
  removeSubscription(sub: string, id: string): Promise<void>;
  hasRecord(key: { PK: string; SK: string }): Promise<boolean>;
  putRecord(key: { PK: string; SK: string }, rec: NotifyRecord): Promise<void>;
  /** Encrypt and send; throws PushGoneError when the subscription has expired. */
  send(s: PushSubscriptionRecord, payload: string): Promise<void>;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  /** Same tag per journey: a newer alert replaces the older notification on the phone. */
  tag: string;
}

const MAX_BODY = 220;

/** Short notification text, from the same template as WhatsApp (no link: tapping opens the journey). */
export function pushPayload(e: AlertEvent): PushPayload {
  const r = renderAlert(e, { role: 'traveller' });
  const body = r.vars['2'].replace(e.journeyUrl, '').replace(/\s+/g, ' ').trim();
  return {
    title: e.mode === 'replay' ? `Replay: ${r.subject}` : r.subject,
    body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1)}…` : body,
    url: e.journeyUrl,
    tag: `journey-${e.journeyId}`,
  };
}

/**
 * Web push to the traveller's browsers (Phase 1.5). Family contacts have no account, so no push.
 * One NOTIFY# record per alert (channel push): an SNS redelivery finds it and sends nothing.
 */
export async function notifyPush(e: AlertEvent, deps: PushDeps): Promise<NotifyRecord | null> {
  const t = e.recipients.find((r) => r.role === 'traveller');
  if (!t?.userSub) return null;
  const key = Keys.notify(e.journeyId, e.createdAt, 'push', 'traveller');
  if (await deps.hasRecord(key)) return null;
  const base = {
    journeyId: e.journeyId,
    alertId: e.id,
    channel: 'push' as const,
    recipientRole: 'traveller' as const,
    at: e.createdAt,
  };
  const done = async (rec: NotifyRecord) => (await deps.putRecord(key, rec), rec);

  const profile = await deps.getProfile(t.userSub);
  if (profile?.pushAlerts === false)
    return done({ ...base, status: 'skipped', skipReason: 'channel_disabled' });
  const subs = await deps.listSubscriptions(t.userSub);
  if (!subs.length) return done({ ...base, status: 'skipped', skipReason: 'no_subscription' });

  const payload = JSON.stringify(pushPayload(e));
  let sent = 0;
  const errors: string[] = [];
  for (const s of subs) {
    try {
      await deps.send(s, payload);
      sent++;
    } catch (err) {
      if (err instanceof PushGoneError) await deps.removeSubscription(t.userSub, s.id);
      else errors.push((err as Error).message.slice(0, 120));
    }
  }
  if (sent) return done({ ...base, status: 'sent' });
  return errors.length
    ? done({ ...base, status: 'failed', error: errors.join(' | ') })
    : done({ ...base, status: 'skipped', skipReason: 'no_subscription' }); // every subscription had expired
}
