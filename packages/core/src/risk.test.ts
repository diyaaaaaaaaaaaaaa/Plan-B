import { describe, expect, it } from 'vitest';
import { istInstant, scheduleInstant } from './dates.js';
import {
  applyHysteresis,
  assessRisk,
  delaySlopePerHour,
  legUncertainty,
  type HysteresisState,
  type Leg1Input,
  type Leg2Input,
  type RiskInput,
} from './risk.js';

const MIN = 60_000;
const NOW = Date.parse('2026-12-19T09:00:00+05:30');
const ARR = Date.parse('2026-12-19T10:15:00+05:30'); // leg 1 scheduled at interchange
const DEP = Date.parse('2026-12-19T11:05:00+05:30'); // leg 2 scheduled from interchange (50 min gap)

const read = (delay: number, minAgo = 0) => ({ at: NOW - minAgo * MIN, delayMinutes: delay });

function input(
  o: { l1?: Partial<Leg1Input>; l2?: Partial<Leg2Input>; now?: number } = {},
): RiskInput {
  const now = o.now ?? NOW;
  return {
    now,
    transferMin: 30,
    leg1: {
      trainNo: '12006',
      scheduledArrival: ARR,
      readings: [read(0)],
      lastReportedAt: now,
      cancelled: false,
      shortTerminated: false,
      ...o.l1,
    },
    leg2: {
      trainNo: '15128',
      scheduledDeparture: DEP,
      delayMinutes: 0,
      startsAtInterchange: false,
      hasDepartedSource: true,
      expectedDepartureDelay: null,
      lastReportedAt: now,
      cancelled: false,
      shortTerminated: false,
      ...o.l2,
    },
  };
}
const delayed = (d1: number, d2 = 0) =>
  input({ l1: { readings: [read(d1)] }, l2: { delayMinutes: d2 } });

describe('buffer and state thresholds (fresh data, uncertainty 5+5)', () => {
  it('on time: buffer 20, exactly at the AT_RISK margin is still SAFE', () => {
    const a = assessRisk(input());
    expect(a.bufferMin).toBeCloseTo(20);
    expect(a.uncertaintyMin.total).toBe(10);
    expect(a.state).toBe('SAFE');
  });
  it('buffer - uncertainty just under 10 is AT_RISK', () => {
    expect(assessRisk(delayed(5)).rawState).toBe('AT_RISK');
  });
  it('buffer + uncertainty exactly 0 is not LIKELY_MISSED; below 0 is', () => {
    expect(assessRisk(delayed(40)).bufferMin).toBeCloseTo(-20);
    expect(assessRisk(delayed(30)).bufferMin + 10).toBeCloseTo(0);
    expect(assessRisk(delayed(30)).rawState).toBe('AT_RISK');
    expect(assessRisk(delayed(31)).rawState).toBe('LIKELY_MISSED');
  });
  it('leg 1 an hour late and leg 2 on time: LIKELY_MISSED with reasons', () => {
    const a = assessRisk(delayed(60));
    expect(a.rawState).toBe('LIKELY_MISSED');
    expect(a.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(['MISSED_EVEN_IF_OPTIMISTIC', 'LEG1_LATE']),
    );
  });
});

describe('required: both trains late but still connecting', () => {
  it('uses leg 2 projected departure, not its timetable', () => {
    const a = assessRisk(delayed(30, 45));
    expect(a.leg2ProjectedDeparture - DEP).toBe(45 * MIN);
    expect(a.bufferMin).toBeCloseTo(35);
    expect(a.state).toBe('SAFE');
    expect(a.reasons.map((r) => r.code)).toContain('LEG2_LATE');
    // The same leg 1 delay judged against the timetable alone would have raised an alarm.
    expect(assessRisk(delayed(30, 0)).rawState).toBe('AT_RISK');
  });
});

describe('required: stale data widens uncertainty', () => {
  const stale = (d1: number, d2: number, minAgo: number) =>
    input({
      l1: { readings: [read(d1)], lastReportedAt: NOW - minAgo * MIN },
      l2: { delayMinutes: d2, lastReportedAt: NOW - minAgo * MIN },
    });

  it('SAFE with fresh data becomes AT_RISK when both reports are an hour old', () => {
    expect(assessRisk(delayed(0, 20)).rawState).toBe('SAFE');
    const a = assessRisk(stale(0, 20, 60));
    expect(a.uncertaintyMin).toEqual({ leg1: 35, leg2: 35, total: 70 });
    expect(a.rawState).toBe('AT_RISK');
    expect(a.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(['LEG1_STALE', 'LEG2_STALE']),
    );
  });
  it('LIKELY_MISSED needs a negative buffer even after adding the full uncertainty, so stale data makes it harder to call a miss', () => {
    expect(assessRisk(delayed(40)).rawState).toBe('LIKELY_MISSED'); // buffer -20, +10 < 0
    expect(assessRisk(stale(40, 0, 60)).rawState).toBe('AT_RISK'); // -20 + 70 >= 0
  });
  it('uncertainty is capped at 45 per leg and unknown staleness counts as the cap', () => {
    expect(legUncertainty(0)).toBe(5);
    expect(legUncertainty(40)).toBe(25);
    expect(legUncertainty(200)).toBe(45);
    expect(legUncertainty(null)).toBe(45);
    const a = assessRisk(input({ l1: { lastReportedAt: null }, l2: { lastReportedAt: null } }));
    expect(a.uncertaintyMin.total).toBe(90);
  });
});

