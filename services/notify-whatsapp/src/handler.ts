import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { AlertEvent } from '@fogmode/core';
import {
  awsVoiceDeps,
  ddbNotifyStore,
  ensureVoiceNote,
  voiceUrl,
  ddbSlotStore,
  notifyWhatsApp,
  reserveSlot,
  sendSesEmail,
  sendWhatsApp,
  type Rendered,
  type TwilioCreds,
  type WhatsAppMode,
} from '@fogmode/notify';

const env = (k: string) => process.env[k]!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const ses = new SESv2Client({});
const voice = awsVoiceDeps(env('BUCKET_NAME'));
const ssm = new SSMClient({});
const mode = env('WHATSAPP_MODE') as WhatsAppMode;
const contentSid = process.env.WHATSAPP_CONTENT_SID ?? '';
const cfg = { mode, sender: env('TWILIO_SENDER'), joinPhrase: env('WA_JOIN_PHRASE') };
let creds: TwilioCreds | undefined;

async function twilioCreds(): Promise<TwilioCreds> {
  if (!creds) {
    const get = async (n: string) =>
      (
        await ssm.send(
          new GetParameterCommand({
            Name: `${env('SSM_PREFIX')}/twilio/${n}`,
            WithDecryption: true,
          }),
        )
      ).Parameter!.Value!;
    creds = { accountSid: await get('accountSid'), authToken: await get('authToken') };
  }
  return creds;
}

const slots = ddbSlotStore(ddb, env('TABLE_NAME'));
const deps = {
  ...ddbNotifyStore(ddb, env('TABLE_NAME'), env('API_URL')),
  now: () => new Date(),
  sendEmail: (to: string, r: Rendered) => sendSesEmail(ses, env('SES_FROM'), to, r),
  async sendWhatsApp(to: string, r: Rendered) {
    if (mode === 'template' && !contentSid)
      throw new Error('No WhatsApp Content template configured');
    return sendWhatsApp(
      await twilioCreds(),
      cfg.sender,
      to,
      mode === 'template' ? { contentSid, contentVariables: r.vars } : { body: r.short },
    );
  },
  voiceNote: (e: AlertEvent) => ensureVoiceNote(e, voice),
  async sendWhatsAppVoice(to: string, oggKey: string) {
    // Twilio fetches the media soon after the send; one hour is ample.
    const mediaUrl = await voiceUrl(env('BUCKET_NAME'), oggKey, 3600);
    return sendWhatsApp(await twilioCreds(), cfg.sender, to, { mediaUrl });
  },
  async waitForSlot() {
    const wait = await reserveSlot(slots, Date.now());
    if (wait > 0) await new Promise((res) => setTimeout(res, wait));
  },
};

interface SnsEvent {
  Records: { Sns: { Message: string } }[];
}

export async function handler(event: SnsEvent) {
  for (const rec of event.Records) {
    const alert = JSON.parse(rec.Sns.Message) as AlertEvent;
    const results = await notifyWhatsApp(alert, deps, cfg);
    for (const r of results)
      console.log(
        JSON.stringify({
          msg: 'notify',
          channel: r.channel,
          role: r.recipientRole,
          status: r.status,
          skipReason: r.skipReason,
          error: r.error,
          sid: r.providerMessageId,
          alertId: r.alertId,
          kind: alert.kind,
          mode: alert.mode,
        }),
      );
  }
}
