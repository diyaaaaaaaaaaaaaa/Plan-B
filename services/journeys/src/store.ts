import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  BatchWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  Keys,
  SkPrefix,
  type Journey,
  type NotifyRecord,
  type PlanB,
  type ReplayState,
  type RiskSnapshot,
} from '@fogmode/core';
import type { Store } from './service.js';

// pollEveryMin/lastAlertAt are the poller's bookkeeping on the META item, not part of the Journey contract.
const TABLE_KEYS = [
  'PK',
  'SK',
  'GSI1PK',
  'GSI1SK',
  'ttl',
  'pollEveryMin',
  'lastAlertAt',
  'replayState',
  'replayProcessedMs',
] as const;
const strip = <T>(item: Record<string, unknown>): T => {
  const o = { ...item };
  for (const k of TABLE_KEYS) delete o[k];
  return o as T;
};

const HISTORY_LIMIT = 50;

/** Optional fields (e.g. no `lastReportedAt` before a train reports) are left out instead of rejected. */
export const docClient = () =>
  DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });

export function dynamoStore(table: string, ddb = docClient()): Store {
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
    async putJourney(j: Journey, replayState?: ReplayState) {
      await ddb.send(
        new PutCommand({
          TableName: table,
          Item: {
            ...Keys.journeyMeta(j.id),
            ...Keys.journeyByUser(j.traveller.userSub, j.createdAt),
            ...j,
            ...(replayState && { replayState }),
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
    async setChosen(id, chosen, nowIso) {
      await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: Keys.journeyMeta(id),
          ConditionExpression: 'attribute_exists(PK)',
          UpdateExpression: 'SET chosenAlternative = :c, updatedAt = :u',
          ExpressionAttributeValues: { ':c': chosen, ':u': nowIso },
        }),
      );
    },
    async getReplayState(id) {
      const r = await ddb.send(new GetCommand({ TableName: table, Key: Keys.journeyMeta(id) }));
      return r.Item?.replayState as ReplayState | undefined;
    },
    async setReplayState(id, state, nowIso) {
      await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: Keys.journeyMeta(id),
          ConditionExpression: 'attribute_exists(PK)',
          UpdateExpression: 'SET replayState = :s, replay.speed = :v, updatedAt = :u',
          ExpressionAttributeValues: { ':s': state, ':v': state.speed, ':u': nowIso },
        }),
      );
    },
    async resetReplay(id, nowIso) {
      for (const prefix of [SkPrefix.reading, SkPrefix.state, SkPrefix.planB]) {
        let items = await newest(id, prefix, 1000);
        while (items.length) {
          for (let i = 0; i < items.length; i += 25) {
            await ddb.send(
              new BatchWriteCommand({
                RequestItems: {
                  [table]: items
                    .slice(i, i + 25)
                    .map((it) => ({ DeleteRequest: { Key: { PK: it.PK, SK: it.SK } } })),
                },
              }),
            );
          }
          items = items.length < 1000 ? [] : await newest(id, prefix, 1000);
        }
      }
      await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: Keys.journeyMeta(id),
          ConditionExpression: 'attribute_exists(PK)',
          UpdateExpression:
            'SET #s = :a, updatedAt = :u ADD replayEpoch :one REMOVE currentState, currentStateAt, lastAlertAt, pollEveryMin, replayProcessedMs, chosenAlternative',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':a': 'active', ':u': nowIso, ':one': 1 },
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
