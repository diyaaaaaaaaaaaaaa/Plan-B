import type { LegSnapshot, RiskSnapshot, RiskState, SourceName } from '@fogmode/core';

export const STATE_LABEL: Record<RiskState, string> = {
  SAFE: 'On track',
  AT_RISK: 'At risk',
  LIKELY_MISSED: 'Likely to miss',
  CANCELLED: 'Cancelled',
};

/** Plain-language one-liner under the badge. */
export const STATE_BLURB: Record<RiskState, string> = {
  SAFE: 'Your connection looks fine.',
  AT_RISK: 'Your connection is getting tight.',
  LIKELY_MISSED: 'You will probably miss your connection.',
  CANCELLED: 'A train on this journey is cancelled.',
};

export const SOURCE_LABEL: Record<SourceName, string> = {
  irctcdev: 'irctc.dev',
  railradar: 'RailRadar',
  replay: 'REPLAY',
};

const IST = 'Asia/Kolkata';

export function ageLabel(observedAtIso: string, nowMs: number): string {
  const t = Date.parse(observedAtIso);
  if (Number.isNaN(t)) return 'time unknown';
  const min = Math.round((nowMs - t) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min ago`;
}

export function istTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '--:--';
  return new Date(t).toLocaleTimeString('en-GB', {
    timeZone: IST,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function istDateTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleString('en-IN', {
    timeZone: IST,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function delayLabel(min: number): string {
  const r = Math.round(min);
  return r === 0 ? 'on time' : r > 0 ? `${r} min late` : `${-r} min early`;
}

export function minutesLabel(min: number): string {
  const r = Math.round(min);
  return `${r} min`;
}

/** Whether a leg will not reach the interchange (leg 1) or not run from it (leg 2), from the risk engine's reasons. */
export function legStopped(s: RiskSnapshot, leg: 1 | 2): 'cancelled' | 'short-terminated' | null {
  const codes = new Set(s.reasons.map((r) => r.code));
  if (codes.has(`LEG${leg}_CANCELLED`)) return 'cancelled';
  if (codes.has(`LEG${leg}_SHORT_TERMINATED`)) return 'short-terminated';
  return null;
}

export const STOPPED_LABEL = {
  cancelled: 'Cancelled',
  'short-terminated': 'Terminates early',
} as const;

/** Minutes the projection adds on top of the current delay (the risk engine's trend term; 0 for leg 2). */
export function trendMin(leg: LegSnapshot): number {
  return Math.round(
    (Date.parse(leg.projected) - Date.parse(leg.scheduled)) / 60_000 - leg.delayMin,
  );
}

/** "+36 min if the delay keeps growing" / "5 min sooner if it keeps recovering"; empty when there is no trend. */
export function trendLabel(min: number): string {
  if (min >= 1) return `+${min} min if the delay keeps growing`;
  if (min <= -1) return `${-min} min sooner if it keeps recovering`;
  return '';
}

/** Risk-engine reason text with decimals rounded and long ages in hours ("380.9 min ago" → "6 h 21 min ago"). */
export function tidyReason(text: string): string {
  return text
    .replace(/(-?\d+\.\d+) min/g, (_, n: string) => `${Math.round(Number(n))} min`)
    .replace(/(\d+) min ago/g, (m, n: string) => {
      const v = Number(n);
      return v < 60 ? m : `${Math.floor(v / 60)} h ${v % 60} min ago`;
    });
}

/** One plain sentence for the top of the page. Every number comes from the snapshot. */
export function connectionSummary(
  s: RiskSnapshot,
  stopped: { 1: ReturnType<typeof legStopped>; 2: ReturnType<typeof legStopped> },
  station: string,
): string {
  const t1 = s.leg1.trainNo;
  const t2 = s.leg2.trainNo;
  if (stopped[2])
    return `${t2} ${stopped[2] === 'cancelled' ? 'is cancelled' : 'terminates early'}, so you can't make this connection.`;
  if (stopped[1])
    return `${t1} ${stopped[1] === 'cancelled' ? 'is cancelled' : 'terminates early'}, so it won't get you to ${station}.`;
  const change = Math.round((Date.parse(s.leg2.projected) - Date.parse(s.leg1.projected)) / 60_000);
  const times = `${t1} should reach ${station} at ${istTime(s.leg1.projected)} and ${t2} should leave at ${istTime(s.leg2.projected)}.`;
  if (change < 0) return `${times} ${t2} would leave ${-change} min before ${t1} arrives.`;
  return `${times} That leaves ${change} min to change trains; you need ${s.transferMin}.`;
}

/**
 * When this reading's own state differs from the confirmed one (hysteresis), say what it is checking, e.g.
 * "checking: likely to miss (needs 1 more reading)". null when they agree.
 */
export function checkingNote(s: RiskSnapshot): string | null {
  if (!s.rawState || s.rawState === s.state || s.state === 'CANCELLED') return null;
  const label = STATE_LABEL[s.rawState].toLowerCase();
  const codes = new Set(s.reasons.map((r) => r.code));
  if (codes.has('STATE_FROZEN')) return null;
  if (codes.has('HELD_WHILE_BUFFER_NEGATIVE'))
    return `checking: ${label} (stays ${STATE_LABEL[s.state].toLowerCase()} until the gap is positive on 2 readings)`;
  if (codes.has('HELD_PENDING_CONFIRMATION')) return `checking: ${label} (needs 1 more reading)`;
  return `checking: ${label}`;
}

export interface FinalOutcome {
  kind: 'made' | 'missed';
  label: string;
  text: string;
}

/**
 * Once leg 2 is due to have left, the journey has an outcome. "Made it" when train 1 got in with at least the
 * minimum change time to spare (gap >= 0), otherwise "Connection missed". A cancelled train keeps its own state.
 */
export function finalOutcome(s: RiskSnapshot, nowMs: number, station: string): FinalOutcome | null {
  if (s.state === 'CANCELLED' || nowMs < Date.parse(s.leg2.projected)) return null;
  const left = `${s.leg2.trainNo} was due to leave ${station} at ${istTime(s.leg2.projected)}`;
  return s.bufferMin >= 0
    ? {
        kind: 'made',
        label: 'Made it',
        text: `${left}. ${s.leg1.trainNo} was expected at ${istTime(s.leg1.projected)}, leaving ${Math.round(s.bufferMin)} min more than the ${s.transferMin} min you needed.`,
      }
    : {
        kind: 'missed',
        label: 'Connection missed',
        text: `${left}. ${s.leg1.trainNo} was expected at ${istTime(s.leg1.projected)}, ${Math.round(-s.bufferMin)} min short of the ${s.transferMin} min you needed.`,
      };
}
