import { describe, expect, it } from 'vitest';
import type { TelegramChannel, TelegramInbound, TelegramLinkToken } from '@fogmode/notify';
import {
  MSG,
  handleUpdate,
  parseButton,
  parseCommand,
  type Chooser,
  type Link,
  type Store,
} from './commands.js';

const now = new Date('2026-12-31T10:00:00Z');
const later = '2027-01-01T10:00:00Z';

function mem(opts: { familyExists?: boolean } = {}) {
  const tokens = new Map<string, TelegramLinkToken>();
  const chats = new Map<string, Link[]>();
  const channels = new Map<string, TelegramChannel>();
  const k = (l: Link) => `${l.sub}:${l.who}`;
  const store: Store = {
    getLinkToken: async (t) => tokens.get(t),
    deleteLinkToken: async (t) => void tokens.delete(t),
    getChatLinks: async (c) => chats.get(c) ?? [],
    putChatLink: async (c, l) => void chats.set(c, [...(chats.get(c) ?? []), l]),
    getChannel: async (l) => channels.get(k(l)),
    setChannel: async (l, ch) => {
      if (l.who === 'family' && opts.familyExists === false) return false;
      channels.set(k(l), ch);
      return true;
    },
  };
  return { store, tokens, chats, channels };
}

const text = (t: string, chatId = '555'): TelegramInbound => ({
  kind: 'text',
  chatId,
  text: t,
  username: 'om',
});
const chooses: number[] = [];
const chooser: Chooser = async (cmd) => {
  chooses.push(cmd.option);
  expect(cmd.via).toBe('telegram');
  return cmd.option === 3
    ? { ok: false, reason: 'invalid_option' }
    : {
        ok: true,
        chosen: {
          option: cmd.option,
          trainNo: '12420',
          chosenAt: now.toISOString(),
          via: 'telegram',
        },
      };
};

describe('parse', () => {
  it('reads /start tokens, words and numbers', () => {
    expect(parseCommand('/start abc_DEF-1')).toEqual({ kind: 'start', token: 'abc_DEF-1' });
    expect(parseCommand('/start')).toEqual({ kind: 'start', token: undefined });
    expect(parseCommand('/stop@FogModeBot')).toEqual({ kind: 'stop' });
    expect(parseCommand(' on ')).toEqual({ kind: 'on' });
    expect(parseCommand('2')).toEqual({ kind: 'choice', n: 2 });
    expect(parseCommand('hello')).toEqual({ kind: 'other' });
    expect(parseButton('choose:1')).toEqual({ kind: 'choice', n: 1 });
    expect(parseButton('choose:9')).toEqual({ kind: 'other' });
  });
});

describe('handleUpdate (3.2)', () => {
  it('links a chat with a valid token, once', async () => {
    const m = mem();
    m.tokens.set('tok', { token: 'tok', sub: 'u1', who: 'self', expiresAt: later });
    expect(await handleUpdate(text('/start tok'), now, m.store, chooser)).toBe(MSG.linked('self'));
    expect(m.channels.get('u1:self')).toMatchObject({
      chatId: '555',
      optedIn: true,
      username: 'om',
    });
    expect(m.chats.get('555')).toEqual([{ sub: 'u1', who: 'self' }]);
    expect(await handleUpdate(text('/start tok'), now, m.store, chooser)).toBe(MSG.badToken);
  });

  it('rejects expired tokens and removed family contacts', async () => {
    const m = mem({ familyExists: false });
    m.tokens.set('old', {
      token: 'old',
      sub: 'u1',
      who: 'self',
      expiresAt: '2026-12-30T00:00:00Z',
    });
    m.tokens.set('fam', { token: 'fam', sub: 'u1', who: 'family', expiresAt: later });
    expect(await handleUpdate(text('/start old'), now, m.store, chooser)).toBe(MSG.badToken);
    expect(await handleUpdate(text('/start fam'), now, m.store, chooser)).toBe(MSG.gone);
    expect(await handleUpdate(text('/start'), now, m.store, chooser)).toBe(MSG.welcome);
  });

  it('pauses and resumes, and ignores stale links to another chat', async () => {
    const m = mem();
    m.tokens.set('tok', { token: 'tok', sub: 'u1', who: 'self', expiresAt: later });
    await handleUpdate(text('/start tok'), now, m.store, chooser);
    expect(await handleUpdate(text('STOP'), now, m.store, chooser)).toBe(MSG.stop);
    expect(m.channels.get('u1:self')!.optedIn).toBe(false);
    expect(await handleUpdate(text('/on'), now, m.store, chooser)).toBe(MSG.on);
    expect(m.channels.get('u1:self')!.optedIn).toBe(true);
    // The account re-linked to another chat: the old chat's mapping no longer counts.
    m.channels.set('u1:self', { chatId: '999', linkedAt: now.toISOString(), optedIn: true });
    expect(await handleUpdate(text('STOP'), now, m.store, chooser)).toBe(MSG.notLinked);
  });

  it('lets the traveller choose by reply or button; not the family contact', async () => {
    const m = mem();
    m.tokens.set('a', { token: 'a', sub: 'u1', who: 'self', expiresAt: later });
    m.tokens.set('b', { token: 'b', sub: 'u1', who: 'family', expiresAt: later });
    await handleUpdate(text('/start a'), now, m.store, chooser);
    await handleUpdate(text('/start b', '777'), now, m.store, chooser);
    expect(await handleUpdate(text('1'), now, m.store, chooser)).toBe(MSG.chosen(1, '12420'));
    expect(
      await handleUpdate(
        { kind: 'button', chatId: '555', callbackId: 'c', data: 'choose:2' },
        now,
        m.store,
        chooser,
      ),
    ).toBe(MSG.chosen(2, '12420'));
    expect(await handleUpdate(text('3'), now, m.store, chooser)).toBe(MSG.invalidOption(3));
    expect(await handleUpdate(text('1', '777'), now, m.store, chooser)).toBe(
      MSG.familyCannotChoose,
    );
    expect(chooses).toEqual([1, 2, 3]);
  });
});
