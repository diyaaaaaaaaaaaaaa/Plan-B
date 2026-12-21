import { randomUUID } from 'node:crypto';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { PlanB } from '@fogmode/core';
import { createAwsProviders, s3RecordingStore } from '@fogmode/providers';
import { pollJourney, startMonitoring, type PollDeps } from './poll.js';
import { replayTick } from './replay.js';
import { schedulerAdapter } from './scheduler.js';
import { dynamoPollStore } from './store.js';

const env = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v;
};

const table = env('TABLE_NAME');
const providers = createAwsProviders({ ssmPrefix: env('SSM_PREFIX'), table });
const sns = new SNSClient({});
const lambda = new LambdaClient({});
const recordings = s3RecordingStore(env('BUCKET_NAME'));
const scheduler = schedulerAdapter({
  group: env('SCHEDULE_GROUP'),
  targetArn: env('POLLER_ARN'),
  roleArn: env('SCHEDULER_ROLE_ARN'),
});

const deps: PollDeps = {
  store: dynamoPollStore(table),
  schedules: providers.composite,
  // Live-status order comes from PROVIDER_CONFIG (2.4); default irctc.dev primary, RailRadar fallback.
  irctc: providers.live.primary,
  railradar: providers.live.fallback,
  publish: async (e) => {
    await sns.send(
      new PublishCommand({
        TopicArn: env('ALERT_TOPIC_ARN'),
        Message: JSON.stringify(e),
        // Lets Track B filter by channel/kind later without parsing the body.
        MessageAttributes: {
          kind: { DataType: 'String', StringValue: e.kind },
          state: { DataType: 'String', StringValue: e.state },
        },
      }),
    );
  },
  buildPlanB: async (input) => {
    // Synchronous: the alert waits for the Plan B (the planb Lambda caps itself at ~45 s of irctc.dev calls).
    const r = await lambda.send(
      new InvokeCommand({
        FunctionName: env('PLANB_NAME'),
        InvocationType: 'RequestResponse',
        Payload: Buffer.from(JSON.stringify(input)),
      }),
    );
    if (r.FunctionError) throw new Error(`planb ${r.FunctionError}`);
    return r.Payload ? (JSON.parse(Buffer.from(r.Payload).toString('utf-8')) as PlanB) : null;
  },
  upsertSchedule: (id, o) => scheduler.upsert(id, o),
  removeSchedule: (id) => scheduler.remove(id),
  now: () => Date.now(),
  newId: () => randomUUID(),
  // The web app routes by hash (#/journeys/<id>).
  journeyUrl: (id) => `${process.env.WEB_BASE_URL ?? 'http://localhost:5173'}/#/journeys/${id}`,
  log: (e) => console.log(JSON.stringify(withLagMetric(e))),
};

/** 2.5: the poller-lag figure as a CloudWatch Embedded Metric (alarm PollerLagAlarm); other log lines unchanged. */
function withLagMetric(e: Record<string, unknown>): Record<string, unknown> {
  if (e.event !== 'polled' || typeof e.lagRatio !== 'number') return e;
  return {
    ...e,
    PollLagRatio: e.lagRatio,
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [
        {
          Namespace: `FogMode/${process.env.STAGE ?? 'dev'}`,
          Dimensions: [[]],
          Metrics: [{ Name: 'PollLagRatio', Unit: 'None' }],
        },
      ],
    },
  };
}

interface PollerEvent {
  action: 'start' | 'poll' | 'stop';
  journeyId: string;
}

export async function handler(event: PollerEvent) {
  if (!event?.journeyId) throw new Error('journeyId required');
  const id = event.journeyId;
  if (event.action === 'stop') {
    await deps.removeSchedule(id);
    return { kind: 'stopped' };
  }
  const found = await deps.store.getJourney(id);
  let out: unknown;
  if (found?.journey.mode === 'replay') {
    // Replay journeys: 'start' (from POST /replay) only needs the 1-minute runner; every tick does the work.
    if (event.action === 'start') {
      await deps.upsertSchedule(id, { rateMin: 1, endMs: Date.now() + 12 * 3_600_000 });
    }
    out = await replayTick(deps, recordings, id);
  } else {
    out = event.action === 'start' ? await startMonitoring(deps, id) : await pollJourney(deps, id);
  }
  console.log(JSON.stringify({ event: 'poll_outcome', journeyId: id, action: event.action, out }));
  return out;
}
