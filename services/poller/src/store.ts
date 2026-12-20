import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  Keys,
  SkPrefix,
  type DelayReading,
  type HysteresisState,
  type Journey,
  type PlanB,
  type ReplayState,
} from '@fogmode/core';
import type { PollMeta, PollStore } from './poll.js';

const KEYS = [
  'PK',
  'SK',
  'GSI1PK',
  'GSI1SK',
  'ttl',
  'pollEveryMin',
  'lastAlertAt',
  'replayState',
  'replayProcessedMs',
];
const TTL_DAYS = 30;
// Real clock, not the reading's time: a replay's virtual time is in the past and would expire at once.
/** Condition for a replay write: the journey's reset epoch is still the one the tick started with (absent = 0). */
const fenceCondition = (epoch: number | undefined) =>
  epoch === undefined
    ? { expr: 'attribute_exists(PK)', values: {} as Record<string, unknown> }
    : {
        expr:
          epoch === 0
            ? 'attribute_exists(PK) AND (attribute_not_exists(replayEpoch) OR replayEpoch = :ep)'
            : 'attribute_exists(PK) AND replayEpoch = :ep',
        values: { ':ep': epoch } as Record<string, unknown>,
      };

const ttlFromNow = () => Math.floor(Date.now() / 1000) + TTL_DAYS * 86400;

/** Optional fields (no station reported yet, no RailRadar reason, no `lastReportedAt`) are left out, not rejected. */
export const MARSHALL_OPTIONS = { removeUndefinedValues: true } as const;
export const docClient = () =>
  DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: MARSHALL_OPTIONS });

export function dynamoPollStore(table: string, ddb = docClient()): PollStore {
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
    async getJourney(id) {
      const r = await ddb.send(new GetCommand({ TableName: table, Key: Keys.journeyMeta(id) }));
      if (!r.Item) return undefined;
      const j: Record<string, unknown> = { ...r.Item };
      for (const k of KEYS) delete j[k];
      const meta: PollMeta = {
        pollEveryMin: r.Item.pollEveryMin as number | undefined,
        lastAlertAt: r.Item.lastAlertAt as string | undefined,
      };
      return { journey: j as unknown as Journey, meta };
    },
    async recentLeg1Delays(id, n): Promise<DelayReading[]> {
      const items = await newest(id, SkPrefix.reading, n);
      return items
        .map((i) => ({
          // Timed by when the train reported (falls back to when we polled).
          at: Date.parse((i.reading.leg1.lastReportedAt ?? i.reading.at) as string),
          delayMinutes: i.reading.leg1.delayMinutes as number | null,
        }))
        .filter((r): r is DelayReading => r.delayMinutes !== null)
        .reverse(); // oldest first
    },
    async lastHysteresis(id): Promise<HysteresisState | undefined> {
      const [item] = await newest(id, SkPrefix.state, 1);
      return item?.hysteresis as HysteresisState | undefined;
    },
    async latestPlanB(id): Promise<PlanB | null> {
      const [item] = await newest(id, SkPrefix.planB, 1);
      return (item?.planB as PlanB | undefined) ?? null;
    },
    async profile(sub) {
      const r = await ddb.send(new GetCommand({ TableName: table, Key: Keys.userProfile(sub) }));
      if (!r.Item) return undefined;
      return {
        emailAlerts: r.Item.emailAlerts !== false,
        whatsappAlerts: r.Item.whatsappAlerts !== false,
      };
    },
    async save(id, r) {
      const ttl = ttlFromNow();
      const fence = fenceCondition(r.epoch);
      // One transaction: the reading, the state (with hysteresis) and the META summary never disagree.
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: table,
                Item: { ...Keys.reading(id, r.reading.at), reading: r.reading, ttl },
              },
            },
            {
              Put: {
                TableName: table,
                Item: {
                  ...Keys.state(id, r.snapshot.at),
                  snapshot: r.snapshot,
                  hysteresis: r.hysteresis,
                  ttl,
                },
              },
            },
            {
              Update: {
                TableName: table,
                Key: Keys.journeyMeta(id),
                ConditionExpression: fence.expr,
                UpdateExpression:
                  'SET currentState = :s, currentStateAt = :at, updatedAt = :at, pollEveryMin = :p' +
                  (r.meta.lastAlertAt ? ', lastAlertAt = :la' : ''),
                ExpressionAttributeValues: {
                  ':s': r.snapshot.state,
                  ':at': r.snapshot.at,
                  ':p': r.meta.pollEveryMin ?? null,
                  ...fence.values,
                  ...(r.meta.lastAlertAt ? { ':la': r.meta.lastAlertAt } : {}),
                },
              },
            },
          ],
        }),
      );
    },
    async getReplay(id) {
      const r = await ddb.send(new GetCommand({ TableName: table, Key: Keys.journeyMeta(id) }));
      if (!r.Item?.replayState) return undefined;
      return {
        state: r.Item.replayState as ReplayState,
        processedMs: (r.Item.replayProcessedMs as number | undefined) ?? null,
        epoch: (r.Item.replayEpoch as number | undefined) ?? 0,
      };
    },
    async setReplayProcessed(id, virtualMs, epoch) {
      const fence = fenceCondition(epoch);
      await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: Keys.journeyMeta(id),
          ConditionExpression: fence.expr,
          UpdateExpression: 'SET replayProcessedMs = :v',
          ExpressionAttributeValues: { ':v': virtualMs, ...fence.values },
        }),
      );
    },
    async setStatus(id, status, nowIso) {
      await ddb.send(
        new UpdateCommand({
          TableName: table,
          Key: Keys.journeyMeta(id),
          ConditionExpression: 'attribute_exists(PK)',
          UpdateExpression: 'SET #s = :s, updatedAt = :t',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':s': status, ':t': nowIso },
        }),
      );
    },
  };
}
