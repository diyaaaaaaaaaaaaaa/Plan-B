import {
  AdminDeleteUserCommand,
  CognitoIdentityProviderClient,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import {
  DeleteScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
} from '@aws-sdk/client-scheduler';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { Keys, scheduleName } from '@fogmode/core';
import type { AccountDeps } from './account.js';
import type { Profile } from './profile.js';
import { route, type MoreDeps, type Store } from './routes.js';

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

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v;
};
const s3 = new S3Client({});
const scheduler = new SchedulerClient({});
const cognito = new CognitoIdentityProviderClient({});
const ssm = new SSMClient({});

/** Every key in one partition, page by page. */
async function partitionKeys(pk: string): Promise<{ PK: string; SK: string }[]> {
  const out: { PK: string; SK: string }[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': pk },
        ProjectionExpression: 'PK, SK',
        ExclusiveStartKey: start,
      }),
    );
    out.push(...((r.Items ?? []) as { PK: string; SK: string }[]));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

/** BatchWrite in 25s, retrying unprocessed items. */
async function deleteKeys(keys: { PK: string; SK: string }[]): Promise<number> {
  for (let i = 0; i < keys.length; i += 25) {
    let req: Record<string, unknown[]> | undefined = {
      [TABLE]: keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })),
    };
    for (let attempt = 0; req && Object.keys(req).length; attempt++) {
      if (attempt > 5) throw new Error('DynamoDB kept items unprocessed');
      if (attempt) await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
      const r = await ddb.send(new BatchWriteCommand({ RequestItems: req as never }));
      req = r.UnprocessedItems as Record<string, unknown[]> | undefined;
    }
  }
  return keys.length;
}

const account: AccountDeps = {
  async journeyIds(sub) {
    const ids: string[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await ddb.send(
        new QueryCommand({
          TableName: TABLE,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :p AND begins_with(GSI1SK, :s)',
          ExpressionAttributeValues: { ':p': `USER#${sub}`, ':s': 'JOURNEY#' },
          ProjectionExpression: 'PK',
          ExclusiveStartKey: start,
        }),
      );
      ids.push(...(r.Items ?? []).map((i) => String(i.PK).replace(/^JOURNEY#/, '')));
      start = r.LastEvaluatedKey;
    } while (start);
    return ids;
  },
  deleteJourneyItems: async (id) => deleteKeys(await partitionKeys(Keys.journeyPartition(id))),
  async deleteSchedule(id) {
    try {
      await scheduler.send(
        new DeleteScheduleCommand({ Name: scheduleName(id), GroupName: env('SCHEDULE_GROUP') }),
      );
    } catch (e) {
      if (!(e instanceof ResourceNotFoundException)) throw e;
    }
  },
  async deleteVoiceNotes(id) {
    let n = 0;
    let token: string | undefined;
    do {
      const r = await s3.send(
        new ListObjectsV2Command({
          Bucket: env('BUCKET_NAME'),
          Prefix: `voice/${id}/`,
          ContinuationToken: token,
        }),
      );
      const objs = (r.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (objs.length) {
        await s3.send(
          new DeleteObjectsCommand({ Bucket: env('BUCKET_NAME'), Delete: { Objects: objs } }),
        );
        n += objs.length;
      }
      token = r.NextContinuationToken;
    } while (token);
    return n;
  },
  getProfile: (sub) => store.getProfile(sub) as ReturnType<AccountDeps['getProfile']>,
  async deleteTelegramLinks(sub, chats) {
    for (const [who, chatId] of Object.entries(chats))
      if (chatId)
        await ddb.send(
          new DeleteCommand({
            TableName: TABLE,
            Key: Keys.telegramChat(chatId, sub, who as 'self' | 'family'),
          }),
        );
  },
  async deletePhoneLinks(sub, phones) {
    if (phones.self) {
      await ddb
        .send(
          new DeleteCommand({
            TableName: TABLE,
            Key: Keys.phone(phones.self as never),
            ConditionExpression: '#s = :sub',
            ExpressionAttributeNames: { '#s': 'sub' },
            ExpressionAttributeValues: { ':sub': sub },
          }),
        )
        .catch((e: Error) => {
          if (e.name !== 'ConditionalCheckFailedException') throw e; // linked to someone else: not ours
        });
    }
    if (phones.family)
      await ddb.send(
        new DeleteCommand({
          TableName: TABLE,
          Key: { PK: Keys.phone(phones.family as never).PK, SK: `FAMILY#${sub}` },
        }),
      );
  },
  deleteUserItems: async (sub) => deleteKeys(await partitionKeys(`USER#${sub}`)),
  async deleteLogin(username) {
    try {
      await cognito.send(
        new AdminDeleteUserCommand({ UserPoolId: env('USER_POOL_ID'), Username: username }),
      );
    } catch (e) {
      if (!(e instanceof UserNotFoundException)) throw e;
    }
  },
};

let publicKey: Promise<string> | undefined;
const more: MoreDeps = {
  pushPublicKey() {
    publicKey ??= ssm
      .send(new GetParameterCommand({ Name: `${env('SSM_PREFIX')}/vapid/publicKey` }))
      .then((r) => r.Parameter!.Value!);
    publicKey.catch(() => (publicKey = undefined));
    return publicKey;
  },
  async savePush(sub, id, s, nowIso) {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          ...Keys.pushSubscription(sub, id),
          endpoint: s.endpoint,
          keys: s.keys,
          createdAt: nowIso,
        },
      }),
    );
  },
  async deletePush(sub, id) {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: Keys.pushSubscription(sub, id) }));
  },
  account,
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
    more,
  );
  return { ...res, headers: { 'content-type': 'application/json' } };
}
