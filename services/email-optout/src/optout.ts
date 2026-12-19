export interface OptOutToken {
  sub: string;
  role: 'traveller' | 'family';
}

export interface Store {
  getToken(token: string): Promise<OptOutToken | undefined>;
  /** Traveller: profile.emailAlerts = false. Family: familyContact.emailOptedOut = true. */
  optOut(t: OptOutToken): Promise<void>;
}

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem"><h1>Fog Mode</h1><p>${body}</p></body></html>`;

/** GET /email/optout?t=<token>: no login, one click, safe to repeat. */
export async function optOut(token: string | undefined, store: Store) {
  const html = (statusCode: number, title: string, body: string) => ({
    statusCode,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: page(title, body),
  });
  if (!token || !/^[A-Za-z0-9_-]{16,64}$/.test(token))
    return html(400, 'Invalid link', 'This unsubscribe link is not valid.');
  const t = await store.getToken(token);
  if (!t)
    return html(
      404,
      'Link expired',
      'This unsubscribe link has expired. Turn email alerts off on your profile page instead.',
    );
  await store.optOut(t);
  return html(
    200,
    'Unsubscribed',
    t.role === 'traveller'
      ? 'Email alerts are off. You can turn them back on from your profile page.'
      : 'You will no longer get these journey alerts by email.',
  );
}
