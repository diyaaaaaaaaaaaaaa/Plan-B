// Normalised train-data types and the provider interface. Pure: no I/O here.

export type SourceName = 'irctcdev' | 'railradar' | 'replay';

/** Every object that comes from a provider carries where it came from and how fresh it is. */
export interface Sourced {
  source: SourceName;
  /** Provider timestamp if it gave one, otherwise the fetch time (ISO 8601). */
  observedAt: string;
}

export type RunStatus = 'not-started' | 'running' | 'completed' | 'cancelled' | 'unknown';

export interface LiveStop {
  /** Absent for irctc.dev, which reports station names only. */
  code?: string;
  name: string;
  sequence?: number;
  scheduledArrival?: string; // ISO with offset
  scheduledDeparture?: string;
  actualArrival?: string;
  actualDeparture?: string;
  /** Minutes late at this stop, if reported. */
  delayMinutes: number | null;
  platform?: string;
  status?: string;
}

export interface LiveStatus extends Sourced {
  trainNo: string;
  /** Date the run left its SOURCE station (YYYY-MM-DD). */
  startDate: string;
  runStatus: RunStatus;
  /** Current delay in minutes, null when unknown. */
  delayMinutes: number | null;
  lastReportedStation?: { code?: string; name: string };
  /** When the train last reported (ISO), if the provider says. */
  lastReportedAt?: string;
  stops: LiveStop[];
  exceptions: { type: string; message: string }[];
  /**
   * Set when this is an older shared reading served because a fresh call was refused by our own quota or rate guard.
   * Absent on a normal answer.
   */
  servedStale?: { reason: 'quota' | 'rate'; fetchedAt: string };
}

export interface StationBoardEntry extends Sourced {
  trainNo: string;
  trainName: string;
  /** HH:mm IST */
  scheduledArrival?: string;
  scheduledDeparture?: string;
  delayMinutes: number | null;
  platform?: string;
  /** Platforms are always expected/tentative. */
  platformTentative: true;
  status?: string;
}

export interface TrainSummary extends Sourced {
  trainNo: string;
  name: string;
  from: string;
  to: string;
  /** HH:mm IST at `from` / `to` */
  departure: string;
  arrival: string;
  durationMin: number;
  /** Lowercase three-letter days: mon..sun */
  runningDays: string[];
}

export interface ScheduleStop {
  code: string;
  name: string;
  sequence: number;
  arrival?: string; // HH:mm
  /** 1-based day of the run on which the train arrives (1 = day it left its source). */
  arrivalDay?: number;
  departure?: string;
  departureDay?: number;
  isHalt: boolean;
  platform?: string;
  distanceKm: number;
}

export interface Schedule extends Sourced {
  trainNo: string;
  name: string;
  runningDays: string[];
  stops: ScheduleStop[];
}

export interface Availability extends Sourced {
  trainNo: string;
  from: string;
  to: string;
  class: string;
  quota: string;
  entries: { date: string; status: string; type: string }[];
}

export interface VacantBerths extends Sourced {
  trainNo: string;
  date: string;
  from: string;
  to: string;
  phase: string;
  total: number;
  byClass: Record<string, number>;
}

export interface Fare extends Sourced {
  trainNo: string;
  from: string;
  to: string;
  class: string;
  className: string;
  quota: string;
  tatkal: boolean;
  totalFare: number;
}

export interface CancellationInfo extends Sourced {
  trainNo: string;
  trainName: string;
  startDate: string;
  /** Lowercased provider type, e.g. cancelled, partially_cancelled, diverted, rescheduled. */
  type: string;
  message?: string;
  /** Partial cancellations (irctc.dev): the first and last station codes that are NOT served. */
  cancelledFrom?: string;
  cancelledTo?: string;
}

export interface CoachPosition extends Sourced {
  trainNo: string;
  stationCode: string;
  platform: string;
  formation: string;
  coaches: { position: number; code: string; className: string; category: string }[];
}

export interface GeoJsonFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: { type: 'LineString'; coordinates: [number, number][] };
}

export interface CallOptions {
  /** Critical calls may use the last 10% of a provider's budget. */
  critical?: boolean;
}

export interface TrainDataProvider {
  readonly name: string;
  getLiveStatus(trainNo: string, startDate: string, opts?: CallOptions): Promise<LiveStatus>;
  getStationBoard(
    stationCode: string,
    window: { hours: 2 | 4 | 8 },
    opts?: CallOptions,
  ): Promise<StationBoardEntry[]>;
  searchBetween(
    from: string,
    to: string,
    date: string,
    opts?: CallOptions,
  ): Promise<TrainSummary[]>;
  getSchedule(trainNo: string, opts?: CallOptions): Promise<Schedule>;
  getAvailability(
    trainNo: string,
    from: string,
    to: string,
    date: string,
    classes: string[],
    opts?: CallOptions,
  ): Promise<Availability[]>;
  getVacantBerths(
    trainNo: string,
    date: string,
    from: string,
    to: string,
    opts?: CallOptions,
  ): Promise<VacantBerths | null>;
  getFare(
    trainNo: string,
    from: string,
    to: string,
    classes: string[],
    opts?: CallOptions,
  ): Promise<Fare[]>;
  getCancellations(date: string, opts?: CallOptions): Promise<CancellationInfo[]>;
  getCoachPosition(
    trainNo: string,
    stationCode: string,
    opts?: CallOptions,
  ): Promise<CoachPosition | null>;
  getRouteGeometry(trainNo: string, opts?: CallOptions): Promise<GeoJsonFeature | null>;
}
