import { randomUUID } from 'node:crypto';
import { createAwsProvider } from '@fogmode/providers';
import { route } from './service.js';
import { dynamoStore } from './store.js';

const table = process.env.TABLE_NAME!;
const provider = createAwsProvider({ ssmPrefix: process.env.SSM_PREFIX!, table });
const store = dynamoStore(table);

interface HttpEvent {
  routeKey: string;
  body?: string;
  pathParameters?: { id?: string };
  requestContext?: { authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
}

export async function handler(event: HttpEvent) {
  const res = await route(
    {
      routeKey: event.routeKey,
      pathId: event.pathParameters?.id,
      claims: event.requestContext?.authorizer?.jwt?.claims,
      body: event.body,
    },
    { store, provider, now: () => Date.now(), newId: () => randomUUID() },
  );
  return { ...res, headers: { 'content-type': 'application/json' } };
}
