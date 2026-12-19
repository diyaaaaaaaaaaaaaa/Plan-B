import { describe, expect, it } from 'vitest';
import { alertEvent, planBOption } from '../fixtures.js';
import { renderAlert, sourceLine } from './alert.js';

describe('renderAlert', () => {
  it('states the state, key times, buffer and why, with no invented numbers', () => {
    const r = renderAlert(alertEvent(), { role: 'traveller' });
    expect(r.subject).toBe('Fog Mode · Connection at risk (12006 → 15128)');
    expect(r.text).toContain(
      '12006 projected at the interchange 10:58 (scheduled 10:15; 43 min late now).',
    );
    expect(r.text).toContain('15128 projected to depart 11:35 (scheduled 11:35; on time now).');
    expect(r.text).toContain('Buffer 7 min after 30 min transfer, uncertainty ±13 min.');
    // skips the hysteresis bookkeeping reason
    expect(r.text).toContain('Why: 12006 is running 43 min late.');
    expect(r.text).not.toContain('Held for one more reading');
    expect(r.text).toContain('http://localhost:5173/journeys/j1');
    expect(r.text).toContain('not official Indian Railways data');
  });

  it('carries the source and age of every live value', () => {
    const r = renderAlert(alertEvent(), { role: 'traveller' });
    expect(r.text).toContain('12006 RailRadar as of 10:20, last reported at Panipat 12 min ago');
    expect(r.text).toContain('15128 irctc.dev as of 10:18');
  });

  it('measures data age against the virtual clock in replay and labels REPLAY everywhere', () => {
    const e = alertEvent({
      mode: 'replay',
      replay: { recordedDate: '2026-12-18', virtualNow: '2026-12-20T05:09:00.000Z', speed: 60 },
    });
    const r = renderAlert(e, { role: 'traveller' });
    expect(r.subject.startsWith('REPLAY · ')).toBe(true);
    expect(r.text).toContain('REPLAY of 18 Dec at 60x, virtual time 10:39.');
    expect(r.text).toContain('last reported at Panipat 30 min ago');
    expect(r.short.startsWith('REPLAY · ')).toBe(true);
    expect(r.vars['1'].startsWith('REPLAY · ')).toBe(true);
  });

  it('names the traveller for the family contact', () => {
    const r = renderAlert(alertEvent({ state: 'LIKELY_MISSED' }), {
      role: 'family',
      travellerName: 'Prachi',
    });
    expect(r.subject).toBe('Fog Mode · Prachi: Connection likely missed (12006 → 15128)');
  });

  it('adds the Plan B table to email and a short list to text', () => {
    const e = alertEvent({
      state: 'LIKELY_MISSED',
      planB: {
        generatedAt: '2026-12-20T04:51:00.000Z',
        trigger: { state: 'LIKELY_MISSED', at: '2026-12-20T04:51:00.000Z' },
        options: [planBOption(1), planBOption(2)],
      },
    });
    const r = renderAlert(e, { role: 'traveller' });
    expect(r.text).toContain(
      '1. 12421 Express 1: departs 13:10, arrives 19:40, 3A AVAILABLE-0042, from ₹1205, platform 9 (tentative).',
    );
    expect(r.html).toContain('<h3>Plan B</h3>');
    expect(r.html).toContain('3A ₹1580 (Tatkal)');
    expect(r.html).toContain('9 (tentative)');
  });

  it('escapes HTML and includes the opt-out link', () => {
    const e = alertEvent({ journeyUrl: 'http://x/j?a=1&b=<2>' });
    const r = renderAlert(e, { role: 'traveller', optOutUrl: 'https://api/email/optout?t=abc' });
    expect(r.html).toContain('http://x/j?a=1&amp;b=&lt;2&gt;');
    expect(r.html).toContain('href="https://api/email/optout?t=abc"');
    expect(r.text).toContain('Stop these emails: https://api/email/optout?t=abc');
  });

  it('keeps WhatsApp text short and template variables filled', () => {
    const r = renderAlert(alertEvent(), { role: 'traveller' });
    expect(r.short).not.toContain('not official');
    expect(r.short.length).toBeLessThan(700);
    expect(r.vars['2']).toContain('Buffer 7 min');
  });

  it('renders the chosen alternative for the family contact', () => {
    const e = alertEvent({
      kind: 'ALTERNATIVE_CHOSEN',
      chosen: {
        option: 1,
        trainNo: '12421',
        chosenAt: '2026-12-20T04:55:00.000Z',
        via: 'whatsapp',
      },
      planB: {
        generatedAt: '2026-12-20T04:51:00.000Z',
        trigger: { state: 'LIKELY_MISSED', at: '2026-12-20T04:51:00.000Z' },
        options: [planBOption(1)],
      },
    });
    const r = renderAlert(e, { role: 'family', travellerName: 'Prachi' });
    expect(r.subject).toBe('Fog Mode · Prachi: new plan (12006 → 15128)');
    expect(r.text).toContain(
      'Prachi chose option 1: 12421 Express 1, departs 13:10, arrives 19:40 (projected).',
    );
    expect(r.html).not.toContain('<h3>Plan B</h3>');
  });

  it('renders the WhatsApp window reminder with ON and join links', () => {
    const r = renderAlert(alertEvent({ kind: 'WINDOW_REMINDER' }), {
      role: 'traveller',
      sender: '+17372508034',
      joinPhrase: 'join twilio-trial',
    });
    expect(r.text).toContain('https://wa.me/17372508034?text=ON');
    expect(r.text).toContain('https://wa.me/17372508034?text=join%20twilio-trial');
  });
});

describe('trend and cancelled legs', () => {
  it('splits the projection into the current delay and the trend', () => {
    const e = alertEvent();
    e.snapshot.leg1.delayMin = 36;
    e.snapshot.leg1.projected = '2026-12-20T05:56:00.000Z'; // 10:15 + 36 + 35 = 11:26
    expect(renderAlert(e, { role: 'traveller' }).text).toContain(
      '12006 projected at the interchange 11:26 (scheduled 10:15; 36 min late now, +35 min if the delay keeps growing).',
    );
  });

  it('says a leg is cancelled instead of giving it times or a gap', () => {
    const e = alertEvent({ state: 'CANCELLED' });
    e.snapshot.reasons = [{ code: 'LEG2_CANCELLED', text: '15128 is cancelled.' }];
    const r = renderAlert(e, { role: 'traveller' });
    expect(r.subject).toBe('Fog Mode · Train cancelled (12006 → 15128)');
    expect(r.text).toContain('15128 is cancelled.');
    expect(r.text).not.toContain('15128 projected to depart');
    expect(r.text).not.toContain('Buffer');
  });
});

describe('sourceLine', () => {
  it('omits the last report when the provider gives none', () => {
    expect(sourceLine(alertEvent().snapshot.leg2, '2026-12-20T05:00:00.000Z')).toBe(
      'irctc.dev as of 10:18',
    );
  });
});
