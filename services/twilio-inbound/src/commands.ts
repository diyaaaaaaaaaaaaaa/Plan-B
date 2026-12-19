import type { OptinCode, WhatsAppChannel, Who } from '@fogmode/notify';

export type Command =
  | { kind: 'start'; code: string }
  | { kind: 'on' | 'stop' | 'status' | 'join' | 'other' }
  | { kind: 'choice'; n: 1 | 2 | 3 };

export function parseCommand(body: string): Command {
  const t = body.trim().replace(/\s+/g, ' ').toUpperCase();
  const start = /^START (\d{4})$/.exec(t);
  if (start) return { kind: 'start', code: start[1]! };
  if (t === 'ON') return { kind: 'on' };
  if (t === 'STOP') return { kind: 'stop' };
  if (t === 'STATUS') return { kind: 'status' };
  if (t === '1' || t === '2' || t === '3') return { kind: 'choice', n: Number(t) as 1 | 2 | 3 };
  if (t.startsWith('JOIN ')) return { kind: 'join' };
  return { kind: 'other' };
}

export interface Link {
  sub: string;
  who: Who;
}

export interface Store {
  /** Every account this number is verified for (as traveller and/or family contact). */
  getLinks(phone: string): Promise<Link[]>;
  getOptinCode(code: string): Promise<OptinCode | undefined>;
  deleteOptinCode(code: string): Promise<void>;
  putPhoneLink(phone: string, link: Link): Promise<void>;
  getChannel(link: Link): Promise<WhatsAppChannel | undefined>;
  /** Merges into the stored channel; no-op if the traveller/family contact no longer exists. */
  patchChannel(link: Link, patch: Partial<WhatsAppChannel>): Promise<void>;
}

export const MSG = {
  verified: (who: Who) =>
    who === 'self'
      ? 'Fog Mode: WhatsApp connected. You will get journey alerts here. Reply STOP to turn them off.'
      : 'Fog Mode: WhatsApp connected. You will get journey alerts for your family member here. Reply STOP to turn them off.',
  badCode: 'That code is not valid or has expired. Get a new one on your Fog Mode profile page.',
  wrongNumber:
    'That code was issued for a different number. Send it from the number saved on the profile page.',
  unknown:
    'This number is not connected to Fog Mode yet. Open your profile page and tap "Connect WhatsApp".',
  notVerified: 'Send START with the code from your profile page first.',
  on: 'Alerts on for your journey.',
  stop: 'Fog Mode: WhatsApp alerts off. Reply ON to turn them back on.',
  status: 'Fog Mode: no active journey yet. Add one on the website.',
  noPlanB: 'Fog Mode: there is no plan B to choose from right now.',
  help: 'Fog Mode commands: ON, STOP, STATUS.',
};

/** Handles one inbound message; returns the reply text, or null when nothing should be sent. */
export async function handleInbound(
  phone: string,
  body: string,
  now: Date,
  store: Store,
): Promise<string | null> {
  const cmd = parseCommand(body);
  const at = now.toISOString();

  if (cmd.kind === 'start') {
    const c = await store.getOptinCode(cmd.code);
    if (!c || Date.parse(c.expiresAt) <= now.getTime()) return MSG.badCode;
    if (c.phone !== phone) return MSG.wrongNumber;
    const link = { sub: c.sub, who: c.who };
    await store.putPhoneLink(phone, link);
    await store.patchChannel(link, { verified: true, optedIn: true, lastInboundAt: at });
    await store.deleteOptinCode(cmd.code);
    await touchOthers(phone, link, at, store);
    return MSG.verified(c.who);
  }

  const links = await store.getLinks(phone);
  for (const l of links) await store.patchChannel(l, { lastInboundAt: at });
  // Twilio answers the join phrase itself (if it forwards it at all).
  if (cmd.kind === 'join') return null;
  if (links.length === 0) return MSG.unknown;

  switch (cmd.kind) {
    case 'on': {
      let any = false;
      for (const l of links) {
        if ((await store.getChannel(l))?.verified) {
          await store.patchChannel(l, { optedIn: true });
          any = true;
        }
      }
      return any ? MSG.on : MSG.notVerified;
    }
    case 'stop':
      for (const l of links) await store.patchChannel(l, { optedIn: false });
      return MSG.stop;
    case 'status':
      return MSG.status; // journeys arrive with F1.3/F1.4
    case 'choice':
      return MSG.noPlanB; // plan B replies arrive with F2.5
    default:
      return MSG.help;
  }
}

async function touchOthers(phone: string, done: Link, at: string, store: Store) {
  for (const l of await store.getLinks(phone))
    if (l.sub !== done.sub || l.who !== done.who)
      await store.patchChannel(l, { lastInboundAt: at });
}
