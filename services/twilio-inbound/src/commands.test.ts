import { describe, expect, it } from 'vitest';
import type { OptinCode, WhatsAppChannel } from '@fogmode/notify';
import {
  handleInbound,
  MSG,
  parseCommand,
  type Chooser,
  type Link,
  type Store,
} from './commands.js';
import { formParams, publicUrl } from './request.js';

const now = new Date('2026-12-20T10:00:00Z');
const PRACHI = '+919876543210';
const PAPA = '+919811122333';

function memStore() {
  const codes = new Map<string, OptinCode>();
  const links = new Map<string, Link[]>();
  const channels = new Map<string, WhatsAppChannel>();
  const k = (l: Link) => `${l.sub}:${l.who}`;
  const store: Store = {
    async getLinks(p) {
      return links.get(p) ?? [];
    },
    async getOptinCode(c) {
      return codes.get(c);
    },
    async deleteOptinCode(c) {
      codes.delete(c);
    },
    async putPhoneLink(p, l) {
      const cur = (links.get(p) ?? []).filter((x) => k(x) !== k(l));
      links.set(p, [...cur, l]);
    },
    async getChannel(l) {
      return channels.get(k(l));
    },
    async patchChannel(l, patch) {
      const cur = channels.get(k(l));
      if (cur) channels.set(k(l), { ...cur, ...patch });
    },
  };
  const issue = (
    code: string,
    sub: string,
    who: Link['who'],
    phone: string,
    expiresAt = '2026-12-21T00:00:00Z',
  ) => {
    codes.set(code, { code, sub, who, phone, expiresAt });
    channels.set(`${sub}:${who}`, {
      verified: false,
      optedIn: false,
      consentAt: '2026-12-20T09:00:00Z',
    });
  };
  return { store, codes, links, channels, issue };
}

describe('parseCommand', () => {
  it('parses commands case- and space-insensitively', () => {
    expect(parseCommand('  start   1234 ')).toEqual({ kind: 'start', code: '1234' });
    expect(parseCommand('on')).toEqual({ kind: 'on' });
    expect(parseCommand('Stop')).toEqual({ kind: 'stop' });
    expect(parseCommand('STATUS')).toEqual({ kind: 'status' });
    expect(parseCommand('2')).toEqual({ kind: 'choice', n: 2 });
    expect(parseCommand('join twilio-trial')).toEqual({ kind: 'join' });
    expect(parseCommand('START 12345')).toEqual({ kind: 'other' });
    expect(parseCommand('4')).toEqual({ kind: 'other' });
  });
});

describe('START', () => {
  it('verifies and opts in the matching number, links it, and burns the code', async () => {
    const m = memStore();
    m.issue('1234', 'u1', 'self', PRACHI);
    expect(await handleInbound(PRACHI, 'START 1234', now, m.store)).toBe(MSG.verified('self'));
    expect(m.channels.get('u1:self')).toMatchObject({
      verified: true,
      optedIn: true,
      lastInboundAt: now.toISOString(),
    });
    expect(m.links.get(PRACHI)).toEqual([{ sub: 'u1', who: 'self' }]);
    expect(m.codes.has('1234')).toBe(false);
  });

  it('rejects a code sent from another number and keeps the code', async () => {
    const m = memStore();
    m.issue('1234', 'u1', 'self', PRACHI);
    expect(await handleInbound(PAPA, 'START 1234', now, m.store)).toBe(MSG.wrongNumber);
    expect(m.channels.get('u1:self')!.verified).toBe(false);
    expect(m.codes.has('1234')).toBe(true);
  });

  it('rejects unknown, reused and expired codes', async () => {
    const m = memStore();
    expect(await handleInbound(PRACHI, 'START 9999', now, m.store)).toBe(MSG.badCode);
    m.issue('1234', 'u1', 'self', PRACHI);
    await handleInbound(PRACHI, 'START 1234', now, m.store);
    expect(await handleInbound(PRACHI, 'START 1234', now, m.store)).toBe(MSG.badCode);
    m.issue('5555', 'u1', 'self', PRACHI, '2026-12-20T10:00:00Z');
    expect(await handleInbound(PRACHI, 'START 5555', now, m.store)).toBe(MSG.badCode);
  });

  it('verifies the family contact for their traveller', async () => {
    const m = memStore();
    m.issue('4321', 'u1', 'family', PAPA);
    expect(await handleInbound(PAPA, 'START 4321', now, m.store)).toBe(MSG.verified('family'));
    expect(m.channels.get('u1:family')).toMatchObject({ verified: true, optedIn: true });
    expect(m.links.get(PAPA)).toEqual([{ sub: 'u1', who: 'family' }]);
  });
});

