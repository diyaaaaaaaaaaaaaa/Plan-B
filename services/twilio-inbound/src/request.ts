export interface InboundEvent {
  rawPath: string;
  rawQueryString?: string;
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { domainName: string; http?: { method?: string } };
}

/** The exact public URL Twilio called, which is what it signed. */
export function publicUrl(e: InboundEvent): string {
  const q = e.rawQueryString ? `?${e.rawQueryString}` : '';
  return `https://${e.requestContext.domainName}${e.rawPath}${q}`;
}

/** The body exactly as sent (Meta signs these bytes). */
export function rawBody(e: InboundEvent): string {
  if (!e.body) return '';
  return e.isBase64Encoded ? Buffer.from(e.body, 'base64').toString('utf8') : e.body;
}

/** Decodes the application/x-www-form-urlencoded body into the params Twilio signed. */
export function formParams(e: InboundEvent): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(rawBody(e)));
}
