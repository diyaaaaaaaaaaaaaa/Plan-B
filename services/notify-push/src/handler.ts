import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import { Keys, PUSH_SK_PREFIX, type AlertEvent } from '@fogmode/core';
import {
  ddbNotifyStore,
  notifyPush,
  PushGoneError,
  type PushDeps,
  type PushSubscriptionRecord,
} from '@fogmode/notify';
import { sendNotification, WebPushError } from 'web-push';

const TABLE = process.env.TABLE_NAME!;
const PREFIX = process.env.SSM_PREFIX!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const ssm = new SSMClient({});

/** VAPID keys from SSM (<prefix>/vapid/{publicKey,privateKey,subject}); read once per container. */
let vapid: Promise<{ subject: string; publicKey: string; privateKey: string }> | undefined;
function vapidDetails() {
  vapid ??= ssm
    .send(
      new GetParametersCommand({
        Names: ['publicKey', 'privateKey', 'subject'].map((n) => `${PREFIX}/vapid/${n}`),
        WithDecryption: true,
      }),
    )
    .then((r) => {
      const get = (n: string) => {
        const v = r.Parameters?.find((p) => p.Name === `${PREFIX}/vapid/${n}`)?.Value;
        if (!v) throw new Error(`missing SSM ${PREFIX}/vapid/${n} (run scripts/vapid-keys.mjs)`);
        return v;
      };
      return {
        subject: get('subject'),
        publicKey: get('publicKey'),
        privateKey: get('privateKey'),
      };
    });
  vapid.catch(() => (vapid = undefined)); // retry on the next alert
  return vapid;
}

const store = ddbNotifyStore(ddb, TABLE, process.env.API_URL ?? '');
const deps: PushDeps = {
  getProfile: async (sub) =>
    (await ddb.send(new GetCommand({ TableName: TABLE, Key: Keys.userProfile(sub) }))).Item as
      { pushAlerts?: boolean } | undefined,
  listSubscriptions: async (sub) => {
    const r = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)',
        ExpressionAttributeValues: { ':pk': `USER#${sub}`, ':p': PUSH_SK_PREFIX },
      }),
    );
    return (r.Items ?? []).map((i) => ({
      id: String(i.SK).slice(PUSH_SK_PREFIX.length),
      endpoint: i.endpoint as string,
      keys: i.keys as PushSubscriptionRecord['keys'],
    }));
  },
  removeSubscription: async (sub, id) => {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: Keys.pushSubscription(sub, id) }));
  },
  hasRecord: store.hasRecord,
  putRecord: store.putRecord,
  send: async (s, payload) => {
    try {
      await sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, {
        vapidDetails: await vapidDetails(),
        TTL: 3 * 3600, // an alert older than 3 h is not worth showing
        urgency: 'high',
      });
    } catch (e) {
      if (e instanceof WebPushError && (e.statusCode === 404 || e.statusCode === 410))
        throw new PushGoneError(e.statusCode);
      throw e;
    }
  },
};

interface SnsEvent {
  Records: { Sns: { Message: string } }[];
}

export async function handler(event: SnsEvent) {
  for (const rec of event.Records) {
    const alert = JSON.parse(rec.Sns.Message) as AlertEvent;
    const r = await notifyPush(alert, deps);
    console.log(
      JSON.stringify({
        msg: 'notify',
        channel: 'push',
        status: r?.status ?? 'none',
        skipReason: r?.skipReason,
        error: r?.error,
        alertId: alert.id,
        kind: alert.kind,
        mode: alert.mode,
      }),
    );
  }
}
