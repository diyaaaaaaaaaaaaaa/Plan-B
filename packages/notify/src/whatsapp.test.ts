import { describe, expect, it } from 'vitest';
import twilio from 'twilio';
import { isValidTwilioSignature } from './twilio.js';
import { phoneFromAddress, waLink, windowStatus } from './whatsapp.js';

describe('windowStatus', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  it('is closed without any inbound message', () => {
    expect(windowStatus(undefined, now)).toEqual({ open: false });
    expect(windowStatus({}, now)).toEqual({ open: false });
  });
  it('is open for 24 h after the last inbound message', () => {
    expect(windowStatus({ lastInboundAt: '2026-12-19T10:00:01Z' }, now)).toEqual({
      open: true,
      closesAt: '2026-12-20T10:00:01.000Z',
    });
  });
  it('closes exactly at 24 h', () => {
    expect(windowStatus({ lastInboundAt: '2026-12-19T10:00:00Z' }, now).open).toBe(false);
  });
});

describe('waLink', () => {
  it('strips the + and encodes the text', () => {
    expect(waLink('+17372508034', 'join twilio-trial')).toBe(
      'https://wa.me/17372508034?text=join%20twilio-trial',
    );
  });
});

describe('phoneFromAddress', () => {
  it('extracts E.164 from a WhatsApp address', () => {
    expect(phoneFromAddress('whatsapp:+919876543210')).toBe('+919876543210');
  });
  it('rejects non-phone senders', () => {
    expect(phoneFromAddress('whatsapp:US.ABC123XYZ')).toBeNull();
    expect(phoneFromAddress('+919876543210')).toBeNull();
    expect(phoneFromAddress(undefined)).toBeNull();
  });
});

describe('isValidTwilioSignature', () => {
  const token = 'test-auth-token';
  const url = 'https://abc.execute-api.ap-south-1.amazonaws.com/twilio/inbound';
  const params = {
    Body: 'START 1234',
    From: 'whatsapp:+919876543210',
    To: 'whatsapp:+17372508034',
  };
  const sig = twilio.getExpectedTwilioSignature(token, url, params);

  it('accepts a correctly signed request', () => {
    expect(isValidTwilioSignature(token, sig, url, params)).toBe(true);
  });
  it('rejects a tampered body, wrong URL, or missing signature', () => {
    expect(isValidTwilioSignature(token, sig, url, { ...params, Body: 'STOP' })).toBe(false);
    expect(isValidTwilioSignature(token, sig, `${url}/`, params)).toBe(false);
    expect(isValidTwilioSignature(token, undefined, url, params)).toBe(false);
  });
});

describe('keys', () => {
  it('uses the shared contract keys for profile, traveller phone and pending code', async () => {
    const { keys } = await import('./whatsapp.js');
    expect(keys.profile('u1')).toEqual({ PK: 'USER#u1', SK: 'PROFILE' });
    expect(keys.optin('1234')).toEqual({ PK: 'WAOPTIN#1234', SK: 'PENDING' });
    expect(keys.phone('+919876543210', 'u1', 'self')).toEqual({
      PK: 'PHONE#+919876543210',
      SK: 'USER',
    });
    expect(keys.phone('+919811122333', 'u1', 'family')).toEqual({
      PK: 'PHONE#+919811122333',
      SK: 'FAMILY#u1',
    });
  });
});
