import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Keys } from '@fogmode/core';
import { voiceUrl } from '@fogmode/notify';
import { listVoiceNotes, type Store } from './notes.js';

const TABLE = process.env.TABLE_NAME!;
const BUCKET = process.env.BUCKET_NAME!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});

const store: Store = {
  async ownerOf(id) {
    const r = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: Keys.journeyMeta(id),
        ProjectionExpression: 'traveller',
      }),
    );
    return (r.Item?.traveller as { userSub?: string } | undefined)?.userSub;
  },
  async listKeys(prefix) {
    const r = await s3.send(
      new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, MaxKeys: 200 }),
    );
    return (r.Contents ?? []).map((o) => o.Key!).filter(Boolean);
  },
  signedUrl: (key) => voiceUrl(BUCKET, key, 3600, s3),
};

interface HttpEvent {
  pathParameters?: { id?: string };
  requestContext?: { authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
}

export async function handler(event: HttpEvent) {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  const res = await listVoiceNotes(
    typeof sub === 'string' ? sub : undefined,
    event.pathParameters?.id,
    store,
  );
  return { ...res, headers: { 'content-type': 'application/json' } };
}