describe('required: overnight date rollover', () => {
  it('scheduleInstant puts a day-2 timetable time on the next calendar date (IST)', () => {
    expect(scheduleInstant('2026-12-19', '06:40', 2)).toBe(Date.parse('2026-12-20T06:40:00+05:30'));
    expect(scheduleInstant('2026-12-31', '00:30', 2)).toBe(Date.parse('2027-01-01T00:30:00+05:30'));
    expect(istInstant('2026-12-19', '22:00')).toBe(Date.parse('2026-12-19T22:00:00+05:30'));
  });
  it('arrival 23:50 and onward departure 00:30 the next day is a 40-minute gap, not negative', () => {
    const now = scheduleInstant('2026-12-19', '23:00', 1);
    const a = assessRisk(
      input({
        now,
        l1: {
          scheduledArrival: scheduleInstant('2026-12-19', '23:50', 1),
          readings: [{ at: now, delayMinutes: 0 }],
          lastReportedAt: now,
        },
        l2: { scheduledDeparture: scheduleInstant('2026-12-19', '00:30', 2), lastReportedAt: now },
      }),
    );
    expect(a.bufferMin).toBeCloseTo(10);
    expect(a.rawState).toBe('AT_RISK');
    // Forgetting the day rollover would put leg 2 before leg 1 and wrongly say LIKELY_MISSED.
    const naive = assessRisk(
      input({
        now,
        l1: {
          scheduledArrival: scheduleInstant('2026-12-19', '23:50', 1),
          readings: [{ at: now, delayMinutes: 0 }],
          lastReportedAt: now,
        },
        l2: { scheduledDeparture: scheduleInstant('2026-12-19', '00:30', 1), lastReportedAt: now },
      }),
    );
    expect(naive.rawState).toBe('LIKELY_MISSED');
  });
  it('overnight leg 1 (12230 to LKO 06:40 on day 2) with leg 2 at 08:10 stays SAFE at 20 min late', () => {
    const now = istInstant('2026-12-20', '05:30');
    const a = assessRisk(
      input({
        now,
        l1: {
          scheduledArrival: scheduleInstant('2026-12-19', '06:40', 2),
          readings: [{ at: now, delayMinutes: 20 }],
          lastReportedAt: now,
        },
        l2: { scheduledDeparture: scheduleInstant('2026-12-19', '08:10', 2), lastReportedAt: now },
      }),
    );
    expect(a.bufferMin).toBeCloseTo(40);
    expect(a.state).toBe('SAFE');
  });
});

describe('required: cancellation and short termination', () => {
  it('leg 2 cancelled escalates to CANCELLED at once, with no confirmation needed', () => {
    const prev: HysteresisState = { state: 'SAFE' };
    const a = assessRisk(input({ l2: { cancelled: true } }), prev);
    expect(a.state).toBe('CANCELLED');
    expect(a.changed).toBe(true);
    expect(a.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(['LEG2_CANCELLED', 'ESCALATED_IMMEDIATELY']),
    );
  });
  it('leg 1 cancelled, or short-terminated before the interchange, is CANCELLED', () => {
    expect(assessRisk(input({ l1: { cancelled: true } })).rawState).toBe('CANCELLED');
    expect(assessRisk(input({ l1: { shortTerminated: true } })).rawState).toBe('CANCELLED');
    expect(assessRisk(input({ l2: { shortTerminated: true } })).rawState).toBe('CANCELLED');
  });
});

