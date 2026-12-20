import type { AlertEvent, PlanBOption } from '@fogmode/core';

/** Voice notes go with alerts that need action: likely missed (incl. hourly reminders) and cancelled. */
export function wantsVoiceNote(e: AlertEvent): boolean {
  return (
    (e.kind === 'STATE_CHANGE' || e.kind === 'LIKELY_MISSED_REMINDER') &&
    (e.state === 'LIKELY_MISSED' || e.state === 'CANCELLED')
  );
}

/** "12006" → "1 2 0 0 6", so Polly reads a train number digit by digit. */
const digits = (n: string) => n.split('').join(' ');

/** "2026-12-19T15:56:00Z" → "रात 9 बजकर 26 मिनट" (IST, 12-hour clock with the part of the day). */
export function hindiTime(iso: string): string {
  const d = new Date(Date.parse(iso) + 5.5 * 3_600_000);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const part =
    h >= 4 && h < 12 ? 'सुबह' : h >= 12 && h < 16 ? 'दोपहर' : h >= 16 && h < 20 ? 'शाम' : 'रात';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${part} ${h12} बजे` : `${part} ${h12} बजकर ${m} मिनट`;
}

function stopped(e: AlertEvent, leg: 1 | 2): 'cancelled' | 'short' | null {
  const codes = new Set(e.snapshot.reasons.map((r) => r.code));
  if (codes.has(`LEG${leg}_CANCELLED`)) return 'cancelled';
  if (codes.has(`LEG${leg}_SHORT_TERMINATED`)) return 'short';
  return null;
}

function best(e: AlertEvent): PlanBOption | undefined {
  return [...(e.planB?.options ?? [])].sort((a, b) => a.rank - b.rank)[0];
}

/**
 * The Hindi voice-note script. Every number comes from the alert; wording is role-neutral so the same
 * note serves the traveller and the family contact.
 */
export function hindiScript(e: AlertEvent): string {
  const s = e.snapshot;
  const t1 = digits(s.leg1.trainNo);
  const t2 = digits(s.leg2.trainNo);
  const parts: string[] = [];
  if (e.mode === 'replay') parts.push('यह रिकॉर्ड किया गया रिप्ले है, असली यात्रा नहीं।');
  parts.push('फ़ॉग मोड की सूचना।');

  const stop1 = stopped(e, 1);
  const stop2 = stopped(e, 2);
  if (stop1 || stop2) {
    if (stop1)
      parts.push(stop1 === 'cancelled' ? `ट्रेन ${t1} रद्द है।` : `ट्रेन ${t1} बीच में ही रुक जाएगी।`);
    if (stop2)
      parts.push(stop2 === 'cancelled' ? `ट्रेन ${t2} रद्द है।` : `ट्रेन ${t2} गंतव्य से पहले रुक जाएगी।`);
    parts.push('इसलिए यह कनेक्शन नहीं मिल पाएगा।');
  } else {
    parts.push('इस यात्रा की अगली ट्रेन छूटने की संभावना है।');
    const late = Math.round(s.leg1.delayMin);
    if (late > 0) parts.push(`ट्रेन ${t1} अभी ${late} मिनट देरी से चल रही है।`);
    parts.push(
      `अनुमान है कि ट्रेन ${t1} ${hindiTime(s.leg1.projected)} पर पहुँचेगी, और ट्रेन ${t2} ${hindiTime(s.leg2.projected)} पर छूटेगी।`,
    );
  }

  const b = best(e);
  if (b)
    parts.push(
      `सबसे अच्छा विकल्प ट्रेन ${digits(b.trainNo)} है, जो ${hindiTime(b.departure.projected)} पर छूटेगी और ${hindiTime(b.arrival.projected)} पर पहुँचेगी। पूरी जानकारी ऐप या ईमेल में देखें।`,
    );
  else parts.push('पूरी जानकारी ऐप या ईमेल में देखें।');
  return parts.join(' ');
}

/** S3 keys for one alert's note: same name, two formats. */
export function voiceKeys(e: AlertEvent): { ogg: string; mp3: string; prefix: string } {
  const prefix = `voice/${e.journeyId}/`;
  const base = `${prefix}${e.createdAt.replace(/[:.]/g, '-')}_${e.state}`;
  return { ogg: `${base}.ogg`, mp3: `${base}.mp3`, prefix };
}

export interface VoiceDeps {
  exists(key: string): Promise<boolean>;
  /** Polly SynthesizeSpeech for Hindi; returns the audio bytes. */
  synthesize(text: string, format: 'ogg_opus' | 'mp3'): Promise<Uint8Array>;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
}

/** Makes the OGG (WhatsApp) and MP3 (web) notes once; safe to call from both notifiers and on retries. */
export async function ensureVoiceNote(
  e: AlertEvent,
  deps: VoiceDeps,
): Promise<{ ogg: string; mp3: string } | null> {
  if (!wantsVoiceNote(e)) return null;
  const k = voiceKeys(e);
  const text = hindiScript(e);
  if (!(await deps.exists(k.ogg)))
    await deps.put(k.ogg, await deps.synthesize(text, 'ogg_opus'), 'audio/ogg');
  if (!(await deps.exists(k.mp3)))
    await deps.put(k.mp3, await deps.synthesize(text, 'mp3'), 'audio/mpeg');
  return { ogg: k.ogg, mp3: k.mp3 };
}
