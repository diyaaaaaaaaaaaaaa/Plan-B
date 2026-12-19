import type { RiskState, SourceName } from '@fogmode/core';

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
