import twilio from 'twilio';

export interface TwilioCreds {
  accountSid: string;
  authToken: string;
}

/** Checks X-Twilio-Signature against the exact public URL and every form param Twilio sent. */
export function isValidTwilioSignature(
  authToken: string,
  signature: string | undefined,
  url: string,
  params: Record<string, string>,
): boolean {
  if (!signature) return false;
  return twilio.validateRequest(authToken, signature, url, params);
}

export type WhatsAppContent =
  | { body: string }
  | { mediaUrl: string }
  | { contentSid: string; contentVariables: Record<string, string> };

/** Sends a WhatsApp message (free-form body or Content template); returns the Twilio message SID. */
export async function sendWhatsApp(
  creds: TwilioCreds,
  fromE164: string,
  toE164: string,
  content: string | WhatsAppContent,
): Promise<string> {
  const c: WhatsAppContent = typeof content === 'string' ? { body: content } : content;
  const msg = await twilio(creds.accountSid, creds.authToken).messages.create({
    from: `whatsapp:${fromE164}`,
    to: `whatsapp:${toE164}`,
    ...('body' in c
      ? { body: c.body }
      : 'mediaUrl' in c
        ? { mediaUrl: [c.mediaUrl] as string[] }
        : { contentSid: c.contentSid, contentVariables: JSON.stringify(c.contentVariables) }),
  });
  return msg.sid;
}
