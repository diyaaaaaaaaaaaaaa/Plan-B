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
  whatsappProvider,
  type Rendered,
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
const cfg = { mode, sender: env('TWILIO_SENDER'), joinPhrase: env('WA_JOIN_PHRASE') };

// 3.3: Twilio (default) or Meta's Cloud API, chosen by WHATSAPP_PROVIDER.
const wa = whatsappProvider({
  provider: process.env.WHATSAPP_PROVIDER,
  twilioSender: cfg.sender,
  twilioContentSid: process.env.WHATSAPP_CONTENT_SID ?? '',
  metaPhoneNumberId: process.env.META_PHONE_NUMBER_ID ?? '',
  metaTemplateName: process.env.META_TEMPLATE_NAME ?? 'fogmode_alert',
  metaTemplateLanguage: process.env.META_TEMPLATE_LANGUAGE ?? 'en',
  secret: async (name) =>
    (
      await ssm.send(
        new GetParameterCommand({ Name: `${env('SSM_PREFIX')}/${name}`, WithDecryption: true }),
      )
    ).Parameter!.Value!,
});

const slots = ddbSlotStore(ddb, env('TABLE_NAME'));
const deps = {
  ...ddbNotifyStore(ddb, env('TABLE_NAME'), env('API_URL')),
  now: () => new Date(),
  sendEmail: (to: string, r: Rendered) =>
    sendSesEmail(ses, env('SES_FROM'), to, r, process.env.SES_CONFIG_SET),
  sendWhatsApp: (to: string, r: Rendered) =>
    mode === 'template' ? wa.sendTemplate(to, r) : wa.sendText(to, r.short),
  voiceNote: (e: AlertEvent) => ensureVoiceNote(e, voice),
  async sendWhatsAppVoice(to: string, oggKey: string) {
    // The provider fetches the media soon after the send; one hour is ample.
    return wa.sendAudio(to, await voiceUrl(env('BUCKET_NAME'), oggKey, 3600));
  },
  async waitForSlot() {
    if (!wa.rateLimited) return;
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
          provider: wa.name,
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
