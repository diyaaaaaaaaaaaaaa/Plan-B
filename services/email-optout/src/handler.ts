import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { keys, optOutKey } from '@fogmode/notify';
import { optOut, type OptOutToken, type Store } from './optout.js';

const TABLE = process.env.TABLE_NAME!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const store: Store = {
  async getToken(token) {
    const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: optOutKey(token) }));
    return r.Item
      ? { sub: r.Item.sub as string, role: r.Item.role as OptOutToken['role'] }
      : undefined;
  },
  async optOut(t) {
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: keys.profile(t.sub),
          UpdateExpression:
            t.role === 'traveller'
              ? 'SET emailAlerts = :f'
              : 'SET familyContact.emailOptedOut = :t',
          ConditionExpression:
            t.role === 'traveller' ? 'attribute_exists(PK)' : 'attribute_exists(familyContact)',
          ExpressionAttributeValues: t.role === 'traveller' ? { ':f': false } : { ':t': true },
        }),
      );
    } catch (e) {
      // Profile or family contact already gone: nothing left to email.
      if ((e as Error).name !== 'ConditionalCheckFailedException') throw e;
    }
  },
};

export async function handler(event: {
  queryStringParameters?: Record<string, string | undefined>;
}) {
  return optOut(event.queryStringParameters?.t, store);
}
