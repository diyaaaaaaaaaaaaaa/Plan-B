import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { runTick, type CallResult, type Deps } from './tick.js';

const TABLE = process.env.TABLE_NAME!;
const BUCKET = process.env.BUCKET_NAME!;
const SSM_PREFIX = (process.env.SSM_PREFIX ?? `/fogmode/${process.env.STAGE ?? 'dev'}`).replace(
  /\/+$/,
  '',
);
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const ssm = new SSMClient({});
const keyCache = new Map<string, string>();
const ttl = (days: number) => Math.floor(Date.now() / 1000) + days * 86_400;

async function apiKey(provider: string): Promise<string> {
  let k = keyCache.get(provider);
  if (!k) {
    const r = await ssm.send(
      new GetParameterCommand({
        Name: `${SSM_PREFIX}/${provider}/apiKey`,
        WithDecryption: true,
      }),
    );
    k = r.Parameter!.Value!;
    keyCache.set(provider, k);
  }
  return k;
}

const deps: Deps = {
  now: () => Date.now(),
  async loadTerminal(dates) {
    const out = new Set<string>();
    for (const d of dates) {
      const r = await ddb.send(
        new QueryCommand({
          TableName: TABLE,
          KeyConditionExpression: 'PK = :p',
          ExpressionAttributeValues: { ':p': `REC#${d}` },
        }),
      );
      for (const i of r.Items ?? []) out.add(`${i.SK}#${d}`);
    }
    return out;
  },
  async markTerminal(trainNo, startDate, status) {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { PK: `REC#${startDate}`, SK: trainNo, status, ttl: ttl(14) },
      }),
    );
  },
  async reserveRrCall(date, cap) {
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { PK: `QUOTA#railradar#${date}`, SK: 'COUNT' },
          UpdateExpression: 'ADD #c :one SET #t = :ttl',
          ConditionExpression: 'attribute_not_exists(#c) OR #c < :cap',
          ExpressionAttributeNames: { '#c': 'count', '#t': 'ttl' },
          ExpressionAttributeValues: { ':one': 1, ':cap': cap, ':ttl': ttl(40) },
        }),
      );
      return true;
    } catch (e) {
      if ((e as Error).name === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  },
  async getRrMonthRemaining() {
    const r = await ddb.send(
      new GetCommand({ TableName: TABLE, Key: { PK: 'QUOTA#railradar#month', SK: 'REMAINING' } }),
    );
    return r.Item?.remaining as number | undefined;
  },
  async setRrMonthRemaining(n) {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          PK: 'QUOTA#railradar#month',
          SK: 'REMAINING',
          remaining: n,
          at: new Date().toISOString(),
          ttl: ttl(40),
        },
      }),
    );
  },
  async countIrctcCall(date) {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `QUOTA#irctcdev#${date}`, SK: 'COUNT' },
        UpdateExpression: 'ADD #c :one SET #t = :ttl',
        ExpressionAttributeNames: { '#c': 'count', '#t': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':ttl': ttl(40) },
      }),
    );
  },
  async call(target, startDate): Promise<CallResult> {
    const t0 = Date.now();
    const key = await apiKey(target.provider);
    const rr = target.provider === 'railradar';
    const url = rr
      ? `https://api.railradar.in/v1/trains/${target.trainNo}/live?date=${startDate}`
      : `https://api.irctc.dev/api/v1/live/${target.trainNo}?date=${startDate}`;
    const res = await fetch(url, {
      headers: rr
        ? { Authorization: `Bearer ${key}` }
        : { 'x-api-key': key, accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = { _nonJson: text.slice(0, 500) };
    }
    const rem = res.headers.get('x-ratelimit-remaining-month');
    return {
      status: res.status,
      body,
      ms: Date.now() - t0,
      monthRemaining: rem === null ? undefined : Number(rem),
    };
  },
  async put(key, json) {
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: JSON.stringify(json),
        ContentType: 'application/json',
      }),
    );
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  log: (e) => console.log(JSON.stringify(e)),
};

export async function handler(): Promise<void> {
  await runTick(deps);
}
