export type Provider = 'railradar' | 'irctcdev';

export interface Target {
  trainNo: string;
  provider: Provider;
  /** Origin departure, IST HH:mm. The "start date" of a run is the IST date of this departure. */
  originDep: string;
  /** Start recording this many minutes before origin departure. */
  preMin: number;
  /** Stop recording this many minutes after origin departure. */
  postMin: number;
  everyMin: number;
}

// Windows: 12006 06:00-11:00, 15128 11:20-21:30 (IST); alternatives from 30 min before origin departure
// until ~1 h after scheduled arrival at LKO. Origin departures/arrivals come from fixtures (2026-12-19).
export const TARGETS: Target[] = [
  {
    trainNo: '12006',
    provider: 'railradar',
    originDep: '06:15',
    preMin: 15,
    postMin: 285,
    everyMin: 15,
  },
  {
    trainNo: '15128',
    provider: 'railradar',
    originDep: '11:35',
    preMin: 15,
    postMin: 595,
    everyMin: 20,
  },
  {
    trainNo: '12420',
    provider: 'irctcdev',
    originDep: '12:55',
    preMin: 30,
    postMin: 575,
    everyMin: 30,
  },
  {
    trainNo: '12392',
    provider: 'irctcdev',
    originDep: '13:10',
    preMin: 30,
    postMin: 550,
    everyMin: 30,
  },
  {
    trainNo: '12230',
    provider: 'irctcdev',
    originDep: '22:00',
    preMin: 30,
    postMin: 580,
    everyMin: 30,
  },
  {
    trainNo: '12430',
    provider: 'irctcdev',
    originDep: '23:25',
    preMin: 30,
    postMin: 540,
    everyMin: 30,
  },
];

export const RR_DAILY_CAP = 60;
/** Stop RailRadar calls when the monthly remainder (from response headers) falls below this. */
export const RR_MONTH_RESERVE = 150;
export const TICK_MIN = 5;
