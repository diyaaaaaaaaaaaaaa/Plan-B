/** Twilio's WhatsApp trial/sandbox sends at most 1 message every 3 seconds. */
export const WHATSAPP_GAP_MS = 3000;

export interface SlotStore {
  /** Last reserved send time (ms), or 0. */
  getLast(): Promise<number>;
  /** Sets the last send time only if it is still `expected`; false if someone else reserved first. */
  setLast(next: number, expected: number): Promise<boolean>;
}

/** Reserves the next free send slot across concurrent Lambdas; returns how long to wait before sending. */
export async function reserveSlot(
  store: SlotStore,
  nowMs: number,
  gapMs = WHATSAPP_GAP_MS,
): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const last = await store.getLast();
    const slot = Math.max(nowMs, last + gapMs);
    if (await store.setLast(slot, last)) return slot - nowMs;
  }
  throw new Error('Could not reserve a WhatsApp send slot');
}
