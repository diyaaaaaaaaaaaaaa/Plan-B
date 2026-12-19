import { Keys, type AlertEvent, type Channel, type NotifyRecord } from '@fogmode/core';
import {
  emailDecision,
  needsEmailFallback,
  targets,
  travellerSub,
  whatsappDecision,
  type NotifyProfile,
  type Target,
  type WhatsAppMode,
} from './recipients.js';
import { renderAlert, type Rendered } from './templates/alert.js';
import { windowStatus } from './whatsapp.js';

export interface NotifyDeps {
  now(): Date;
  getProfile(sub: string): Promise<NotifyProfile | undefined>;
  /** Records are keyed by the alert's createdAt, so an SNS redelivery finds them and sends nothing. */
  hasRecord(key: { PK: string; SK: string }): Promise<boolean>;
  putRecord(key: { PK: string; SK: string }, rec: NotifyRecord): Promise<void>;
  sendEmail(to: string, r: Rendered): Promise<string>;
  /** No-login link that turns email alerts off for this recipient. */
  optOutUrl(sub: string, role: Target['role']): Promise<string>;
}

export interface WhatsAppDeps extends NotifyDeps {
  sendWhatsApp(to: string, r: Rendered): Promise<string>;
  /** Waits until Twilio's 1 message / 3 s limit allows the next send. */
  waitForSlot(): Promise<void>;
}

export interface NotifyConfig {
  mode: WhatsAppMode;
  sender: string;
  joinPhrase: string;
}

const key = (e: AlertEvent, channel: Channel, role: Target['role']) =>
  Keys.notify(e.journeyId, e.createdAt, channel, role);

function record(
  e: AlertEvent,
  channel: Channel,
  t: Target,
  status: NotifyRecord['status'],
  extra: Partial<NotifyRecord> = {},
): NotifyRecord {
  return {
    journeyId: e.journeyId,
    alertId: e.id,
    channel,
    recipientRole: t.role,
    status,
    at: e.createdAt,
    ...extra,
  };
}

async function sendEmailTo(
  e: AlertEvent,
  t: Target,
  sub: string | undefined,
  deps: NotifyDeps,
  cfg: NotifyConfig,
) {
  const traveller = e.recipients.find((r) => r.role === 'traveller');
  const optOutUrl = sub ? await deps.optOutUrl(sub, t.role) : undefined;
  const r = renderAlert(e, {
    role: t.role,
    travellerName: traveller?.name,
    optOutUrl,
    sender: cfg.sender,
    joinPhrase: cfg.joinPhrase,
    whatsappConnected: Boolean(t.whatsapp?.verified && t.whatsapp.optedIn),
  });
  try {
    return record(e, 'email', t, 'sent', { providerMessageId: await deps.sendEmail(t.email!, r) });
  } catch (err) {
    return record(e, 'email', t, 'failed', { error: (err as Error).message.slice(0, 300) });
  }
}

/** WINDOW_REMINDER matters only when free-form WhatsApp needs an open window that closes before the connection. */
function wantsWindowReminder(e: AlertEvent, t: Target, cfg: NotifyConfig, nowMs: number): boolean {
  if (cfg.mode !== 'freeform' || !t.whatsapp?.verified || !t.whatsapp.optedIn) return false;
  const w = windowStatus(t.whatsapp, nowMs);
  return !w.open || Date.parse(w.closesAt!) < Date.parse(e.snapshot.leg2.projected);
}

export async function notifyEmail(
  e: AlertEvent,
  deps: NotifyDeps,
  cfg: NotifyConfig,
): Promise<NotifyRecord[]> {
  const sub = travellerSub(e);
  const profile = sub ? await deps.getProfile(sub) : undefined;
  const nowMs = deps.now().getTime();
  const out: NotifyRecord[] = [];
  for (const t of targets(e, profile)) {
    const k = key(e, 'email', t.role);
    if (await deps.hasRecord(k)) continue;
    let rec: NotifyRecord;
    const d = emailDecision(t);
    if (e.kind === 'WINDOW_REMINDER') {
      if (!wantsWindowReminder(e, t, cfg, nowMs)) continue;
      rec =
        t.email && !t.emailOptedOut
          ? await sendEmailTo(e, t, sub, deps, cfg)
          : record(e, 'email', t, 'skipped', {
              skipReason: t.email ? 'channel_disabled' : 'no_address',
            });
    } else if (d.send) {
      rec = await sendEmailTo(e, t, sub, deps, cfg);
    } else if (needsEmailFallback(t)) {
      continue; // the WhatsApp notifier emails this recipient if WhatsApp doesn't deliver
    } else {
      rec = record(e, 'email', t, 'skipped', { skipReason: d.reason });
    }
    await deps.putRecord(k, rec);
    out.push(rec);
  }
  return out;
}

export async function notifyWhatsApp(
  e: AlertEvent,
  deps: WhatsAppDeps,
  cfg: NotifyConfig,
): Promise<NotifyRecord[]> {
  if (e.kind === 'WINDOW_REMINDER') return []; // email only
  const sub = travellerSub(e);
  const profile = sub ? await deps.getProfile(sub) : undefined;
  const nowMs = deps.now().getTime();
  const traveller = e.recipients.find((r) => r.role === 'traveller');
  const out: NotifyRecord[] = [];
  for (const t of targets(e, profile)) {
    const k = key(e, 'whatsapp', t.role);
    if (await deps.hasRecord(k)) continue;
    const d = whatsappDecision(t, cfg.mode, nowMs);
    let rec: NotifyRecord;
    if (d.send) {
      await deps.waitForSlot();
      try {
        const r = renderAlert(e, { role: t.role, travellerName: traveller?.name });
        rec = record(e, 'whatsapp', t, 'sent', {
          providerMessageId: await deps.sendWhatsApp(t.phone!, r),
        });
      } catch (err) {
        rec = record(e, 'whatsapp', t, 'failed', { error: (err as Error).message.slice(0, 300) });
      }
    } else {
      rec = record(e, 'whatsapp', t, 'skipped', { skipReason: d.reason });
    }
    await deps.putRecord(k, rec);
    out.push(rec);

    // Never drop an alert silently: if WhatsApp didn't deliver, email it.
    const ek = key(e, 'email', t.role);
    if (rec.status !== 'sent' && needsEmailFallback(t) && !(await deps.hasRecord(ek))) {
      const er = await sendEmailTo(e, t, sub, deps, cfg);
      await deps.putRecord(ek, er);
      out.push(er);
    }
  }
  return out;
}
