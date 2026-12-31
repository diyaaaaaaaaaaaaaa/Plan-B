import type { ChooseAlternativeCommand, ChooseAlternativeResult } from '@fogmode/core';
import type { TelegramChannel, TelegramInbound, TelegramLinkToken, Who } from '@fogmode/notify';

/** 3.2: what the Fog Mode bot does with a message or a tapped button. */
export type Chooser = (cmd: ChooseAlternativeCommand) => Promise<ChooseAlternativeResult>;

export interface Link {
  sub: string;
  who: Who;
}

export interface Store {
  getLinkToken(token: string): Promise<TelegramLinkToken | undefined>;
  deleteLinkToken(token: string): Promise<void>;
  /** Accounts this chat was linked for (may include stale ones; checked against the profile). */
  getChatLinks(chatId: string): Promise<Link[]>;
  putChatLink(chatId: string, link: Link): Promise<void>;
  getChannel(link: Link): Promise<TelegramChannel | undefined>;
  /** Writes the channel; false if the traveller or family contact no longer exists. */
  setChannel(link: Link, ch: TelegramChannel): Promise<boolean>;
}

export type Command =
  | { kind: 'start'; token?: string }
  | { kind: 'on' | 'stop' | 'help' | 'other' }
  | { kind: 'choice'; n: 1 | 2 | 3 };

export function parseCommand(text: string): Command {
  const t = text.trim().replace(/\s+/g, ' ');
  const start = /^\/start(?:@\w+)?(?: ([A-Za-z0-9_-]{1,64}))?$/.exec(t);
  if (start) return { kind: 'start', token: start[1] };
  const w = t.replace(/^\//, '').replace(/@\w+$/, '').toUpperCase();
  if (w === 'ON') return { kind: 'on' };
  if (w === 'STOP') return { kind: 'stop' };
  if (w === 'HELP') return { kind: 'help' };
  if (w === '1' || w === '2' || w === '3') return { kind: 'choice', n: Number(w) as 1 | 2 | 3 };
  return { kind: 'other' };
}

/** "choose:2" from a tapped button. */
export function parseButton(data: string): Command {
  const m = /^choose:([123])$/.exec(data);
  return m ? { kind: 'choice', n: Number(m[1]) as 1 | 2 | 3 } : { kind: 'other' };
}

export const MSG = {
  linked: (who: Who) =>
    who === 'self'
      ? 'Fog Mode: Telegram connected. Journey alerts and Plan B options will arrive here. Send STOP to pause them.'
      : 'Fog Mode: Telegram connected. You will get journey alerts for your family member here. Send STOP to pause them.',
  badToken:
    'This link is not valid or has expired. Get a new one in Fog Mode → Account → Telegram.',
  gone: 'The Fog Mode account or family contact for this link no longer exists.',
  welcome:
    'Hi! I am the Fog Mode bot. To get alerts here, open Fog Mode → Account → Telegram and tap "Connect Telegram".',
  notLinked: 'This chat is not connected to Fog Mode yet. Open Fog Mode → Account → Telegram.',
  on: 'Fog Mode: Telegram alerts on.',
  stop: 'Fog Mode: Telegram alerts paused. Send ON to turn them back on.',
  help: 'Fog Mode commands: ON, STOP. Reply 1, 2 or 3 (or tap a button) to choose a Plan B option.',
  familyCannotChoose:
    'Fog Mode: only the traveller can choose a Plan B option. You will be told which train they pick.',
  chosen: (n: number, trainNo: string) =>
    `Fog Mode: option ${n} saved, train ${trainNo}. Your family contact will be told. Book it on IRCTC if you have not.`,
  noPlanB: 'Fog Mode: there is no Plan B to choose from right now.',
  invalidOption: (n: number) =>
    `Fog Mode: there is no option ${n} right now. Use a number from the latest alert.`,
  noJourney: 'Fog Mode: no active journey found.',
  notAvailable: 'Fog Mode: could not save that choice right now. Open the journey page instead.',
};

/** Links still valid for this chat: the profile must still point at the same chat. */
async function liveLinks(chatId: string, store: Store) {
  const out: { link: Link; ch: TelegramChannel }[] = [];
  for (const link of await store.getChatLinks(chatId)) {
    const ch = await store.getChannel(link);
    if (ch?.chatId === chatId) out.push({ link, ch });
  }
  return out;
}

/** Handles one update; returns the reply text (null = say nothing). */
export async function handleUpdate(
  u: TelegramInbound,
  now: Date,
  store: Store,
  choose: Chooser,
): Promise<string | null> {
  const cmd = u.kind === 'text' ? parseCommand(u.text) : parseButton(u.data);

  if (cmd.kind === 'start') {
    if (!cmd.token) return MSG.welcome;
    const t = await store.getLinkToken(cmd.token);
    if (!t || Date.parse(t.expiresAt) <= now.getTime()) return MSG.badToken;
    const link = { sub: t.sub, who: t.who };
    const ch: TelegramChannel = {
      chatId: u.chatId,
      linkedAt: now.toISOString(),
      optedIn: true,
      ...(u.username ? { username: u.username } : {}),
    };
    if (!(await store.setChannel(link, ch))) return MSG.gone;
    await store.putChatLink(u.chatId, link);
    await store.deleteLinkToken(cmd.token);
    return MSG.linked(t.who);
  }

  const links = await liveLinks(u.chatId, store);
  if (links.length === 0) return cmd.kind === 'help' ? MSG.help : MSG.notLinked;

  switch (cmd.kind) {
    case 'on':
    case 'stop':
      for (const { link, ch } of links)
        await store.setChannel(link, { ...ch, optedIn: cmd.kind === 'on' });
      return cmd.kind === 'on' ? MSG.on : MSG.stop;
    case 'choice': {
      const self = links.find((l) => l.link.who === 'self');
      if (!self) return MSG.familyCannotChoose;
      const r = await choose({ userSub: self.link.sub, option: cmd.n, via: 'telegram' });
      if (r.ok && r.chosen) return MSG.chosen(cmd.n, r.chosen.trainNo);
      if (r.reason === 'no_plan_b') return MSG.noPlanB;
      if (r.reason === 'invalid_option') return MSG.invalidOption(cmd.n);
      if (r.reason === 'journey_not_found') return MSG.noJourney;
      return MSG.notAvailable;
    }
    default:
      return MSG.help;
  }
}