describe('required: flapping readings do not alert', () => {
  it('SAFE/AT_RISK alternating never changes the acted-on state', () => {
    let prev: HysteresisState | undefined;
    const states: string[] = [];
    let changes = 0;
    for (const d of [0, 5, 0, 5, 0, 5, 0]) {
      const a = assessRisk(delayed(d), prev);
      prev = a.hysteresis;
      states.push(a.state);
      if (a.changed) changes++;
    }
    expect(new Set(states)).toEqual(new Set(['SAFE']));
    expect(changes).toBe(0);
  });
  it('one-level escalation needs two consecutive readings', () => {
    let a = assessRisk(delayed(0));
    a = assessRisk(delayed(5), a.hysteresis);
    expect(a.state).toBe('SAFE');
    expect(a.reasons.map((r) => r.code)).toContain('HELD_PENDING_CONFIRMATION');
    a = assessRisk(delayed(5), a.hysteresis);
    expect(a.state).toBe('AT_RISK');
    expect(a.changed).toBe(true);
  });
  it('SAFE straight to LIKELY_MISSED is immediate', () => {
    const a = assessRisk(delayed(60), { state: 'SAFE' });
    expect(a.state).toBe('LIKELY_MISSED');
    expect(a.changed).toBe(true);
  });
  it('a jump to LIKELY_MISSED caused by the trend term alone needs two readings', () => {
    const rising = input({ l1: { readings: [read(0, 60), read(12, 30), read(25, 0)] } });
    const first = assessRisk(rising, { state: 'SAFE' });
    expect(first.rawState).toBe('LIKELY_MISSED');
    expect(first.state).toBe('SAFE'); // measured delay alone (25 min) is only AT_RISK
    expect(first.reasons.map((r) => r.code)).toContain('HELD_PENDING_CONFIRMATION');
    expect(first.reasons.map((r) => r.code)).not.toContain('ESCALATED_IMMEDIATELY');
    const second = assessRisk(rising, first.hysteresis);
    expect(second.state).toBe('LIKELY_MISSED');
  });
  it('LIKELY_MISSED does not relax to AT_RISK while the buffer is still negative', () => {
    const lm: HysteresisState = { state: 'LIKELY_MISSED' };
    // delay 30: buffer -10, uncertainty 10 -> raw AT_RISK, but the buffer is negative
    let a = assessRisk(delayed(30), lm);
    expect(a.bufferMin).toBeCloseTo(-10);
    expect(a.rawState).toBe('AT_RISK');
    for (let i = 0; i < 4; i++) {
      expect(a.state).toBe('LIKELY_MISSED');
      expect(a.hysteresis.pending).toBeUndefined();
      expect(a.reasons.map((r) => r.code)).toContain('HELD_WHILE_BUFFER_NEGATIVE');
      a = assessRisk(delayed(30), a.hysteresis);
    }
  });
  it('relaxes only after 2 consecutive readings with a positive buffer', () => {
    let a = assessRisk(delayed(30), { state: 'LIKELY_MISSED' });
    a = assessRisk(delayed(15), a.hysteresis); // buffer +5: first confirmation
    expect(a.state).toBe('LIKELY_MISSED');
    a = assessRisk(delayed(30), a.hysteresis); // negative again: the count restarts
    a = assessRisk(delayed(15), a.hysteresis);
    expect(a.state).toBe('LIKELY_MISSED');
    a = assessRisk(delayed(15), a.hysteresis);
    expect(a.state).toBe('AT_RISK');
    expect(a.changed).toBe(true);
  });
  it('freezes the state once leg 2 is due to have left', () => {
    const late = (d: number) => input({ now: DEP + 5 * MIN, l1: { readings: [read(d)] } });
    const a = assessRisk(late(100), { state: 'SAFE' });
    expect(a.state).toBe('SAFE');
    expect(a.changed).toBe(false);
    expect(a.reasons.map((r) => r.code)).toContain('STATE_FROZEN');
    expect(assessRisk(late(0), { state: 'LIKELY_MISSED' }).state).toBe('LIKELY_MISSED');
    expect(assessRisk(late(0)).state).toBe('SAFE'); // the first reading is still assessed normally
  });
  it('de-escalation needs two consecutive readings of the same new state', () => {
    const lm: HysteresisState = { state: 'LIKELY_MISSED' };
    let a = assessRisk(delayed(0), lm); // raw SAFE
    expect(a.state).toBe('LIKELY_MISSED');
    a = assessRisk(delayed(5), a.hysteresis); // raw AT_RISK: different, count restarts
    expect(a.state).toBe('LIKELY_MISSED');
    a = assessRisk(delayed(5), a.hysteresis);
    expect(a.state).toBe('AT_RISK');
  });
  it('applyHysteresis without history adopts the first reading', () => {
    expect(applyHysteresis(undefined, 'AT_RISK').state).toBe('AT_RISK');
  });
});

