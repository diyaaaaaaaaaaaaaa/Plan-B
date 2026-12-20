import { randomUUID } from 'node:crypto';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { createAwsProvider, s3RecordingStore } from '@fogmode/providers';
import type { ChooseAlternativeCommand } from '@fogmode/core';
import { chooseAlternative, route, type Deps } from './service.js';
import { dynamoStore } from './store.js';

const table = process.env.TABLE_NAME!;
const provider = createAwsProvider({ ssmPrefix: process.env.SSM_PREFIX!, table });
const store = dynamoStore(table);
const recordings = s3RecordingStore(process.env.BUCKET_NAME!);
const lambda = new LambdaClient({});
const POLLER = process.env.POLLER_NAME!;
// 'Event' = async invoke: returns once Lambda has queued it, so creating a journey is not slowed by the first poll.
const invoke = async (action: 'start' | 'stop', journeyId: string) => {
  await lambda.send(
    new InvokeCommand({
      FunctionName: POLLER,
      InvocationType: 'Event',
      Payload: JSON.stringify({ action, journeyId }),
    }),
  );
};
const monitor = {
  start: (id: string) => invoke('start', id),
  stop: (id: string) => invoke('stop', id),
};

const deps: Deps = {
  store,
  monitor,
  recordings,
  provider,
  now: () => Date.now(),
  newId: () => randomUUID(),
};

/** Direct Lambda invoke (WhatsApp replies via twilio-inbound): `{ action: 'choose', command }`. */
interface ChooseInvoke {
  action: 'choose';
  command: ChooseAlternativeCommand;
}

interface HttpEvent {
  routeKey: string;
  body?: string;
  pathParameters?: { id?: string; trainNo?: string };
  requestContext?: { authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
}

export async function handler(event: HttpEvent | ChooseInvoke) {
  if ('action' in event) return chooseAlternative(event.command, deps);
  const res = await route(
    {
      routeKey: event.routeKey,
      pathId: event.pathParameters?.id,
      trainNo: event.pathParameters?.trainNo,
      claims: event.requestContext?.authorizer?.jwt?.claims,
      body: event.body,
    },
    deps,
  );
  return { ...res, headers: { 'content-type': 'application/json' } };
}
