import {
  dueSteps,
  istIso,
  scheduleInstant,
  virtualNowMs,
  type LiveStatus,
  type TrainDataProvider,
} from '@fogmode/core';
import { ReplayProvider, type RecordingStore } from '@fogmode/providers';
import { pollJourney, type PollDeps, type PollOutcome } from './poll.js';

/**
 * The recorder only starts shortly before a train's scheduled departure, so earlier in a replay there is simply no
 * recording of it. If the timetable says the train has not left its origin yet at that virtual instant, report it as
 * 'not-started' (inferred from the schedule, nothing else is invented); otherwise let the "no recording" error stand.
 */
export function withPreStart(
  inner: TrainDataProvider,
  schedules: TrainDataProvider,
  recordedDate: string,
  now: () => number,
): TrainDataProvider {
  return new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop !== 'getLiveStatus') return Reflect.get(target, prop, receiver);
      return async (trainNo: string, startDate: string): Promise<LiveStatus> => {
        try {
          return await target.getLiveStatus(trainNo, startDate);
        } catch (e) {
          if (!/no recording/.test((e as Error).message)) throw e;
          const first = (await schedules.getSchedule(trainNo)).stops[0];
          const dep = first?.departure
            ? scheduleInstant(recordedDate, first.departure, first.departureDay ?? 1)
            : null;
          if (dep === null || now() >= dep) throw e;
          return {
            source: 'replay',
            observedAt: istIso(now()),
            trainNo,
            startDate: recordedDate,
            runStatus: 'not-started',
            delayMinutes: null,
            stops: [],
            exceptions: [],
          };
        }
      };
    },
  });
}

export type ReplayOutcome =
  | { kind: 'paused' }
  | { kind: 'skipped'; reason: 'not-found' | 'inactive' | 'not-replay' | 'no-clock' }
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
    now: () => cur,
    irctc: rp,
    railradar: rp,
    upsertSchedule: async () => {}, // the 1-minute runner schedule is not the live cadence
  };

  const steps = dueSteps(rc.state, rc.processedMs, vNow);
  let last: PollOutcome | undefined;
  let done = 0;
  for (const t of steps) {
    cur = t;
    last = await pollJourney(deps, journeyId);
    if (last.kind === 'error') break; // retry this instant next tick
    await store.setReplayProcessed(journeyId, t);
    done++;
    if (last.kind === 'completed') break;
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