describe('required: recovering trend', () => {
  it('a shrinking delay is projected to keep shrinking, floored at -15 min', () => {
    const recovering = input({ l1: { readings: [read(70, 60), read(55, 30), read(40, 0)] } });
    const a = assessRisk(recovering);
    expect(a.inputs.leg1.slopeMinPerHour).toBeCloseTo(-30);
    expect(a.inputs.leg1.trendTermMin).toBe(-15);
    expect(a.leg1ProjectedArrival).toBe(ARR + 25 * MIN);
    expect(a.rawState).toBe('AT_RISK');
    expect(a.reasons.map((r) => r.code)).toContain('LEG1_TREND_RECOVERING');
    // Judged on the current delay alone it would have been called a miss.
    expect(assessRisk(delayed(40)).rawState).toBe('LIKELY_MISSED');
  });
  it('de-escalates only after the recovery is seen twice', () => {
    let a = assessRisk(delayed(5), { state: 'AT_RISK' }); // raw AT_RISK, no change
    expect(a.state).toBe('AT_RISK');
    a = assessRisk(delayed(0), a.hysteresis);
    expect(a.state).toBe('AT_RISK');
    a = assessRisk(delayed(0), a.hysteresis);
    expect(a.state).toBe('SAFE');
  });
});

describe('trend term', () => {
  it('worsening trend adds slope x hours remaining, capped at +30 and at the current delay', () => {
    const grow = input({ l1: { readings: [read(20, 60), read(40, 30), read(60, 0)] } });
    const a = assessRisk(grow);
    expect(a.inputs.leg1.slopeMinPerHour).toBeCloseTo(40);
    expect(a.inputs.leg1.hoursRemaining).toBeCloseTo(2.25);
    expect(a.inputs.leg1.trendTermMin).toBe(30);
    const mild = assessRisk(input({ l1: { readings: [read(10, 60), read(20, 30), read(30, 0)] } }));
    expect(mild.inputs.leg1.trendTermMin).toBe(30); // slope 40/h x 1.75 h = 70, capped
    const small = assessRisk(input({ l1: { readings: [read(0, 60), read(5, 30), read(10, 0)] } }));
    expect(small.inputs.leg1.trendTermMin).toBe(10); // capped at the 10 min the train is already late
    const early = assessRisk(
      input({ l1: { readings: [read(-10, 60), read(-15, 30), read(-20, 0)] } }),
    );
    expect(early.inputs.leg1.trendTermMin).toBeGreaterThanOrEqual(-15); // recovery floor unchanged
  });
  it('needs 3 readings spanning at least 30 minutes, otherwise no trend (replay 2026-12-20: +15 became +60)', () => {
    expect(delaySlopePerHour([read(0, 20), read(15, 0)]).slope).toBe(0); // two points
    expect(delaySlopePerHour([read(0, 20), read(5, 10), read(15, 0)]).slope).toBe(0); // 20 min span
    expect(delaySlopePerHour([read(0, 30), read(5, 15), read(15, 0)]).slope).toBeCloseTo(30); // exactly 30 min
    const a = assessRisk(input({ l1: { readings: [read(0, 20), read(15, 0)] } }));
    expect(a.inputs.leg1.trendTermMin).toBe(0);
  });
  it('uses only the last 3 readings and is 0 with fewer than 3', () => {
    expect(
      delaySlopePerHour([read(0, 120), read(100, 90), read(10, 60), read(20, 30), read(30, 0)])
        .slope,
    ).toBeCloseTo(20);
    expect(delaySlopePerHour([read(10)]).slope).toBe(0);
    expect(delaySlopePerHour([]).slope).toBe(0);
  });
  it('no trend once the train is due now or already past the interchange', () => {
    const a = assessRisk(
      input({
        now: ARR + 60 * MIN,
        l1: {
          readings: [read(10, 60), read(20, 30), read(30, 0)].map((r) => ({
            ...r,
            at: r.at + 135 * MIN,
          })),
        },
      }),
    );
    expect(a.inputs.leg1.hoursRemaining).toBe(0);
    expect(a.inputs.leg1.trendTermMin).toBe(0);
  });
});

describe('leg 2 not yet departed', () => {
  const start = (expected: number | null) =>
    input({
      l2: {
        startsAtInterchange: true,
        hasDepartedSource: false,
        delayMinutes: 99,
        expectedDepartureDelay: expected,
      },
    });
  it("uses the provider's expected-departure delay", () => {
    expect(assessRisk(start(25)).inputs.leg2.delayMin).toBe(25);
  });
  it('falls back to 0 when the provider gives none', () => {
    expect(assessRisk(start(null)).inputs.leg2.delayMin).toBe(0);
  });
});

describe('missing data is flagged, never silent', () => {
  it('no readings for leg 1 assumes on time and says so', () => {
    const a = assessRisk(input({ l1: { readings: [], lastReportedAt: null } }));
    expect(a.reasons.map((r) => r.code)).toEqual(
      expect.arrayContaining(['LEG1_NO_LIVE_DATA', 'LEG1_STALE']),
    );
    expect(a.uncertaintyMin.leg1).toBe(45);
  });
  it('is deterministic: same input, same output', () => {
    const i = delayed(12, 7);
    expect(assessRisk(i, { state: 'SAFE' })).toEqual(assessRisk(i, { state: 'SAFE' }));
  });
});
