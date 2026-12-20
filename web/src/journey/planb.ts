import type { FareInfo, PlanBOption, SeatInfo, SourceName } from '@fogmode/core';
import { istTime } from './format';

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

/** "8h 35m" for the compact times row. */
export function durationShort(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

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

/** Air-conditioned classes (for the "AC only" filter). */
const AC_CLASSES = new Set(['1A', '2A', '3A', '3E', 'CC', 'EC', 'EA']);
export const isAcClass = (cls: string) => AC_CLASSES.has(cls.toUpperCase());

export interface SeatLabel {
  tone: SeatTone;
  /** Big text on the chip: "AVL 42", "RAC 6", "GNWL 30", "Regret". */
  text: string;
  /** Short plain label under it: "Available", "RAC", "Waitlist", "No more booking". */
  note: string;
}

/** Chip text from the provider's own status ("AVAILABLE-0042", "RAC 6/RAC 2", "GNWL 30/WL 24", "REGRET") and type. */
export function seatLabel(s: Pick<SeatInfo, 'status' | 'type'>): SeatLabel {
  const tone = seatTone(s.type);
  const n = /(\d+)/.exec(s.status)?.[1];
  const num = n === undefined ? '' : ` ${Number(n)}`;
  if (tone === 'available') return { tone, text: `AVL${num}`, note: 'Available' };
  if (tone === 'rac') return { tone, text: `RAC${num}`, note: 'RAC' };
  if (tone === 'waitlist') {
    const head = /^([A-Za-z]+)\s*(\d+)/.exec(s.status.trim());
    return {
      tone,
      text: head ? `${head[1]!.toUpperCase()} ${Number(head[2])}` : `WL${num}`,
      note: 'Waitlist',
    };
  }
  if (tone === 'none') {
    // irctc.dev's REGRET means booking has closed for this class.
    const regret = /regret/i.test(s.type) || /regret/i.test(s.status);
    return regret
      ? { tone, text: 'Regret', note: 'No more booking' }
      : { tone, text: 'Not available', note: 'Not available' };
  }
  return { tone: 'unknown', text: '—', note: 'No seat data' };
}

export interface ClassChip {
  class: string;
  fare?: number;
  tatkal: boolean;
  seat?: { label: SeatLabel; source: SourceName; observedAt: string };
}

/** One chip per class the train has a fare for (or a seat answer for), cheapest first; seats joined by class. */
export function chipsFor(o: Pick<PlanBOption, 'fares' | 'seats'>): ClassChip[] {
  const byClass = new Map<string, ClassChip>();
  for (const f of o.fares) {
    const had = byClass.get(f.class);
    // A class listed both as regular and Tatkal shows the regular fare.
    if (!had || (had.tatkal && !f.tatkal))
      byClass.set(f.class, { class: f.class, fare: f.totalFare, tatkal: f.tatkal });
  }
  for (const s of o.seats) {
    const chip = byClass.get(s.class) ?? { class: s.class, tatkal: false };
    chip.seat = { label: seatLabel(s), source: s.source, observedAt: s.observedAt };
    byClass.set(s.class, chip);
  }
  return [...byClass.values()].sort(
    (a, b) => (a.fare ?? Infinity) - (b.fare ?? Infinity) || a.class.localeCompare(b.class),
  );
}

/** Has a seat or berth you could book: AVL or RAC in at least one class. */
export const hasSeat = (o: Pick<PlanBOption, 'fares' | 'seats'>) =>
  chipsFor(o).some(
    (c) => c.seat && (c.seat.label.tone === 'available' || c.seat.label.tone === 'rac'),
  );

export type SortKey = 'best' | 'departure' | 'fare';
export interface Filters {
  availableOnly: boolean;
  acOnly: boolean;
  sort: SortKey;
}

const lowestFare = (o: PlanBOption) =>
  o.fares.length ? Math.min(...o.fares.map((f) => f.totalFare)) : Infinity;

/** Client-side filter and sort. "Available only" looks at AC classes only when "AC only" is also on. */
export function filterSort(options: PlanBOption[], f: Filters): PlanBOption[] {
  let out = [...options];
  if (f.acOnly) out = out.filter((o) => chipsFor(o).some((c) => isAcClass(c.class)));
  if (f.availableOnly)
    out = out.filter((o) =>
      chipsFor(o).some(
        (c) =>
          (!f.acOnly || isAcClass(c.class)) &&
          c.seat &&
          (c.seat.label.tone === 'available' || c.seat.label.tone === 'rac'),
      ),
    );
  if (f.sort === 'departure')
    out.sort((a, b) => Date.parse(a.departure.projected) - Date.parse(b.departure.projected));
  else if (f.sort === 'fare') out.sort((a, b) => lowestFare(a) - lowestFare(b) || a.rank - b.rank);
  else out.sort((a, b) => a.rank - b.rank);
  return out;
}

/** Whole minutes between your train 1 arriving and this train leaving (negative = it leaves first). */
export const spareMin = (legArrivalIso: string, departureIso: string) =>
  Math.round((Date.parse(departureIso) - Date.parse(legArrivalIso)) / 60_000);

/**
 * The one data line under the class chips; always present.
 * Live: "Seats fetched just now" (within 2 min) or "Seats as of 10:31 IST". Replay: "Seats as recorded at 10:31".
 */
export function seatsLine(o: Pick<PlanBOption, 'seats'>, nowMs: number, replay: boolean): string {
  if (o.seats.length === 0) return 'Seats: no answer from irctc.dev for this train today';
  const newest = o.seats.reduce((a, b) =>
    Date.parse(b.observedAt) > Date.parse(a.observedAt) ? b : a,
  );
  if (replay) return `Seats as recorded at ${istTime(newest.observedAt)}`;
  const age = nowMs - Date.parse(newest.observedAt);
  return age <= 2 * 60_000
    ? 'Seats fetched just now'
    : `Seats as of ${istTime(newest.observedAt)} IST`;
}

export const platformLine = (o: Pick<PlanBOption, 'platform'>) =>
  o.platform ? `Platform ${o.platform.number} (expected)` : 'Platform not announced yet';

/** Time at the interchange between train 1 arriving and this train leaving; a placeholder when train 1's time is unknown. */
export function spareLine(
  station: string,
  legArrivalIso: string | undefined,
  departureIso: string,
): string {
  if (!legArrivalIso) return `Time at ${station}: not available`;
  const m = spareMin(legArrivalIso, departureIso);
  return m >= 0
    ? `${m} min at ${station} after train 1`
    : `Leaves ${-m} min before train 1 reaches ${station}`;
}
