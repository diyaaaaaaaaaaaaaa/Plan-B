import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import type { AlertEvent } from '@fogmode/core';
import {
  awsVoiceDeps,
  ddbNotifyStore,
  ensureVoiceNote,
  notifyEmail,
  sendSesEmail,
  type WhatsAppMode,
} from '@fogmode/notify';

const env = (k: string) => process.env[k]!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const ses = new SESv2Client({});
const voice = awsVoiceDeps(env('BUCKET_NAME'));
const cfg = {
  mode: env('WHATSAPP_MODE') as WhatsAppMode,
  sender: env('TWILIO_SENDER'),
  joinPhrase: env('WA_JOIN_PHRASE'),
};
const deps = {
  ...ddbNotifyStore(ddb, env('TABLE_NAME'), env('API_URL')),
  now: () => new Date(),
  voiceNote: (e: AlertEvent) => ensureVoiceNote(e, voice),
  sendEmail: (to: string, r: Parameters<typeof sendSesEmail>[3]) =>
    sendSesEmail(ses, env('SES_FROM'), to, r, process.env.SES_CONFIG_SET),
};

interface SnsEvent {
  Records: { Sns: { Message: string } }[];
}

export async function handler(event: SnsEvent) {
  for (const rec of event.Records) {
    const alert = JSON.parse(rec.Sns.Message) as AlertEvent;
    const results = await notifyEmail(alert, deps, cfg);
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
