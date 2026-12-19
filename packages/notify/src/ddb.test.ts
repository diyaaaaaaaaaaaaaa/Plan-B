import { describe, expect, it } from 'vitest';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { NotifyRecord } from '@fogmode/core';
import { ddbNotifyStore } from './ddb.js';

describe('ddbNotifyStore.putRecord', () => {
  it('stores the record under `record`, the shape the journeys API reads', async () => {
    const sent: { input: { Item: Record<string, unknown> } }[] = [];
    const ddb = {
      send: async (c: (typeof sent)[number]) => void sent.push(c),
    } as unknown as DynamoDBDocumentClient;
    const rec: NotifyRecord = {
      journeyId: 'j1',
      alertId: 'a1',
      channel: 'email',
      recipientRole: 'traveller',
      status: 'sent',
      at: '2026-12-20T04:51:00.000Z',
    };
    const key = { PK: 'JOURNEY#j1', SK: 'NOTIFY#2026-12-20T04:51:00.000Z#email#traveller' };
    await ddbNotifyStore(ddb, 't', 'https://api').putRecord(key, rec);
    const item = sent[0]!.input.Item;
    expect(item).toMatchObject({ ...key, record: rec });
    expect(item.status).toBeUndefined();
    expect(typeof item.ttl).toBe('number');
  });
});
