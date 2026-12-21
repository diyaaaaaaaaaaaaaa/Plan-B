import {
  type LiveStatus,
  type Schedule,
  type TrainDataProvider,
  parseIrctcTimestamp,
} from '@fogmode/core';
import { isLimitRefusal } from '@fogmode/providers';
import { matchStationName } from './names.js';

export const STALE_MIN = 30; // irctc.dev lastUpdated older than this counts as stale
export const CRITICAL_WINDOW_MIN = 90;

export interface LegLive {
  live: LiveStatus | null;
  /** Why RailRadar was asked (undefined = irctc.dev alone was used). */
  railradarReason?: 'critical-window' | 'irctcdev-failed' | 'irctcdev-stale';
  /** Problems worth surfacing in logs (never thrown). */
  notes: string[];
  /** Train's last report (ms), if the provider gave a parseable one. */
  lastReportedAt: number | null;
  /**
   * Our own quota/rate guard held back a fresh call, so the reading is an older shared one or missing (2.2: the journey
   * says "data may be old" instead of failing).
   */
  limited?: boolean;
}

export interface LiveContext {
  now: number;
  /** Leg 1 only: AT_RISK/LIKELY_MISSED and within CRITICAL_WINDOW_MIN of the interchange. */
  critical: boolean;
}

/** irctc.dev gives names only: add codes from the cached schedule so downstream code is uniform. */
export function withCodes(live: LiveStatus, schedule: Schedule): LiveStatus {
  const named = schedule.stops;
  const stops = live.stops.map((s) =>
    s.code ? s : { ...s, code: matchStationName(s.name, named) ?? undefined },
  );
  const last = live.lastReportedStation;
  return {
    ...live,
    stops,
    lastReportedStation:
      last && !last.code
        ? { ...last, code: matchStationName(last.name, named) ?? undefined }
        : last,
  };
}

export function lastReportMs(live: LiveStatus): number | null {
  if (!live.lastReportedAt) return null;
  const t = Date.parse(live.lastReportedAt);
  return Number.isNaN(t) ? (parseIrctcTimestamp(live.lastReportedAt) ?? null) : t;
}

const isStale = (live: LiveStatus, now: number): boolean => {
  if (live.runStatus !== 'running') return false; // a train that has not started or has finished has no fresh report to expect
  const t = lastReportMs(live);
  return t === null || (now - t) / 60_000 > STALE_MIN;
};

/**
 * irctc.dev first. RailRadar (tight daily budget) only when the caller flags the critical window,
 * when irctc.dev failed, or when its data is stale. Every RailRadar call is `critical` for the quota guard.
 */
export async function fetchLeg(
  irctc: TrainDataProvider,
  railradar: TrainDataProvider,
  schedule: Schedule,
  trainNo: string,
  startDate: string,
  ctx: LiveContext,
): Promise<LegLive> {
  const notes: string[] = [];
  let live: LiveStatus | null = null;
  let refused = false;
  try {
    live = withCodes(await irctc.getLiveStatus(trainNo, startDate), schedule);
  } catch (e) {
    refused ||= isLimitRefusal(e);
    notes.push(`${irctc.name} live failed: ${(e as Error).message}`);
  }
  let reason: LegLive['railradarReason'];
  if (!live) reason = 'irctcdev-failed';
  else if (isStale(live, ctx.now)) reason = 'irctcdev-stale';
  else if (ctx.critical) reason = 'critical-window';
  if (reason) {
    try {
      live = await railradar.getLiveStatus(trainNo, startDate, { critical: true });
    } catch (e) {
      refused ||= isLimitRefusal(e);
      notes.push(`${railradar.name} live failed (${reason}): ${(e as Error).message}`);
      reason = undefined; // keep whatever irctc.dev gave
    }
  }
  if (live?.servedStale) notes.push(`served an older shared reading (${live.servedStale.reason})`);
  return {
    live,
    railradarReason: reason,
    notes,
    lastReportedAt: live ? lastReportMs(live) : null,
    limited: Boolean(live?.servedStale) || (live === null && refused),
  };
}
