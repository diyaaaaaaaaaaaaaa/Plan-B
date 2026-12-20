import { describe, expect, it } from 'vitest';
import { alertEvent, planBOption } from './fixtures.js';
import {
  ensureVoiceNote,
  hindiScript,
  hindiTime,
  voiceKeys,
  wantsVoiceNote,
  type VoiceDeps,
} from './voice.js';

const missed = () => alertEvent({ state: 'LIKELY_MISSED' });

describe('wantsVoiceNote', () => {
  it('only for likely-missed and cancelled alerts', () => {
    expect(wantsVoiceNote(missed())).toBe(true);
    expect(wantsVoiceNote(alertEvent({ state: 'CANCELLED' }))).toBe(true);
    expect(
      wantsVoiceNote(alertEvent({ kind: 'LIKELY_MISSED_REMINDER', state: 'LIKELY_MISSED' })),
    ).toBe(true);
    expect(wantsVoiceNote(alertEvent({ state: 'AT_RISK' }))).toBe(false);
    expect(wantsVoiceNote(alertEvent({ kind: 'WINDOW_REMINDER', state: 'LIKELY_MISSED' }))).toBe(
      false,
    );
  });
});

describe('hindiTime', () => {
  it('says IST time with the part of the day', () => {
    expect(hindiTime('2026-12-20T05:56:00Z')).toBe('सुबह 11 बजकर 26 मिनट');
    expect(hindiTime('2026-12-20T07:30:00Z')).toBe('दोपहर 1 बजे');
    expect(hindiTime('2026-12-20T16:00:00Z')).toBe('रात 9 बजकर 30 मिनट');
    expect(hindiTime('2026-12-20T12:30:00Z')).toBe('शाम 6 बजे');
  });
});

describe('hindiScript', () => {
  it('reads the connection facts from the alert, train numbers digit by digit', () => {
    const t = hindiScript(missed());
    expect(t).toContain('ट्रेन 1 2 0 0 6 अभी 43 मिनट देरी से चल रही है।');
    expect(t).toContain(
      'ट्रेन 1 2 0 0 6 सुबह 10 बजकर 58 मिनट पर पहुँचेगी, और ट्रेन 1 5 1 2 8 सुबह 11 बजकर 35 मिनट पर छूटेगी।',
    );
    expect(t).not.toMatch(/12006|15128/);
  });

  it('says which train is cancelled instead of giving times', () => {
    const e = alertEvent({ state: 'CANCELLED' });
    e.snapshot.reasons = [{ code: 'LEG2_CANCELLED', text: '15128 is cancelled.' }];
    const t = hindiScript(e);
    expect(t).toContain('ट्रेन 1 5 1 2 8 रद्द है। इसलिए यह कनेक्शन नहीं मिल पाएगा।');
    expect(t).not.toContain('पहुँचेगी, और');
  });

  it('names the best Plan B option and marks replays', () => {
    const e = alertEvent({
      state: 'LIKELY_MISSED',
      mode: 'replay',
      replay: { recordedDate: '2026-12-19', virtualNow: '2026-12-20T05:00:00Z', speed: 60 },
      planB: {
        generatedAt: '2026-12-20T04:51:00Z',
        trigger: { state: 'LIKELY_MISSED', at: '2026-12-20T04:51:00Z' },
        options: [planBOption(2), planBOption(1)],
      },
    });
    const t = hindiScript(e);
    expect(t.startsWith('यह रिकॉर्ड किया गया रिप्ले है')).toBe(true);
    expect(t).toContain('सबसे अच्छा विकल्प ट्रेन 1 2 4 2 1 है');
  });

  it('only speaks numbers that are in the alert', () => {
    const e = missed();
    const allowed = new Set(['1', '2', '0', '6', '5', '8', '43', '10', '58', '11', '35']);
    for (const n of hindiScript(e).match(/\d+/g) ?? []) expect(allowed.has(n)).toBe(true);
  });
});

describe('ensureVoiceNote', () => {
  function mem() {
    const files = new Map<string, string>();
    const calls: string[] = [];
    const deps: VoiceDeps = {
      exists: async (k) => files.has(k),
      synthesize: async (_t, f) => (calls.push(f), new Uint8Array([1, 2, 3])),
      put: async (k, _b, ct) => void files.set(k, ct),
    };
    return { deps, files, calls };
  }
  it('makes OGG for WhatsApp and MP3 for the web, once', async () => {
    const m = mem();
    const e = missed();
    const r = await ensureVoiceNote(e, m.deps);
    expect(r).toEqual({ ogg: voiceKeys(e).ogg, mp3: voiceKeys(e).mp3 });
    expect(m.files.get(r!.ogg)).toBe('audio/ogg');
    expect(m.files.get(r!.mp3)).toBe('audio/mpeg');
    await ensureVoiceNote(e, m.deps);
    expect(m.calls).toEqual(['ogg_opus', 'mp3']);
  });
  it('does nothing for other alerts', async () => {
    const m = mem();
    expect(await ensureVoiceNote(alertEvent(), m.deps)).toBeNull();
    expect(m.calls).toEqual([]);
  });
  it('keys notes by journey and alert time', () => {
    expect(voiceKeys(missed()).mp3).toBe('voice/j1/2026-12-20T04-51-00-000Z_LIKELY_MISSED.mp3');
  });
});
