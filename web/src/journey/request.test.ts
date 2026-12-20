import { describe, expect, it } from 'vitest';
import { buildRequest, DEMO, type FormValues } from './request';

const base: FormValues = { ...DEMO, leg1Date: '2026-12-20', leg2Date: '2026-12-20' };
const ok = (v: FormValues) => {
  const b = buildRequest(v);
  if (!b.ok) throw new Error(b.error);
  return b.req;
};

describe('buildRequest', () => {
  it('builds the demo journey', () => {
    expect(ok(base)).toEqual({
      leg1: { trainNo: '12006', from: 'CDG', to: 'NDLS', startDate: '2026-12-20' },
      leg2: { trainNo: '15128', from: 'NDLS', to: 'LKO', startDate: '2026-12-20' },
      mode: 'live',
    });
  });
  it('normalises codes and the family contact phone (+91)', () => {
    const r = ok({
      ...base,
      leg1From: ' cdg ',
      famName: 'Papa',
      famPhone: '98765 43210',
      famEmail: 'dad@example.com',
      minTransfer: '45',
    });
    expect(r.leg1.from).toBe('CDG');
    expect(r.familyContact).toEqual({
      name: 'Papa',
      phone: '+919876543210',
      email: 'dad@example.com',
    });
    expect(r.minTransferMin).toBe(45);
  });
  it('replay mode sends the recorded date and speed', () => {
    const r = ok({
      ...base,
      replay: true,
      recordedDate: '2026-12-20',
      speed: 60,
      leg1Date: '',
      leg2Date: '',
    });
    expect(r.mode).toBe('replay');
    expect(r.replay).toEqual({ recordedDate: '2026-12-20', speed: 60 });
    expect(r.leg1.startDate).toBe('2026-12-20');
  });
  it.each([
    [{ leg1Train: '1200' }, /5 digits/],
    [{ leg2To: 'L' }, /2 to 5 letters/],
    [{ leg2From: 'LKO' }, /interchange/],
    [{ leg1Date: '' }, /dates/],
    [{ famName: 'Papa' }, /mobile number or an email/],
    [{ famPhone: '12345' }, /name/],
    [{ famName: 'Papa', famPhone: '123' }, /mobile number/],
    [{ famName: 'Papa', famEmail: 'nope' }, /email/],
    [{ minTransfer: '2' }, /5 to 180/],
  ] as [Partial<FormValues>, RegExp][])('rejects %j', (patch, msg) => {
    const b = buildRequest({ ...base, ...patch });
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.error).toMatch(msg);
  });
});

describe('minimum transfer time', () => {
  it('is sent as typed in More options (150 stays 150) and omitted when left blank', () => {
    expect(ok({ ...base, minTransfer: '150' }).minTransferMin).toBe(150);
    expect(
      ok({ ...base, minTransfer: ' 150 ', replay: true, recordedDate: '2026-12-20' })
        .minTransferMin,
    ).toBe(150);
    expect(ok(base).minTransferMin).toBeUndefined();
  });
});
