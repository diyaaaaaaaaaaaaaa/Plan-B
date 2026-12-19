// Replay clock: pure math over a small state object stored on the journey META item.
// Virtual time is the original wall-clock of the recorded day, so recorded timestamps line up with it.
import { istIso } from './dates.js';
import type { ReplayClock, ReplaySpeed } from './contracts.js';

export const REPLAY_STEP_MIN = 10; // the poller evaluates the replay every 10 virtual minutes
export const REPLAY_MAX_STEPS_PER_TICK = 40;

export interface ReplayState {
  speed: ReplaySpeed;
  /** First and last recorded instant (ms) the replay can show. */
  virtualStartMs: number;
  virtualEndMs: number;
  /** Virtual time at the moment of the last start/pause/speed change. */
  baseVirtualMs: number;
  /** Real time (ms) when the clock was last started; null while paused. */
  startedRealMs: number | null;
}

export function initialReplayState(
  speed: ReplaySpeed,
  virtualStartMs: number,
  virtualEndMs: number,
): ReplayState {
  return {
    speed,
    virtualStartMs,
    virtualEndMs,
    baseVirtualMs: virtualStartMs,
    startedRealMs: null,
  };
}

export function virtualNowMs(s: ReplayState, realNowMs: number): number {
  if (s.startedRealMs === null) return s.baseVirtualMs;
  return Math.min(s.virtualEndMs, s.baseVirtualMs + (realNowMs - s.startedRealMs) * s.speed);
}

export const isFinished = (s: ReplayState, realNowMs: number): boolean =>
  virtualNowMs(s, realNowMs) >= s.virtualEndMs;

export type ReplayAction = 'start' | 'pause' | 'reset';

/** Applies a user action. A speed change keeps the current virtual time (the clock is re-based). */
export function applyReplay(
  s: ReplayState,
  realNowMs: number,
  change: { action?: ReplayAction; speed?: ReplaySpeed },
): ReplayState {
  const now = virtualNowMs(s, realNowMs);
  const wasRunning = s.startedRealMs !== null;
  let next: ReplayState = {
    ...s,
    baseVirtualMs: now,
    startedRealMs: wasRunning ? realNowMs : null,
  };
  if (change.speed) next = { ...next, speed: change.speed };
  switch (change.action) {
    case 'start':
      // Starting a finished replay restarts it from the beginning.
      return now >= s.virtualEndMs
        ? { ...next, baseVirtualMs: s.virtualStartMs, startedRealMs: realNowMs }
        : { ...next, startedRealMs: realNowMs };
    case 'pause':
      return { ...next, startedRealMs: null };
    case 'reset':
      return { ...next, baseVirtualMs: s.virtualStartMs, startedRealMs: null };
    default:
      return next;
  }
}

export function clockOf(s: ReplayState, realNowMs: number, recordedDate: string): ReplayClock {
  const finished = isFinished(s, realNowMs);
  return {
    recordedDate,
    speed: s.speed,
    virtualNow: istIso(virtualNowMs(s, realNowMs)),
    running: s.startedRealMs !== null && !finished,
    finished,
  };
}

/**
 * Virtual instants (ms) the poller must evaluate this tick: a fixed grid from virtualStart every REPLAY_STEP_MIN,
 * after `processedMs` (null = nothing yet) and up to the virtual now. Capped; the rest is caught up next tick.
 */
export function dueSteps(s: ReplayState, processedMs: number | null, virtualNow: number): number[] {
  const step = REPLAY_STEP_MIN * 60_000;
  const first =
    processedMs === null
      ? s.virtualStartMs
      : s.virtualStartMs + (Math.floor((processedMs - s.virtualStartMs) / step) + 1) * step;
  const out: number[] = [];
  for (let t = first; t <= virtualNow && out.length < REPLAY_MAX_STEPS_PER_TICK; t += step)
    out.push(t);
  return out;
}
