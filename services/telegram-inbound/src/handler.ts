import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { Keys, type ChooseAlternativeResult } from '@fogmode/core';
import {
  answerTelegramCallback,
  isValidTelegramSecret,
  keys,
  parseTelegramUpdate,
  sendTelegramMessage,
  type TelegramChannel,
  type TelegramLinkToken,
} from '@fogmode/notify';
import { handleUpdate, type Chooser, type Link, type Store } from './commands.js';

/** 3.2: Telegram webhook. Telegram sends X-Telegram-Bot-Api-Secret-Token, set by scripts/telegram-setup.mjs. */
const TABLE = process.env.TABLE_NAME!;
const SSM_PREFIX = process.env.SSM_PREFIX!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const ssm = new SSMClient({});
const lambda = new LambdaClient({});
const secrets = new Map<string, Promise<string>>();

function secret(name: string): Promise<string> {
  let p = secrets.get(name);
  if (!p) {
    p = ssm
      .send(new GetParameterCommand({ Name: `${SSM_PREFIX}/${name}`, WithDecryption: true }))
      .then((r) => r.Parameter!.Value!);
    p.catch(() => secrets.delete(name));
    secrets.set(name, p);
  }
  return p;
}

const path = (who: Link['who']) => (who === 'self' ? 'telegram' : 'familyContact.telegram');

const store: Store = {
  async getLinkToken(token) {
    const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: Keys.telegramLink(token) }));
    return r.Item as TelegramLinkToken | undefined;
  },
  async deleteLinkToken(token) {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: Keys.telegramLink(token) }));
  },
  async getChatLinks(chatId) {
    const r = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'PK = :p',
        ExpressionAttributeValues: { ':p': `TGCHAT#${chatId}` },
      }),
    );
    return (r.Items ?? []).map((i) => ({ sub: i.sub as string, who: i.who as Link['who'] }));
  },
  async putChatLink(chatId, link) {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { ...Keys.telegramChat(chatId, link.sub, link.who), ...link },
      }),
    );
  },
  async getChannel(link) {
    const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.profile(link.sub) }));
    return (link.who === 'self' ? r.Item?.telegram : r.Item?.familyContact?.telegram) as
      TelegramChannel | undefined;
  },
  async setChannel(link, ch) {
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: keys.profile(link.sub),
          UpdateExpression: `SET ${path(link.who)} = :c`,
          ConditionExpression:
            link.who === 'self' ? 'attribute_exists(PK)' : 'attribute_exists(familyContact)',
          ExpressionAttributeValues: { ':c': ch },
        }),
      );
      return true;
    } catch (e) {
      if ((e as Error).name === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  },
};

/** A7 transport, as for WhatsApp: a synchronous invoke of the journeys function. */
const chooser: Chooser = async (command) => {
  const fn = process.env.JOURNEYS_NAME;
  if (!fn) return { ok: false, reason: 'not_available' };
  const r = await lambda.send(
    new InvokeCommand({
      FunctionName: fn,
      InvocationType: 'RequestResponse',
      Payload: Buffer.from(JSON.stringify({ action: 'choose', command })),
    }),
  );
  if (r.FunctionError || !r.Payload) return { ok: false, reason: 'not_available' };
  return JSON.parse(Buffer.from(r.Payload).toString('utf-8')) as ChooseAlternativeResult;
};

interface HttpEvent {
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

const ok = { statusCode: 200, body: 'ok' };

export async function handler(event: HttpEvent) {
  if (
    !isValidTelegramSecret(
      await secret('telegram/webhookSecret'),
      event.headers['x-telegram-bot-api-secret-token'],
    )
  ) {
    console.warn(JSON.stringify({ msg: 'telegram_secret_rejected' }));
    return { statusCode: 403, body: 'Forbidden' };
  }
  const raw = event.body
    ? event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body
    : '';
  let update: unknown;
  try {
    update = JSON.parse(raw);
  } catch {
    return ok; // Telegram retries non-2xx; a broken update will never parse
  }
  const u = parseTelegramUpdate(update);
  if (!u) return ok;
  const token = await secret('telegram/botToken');
  try {
    const reply = await handleUpdate(u, new Date(), store, chooser);
    if (u.kind === 'button') await answerTelegramCallback(token, u.callbackId).catch(() => {});
    if (reply) await sendTelegramMessage(token, u.chatId, reply);
    console.log(JSON.stringify({ msg: 'telegram_update', kind: u.kind, replied: Boolean(reply) }));
  } catch (e) {
    console.error(JSON.stringify({ msg: 'telegram_update_failed', error: (e as Error).message }));
  }
  return ok;
}
