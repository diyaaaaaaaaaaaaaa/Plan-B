import type { CancellationInfo, ScheduleStop } from './provider.js';

export type CancellationEffect = 'cancelled' | 'short-terminated';

/**
 * Does this entry on a cancelled-trains list stop the traveller's stretch of the train (board -> alight)?
 * - fully cancelled (irctc.dev FULLY_CANCELLED, RailRadar CANCELLED): 'cancelled'
 * - partially cancelled with a known extent: 'short-terminated' when the board or alight stop lies inside the
 *   cancelled stretch (inclusive), because then the traveller cannot ride between them
 * - anything else (diverted, rescheduled, an extent we cannot place on the schedule): null, never guessed
 */
export function cancellationEffect(
  info: CancellationInfo,
  stretch: { board: string; alight: string },
  stops: Pick<ScheduleStop, 'code' | 'sequence'>[],
): CancellationEffect | null {
  const t = info.type.toLowerCase();
  if (t === 'cancelled' || t === 'fully_cancelled') return 'cancelled';
  if (!t.includes('partial') || !info.cancelledFrom || !info.cancelledTo) return null;
  const seq = (c: string) => stops.find((s) => s.code === c)?.sequence;
  const [a, b, board, alight] = [
    seq(info.cancelledFrom),
    seq(info.cancelledTo),
    seq(stretch.board),
    seq(stretch.alight),
  ];
  if (a === undefined || b === undefined || board === undefined || alight === undefined)
    return null;
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const inside = (n: number) => n >= lo && n <= hi;
  return inside(board) || inside(alight) ? 'short-terminated' : null;
}
