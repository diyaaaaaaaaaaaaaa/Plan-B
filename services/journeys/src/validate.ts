import {
  DEFAULT_MIN_TRANSFER_MIN,
  REPLAY_SPEEDS,
  normalizePhone,
  type CreateJourneyRequest,
  type FamilyContactInput,
  type LegSpec,
  type ReplaySpeed,
} from '@fogmode/core';

export interface ValidCreate {
  leg1: LegSpec;
  leg2: LegSpec;
  familyContact?: FamilyContactInput;
  minTransferMin: number;
  mode: 'live' | 'replay';
  replay?: { recordedDate: string; speed: ReplaySpeed };
}

export type Validated = { ok: true; value: ValidCreate } | { ok: false; message: string };

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const fail = (message: string): Validated => ({ ok: false, message });

export function isRealDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function leg(x: unknown, name: string): LegSpec | string {
  if (!isObj(x)) return `${name} is required`;
  const trainNo = String(x.trainNo ?? '').trim();
  const from = String(x.from ?? '')
    .trim()
    .toUpperCase();
  const to = String(x.to ?? '')
    .trim()
    .toUpperCase();
  if (!/^\d{5}$/.test(trainNo)) return `${name}.trainNo must be a 5-digit train number`;
  if (!/^[A-Z]{2,5}$/.test(from)) return `${name}.from must be a station code like NDLS`;
  if (!/^[A-Z]{2,5}$/.test(to)) return `${name}.to must be a station code like NDLS`;
  if (from === to) return `${name}.from and ${name}.to must differ`;
  if (!isRealDate(x.startDate)) return `${name}.startDate must be a date like 2026-12-19`;
  return { trainNo, from, to, startDate: x.startDate };
}

function contact(x: unknown): FamilyContactInput | string {
  if (!isObj(x)) return 'familyContact must be an object';
  const name = String(x.name ?? '').trim();
  if (name.length < 1 || name.length > 60)
    return 'familyContact.name is required (up to 60 characters)';
  const out: FamilyContactInput = { name };
  if (x.phone !== undefined && x.phone !== '') {
    const p = normalizePhone(String(x.phone));
    if (!p) return 'familyContact.phone is not a valid mobile number';
    out.phone = p;
  }
  if (x.email !== undefined && x.email !== '') {
    const e = String(x.email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 120)
      return 'familyContact.email is not a valid email';
    out.email = e;
  }
  if (!out.phone && !out.email) return 'familyContact needs a phone number or an email';
  return out;
}

export function validateCreate(body: unknown): Validated {
  if (!isObj(body)) return fail('Body must be a JSON object');
  const leg1 = leg(body.leg1, 'leg1');
  if (typeof leg1 === 'string') return fail(leg1);
  const leg2 = leg(body.leg2, 'leg2');
  if (typeof leg2 === 'string') return fail(leg2);
  if (leg1.to !== leg2.from)
    return fail(`leg1 must end where leg2 starts (${leg1.to} vs ${leg2.from})`);
  if (leg1.trainNo === leg2.trainNo) return fail('leg1 and leg2 must be different trains');

  let minTransferMin = DEFAULT_MIN_TRANSFER_MIN;
  if (body.minTransferMin !== undefined) {
    const n = body.minTransferMin;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 5 || n > 180)
      return fail('minTransferMin must be a whole number from 5 to 180');
    minTransferMin = n;
  }

  let familyContact: FamilyContactInput | undefined;
  if (body.familyContact !== undefined && body.familyContact !== null) {
    const c = contact(body.familyContact);
    if (typeof c === 'string') return fail(c);
    familyContact = c;
  }

  const mode = body.mode ?? 'live';
  if (mode !== 'live' && mode !== 'replay') return fail("mode must be 'live' or 'replay'");
  let replay: ValidCreate['replay'];
  if (mode === 'replay') {
    if (!isObj(body.replay) || !isRealDate(body.replay.recordedDate))
      return fail('replay.recordedDate (YYYY-MM-DD) is required for replay journeys');
    const speed = body.replay.speed ?? 1;
    if (!REPLAY_SPEEDS.includes(speed as ReplaySpeed))
      return fail('replay.speed must be 1, 10 or 60');
    replay = { recordedDate: body.replay.recordedDate, speed: speed as ReplaySpeed };
  } else if (body.replay !== undefined) {
    return fail("replay is only allowed when mode is 'replay'");
  }

  return {
    ok: true,
    value: { leg1, leg2, familyContact, minTransferMin, mode, replay } satisfies ValidCreate,
  };
}

export type { CreateJourneyRequest };
