import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  isValidTwilioSignature,
  keys,
  phoneFromAddress,
  whatsappProvider,
  type OptinCode,
  type WhatsAppChannel,
} from '@fogmode/notify';
import { lambdaChooser } from './chooser.js';
import { handleInbound, type Link, type Store } from './commands.js';
import { handleMeta } from './meta.js';
import { formParams, publicUrl, type InboundEvent } from './request.js';

const TABLE = process.env.TABLE_NAME!;
const SENDER = process.env.TWILIO_SENDER!;
const SSM_PREFIX = process.env.SSM_PREFIX!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ssm = new SSMClient({});
const secrets = new Map<string, Promise<string>>();

/** SSM SecureString under the stage prefix, cached for the life of the container. */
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

const providerSettings = {
  twilioSender: SENDER,
  twilioContentSid: '',
  metaPhoneNumberId: process.env.META_PHONE_NUMBER_ID ?? '',
  metaTemplateName: '',
  metaTemplateLanguage: 'en',
  secret,
};
// Replies go back through whichever provider the message came in on.
const twilio = whatsappProvider({ ...providerSettings, provider: 'twilio' });
const meta = () => whatsappProvider({ ...providerSettings, provider: 'meta' });

const channelPath = (who: Link['who']) => (who === 'self' ? 'whatsapp' : 'familyContact.whatsapp');

const store: Store = {
  async getLinks(phone) {
    const r = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'PK = :p',
        ExpressionAttributeValues: { ':p': `PHONE#${phone}` },
      }),
    );
    return (r.Items ?? []).map((i) => ({ sub: i.sub as string, who: i.who as Link['who'] }));
  },
  async getOptinCode(code) {
    const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.optin(code) }));
    return r.Item as OptinCode | undefined;
  },
  async deleteOptinCode(code) {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: keys.optin(code) }));
  },
  async putPhoneLink(phone, link) {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: { ...keys.phone(phone, link.sub, link.who), ...link },
      }),
    );
  },
  async getChannel(link) {
    const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.profile(link.sub) }));
    return (link.who === 'self' ? r.Item?.whatsapp : r.Item?.familyContact?.whatsapp) as
      WhatsAppChannel | undefined;
  },
  async patchChannel(link, patch) {
    const base = channelPath(link.who);
    const names: Record<string, string> = {};
    const values: Record<string, unknown> = {};
    const sets = Object.entries(patch).map(([k, v], i) => {
      names[`#f${i}`] = k;
      values[`:v${i}`] = v;
      return `${base}.#f${i} = :v${i}`;
    });
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: keys.profile(link.sub),
          UpdateExpression: `SET ${sets.join(', ')}`,
          // The opt-in API creates the channel map when it issues a code.
          ConditionExpression: `attribute_exists(${base})`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        }),
      );
    } catch (e) {
      // Profile or family contact was removed since: nothing to update.
      if ((e as Error).name !== 'ConditionalCheckFailedException') throw e;
    }
  },
};

// A7: option replies are handed to the journeys function; without the env var the stub answers "not available".
const chooser = process.env.JOURNEYS_NAME ? lambdaChooser(process.env.JOURNEYS_NAME) : undefined;

const ok = { statusCode: 200, headers: { 'content-type': 'text/xml' }, body: '<Response/>' };

export async function handler(event: InboundEvent) {
  // 3.3: Meta Cloud API webhook (GET handshake + signed POSTs).
  if (event.rawPath.endsWith('/whatsapp/meta'))
    return handleMeta(event, {
      appSecret: () => secret('meta/appSecret'),
      verifyToken: () => secret('meta/verifyToken'),
      handle: (phone, text) => handleInbound(phone, text, new Date(), store, chooser),
      reply: async (phone, text) => {
        const id = await meta().sendText(phone, text);
        console.log(JSON.stringify({ msg: 'inbound_reply_sent', provider: 'meta', id }));
      },
    });

  const params = formParams(event);
  const authToken = await secret('twilio/authToken');
  if (
    !isValidTwilioSignature(
      authToken,
      event.headers['x-twilio-signature'],
      publicUrl(event),
      params,
    )
  ) {
    console.warn(JSON.stringify({ msg: 'twilio_signature_rejected', path: event.rawPath }));
    return { statusCode: 403, body: 'Forbidden' };
  }
  const phone = phoneFromAddress(params.From);
  if (!phone) {
    console.warn(JSON.stringify({ msg: 'inbound_non_phone_sender' }));
    return ok;
  }
  const reply = await handleInbound(phone, params.Body ?? '', new Date(), store, chooser);
  if (reply) {
    // The "Try out WhatsApp" flow does not accept TwiML replies, so replies go through the REST API.
    try {
      const sid = await twilio.sendText(phone, reply);
      console.log(JSON.stringify({ msg: 'inbound_reply_sent', sid }));
    } catch (e) {
      console.error(JSON.stringify({ msg: 'inbound_reply_failed', error: (e as Error).message }));
    }
  }
  return ok;
}
