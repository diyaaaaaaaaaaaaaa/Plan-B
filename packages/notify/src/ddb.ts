import { randomBytes } from 'node:crypto';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { NotifyDeps } from './dispatch.js';
import type { NotifyProfile } from './recipients.js';
import type { SlotStore } from './ratelimit.js';
import { Keys } from '@fogmode/core';
import { keys } from './whatsapp.js';

export const OPTOUT_TTL_DAYS = 60;
export const optOutKey = (token: string) => ({ PK: `OPTOUT#${token}`, SK: 'TOKEN' });
const RATE_KEY = { PK: 'RATE#twilio-whatsapp', SK: 'LAST' };

/** DynamoDB-backed parts of NotifyDeps shared by both notifier Lambdas. */
export function ddbNotifyStore(ddb: DynamoDBDocumentClient, table: string, apiUrl: string) {
  return {
    async getProfile(sub: string) {
      const r = await ddb.send(new GetCommand({ TableName: table, Key: keys.profile(sub) }));
      return r.Item as NotifyProfile | undefined;
    },
    async hasRecord(k: { PK: string; SK: string }) {
      const r = await ddb.send(
        new GetCommand({ TableName: table, Key: k, ProjectionExpression: 'PK' }),
      );
      return Boolean(r.Item);
    },
    async putRecord(k: { PK: string; SK: string }, rec: object) {
      await ddb.send(
        new PutCommand({
          TableName: table,
          // The journeys API reads NOTIFY# items as { record } (services/journeys/src/store.ts).
          Item: { ...k, record: rec, ttl: Math.floor(Date.now() / 1000) + 30 * 86_400 },
        }),
      );
    },
    async isSuppressed(email: string) {
      const r = await ddb.send(
        new GetCommand({
          TableName: table,
          Key: Keys.emailSuppression(email),
          ProjectionExpression: 'PK',
        }),
      );
      return Boolean(r.Item);
    },
    async optOutUrl(sub: string, role: 'traveller' | 'family') {
      const token = randomBytes(18).toString('base64url');
      await ddb.send(
        new PutCommand({
          TableName: table,
          Item: {
            ...optOutKey(token),
            sub,
            role,
            ttl: Math.floor(Date.now() / 1000) + OPTOUT_TTL_DAYS * 86_400,
          },
        }),
      );
      return `${apiUrl}/email/optout?t=${token}`;
    },
  } satisfies Omit<NotifyDeps, 'now' | 'sendEmail'>;
}

export function ddbSlotStore(ddb: DynamoDBDocumentClient, table: string): SlotStore {
  return {
    async getLast() {
      const r = await ddb.send(new GetCommand({ TableName: table, Key: RATE_KEY }));
      return (r.Item?.last as number | undefined) ?? 0;
    },
    async setLast(next, expected) {
      try {
        await ddb.send(
          new UpdateCommand({
            TableName: table,
            Key: RATE_KEY,
            UpdateExpression: 'SET #l = :n',
            ConditionExpression: expected === 0 ? 'attribute_not_exists(#l) OR #l = :e' : '#l = :e',
            ExpressionAttributeNames: { '#l': 'last' },
            ExpressionAttributeValues: { ':n': next, ':e': expected },
          }),
        );
        return true;
      } catch (e) {
        if ((e as Error).name === 'ConditionalCheckFailedException') return false;
        throw e;
      }
    },
  };
}
