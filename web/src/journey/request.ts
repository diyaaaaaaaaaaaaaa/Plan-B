import { normalizePhone, type CreateJourneyRequest, type ReplaySpeed } from '@fogmode/core';

export interface FormValues {
  leg1Train: string;
  leg1From: string;
  leg1To: string;
  leg1Date: string;
  leg2Train: string;
  leg2From: string;
  leg2To: string;
  leg2Date: string;
  famName: string;
  famPhone: string;
  famEmail: string;
  minTransfer: string;
  replay: boolean;
  recordedDate: string;
  speed: ReplaySpeed;
}

export type Built = { ok: true; req: CreateJourneyRequest } | { ok: false; error: string };

const TRAIN = /^\d{5}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function buildRequest(v: FormValues): Built {
  const trains = [v.leg1Train.trim(), v.leg2Train.trim()];
  if (!trains.every((t) => TRAIN.test(t)))
    return { ok: false, error: 'Train numbers have 5 digits, like 12006.' };
  const code = (s: string) => s.trim().toUpperCase();
  const [f1, t1, f2, t2] = [code(v.leg1From), code(v.leg1To), code(v.leg2From), code(v.leg2To)];
  if (![f1, t1, f2, t2].every((c) => /^[A-Z]{2,5}$/.test(c)))
    return { ok: false, error: 'Station codes are 2 to 5 letters, like NDLS.' };
  if (t1 !== f2)
    return {
      ok: false,
      error: 'Leg 1 must end at the station where leg 2 starts (the interchange).',
    };
  const d1 = v.replay ? v.recordedDate : v.leg1Date;
  const d2 = v.replay ? v.recordedDate : v.leg2Date;
  if (!DATE.test(d1) || !DATE.test(d2)) return { ok: false, error: 'Pick the dates.' };

  const req: CreateJourneyRequest = {
    leg1: { trainNo: trains[0]!, from: f1, to: t1, startDate: v.leg1Date || d1 },
    leg2: { trainNo: trains[1]!, from: f2, to: t2, startDate: v.leg2Date || d2 },
    mode: v.replay ? 'replay' : 'live',
  };
  if (v.replay) req.replay = { recordedDate: v.recordedDate, speed: v.speed };

  const name = v.famName.trim();
  const phoneRaw = v.famPhone.trim();
  const email = v.famEmail.trim();
  if (name || phoneRaw || email) {
    if (!name) return { ok: false, error: 'Add your family contact’s name.' };
    if (!phoneRaw && !email)
      return { ok: false, error: 'Add a mobile number or an email for your family contact.' };
    const phone = phoneRaw ? normalizePhone(phoneRaw, '+91') : undefined;
    if (phoneRaw && !phone)
      return { ok: false, error: 'That mobile number does not look right. Use 10 digits or +91…' };
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      return { ok: false, error: 'That email does not look right.' };
    req.familyContact = { name, ...(phone && { phone }), ...(email && { email }) };
  }
  if (v.minTransfer.trim()) {
    const n = Number(v.minTransfer);
    if (!Number.isInteger(n) || n < 5 || n > 180)
      return { ok: false, error: 'Minimum transfer time is 5 to 180 minutes.' };
    req.minTransferMin = n;
  }
  return { ok: true, req };
}

export const DEMO: FormValues = {
  leg1Train: '12006',
  leg1From: 'CDG',
  leg1To: 'NDLS',
  leg1Date: '',
  leg2Train: '15128',
  leg2From: 'NDLS',
  leg2To: 'LKO',
  leg2Date: '',
  famName: '',
  famPhone: '',
  famEmail: '',
  minTransfer: '',
  replay: false,
  recordedDate: '',
  speed: 10,
};
