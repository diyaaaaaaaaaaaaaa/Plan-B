import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import type { Rendered } from './templates/alert.js';

/** One SendEmail per recipient (brief §7), HTML + text with the same content. Returns the SES message id. */
export async function sendSesEmail(
  ses: SESv2Client,
  from: string,
  to: string,
  r: Rendered,
): Promise<string> {
  const out = await ses.send(
    new SendEmailCommand({
      FromEmailAddress: from,
      Destination: { ToAddresses: [to] },
      Content: {
        Simple: {
          Subject: { Data: r.subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: r.text, Charset: 'UTF-8' },
            Html: { Data: r.html, Charset: 'UTF-8' },
          },
        },
      },
    }),
  );
  return out.MessageId ?? '';
}
