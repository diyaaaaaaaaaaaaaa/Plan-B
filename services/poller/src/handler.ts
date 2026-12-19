import { randomUUID } from 'node:crypto';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { createAwsProviders } from '@fogmode/providers';
import { pollJourney, startMonitoring, type PollDeps } from './poll.js';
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
const scheduler = schedulerAdapter({
  group: env('SCHEDULE_GROUP'),
  targetArn: env('POLLER_ARN'),
  roleArn: env('SCHEDULER_ROLE_ARN'),
});

const deps: PollDeps = {
  store: dynamoPollStore(table),
  schedules: providers.composite,
  irctc: providers.irctcdev,
  railradar: providers.railradar,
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
  upsertSchedule: (id, o) => scheduler.upsert(id, o),
  removeSchedule: (id) => scheduler.remove(id),
  now: () => Date.now(),
  newId: () => randomUUID(),
  journeyUrl: (id) => `${process.env.WEB_BASE_URL ?? 'http://localhost:5173'}/journeys/${id}`,
  log: (e) => console.log(JSON.stringify(e)),
};

interface PollerEvent {
  action: 'start' | 'poll' | 'stop';
  journeyId: string;
}

export async function handler(event: PollerEvent) {
  if (!event?.journeyId) throw new Error('journeyId required');
  if (event.action === 'stop') {
    await deps.removeSchedule(event.journeyId);
    return { kind: 'stopped' };
  }
  const out =
    event.action === 'start'
      ? await startMonitoring(deps, event.journeyId)
      : await pollJourney(deps, event.journeyId);
  console.log(
    JSON.stringify({
      event: 'poll_outcome',
      journeyId: event.journeyId,
      action: event.action,
      ...out,
    }),
  );
  return out;
}
