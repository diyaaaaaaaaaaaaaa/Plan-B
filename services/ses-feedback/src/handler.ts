import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { Keys } from '@fogmode/core';
import { parseSesFeedback } from '@fogmode/notify';

/**
 * 3.1: SES -> SNS -> here. Permanent bounces and complaints become SUPPRESS#<email> items, which the email
 * notifier checks before every send. No expiry: a user who fixes their mailbox can be un-suppressed by hand.
 */
const TABLE = process.env.TABLE_NAME!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

interface SnsEvent {
  Records: { Sns: { Message: string } }[];
}

export async function handler(event: SnsEvent) {
  for (const rec of event.Records) {
    for (const s of parseSesFeedback(rec.Sns.Message)) {
      await ddb.send(
        new PutCommand({
          TableName: TABLE,
          Item: {
            ...Keys.emailSuppression(s.email),
            reason: s.reason,
            detail: s.detail,
            at: new Date().toISOString(),
          },
        }),
      );
      // Log the domain only: the full address is personal data.
      console.log(
        JSON.stringify({
          msg: 'email_suppressed',
          reason: s.reason,
          domain: s.email.split('@')[1],
        }),
      );
    }
  }
}
