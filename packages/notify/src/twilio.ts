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

/** Sends a free-form WhatsApp message; returns the Twilio message SID. */
export async function sendWhatsApp(
  creds: TwilioCreds,
  fromE164: string,
  toE164: string,
  body: string,
): Promise<string> {
  const msg = await twilio(creds.accountSid, creds.authToken).messages.create({
    from: `whatsapp:${fromE164}`,
    to: `whatsapp:${toE164}`,
    body,
  });
  return msg.sid;
}
