import { dueSteps, istIso, virtualNowMs } from '@fogmode/core';
import { ReplayProvider, withPreStart, type RecordingStore } from '@fogmode/providers';
import { pollJourney, type PollDeps, type PollOutcome } from './poll.js';

export type ReplayOutcome =
  | { kind: 'paused' }
  | { kind: 'skipped'; reason: 'not-found' | 'inactive' | 'not-replay' | 'no-clock' | 'reset' }
  | { kind: 'replayed'; steps: number; virtualNow: string; last?: PollOutcome };

/**
 * One runner tick (EventBridge fires it every minute while a replay is running). It evaluates every 10 virtual minutes
 * between the last evaluated instant and the virtual now, each with the recordings as they were at that instant,
 * so a 60x replay does not skip over a state change.
 */
export async function replayTick(
  base: PollDeps,
  recordings: RecordingStore,
  journeyId: string,
): Promise<ReplayOutcome> {
  const { store } = base;
  const found = await store.getJourney(journeyId);
  if (!found) {
    await base.removeSchedule(journeyId);
    return { kind: 'skipped', reason: 'not-found' };
  }
  const j = found.journey;
  if (j.mode !== 'replay' || !j.replay) return { kind: 'skipped', reason: 'not-replay' };
  if (j.status !== 'active') {
    await base.removeSchedule(journeyId);
    return { kind: 'skipped', reason: 'inactive' };
  }
  const rc = await store.getReplay(journeyId);
  if (!rc) return { kind: 'skipped', reason: 'no-clock' };
  const realNow = base.now();
  if (rc.state.startedRealMs === null) {
    await base.removeSchedule(journeyId); // paused: no ticks needed until the next start
    return { kind: 'paused' };
  }

  const vNow = virtualNowMs(rc.state, realNow);
  let cur = vNow;
  const rp = withPreStart(
    new ReplayProvider(recordings, j.replay.recordedDate, () => cur),
    base.schedules,
    j.replay.recordedDate,
    () => cur,
  );
  const deps: PollDeps = {
    ...base,
    replayMode: true,
    replayEpoch: rc.epoch,
    now: () => cur,
    irctc: rp,
    railradar: rp,
    upsertSchedule: async () => {}, // the 1-minute runner schedule is not the live cadence
  };

  const steps = dueSteps(rc.state, rc.processedMs, vNow);
  let last: PollOutcome | undefined;
  let done = 0;
  try {
    for (const t of steps) {
      cur = t;
      last = await pollJourney(deps, journeyId);
      if (last.kind === 'error') break; // retry this instant next tick
      await store.setReplayProcessed(journeyId, t, rc.epoch);
      done++;
      if (last.kind === 'completed') break;
    }
  } catch (e) {
    // A reset (epoch bump) landed while this tick was running: its remaining work belongs to the old run. Drop it.
    const n = (e as Error).name;
    if (n !== 'ConditionalCheckFailedException' && n !== 'TransactionCanceledException') throw e;
    base.log({ event: 'replay_fenced', journeyId, reason: 'reset during tick' });
    return { kind: 'skipped', reason: 'reset' };
  }
  if (vNow >= rc.state.virtualEndMs && done === steps.length) await base.removeSchedule(journeyId);
  base.log({
    event: 'replay_tick',
    journeyId,
    steps: done,
    virtualNow: istIso(vNow),
    last: last?.kind,
  });
  return { kind: 'replayed', steps: done, virtualNow: istIso(vNow), last };
}
