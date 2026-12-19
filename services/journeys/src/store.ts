import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  Keys,
  SkPrefix,
  type Journey,
  type NotifyRecord,
  type PlanB,
  type RiskSnapshot,
} from '@fogmode/core';
import type { Store } from './service.js';

// pollEveryMin/lastAlertAt are the poller's bookkeeping on the META item, not part of the Journey contract.
const TABLE_KEYS = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'ttl', 'pollEveryMin', 'lastAlertAt'] as const;
const strip = <T>(item: Record<string, unknown>): T => {
  const o = { ...item };
  for (const k of TABLE_KEYS) delete o[k];
  return o as T;
};

const HISTORY_LIMIT = 50;

export function dynamoStore(
  table: string,
  ddb = DynamoDBDocumentClient.from(new DynamoDBClient({})),
): Store {
  const newest = async (id: string, prefix: string, limit: number) =>
    (
      await ddb.send(
        new QueryCommand({
          TableName: table,
          KeyConditionExpression: 'PK = :p AND begins_with(SK, :s)',
          ExpressionAttributeValues: { ':p': Keys.journeyPartition(id), ':s': prefix },
          ScanIndexForward: false,
          Limit: limit,
        }),
      )
    ).Items ?? [];

  return {
    async putJourney(j: Journey) {
      await ddb.send(
        new PutCommand({
          TableName: table,
          Item: {
            ...Keys.journeyMeta(j.id),
            ...Keys.journeyByUser(j.traveller.userSub, j.createdAt),
            ...j,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
    },
    async getJourney(id) {
      const r = await ddb.send(new GetCommand({ TableName: table, Key: Keys.journeyMeta(id) }));
      return r.Item ? strip<Journey>(r.Item) : undefined;
    },
    async listByUser(sub) {
      const r = await ddb.send(
        new QueryCommand({
          TableName: table,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :p AND begins_with(GSI1SK, :s)',
          ExpressionAttributeValues: { ':p': `USER#${sub}`, ':s': 'JOURNEY#' },
          ScanIndexForward: false,
          Limit: 50,
        }),
      );
      return (r.Items ?? []).map((i) => strip<Journey>(i));
    },
    async setStatus(id, status, nowIso) {
      await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: Keys.journeyMeta(id),
          UpdateExpression: 'SET #s = :s, updatedAt = :u',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':s': status, ':u': nowIso },
          ConditionExpression: 'attribute_exists(PK)',
        }),
      );
    },
    // The poller (A2) writes STATE#/PLANB# items as { snapshot } / { planB } and notifiers write NOTIFY# items as { record }.
    async detail(id) {
      const [states, plans, notes] = await Promise.all([
        newest(id, SkPrefix.state, HISTORY_LIMIT),
        newest(id, SkPrefix.planB, 1),
        newest(id, SkPrefix.notify, HISTORY_LIMIT),
      ]);
      return {
        history: states.map((i) => i.snapshot as RiskSnapshot),
        planB: plans[0] ? (plans[0].planB as PlanB) : null,
        notifications: notes.map((i) => i.record as NotifyRecord),
      };
    },
  };
}
