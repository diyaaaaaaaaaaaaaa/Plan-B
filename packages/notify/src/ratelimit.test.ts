import { describe, expect, it } from 'vitest';
import { reserveSlot, type SlotStore } from './ratelimit.js';

function mem(initial = 0, conflicts = 0): SlotStore & { last: number } {
  const s = {
    last: initial,
    async getLast() {
      return s.last;
    },
    async setLast(next: number, expected: number) {
      if (conflicts > 0) {
        conflicts--;
        s.last += 3000; // another Lambda got in first
        return false;
      }
      if (s.last !== expected) return false;
      s.last = next;
      return true;
    },
  };
  return s;
}

describe('reserveSlot', () => {
  it('sends at once when the last send was long ago', async () => {
    expect(await reserveSlot(mem(0), 10_000)).toBe(0);
  });
  it('waits for the 3 s gap after the last send', async () => {
    const s = mem(9_000);
    expect(await reserveSlot(s, 10_000)).toBe(2_000);
    expect(s.last).toBe(12_000);
  });
  it('queues behind a concurrent reservation', async () => {
    const s = mem(10_000, 1);
    expect(await reserveSlot(s, 10_000)).toBe(6_000);
  });
});
