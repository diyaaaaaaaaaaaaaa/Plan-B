import { describe, expect, it } from 'vitest';
import { applyReplay, clockOf, dueSteps, initialReplayState, virtualNowMs } from './replay.js';

const MIN = 60_000;
const V0 = Date.parse('2026-12-20T06:00:00+05:30');
const V1 = Date.parse('2026-12-20T16:00:00+05:30');
const R = Date.parse('2026-12-25T10:00:00Z');
const fresh = () => initialReplayState(10, V0, V1);

describe('replay clock', () => {
  it('is frozen at the start until started', () => {
    expect(virtualNowMs(fresh(), R + 99 * MIN)).toBe(V0);
    expect(clockOf(fresh(), R, '2026-12-20')).toMatchObject({
      running: false,
      finished: false,
      speed: 10,
    });
  });
  it('runs at the chosen speed and never past the end', () => {
    const s = applyReplay(fresh(), R, { action: 'start' });
    expect(virtualNowMs(s, R + 6 * MIN)).toBe(V0 + 60 * MIN);
    expect(virtualNowMs(s, R + 24 * 60 * MIN)).toBe(V1);
    const c = clockOf(s, R + 24 * 60 * MIN, '2026-12-20');
    expect(c).toMatchObject({
      finished: true,
      running: false,
      virtualNow: '2026-12-20T16:00:00.000+05:30',
    });
  });
  it('pause freezes, start resumes from where it stopped', () => {
    let s = applyReplay(fresh(), R, { action: 'start' });
    s = applyReplay(s, R + 3 * MIN, { action: 'pause' });
    expect(virtualNowMs(s, R + 999 * MIN)).toBe(V0 + 30 * MIN);
    s = applyReplay(s, R + 1000 * MIN, { action: 'start' });
    expect(virtualNowMs(s, R + 1003 * MIN)).toBe(V0 + 60 * MIN);
  });
  it('a speed change while running keeps the current virtual time', () => {
    let s = applyReplay(fresh(), R, { action: 'start' });
    s = applyReplay(s, R + 3 * MIN, { speed: 60 });
    expect(s.speed).toBe(60);
    expect(virtualNowMs(s, R + 3 * MIN)).toBe(V0 + 30 * MIN);
    expect(virtualNowMs(s, R + 4 * MIN)).toBe(V0 + 90 * MIN);
  });
  it('a speed change while paused stays paused', () => {
    const s = applyReplay(fresh(), R, { speed: 1 });
    expect(s.startedRealMs).toBeNull();
    expect(s.speed).toBe(1);
  });
  it('reset goes back to the start and stops; starting a finished replay restarts it', () => {
    let s = applyReplay(fresh(), R, { action: 'start' });
    s = applyReplay(s, R + 10 * MIN, { action: 'reset' });
    expect(virtualNowMs(s, R + 20 * MIN)).toBe(V0);
    expect(s.startedRealMs).toBeNull();
    let f = applyReplay(fresh(), R, { action: 'start' });
    f = applyReplay(f, R + 24 * 60 * MIN, { action: 'start' });
    expect(virtualNowMs(f, R + 24 * 60 * MIN)).toBe(V0);
  });
});

describe('dueSteps', () => {
  const s = fresh();
  it('starts with the very first instant, then continues on the 10-minute grid', () => {
    expect(dueSteps(s, null, V0)).toEqual([V0]);
    expect(dueSteps(s, null, V0 + 25 * MIN)).toEqual([V0, V0 + 10 * MIN, V0 + 20 * MIN]);
    expect(dueSteps(s, V0 + 20 * MIN, V0 + 45 * MIN)).toEqual([V0 + 30 * MIN, V0 + 40 * MIN]);
  });
  it('is empty when nothing new is due, and tolerates an off-grid processed time', () => {
    expect(dueSteps(s, V0 + 20 * MIN, V0 + 29 * MIN)).toEqual([]);
    expect(dueSteps(s, V0 + 25 * MIN, V0 + 31 * MIN)).toEqual([V0 + 30 * MIN]);
  });
  it('caps the catch-up per tick', () => {
    expect(dueSteps(s, null, V1)).toHaveLength(40);
  });
});
