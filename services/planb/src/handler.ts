import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { Keys, type Journey, type PlanB, type RiskSnapshot } from '@fogmode/core';
import {
  createAwsProviders,
  DynamoCache,
  ReplayProvider,
  s3RecordingStore,
  s3SnapshotStore,
  SnapshotFetcher,
  withPreStart,
  withSnapshots,
} from '@fogmode/providers';
import { buildPlanB } from './build.js';
import { WindowLimiter } from './limiter.js';

const table = process.env.TABLE_NAME!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const providers = createAwsProviders({ ssmPrefix: process.env.SSM_PREFIX!, table });
const recordings = s3RecordingStore(process.env.BUCKET_NAME!);
const snapshots = s3SnapshotStore(process.env.BUCKET_NAME!);
const corridor = new DynamoCache(ddb, table); // 2.3: shared Plan B corridor cache (CORRIDOR#... items, SK V)

const GATE_MAX = 9; // irctc.dev: 10 per minute on availability/fare/board/chart; keep one spare
const BUDGET_MS = 45_000; // calls that would wait past this are skipped, never block the alert

export interface PlanBEvent {
  journeyId: string;
  snapshot: RiskSnapshot;
  /** Replay journeys: the recorded day and the replay's virtual now (ms). */
  replay?: { recordedDate: string; virtualNowMs: number };
}

export async function handler(event: PlanBEvent): Promise<PlanB> {
  const r = await ddb.send(
    new GetCommand({ TableName: table, Key: Keys.journeyMeta(event.journeyId) }),
  );
  if (!r.Item) throw new Error(`journey ${event.journeyId} not found`);
  const journey = r.Item as unknown as Journey;

  const nowMs = event.replay?.virtualNowMs ?? Date.now();
  const live = event.replay
    ? withPreStart(
        new ReplayProvider(recordings, event.replay.recordedDate, () => nowMs),
        providers.composite,
        event.replay.recordedDate,
        () => nowMs,
      )
    : providers.irctcdev; // candidates' own delay from irctc.dev: keeps RailRadar's small budget for the poller

  // Replay: serve board/search/fare/seats/chart from the newest recorded snapshot at or before the virtual time, when
  // the day has snapshots. No snapshots for that day: fetch live (and the options say so).
  const snaps = event.replay
    ? new SnapshotFetcher(snapshots, event.replay.recordedDate, () => nowMs)
    : undefined;
  const useSnaps = snaps ? await snaps.hasData() : false;

  const planB = await buildPlanB(
    {
      data: useSnaps ? withSnapshots(providers.composite, snaps!) : providers.composite,
      live,
      // Snapshot reads make no irctc.dev calls, so there is nothing to pace.
      gate: useSnaps
        ? { acquire: async () => true }
        : new WindowLimiter(GATE_MAX, 60_000, Date.now() + BUDGET_MS),
      ...(useSnaps && { replayNotes: () => snaps!.notes() }),
      // Cancelled-trains list (1 h cache). Replay has no recorded lists, so it is skipped there.
      ...(!event.replay && {
        cancellations: (d: string) => providers.irctcdev.getCancellations(d),
        corridor,
      }),
      log: (e) => console.log(JSON.stringify(e)),
    },
    {
      journey,
      snapshot: event.snapshot,
      nowMs,
      replay: event.replay && { recordedDate: event.replay.recordedDate },
    },
  );

  await ddb.send(
    new PutCommand({
      TableName: table,
      Item: {
        ...Keys.planB(journey.id, planB.generatedAt),
        planB,
        ttl: Math.floor(Date.now() / 1000) + 30 * 86_400, // real clock: a replay's virtual time is in the past
      },
    }),
  );
  console.log(
    JSON.stringify({
      event: 'planb_built',
      journeyId: journey.id,
      options: planB.options.length,
      trigger: planB.trigger,
    }),
  );
  return planB;
}
