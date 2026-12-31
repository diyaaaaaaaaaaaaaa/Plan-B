import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handleMeta, type MetaDeps } from './meta.js';
import type { InboundEvent } from './request.js';

const SECRET = 'app-secret';
const ev = (over: Partial<InboundEvent> & { method?: string }): InboundEvent => ({
  rawPath: '/whatsapp/meta',
  headers: {},
  requestContext: { domainName: 'api.example.com', http: { method: over.method ?? 'POST' } },
  ...over,
});
const sign = (body: string) => `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;

function deps() {
  const replies: [string, string][] = [];
  const handled: [string, string][] = [];
  const d: MetaDeps = {
    appSecret: async () => SECRET,
    verifyToken: async () => 'vt',
    handle: async (phone, text) => (handled.push([phone, text]), text === 'STOP' ? 'paused' : null),
    reply: async (phone, text) => void replies.push([phone, text]),
  };
  return { d, replies, handled };
}

describe('Meta webhook (3.3)', () => {
  it('answers the verify handshake only with the right token', async () => {
    const { d } = deps();
    const good = await handleMeta(
      ev({
        method: 'GET',
        rawQueryString: 'hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42',
      }),
      d,
    );
    expect(good).toMatchObject({ statusCode: 200, body: '42' });
    const bad = await handleMeta(
      ev({
        method: 'GET',
        rawQueryString: 'hub.mode=subscribe&hub.verify_token=no&hub.challenge=42',
      }),
      d,
    );
    expect(bad.statusCode).toBe(403);
  });

  it('rejects unsigned or tampered posts', async () => {
    const { d, handled } = deps();
    const body = JSON.stringify({ entry: [] });
    expect((await handleMeta(ev({ body }), d)).statusCode).toBe(403);
    expect(
      (await handleMeta(ev({ body, headers: { 'x-hub-signature-256': sign(`${body}x`) } }), d))
        .statusCode,
    ).toBe(403);
    expect(handled).toEqual([]);
  });

  it('runs each message through the shared commands and replies', async () => {
    const { d, replies, handled } = deps();
    const body = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  { from: '919876543210', type: 'text', text: { body: 'STOP' } },
                  { from: '919876543210', type: 'text', text: { body: 'hello' } },
                ],
              },
            },
          ],
        },
      ],
    });
    const b64 = Buffer.from(body).toString('base64');
    const res = await handleMeta(
      ev({ body: b64, isBase64Encoded: true, headers: { 'x-hub-signature-256': sign(body) } }),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(handled).toEqual([
      ['+919876543210', 'STOP'],
      ['+919876543210', 'hello'],
    ]);
    expect(replies).toEqual([['+919876543210', 'paused']]);
  });
});
