import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  parseRecordingTs,
  recordingWindow,
  ReplayProvider,
  type Recording,
  type RecordingStore,
} from './replay.js';

const fx = (p: string, n: string) =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/${p}/${n}.json`, import.meta.url), 'utf8'));

/** Memory store; recordings are built from real fixtures with a chosen timestamp. */
function store(
  items: { train: string; date: string; at: string; rec: Recording }[],
): RecordingStore {
  const key = (i: (typeof items)[number]) =>
    `recordings/${i.train}/${i.date}/${i.at.replace(/[-:]/g, '').replace(/\.\d+/, '')}.json`;
  return {
    list: async (t, d) =>
      items
        .filter((i) => i.train === t && i.date === d)
        .map((i) => ({ key: key(i), atMs: Date.parse(i.at) }))
        .sort((a, b) => a.atMs - b.atMs),
    get: async (k) => items.find((i) => key(i) === k)!.rec,
  };
}
const rec = (
  provider: 'railradar' | 'irctcdev',
  trainNo: string,
  name: string,
  at: string,
): Recording => ({
  provider,
  trainNo,
  startDate: '2026-12-19',
  fetchedAt: at,
  status: fx(provider, name).status,
  body: fx(provider, name).body,
});

const T0 = '2026-12-19T00:30:00Z';
const T1 = '2026-12-19T01:30:00Z';

describe('parseRecordingTs', () => {
  it('reads the recorder key format', () => {
    expect(parseRecordingTs('recordings/12420/2026-12-19/20261219T102512Z.json')).toBe(
      Date.parse('2026-12-19T10:25:12Z'),
    );
    expect(parseRecordingTs('recordings/x/y/garbage.json')).toBeNull();
  });
});

describe('ReplayProvider', () => {
  const s = store([
    { train: '12420', date: '2026-12-19', at: T0, rec: rec('irctcdev', '12420', 'live_12420', T0) },
    {
      train: '12006',
      date: '2026-12-19',
      at: T1,
      rec: rec('railradar', '12006', 'live_12006', T1),
    },
  ]);
  it('returns the latest recording at or before the virtual time, labelled replay with the recording time', async () => {
    const p = new ReplayProvider(s, '2026-12-19', () => Date.parse(T1));
    const live = await p.getLiveStatus('12420', '2026-12-19');
    expect(live.source).toBe('replay');
    expect(live.observedAt).toBe('2026-12-19T06:00:00.000+05:30');
    expect(live.trainNo).toBe('12420');
    expect(live.runStatus).toBe('not-started'); // what the real irctc.dev recording said
  });
  it('decodes a RailRadar recording through the real mapper', async () => {
    const p = new ReplayProvider(s, '2026-12-19', () => Date.parse(T1) + 1);
    const live = await p.getLiveStatus('12006', '2026-12-19');
    expect(live).toMatchObject({ source: 'replay', trainNo: '12006' });
    expect(live.stops.length).toBeGreaterThan(0);
  });
  it('has nothing before the first recording, and nothing for an unrecorded train', async () => {
    const early = new ReplayProvider(s, '2026-12-19', () => Date.parse(T0) - 1);
    await expect(early.getLiveStatus('12420', '')).rejects.toThrow(/no recording/);
    const none = new ReplayProvider(s, '2026-12-19', () => Date.parse(T1));
    await expect(none.getLiveStatus('99999', '')).rejects.toThrow(/no recording/);
  });
  it('follows the clock: an older recording is served until a newer one is due', async () => {
    let now = Date.parse(T0);
    const two = store([
      {
        train: '12420',
        date: '2026-12-19',
        at: T0,
        rec: rec('irctcdev', '12420', 'live_12420', T0),
      },
      {
        train: '12420',
        date: '2026-12-19',
        at: T1,
        rec: rec('irctcdev', '12420', 'live_12420', T1),
      },
    ]);
    const p = new ReplayProvider(two, '2026-12-19', () => now);
    expect((await p.getLiveStatus('12420', '')).observedAt).toBe('2026-12-19T06:00:00.000+05:30');
    now = Date.parse(T1);
    expect((await p.getLiveStatus('12420', '')).observedAt).toBe('2026-12-19T07:00:00.000+05:30');
  });
  it('does not pretend to support other data', async () => {
    const p = new ReplayProvider(s, '2026-12-19', () => 0);
    await expect(p.getSchedule()).rejects.toThrow(/does not support/);
  });
});

describe('recordingWindow', () => {
  const s2 = store([
    {
      train: '12006',
      date: '2026-12-19',
      at: T1,
      rec: rec('railradar', '12006', 'live_12006', T1),
    },
    {
      train: '15128',
      date: '2026-12-19',
      at: '2026-12-19T05:00:00Z',
      rec: rec('railradar', '15128', 'live_15128', T1),
    },
  ]);
  it('starts at the first recording of leg 1 and ends at the last of either leg', async () => {
    expect(await recordingWindow(s2, ['12006', '15128'], '2026-12-19')).toEqual({
      startMs: Date.parse(T1),
      endMs: Date.parse('2026-12-19T05:00:00Z'),
      counts: { '12006': 1, '15128': 1 },
    });
  });
  it('is null when the monitored train has no recordings', async () => {
    expect(await recordingWindow(s2, ['99999', '15128'], '2026-12-19')).toBeNull();
  });
});
