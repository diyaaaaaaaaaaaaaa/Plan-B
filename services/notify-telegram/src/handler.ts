import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { AlertEvent } from '@fogmode/core';
import { ddbNotifyStore, notifyTelegram, sendTelegramMessage } from '@fogmode/notify';

/** 3.2: AlertTopic -> linked Telegram chats (traveller and family contact). Free. */
const env = (k: string) => process.env[k]!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const ssm = new SSMClient({});
let token: Promise<string> | undefined;

function botToken(): Promise<string> {
  token ??= ssm
    .send(
      new GetParameterCommand({
        Name: `${env('SSM_PREFIX')}/telegram/botToken`,
        WithDecryption: true,
      }),
    )
    .then((r) => r.Parameter!.Value!);
  token.catch(() => (token = undefined));
  return token;
}

const store = ddbNotifyStore(ddb, env('TABLE_NAME'), env('API_URL'));
const deps = {
  now: () => new Date(),
  getProfile: store.getProfile,
  hasRecord: store.hasRecord,
  putRecord: store.putRecord,
  sendTelegram: async (chatId: string, text: string, buttons: { text: string; data: string }[]) =>
    sendTelegramMessage(await botToken(), chatId, text, buttons),
};

interface SnsEvent {
  Records: { Sns: { Message: string } }[];
}

export async function handler(event: SnsEvent) {
  for (const rec of event.Records) {
    const alert = JSON.parse(rec.Sns.Message) as AlertEvent;
    const results = await notifyTelegram(alert, deps);
    for (const r of results)
      console.log(
        JSON.stringify({
          msg: 'notify',
          channel: r.channel,
          role: r.recipientRole,
          status: r.status,
          skipReason: r.skipReason,
          error: r.error,
          alertId: r.alertId,
          kind: alert.kind,
          mode: alert.mode,
        }),
      );
  }
}
