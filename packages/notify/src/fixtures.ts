import type { AlertEvent, PlanBOption } from '@fogmode/core';

/** Hand-made AlertEvents matching packages/core contracts, for tests until the poller feeds real ones. */
export function alertEvent(over: Partial<AlertEvent> = {}): AlertEvent {
  return {
    id: 'a1',
    kind: 'STATE_CHANGE',
    journeyId: 'j1',
    createdAt: '2026-12-20T04:51:00.000Z', // 10:21 IST
    mode: 'live',
    previousState: 'SAFE',
    state: 'AT_RISK',
    snapshot: {
      at: '2026-12-20T04:51:00.000Z',
      state: 'AT_RISK',
      rawState: 'AT_RISK',
      changed: true,
      bufferMin: 7,
      transferMin: 30,
      uncertaintyMin: { leg1: 8, leg2: 5, total: 13 },
      leg1: {
        trainNo: '12006',
        source: 'railradar',
        observedAt: '2026-12-20T04:50:00.000Z',
        scheduled: '2026-12-20T04:45:00.000Z',
        projected: '2026-12-20T05:28:00.000Z',
        delayMin: 43,
        lastReportedAt: '2026-12-20T04:39:00.000Z',
        lastReportedStation: 'Panipat',
      },
      leg2: {
        trainNo: '15128',
        source: 'irctcdev',
        observedAt: '2026-12-20T04:48:00.000Z',
        scheduled: '2026-12-20T06:05:00.000Z',
        projected: '2026-12-20T06:05:00.000Z',
        delayMin: 0,
      },
      reasons: [
        { code: 'HELD_PENDING_CONFIRMATION', text: 'Held for one more reading.' },
        { code: 'LEG1_LATE', text: '12006 is running 43 min late.' },
      ],
    },
    recipients: [
      {
        role: 'traveller',
        name: 'Prachi',
        userSub: 'u1',
        email: 'prachi@example.com',
        phone: '+919876543210',
        channels: { email: true, whatsapp: true },
      },
      {
        role: 'family',
        name: 'Papa',
        email: 'papa@example.com',
        phone: '+919811122333',
        channels: { email: false, whatsapp: false },
      },
    ],
    journeyUrl: 'http://localhost:5173/journeys/j1',
    ...over,
  };
}

export function planBOption(rank: number, over: Partial<PlanBOption> = {}): PlanBOption {
  const src = { source: 'irctcdev' as const, observedAt: '2026-12-20T04:50:00.000Z' };
  return {
    rank,
    trainNo: `1242${rank}`,
    trainName: `Express ${rank}`,
    boardAt: 'NDLS',
    alightAt: 'LKO',
    departure: {
      scheduled: '2026-12-20T07:30:00.000Z',
      projected: '2026-12-20T07:40:00.000Z',
      delayMin: 10,
      ...src,
    },
    arrival: { scheduled: '2026-12-20T14:00:00.000Z', projected: '2026-12-20T14:10:00.000Z' },
    durationMin: 390,
    seats: [{ class: '3A', status: 'AVAILABLE-0042', type: 'GN', ...src }],
    fares: [
      { class: '3A', totalFare: 1205, tatkal: false, ...src },
      { class: '3A', totalFare: 1580, tatkal: true, ...src },
    ],
    platform: { number: '9', tentative: true, ...src },
    stops: [],
    bookUrl: 'https://www.irctc.co.in/',
    score: { total: 0.8, arrival: 0.9, seats: 0.8, fare: 0.6, transfer: 1 },
    why: [],
    warnings: [],
    ...over,
  };
}
