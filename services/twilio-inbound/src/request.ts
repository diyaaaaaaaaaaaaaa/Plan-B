export interface InboundEvent {
  rawPath: string;
  rawQueryString?: string;
  headers: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { domainName: string };
}

/** The exact public URL Twilio called, which is what it signed. */
export function publicUrl(e: InboundEvent): string {
  const q = e.rawQueryString ? `?${e.rawQueryString}` : '';
  return `https://${e.requestContext.domainName}${e.rawPath}${q}`;
}

/** Decodes the application/x-www-form-urlencoded body into the params Twilio signed. */
export function formParams(e: InboundEvent): Record<string, string> {
  const raw = e.body
    ? e.isBase64Encoded
      ? Buffer.from(e.body, 'base64').toString('utf8')
      : e.body
    : '';
  return Object.fromEntries(new URLSearchParams(raw));
}
