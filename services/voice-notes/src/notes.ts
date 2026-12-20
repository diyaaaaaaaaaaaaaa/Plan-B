import type { RiskState } from '@fogmode/core';

export interface VoiceNote {
  /** When the alert was raised (from the file name). */
  at: string;
  state: RiskState;
  /** Short-lived link to the MP3. */
  url: string;
}

export interface Store {
  /** The journey's owner, or undefined if there is no such journey. */
  ownerOf(journeyId: string): Promise<string | undefined>;
  listKeys(prefix: string): Promise<string[]>;
  signedUrl(key: string): Promise<string>;
}

const NAME = /(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z_([A-Z_]+)\.mp3$/;

/** "voice/j1/2026-12-20T04-51-00-000Z_LIKELY_MISSED.mp3" → its alert time and state. */
export function parseKey(key: string): { at: string; state: RiskState } | null {
  const m = NAME.exec(key);
  if (!m) return null;
  return { at: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, state: m[6] as RiskState };
}

/** GET /journeys/{id}/voice: the caller's own journey only; newest first, at most 10. */
export async function listVoiceNotes(
  sub: string | undefined,
  journeyId: string | undefined,
  store: Store,
) {
  const json = (statusCode: number, data: unknown) => ({ statusCode, body: JSON.stringify(data) });
  if (!sub) return json(401, { message: 'Unauthorized' });
  if (!journeyId) return json(400, { message: 'Missing journey id' });
  // Someone else's journey looks the same as a missing one.
  if ((await store.ownerOf(journeyId)) !== sub) return json(404, { message: 'Journey not found' });
  const notes = (await store.listKeys(`voice/${journeyId}/`))
    .map((k) => ({ k, p: parseKey(k) }))
    .filter((x): x is { k: string; p: NonNullable<ReturnType<typeof parseKey>> } => x.p !== null)
    .sort((a, b) => b.p.at.localeCompare(a.p.at))
    .slice(0, 10);
  const out: VoiceNote[] = [];
  for (const n of notes) out.push({ ...n.p, url: await store.signedUrl(n.k) });
  return json(200, { notes: out });
}
