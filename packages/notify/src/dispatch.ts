import { Keys, type AlertEvent, type NotifyChannel, type NotifyRecord } from '@fogmode/core';
import {
  emailDecision,
  needsEmailFallback,
  targets,
  telegramDecision,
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
  /** Hindi voice note for this alert (made once, shared by both notifiers); null when none applies. */
  voiceNote?(e: AlertEvent): Promise<{ ogg: string; mp3: string } | null>;
  /** 3.1: true if SES reported this address as a permanent bounce or a complaint. */
  isSuppressed?(email: string): Promise<boolean>;
}

/** A voice note must never block or break an alert. */
async function safeVoice(e: AlertEvent, deps: NotifyDeps) {
  try {
    return (await deps.voiceNote?.(e)) ?? null;
  } catch (err) {
    console.warn(
      JSON.stringify({ msg: 'voice_note_failed', alertId: e.id, error: (err as Error).message }),
    );
    return null;
  }
}

export interface WhatsAppDeps extends NotifyDeps {
  sendWhatsApp(to: string, r: Rendered): Promise<string>;
  /** Sends the voice note (OGG key) as a WhatsApp audio message; free-form mode only. */
  sendWhatsAppVoice?(to: string, oggKey: string): Promise<string>;
  /** Waits until Twilio's 1 message / 3 s limit allows the next send. */
  waitForSlot(): Promise<void>;
}

export interface NotifyConfig {
  mode: WhatsAppMode;
  sender: string;
  joinPhrase: string;
}

const key = (e: AlertEvent, channel: NotifyChannel, role: Target['role']) =>
  Keys.notify(e.journeyId, e.createdAt, channel, role);

function record(
  e: AlertEvent,
  channel: NotifyChannel,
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
  voice = false,
) {
  const traveller = e.recipients.find((r) => r.role === 'traveller');
  // 3.1: never send to an address that bounced or complained; it hurts deliverability for everyone.
  if (await deps.isSuppressed?.(t.email!))
    return record(e, 'email', t, 'skipped', { skipReason: 'suppressed' });
  const optOutUrl = sub ? await deps.optOutUrl(sub, t.role) : undefined;
  const r = renderAlert(e, {
    role: t.role,
    travellerName: traveller?.name,
    optOutUrl,
    sender: cfg.sender,
    joinPhrase: cfg.joinPhrase,
    whatsappConnected: Boolean(t.whatsapp?.verified && t.whatsapp.optedIn),
    voiceNote: voice,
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
  const voice = Boolean(await safeVoice(e, deps));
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
          ? await sendEmailTo(e, t, sub, deps, cfg, voice)
          : record(e, 'email', t, 'skipped', {
              skipReason: t.email ? 'channel_disabled' : 'no_address',
            });
    } else if (d.send) {
      rec = await sendEmailTo(e, t, sub, deps, cfg, voice);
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
  // Templates cannot carry our audio, so the voice note goes on WhatsApp only in free-form mode.
  const voice = cfg.mode === 'freeform' ? await safeVoice(e, deps) : null;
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
        if (voice && deps.sendWhatsAppVoice) {
          // A separate message after the text (WhatsApp may not allow text with audio).
          await deps.waitForSlot();
          try {
            const sid = await deps.sendWhatsAppVoice(t.phone!, voice.ogg);
            console.log(JSON.stringify({ msg: 'voice_note_sent', role: t.role, sid }));
          } catch (err) {
            console.warn(
              JSON.stringify({
                msg: 'voice_note_send_failed',
                role: t.role,
                error: (err as Error).message,
              }),
            );
          }
        }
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
      const er = await sendEmailTo(e, t, sub, deps, cfg, Boolean(await safeVoice(e, deps)));
      await deps.putRecord(ek, er);
      out.push(er);
    }
  }
  return out;
}

// ---- Telegram (3.2) ---------------------------------------------------------------------------

/** One tap-to-choose button per Plan B option shown in the message ("1", "2", "3"). */
export interface TelegramButton {
  text: string;
  data: string;
}

export interface TelegramDeps extends Omit<NotifyDeps, 'sendEmail' | 'optOutUrl'> {
  sendTelegram(chatId: string, text: string, buttons: TelegramButton[]): Promise<string>;
}

/** Callback data for a "choose option n" button; parsed by the Telegram webhook. */
export const chooseData = (n: number) => `choose:${n}`;

/**
 * Sends the alert to every linked, opted-in Telegram chat (traveller and family contact).
 * Telegram is an extra channel: email and WhatsApp keep their own rules, so there is no fallback here.
 */
export async function notifyTelegram(e: AlertEvent, deps: TelegramDeps): Promise<NotifyRecord[]> {
  if (e.kind === 'WINDOW_REMINDER') return []; // about the WhatsApp window only
  const sub = travellerSub(e);
  const profile = sub ? await deps.getProfile(sub) : undefined;
  const traveller = e.recipients.find((r) => r.role === 'traveller');
  const options =
    e.kind !== 'ALTERNATIVE_CHOSEN' && e.planB?.options.length
      ? Math.min(3, e.planB.options.length)
      : 0;
  const out: NotifyRecord[] = [];
  for (const t of targets(e, profile)) {
    const k = key(e, 'telegram', t.role);
    if (await deps.hasRecord(k)) continue;
    const d = telegramDecision(t);
    let rec: NotifyRecord;
    if (d.send) {
      const r = renderAlert(e, { role: t.role, travellerName: traveller?.name });
      // Only the traveller chooses; the family contact gets the same text without buttons.
      const buttons =
        t.role === 'traveller'
          ? Array.from({ length: options }, (_, i) => ({
              text: `Take option ${i + 1}`,
              data: chooseData(i + 1),
            }))
          : [];
      try {
        rec = record(e, 'telegram', t, 'sent', {
          providerMessageId: await deps.sendTelegram(t.telegram!.chatId, r.short, buttons),
        });
      } catch (err) {
        rec = record(e, 'telegram', t, 'failed', { error: (err as Error).message.slice(0, 300) });
      }
    } else {
      rec = record(e, 'telegram', t, 'skipped', { skipReason: d.reason });
    }
    await deps.putRecord(k, rec);
    out.push(rec);
  }
  return out;
}
