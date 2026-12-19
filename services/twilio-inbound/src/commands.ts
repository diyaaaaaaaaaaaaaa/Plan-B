import type { ChooseAlternativeCommand, ChooseAlternativeResult } from '@fogmode/core';
import type { OptinCode, WhatsAppChannel, Who } from '@fogmode/notify';

/** Hands a WhatsApp "1/2/3" reply to Track A (A7 decides the transport). */
export type Chooser = (cmd: ChooseAlternativeCommand) => Promise<ChooseAlternativeResult>;

/** Until Track A's A7 exists: record the choice in the logs and say it isn't switched on yet. */
export const stubChooser: Chooser = async (cmd) => {
  console.log(
    JSON.stringify({
      msg: 'choice_received',
      userSub: cmd.userSub,
      option: cmd.option,
      via: cmd.via,
    }),
  );
  return { ok: false, reason: 'not_available' };
};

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
  familyCannotChoose:
    'Fog Mode: only the traveller can choose a plan B option. You will be told which train they pick.',
  chosen: (n: number, trainNo: string) =>
    `Fog Mode: option ${n} saved, train ${trainNo}. Your family contact will be told. Book it on IRCTC if you have not.`,
  invalidOption: (n: number) =>
    `Fog Mode: there is no option ${n} right now. Reply with a number from the latest alert.`,
  noJourney: 'Fog Mode: no active journey found.',
  choiceNotAvailable: (n: number) =>
    `Fog Mode: got option ${n}. Choosing on WhatsApp is not switched on yet; open the journey page.`,
  help: 'Fog Mode commands: ON, STOP, STATUS.',
};

/** Handles one inbound message; returns the reply text, or null when nothing should be sent. */
export async function handleInbound(
  phone: string,
  body: string,
  now: Date,
  store: Store,
  choose: Chooser = stubChooser,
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
    case 'choice': {
      // Only the traveller chooses; the journey is resolved by Track A (contract: journeyId omitted).
      const self = links.find((l) => l.who === 'self');
      if (!self) return MSG.familyCannotChoose;
      const r = await choose({ userSub: self.sub, option: cmd.n, via: 'whatsapp' });
      if (r.ok && r.chosen) return MSG.chosen(cmd.n, r.chosen.trainNo);
      if (r.reason === 'no_plan_b') return MSG.noPlanB;
      if (r.reason === 'invalid_option') return MSG.invalidOption(cmd.n);
      if (r.reason === 'journey_not_found') return MSG.noJourney;
      return MSG.choiceNotAvailable(cmd.n);
    }
    default:
      return MSG.help;
  }
}

async function touchOthers(phone: string, done: Link, at: string, store: Store) {
  for (const l of await store.getLinks(phone))
    if (l.sub !== done.sub || l.who !== done.who)
      await store.patchChannel(l, { lastInboundAt: at });
}
