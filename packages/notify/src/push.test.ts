import type { NotifyRecord } from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import { alertEvent } from './fixtures.js';
import {
  notifyPush,
  PushGoneError,
  pushPayload,
  type PushDeps,
  type PushSubscriptionRecord,
} from './push.js';

const sub = (id: string): PushSubscriptionRecord => ({
  id,
  endpoint: `https://push.example/${id}`,
  keys: { p256dh: 'p', auth: 'a' },
});

function deps(
  o: { subs?: PushSubscriptionRecord[]; pushAlerts?: boolean; fail?: Record<string, Error> } = {},
) {
  const records = new Map<string, NotifyRecord>();
  const sent: { id: string; payload: string }[] = [];
  const removed: string[] = [];
  let subs = [...(o.subs ?? [sub('s1')])];
  const d: PushDeps = {
    getProfile: async () => (o.pushAlerts === undefined ? {} : { pushAlerts: o.pushAlerts }),
    listSubscriptions: async () => subs,
    removeSubscription: async (_u, id) => {
      removed.push(id);
      subs = subs.filter((s) => s.id !== id);
    },
    hasRecord: async (k) => records.has(`${k.PK}|${k.SK}`),
    putRecord: async (k, r) => void records.set(`${k.PK}|${k.SK}`, r),
    send: async (s, payload) => {
      const err = o.fail?.[s.id];
      if (err) throw err;
      sent.push({ id: s.id, payload });
    },
  };
  return { d, records, sent, removed };
}

describe('web push (1.5)', () => {
  it('payload: short title and body, opens the journey, one tag per journey', () => {
    const e = alertEvent();
    const p = pushPayload(e);
    expect(p.title).toMatch(/at risk/i);
    expect(p.body.length).toBeLessThanOrEqual(220);
    expect(p.body).not.toContain(e.journeyUrl);
    expect(p.url).toBe(e.journeyUrl);
    expect(p.tag).toBe('journey-j1');
    expect(pushPayload(alertEvent({ mode: 'replay' })).title).toMatch(/^Replay: /);
  });

  it('sends to every subscribed browser and records once; a redelivery sends nothing', async () => {
    const t = deps({ subs: [sub('s1'), sub('s2')] });
    expect(await notifyPush(alertEvent(), t.d)).toMatchObject({ status: 'sent', channel: 'push' });
    expect(t.sent.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(JSON.parse(t.sent[0]!.payload)).toHaveProperty('title');
    expect(await notifyPush(alertEvent(), t.d)).toBeNull();
    expect(t.sent).toHaveLength(2);
  });

  it('expired subscriptions are deleted; the rest still get it', async () => {
    const t = deps({ subs: [sub('old'), sub('new')], fail: { old: new PushGoneError(410) } });
    expect(await notifyPush(alertEvent(), t.d)).toMatchObject({ status: 'sent' });
    expect(t.removed).toEqual(['old']);
  });

  it('skips when push is turned off or nothing is subscribed; fails on real errors', async () => {
    expect(await notifyPush(alertEvent(), deps({ pushAlerts: false }).d)).toMatchObject({
      status: 'skipped',
      skipReason: 'channel_disabled',
    });
    expect(await notifyPush(alertEvent(), deps({ subs: [] }).d)).toMatchObject({
      skipReason: 'no_subscription',
    });
    expect(
      await notifyPush(alertEvent(), deps({ fail: { s1: new Error('500 from push service') } }).d),
    ).toMatchObject({ status: 'failed' });
  });

  it('family contacts never get push (they have no account)', async () => {
    const e = alertEvent();
    const noTraveller = { ...e, recipients: e.recipients.filter((r) => r.role !== 'traveller') };
    expect(await notifyPush(noTraveller, deps().d)).toBeNull();
  });
});
