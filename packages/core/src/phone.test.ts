import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone.js';

describe('normalizePhone', () => {
  it('adds +91 to a 10-digit Indian mobile, ignoring spacing', () => {
    expect(normalizePhone('98765 43210')).toBe('+919876543210');
    expect(normalizePhone('(987) 654-3210')).toBe('+919876543210');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
  });
  it('keeps explicit country codes', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('+919876543210');
    expect(normalizePhone('0091 9876543210')).toBe('+919876543210');
    expect(normalizePhone('+14155238886')).toBe('+14155238886');
  });
  it('rejects invalid numbers', () => {
    for (const bad of [
      '',
      'abc',
      '12345',
      '5876543210',
      '+91 12345 67890',
      '+0123456789',
      '+1234567890123456',
    ]) {
      expect(normalizePhone(bad)).toBeNull();
    }
  });
});
