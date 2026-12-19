import type { FareInfo } from '@fogmode/core';

export type SeatTone = 'available' | 'rac' | 'waitlist' | 'none' | 'unknown';

/** Colour for a seat chip, from the provider's own `type` (e.g. AVAILABLE, RAC, WAITLIST), never guessed from text. */
export function seatTone(type: string): SeatTone {
  const t = type.trim().toUpperCase();
  if (t.startsWith('AVAILABLE') || t === 'CURR_AVBL') return 'available';
  if (t === 'RAC') return 'rac';
  if (t.startsWith('WAIT') || t === 'WL') return 'waitlist';
  if (t.startsWith('NOT') || t === 'REGRET' || t === 'DEPARTED') return 'none';
  return 'unknown';
}

/** Cheapest non-Tatkal fare, or undefined. */
export function cheapestFare(fares: FareInfo[]): FareInfo | undefined {
  return fares.filter((f) => !f.tatkal).sort((a, b) => a.totalFare - b.totalFare)[0];
}

/** A 0..1 score part as a whole percent for a bar. */
export const scorePct = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100);

export function durationLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

/** "+1 day" when the arrival falls on a later IST calendar day than the departure. */
export function dayShift(departureIso: string, arrivalIso: string): string {
  const day = (iso: string) =>
    new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const diff = Math.round(
    (Date.parse(day(arrivalIso)) - Date.parse(day(departureIso))) / 86_400_000,
  );
  return diff > 0 ? `+${diff} day${diff > 1 ? 's' : ''}` : '';
}

export const SCORE_PARTS = [
  { key: 'arrival', label: 'Arrival time' },
  { key: 'seats', label: 'Seat chances' },
  { key: 'fare', label: 'Fare' },
  { key: 'transfer', label: 'Time to change trains' },
] as const;
