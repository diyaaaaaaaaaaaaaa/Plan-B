import { describe, expect, it } from 'vitest';
import { WindowLimiter } from './limiter.js';

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), at: () => t };
}

describe('WindowLimiter', () => {
  it('lets the first max calls through at once, then spaces the rest by the window', async () => {
    const c = clock();
    const l = new WindowLimiter(3, 60_000, 10 * 60_000, c.now, c.sleep);
    for (let i = 0; i < 3; i++) expect(await l.acquire()).toBe(true);
    expect(c.at()).toBe(0);
    expect(await l.acquire()).toBe(true);
    expect(c.at()).toBe(60_000); // waited for the oldest to leave the window
  });
  it('refuses a call that would have to wait past the deadline, without waiting', async () => {
    const c = clock();
    const l = new WindowLimiter(1, 60_000, 30_000, c.now, c.sleep);
    expect(await l.acquire()).toBe(true);
    expect(await l.acquire()).toBe(false);
    expect(c.at()).toBe(0);
  });
});