describe('other commands', () => {
  async function verified() {
    const m = memStore();
    m.issue('1234', 'u1', 'self', PRACHI);
    await handleInbound(PRACHI, 'START 1234', new Date('2026-12-19T08:00:00Z'), m.store);
    return m;
  }

  it('tells unknown numbers to connect first', async () => {
    expect(await handleInbound(PAPA, 'STATUS', now, memStore().store)).toBe(MSG.unknown);
  });

  it('every message from a linked number refreshes lastInboundAt (opens the 24 h window)', async () => {
    const m = await verified();
    await handleInbound(PRACHI, 'hello', now, m.store);
    expect(m.channels.get('u1:self')!.lastInboundAt).toBe(now.toISOString());
  });

  it('STOP opts out and ON opts back in', async () => {
    const m = await verified();
    expect(await handleInbound(PRACHI, 'STOP', now, m.store)).toBe(MSG.stop);
    expect(m.channels.get('u1:self')).toMatchObject({ verified: true, optedIn: false });
    expect(await handleInbound(PRACHI, 'ON', now, m.store)).toBe(MSG.on);
    expect(m.channels.get('u1:self')!.optedIn).toBe(true);
  });

  it('ON does not opt in a number whose channel is not verified', async () => {
    const m = memStore();
    m.links.set(PRACHI, [{ sub: 'u1', who: 'self' }]);
    m.channels.set('u1:self', { verified: false, optedIn: false });
    expect(await handleInbound(PRACHI, 'ON', now, m.store)).toBe(MSG.notVerified);
    expect(m.channels.get('u1:self')!.optedIn).toBe(false);
  });

  it('STATUS, plan B choices, join and unknown text', async () => {
    const m = await verified();
    expect(await handleInbound(PRACHI, 'STATUS', now, m.store)).toBe(MSG.status);
    expect(await handleInbound(PRACHI, '1', now, m.store)).toBe(MSG.choiceNotAvailable(1));
    expect(await handleInbound(PRACHI, 'join twilio-trial', now, m.store)).toBeNull();
    expect(await handleInbound(PRACHI, 'what?', now, m.store)).toBe(MSG.help);
  });
});

describe('request parsing', () => {
  const event = {
    rawPath: '/twilio/inbound',
    headers: {},
    requestContext: { domainName: 'abc.execute-api.ap-south-1.amazonaws.com' },
  };
  it('rebuilds the public URL Twilio signed', () => {
    expect(publicUrl(event)).toBe(
      'https://abc.execute-api.ap-south-1.amazonaws.com/twilio/inbound',
    );
    expect(publicUrl({ ...event, rawQueryString: 'a=1' })).toMatch(/inbound\?a=1$/);
  });
  it('decodes plain and base64 form bodies', () => {
    const body = 'From=whatsapp%3A%2B919876543210&Body=START+1234';
    const want = { From: 'whatsapp:+919876543210', Body: 'START 1234' };
    expect(formParams({ ...event, body })).toEqual(want);
    expect(
      formParams({ ...event, body: Buffer.from(body).toString('base64'), isBase64Encoded: true }),
    ).toEqual(want);
    expect(formParams(event)).toEqual({});
  });
});

describe('Plan B choices (B7)', () => {
  async function traveller() {
    const m = memStore();
    m.issue('1234', 'u1', 'self', PRACHI);
    await handleInbound(PRACHI, 'START 1234', now, m.store);
    return m;
  }
  const sink = (result: Awaited<ReturnType<Chooser>>) => {
    const calls: Parameters<Chooser>[0][] = [];
    const fn: Chooser = async (cmd) => (calls.push(cmd), result);
    return { fn, calls };
  };

  it("passes the traveller's reply to Track A without a journey id", async () => {
    const m = await traveller();
    const s = sink({
      ok: true,
      journeyId: 'j1',
      chosen: { option: 2, trainNo: '12420', chosenAt: now.toISOString(), via: 'whatsapp' },
    });
    expect(await handleInbound(PRACHI, ' 2 ', now, m.store, s.fn)).toBe(MSG.chosen(2, '12420'));
    expect(s.calls).toEqual([{ userSub: 'u1', option: 2, via: 'whatsapp' }]);
  });

  it('maps each refusal to a clear reply', async () => {
    const m = await traveller();
    expect(
      await handleInbound(PRACHI, '1', now, m.store, sink({ ok: false, reason: 'no_plan_b' }).fn),
    ).toBe(MSG.noPlanB);
    expect(
      await handleInbound(
        PRACHI,
        '3',
        now,
        m.store,
        sink({ ok: false, reason: 'invalid_option' }).fn,
      ),
    ).toBe(MSG.invalidOption(3));
    expect(
      await handleInbound(
        PRACHI,
        '1',
        now,
        m.store,
        sink({ ok: false, reason: 'journey_not_found' }).fn,
      ),
    ).toBe(MSG.noJourney);
  });

  it('only lets the traveller choose', async () => {
    const m = memStore();
    m.issue('4321', 'u1', 'family', PAPA);
    await handleInbound(PAPA, 'START 4321', now, m.store);
    const s = sink({ ok: true });
    expect(await handleInbound(PAPA, '1', now, m.store, s.fn)).toBe(MSG.familyCannotChoose);
    expect(s.calls).toEqual([]);
  });

  it("logs the choice until Track A's A7 exists", async () => {
    const m = await traveller();
    expect(await handleInbound(PRACHI, '1', now, m.store)).toBe(MSG.choiceNotAvailable(1));
  });
});
