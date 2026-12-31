import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { Keys } from '@fogmode/core';
import { keys } from '@fogmode/notify';
import { route, type ProfileView, type Store, type TelegramDeps } from './routes.js';

const TABLE = process.env.TABLE_NAME!;
const cfg = { sender: process.env.TWILIO_SENDER!, joinPhrase: process.env.WA_JOIN_PHRASE! };
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true }, // optional family phone/email
});

const store: Store = {
  async getProfile(sub) {
    const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.profile(sub) }));
    return r.Item as ProfileView | undefined;
  },
  async setChannel(sub, who, ch) {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: keys.profile(sub),
        UpdateExpression: who === 'self' ? 'SET whatsapp = :c' : 'SET familyContact.whatsapp = :c',
        ConditionExpression:
          who === 'self' ? 'attribute_exists(PK)' : 'attribute_exists(familyContact)',
        ExpressionAttributeValues: { ':c': ch },
      }),
    );
  },
  async setFamily(sub, family) {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: keys.profile(sub),
        UpdateExpression: family ? 'SET familyContact = :f' : 'REMOVE familyContact',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeValues: family ? { ':f': family } : undefined,
      }),
    );
  },
  async putOptinCode(c) {
    try {
      await ddb.send(
        new PutCommand({
          TableName: TABLE,
          Item: { ...keys.optin(c.code), ...c, ttl: Math.floor(Date.parse(c.expiresAt) / 1000) },
          // TTL deletion is lazy, so an expired code still present may be overwritten.
          ConditionExpression: 'attribute_not_exists(PK) OR expiresAt < :now',
          ExpressionAttributeValues: { ':now': new Date().toISOString() },
        }),
      );
      return true;
    } catch (e) {
      if ((e as Error).name === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  },
  async deletePhoneLink(phone, sub, who) {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: keys.phone(phone, sub, who) }));
  },
};

// 3.2: Telegram linking (bot username empty = not set up on this stage).
const tg: TelegramDeps = {
  bot: (process.env.TELEGRAM_BOT_USERNAME ?? '').replace(/^@/, ''),
  async putLinkToken(t) {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          ...Keys.telegramLink(t.token),
          ...t,
          ttl: Math.floor(Date.parse(t.expiresAt) / 1000),
        },
      }),
    );
  },
  async setTelegram(sub, who, ch) {
    const path = who === 'self' ? 'telegram' : 'familyContact.telegram';
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: keys.profile(sub),
        UpdateExpression: ch ? `SET ${path} = :c` : `REMOVE ${path}`,
        ConditionExpression:
          who === 'self' ? 'attribute_exists(PK)' : 'attribute_exists(familyContact)',
        ExpressionAttributeValues: ch ? { ':c': ch } : undefined,
      }),
    );
  },
  async deleteChatLink(chatId, sub, who) {
    await ddb.send(
      new DeleteCommand({ TableName: TABLE, Key: Keys.telegramChat(chatId, sub, who) }),
    );
  },
};

interface HttpEvent {
  routeKey: string;
  body?: string;
  requestContext?: { authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
}

export async function handler(event: HttpEvent) {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  const res = await route(
    { routeKey: event.routeKey, sub: typeof sub === 'string' ? sub : undefined, body: event.body },
    store,
    cfg,
    new Date(),
    tg,
  );
  return { ...res, headers: { 'content-type': 'application/json' } };
}
