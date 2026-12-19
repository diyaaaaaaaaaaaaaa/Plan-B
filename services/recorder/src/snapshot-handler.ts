import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { runSnapshot, type SnapDeps } from './snapshot.js';

const TABLE = process.env.TABLE_NAME!;
const BUCKET = process.env.BUCKET_NAME!;
const SSM_PREFIX = (process.env.SSM_PREFIX ?? `/fogmode/${process.env.STAGE ?? 'dev'}`).replace(
  /\/+$/,
  '',
);
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const ssm = new SSMClient({});
const ttl = (days: number) => Math.floor(Date.now() / 1000) + days * 86_400;
let key: string | undefined;

async function apiKey(): Promise<string> {
  key ??= (
    await ssm.send(
      new GetParameterCommand({ Name: `${SSM_PREFIX}/irctcdev/apiKey`, WithDecryption: true }),
    )
  ).Parameter!.Value!;
  return key;
}

const deps: SnapDeps = {
  now: () => Date.now(),
  async getClasses(date, trainNo) {
    const r = await ddb.send(
      new GetCommand({ TableName: TABLE, Key: { PK: `SNAPSHOT#${date}`, SK: `CLASS#${trainNo}` } }),
    );
    return r.Item?.classes as string[] | undefined;
  },
  async setClasses(date, trainNo, classes) {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { PK: `SNAPSHOT#${date}`, SK: `CLASS#${trainNo}`, classes, ttl: ttl(14) },
      }),
    );
  },
  async countCall(date) {
    // The recorder's own counter (SK COUNT), not the app's 600/day (SK APP).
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
  async fetchPath(path) {
    const t0 = Date.now();
    const res = await fetch(`https://api.irctc.dev${path}`, {
      headers: { 'x-api-key': await apiKey(), accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = { _nonJson: text.slice(0, 500) };
    }
    return { status: res.status, body, ms: Date.now() - t0 };
  },
  async put(k, json) {
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: k,
        Body: JSON.stringify(json),
        ContentType: 'application/json',
      }),
    );
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  log: (e) => console.log(JSON.stringify(e)),
};

export async function handler() {
  return runSnapshot(deps);
}
