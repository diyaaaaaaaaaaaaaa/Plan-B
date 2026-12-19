import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Profile } from './profile.js';
import { route, type Store } from './routes.js';

const TABLE = process.env.TABLE_NAME!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const key = (sub: string) => ({ PK: `USER#${sub}`, SK: 'PROFILE' });
const toProfile = (item: Record<string, unknown>): Profile => {
  const rest = { ...item };
  delete rest.PK;
  delete rest.SK;
  return rest as unknown as Profile;
};

const store: Store = {
  async getProfile(sub) {
    const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: key(sub) }));
    return r.Item ? toProfile(r.Item) : undefined;
  },
  async createProfile(sub, profile) {
    try {
      await ddb.send(
        new PutCommand({
          TableName: TABLE,
          Item: { ...key(sub), ...profile },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return profile;
    } catch (e) {
      if ((e as Error).name !== 'ConditionalCheckFailedException') throw e;
      return (await store.getProfile(sub))!;
    }
  },
  async updateProfile(sub, patch) {
    const names: Record<string, string> = {};
    const values: Record<string, unknown> = {};
    const sets = Object.entries(patch).map(([k, v], i) => {
      names[`#k${i}`] = k;
      values[`:v${i}`] = v;
      return `#k${i} = :v${i}`;
    });
    const r = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: key(sub),
        UpdateExpression: `SET ${sets.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ConditionExpression: 'attribute_exists(PK)',
        ReturnValues: 'ALL_NEW',
      }),
    );
    return toProfile(r.Attributes!);
  },
};

interface HttpEvent {
  routeKey: string;
  body?: string;
  requestContext?: { authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
}

export async function handler(event: HttpEvent) {
  const res = await route(
    {
      routeKey: event.routeKey,
      claims: event.requestContext?.authorizer?.jwt?.claims,
      body: event.body,
    },
    store,
    new Date().toISOString(),
  );
  return { ...res, headers: { 'content-type': 'application/json' } };
}
