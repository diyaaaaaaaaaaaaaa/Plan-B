import { istIso, parseIrctcTimestamp } from '@fogmode/core';
import type {
  Availability,
  CallOptions,
  CancellationInfo,
  CoachPosition,
  Fare,
  GeoJsonFeature,
  LiveStatus,
  Schedule,
  StationBoardEntry,
  TrainDataProvider,
  TrainSummary,
  VacantBerths,
} from '@fogmode/core';
import { NotSupportedError } from './errors.js';
import { getJson, type HttpOptions } from './http.js';
import type {
  IrctcAvailabilityResponse,
  IrctcBoardResponse,
  IrctcCancelledResponse,
  IrctcChartVacantResponse,
  IrctcFareResponse,
  IrctcLiveResponse,
  IrctcScheduleResponse,
  IrctcSearchResponse,
} from './irctcdev/types.js';

const BASE = 'https://api.irctc.dev';
const iso = (ms: number) => new Date(ms).toISOString();
/** YYYY-MM-DD -> DD-MM-YYYY (availability wants this) */
const ddmmyyyy = (d: string) => d.split('-').reverse().join('-');
const lc = (days: string[]) => days.map((d) => d.toLowerCase());

export interface IrctcDevOptions extends HttpOptions {
  apiKey: string | (() => Promise<string>);
  baseUrl?: string;
}

export class IrctcDevProvider implements TrainDataProvider {
  readonly name = 'irctcdev';
  constructor(private o: IrctcDevOptions) {}

  private async get<T>(path: string, opts?: CallOptions): Promise<{ body: T; fetchedAt: number }> {
    const key = typeof this.o.apiKey === 'string' ? this.o.apiKey : await this.o.apiKey();
    const r = await getJson(
      'irctcdev',
      (this.o.baseUrl ?? BASE) + path,
      { 'x-api-key': key },
      this.o,
      opts?.critical,
    );
    return { body: r.body as T, fetchedAt: (this.o.now ?? Date.now)() };
  }

  async getLiveStatus(trainNo: string, startDate: string, opts?: CallOptions): Promise<LiveStatus> {
    const { body, fetchedAt } = await this.get<IrctcLiveResponse>(
      `/api/v1/live/${trainNo}?date=${startDate}`,
      opts,
    );
    const d = body.data;
    return {
      source: 'irctcdev',
      // `lastUpdated` has no timezone and was stale in probing, so observedAt is the fetch time.
      observedAt: iso(fetchedAt),
      trainNo,
      startDate,
      // Derived: 'yet to start' is the only status string seen; a reported delay implies it is running.
      runStatus: /yet to start/i.test(d.locationStatus)
        ? 'not-started'
        : d.currentDelayMin !== null
          ? 'running'
          : 'unknown',
      delayMinutes: d.currentDelayMin,
      lastReportedStation: { name: d.currentLocation },
      lastReportedAt: (() => {
        const t = parseIrctcTimestamp(d.lastUpdated);
        return t === null ? undefined : istIso(t);
      })(),
      stops: d.stops.map((s) => ({
        name: s.stationName,
        delayMinutes: s.delayMin,
        status: s.status,
      })),
      exceptions: [],
    };
  }

  async getStationBoard(
    stationCode: string,
    window: { hours: 2 | 4 | 8 },
    opts?: CallOptions,
  ): Promise<StationBoardEntry[]> {
    const { body, fetchedAt } = await this.get<IrctcBoardResponse>(
      `/api/v1/live/station/${stationCode}?hours=${window.hours}`,
      opts,
    );
    return body.trains.map((t) => ({
      source: 'irctcdev' as const,
      observedAt: body.queryTime ?? iso(fetchedAt),
      trainNo: t.trainNo,
      trainName: t.trainName,
      scheduledArrival: t.arrival.isSource ? undefined : t.arrival.scheduled,
      scheduledDeparture: t.departure.isDestination ? undefined : t.departure.scheduled,
      delayMinutes: t.departure.isDestination ? t.arrival.delayMinutes : t.departure.delayMinutes,
      platform: t.platform.number,
      platformTentative: true as const,
      status: t.departure.isDestination ? t.arrival.status : t.departure.status,
    }));
  }

  async searchBetween(
    from: string,
    to: string,
    date: string,
    opts?: CallOptions,
  ): Promise<TrainSummary[]> {
    const { body, fetchedAt } = await this.get<IrctcSearchResponse>(
      `/api/v1/trains/search?from=${from}&to=${to}&date=${date}`,
      opts,
    );
    return body.data.map((t) => ({
      source: 'irctcdev' as const,
      observedAt: iso(fetchedAt),
      trainNo: t.trainNo,
      name: t.trainName,
      from: t.fromStation,
      to: t.toStation,
      departure: t.departure,
      arrival: t.arrival,
      durationMin: t.durationMin,
      runningDays: lc(t.runningDays),
    }));
  }

  async getSchedule(trainNo: string, opts?: CallOptions): Promise<Schedule> {
    const { body, fetchedAt } = await this.get<IrctcScheduleResponse>(
      `/api/v1/trains/${trainNo}`,
      opts,
    );
    const d = body.data;
    return {
      source: 'irctcdev',
      observedAt: iso(fetchedAt),
      trainNo: d.trainNo,
      name: d.trainName,
      runningDays: lc(d.runningDays),
      stops: d.stations.map((s) => ({
        code: s.code,
        name: s.name,
        sequence: s.seq,
        arrival: s.arrival ?? undefined,
        // dayOffset/arrivalDayOffset are 0-based and verified to step together on 15128 past midnight.
        arrivalDay: s.arrival === null ? undefined : (s.arrivalDayOffset ?? s.dayOffset) + 1,
        departure: s.departure ?? undefined,
        departureDay: s.departure === null ? undefined : s.dayOffset + 1,
        isHalt: s.haltMinutes > 0 || s.arrival === null || s.departure === null,
        distanceKm: s.distanceKm,
      })),
    };
  }

  async getAvailability(
    trainNo: string,
    from: string,
    to: string,
    date: string,
    classes: string[],
    opts?: CallOptions,
  ): Promise<Availability[]> {
    const out: Availability[] = [];
    for (const cls of classes) {
      const { body } = await this.get<IrctcAvailabilityResponse>(
        `/api/v1/trains/${trainNo}/availability?from=${from}&to=${to}&date=${ddmmyyyy(date)}&class=${cls}&quota=GN`,
        opts,
      );
      out.push({
        source: 'irctcdev',
        observedAt: body.syncedAt,
        trainNo,
        from,
        to,
        class: body.class,
        quota: body.quota,
        entries: body.availability.map((a) => ({ date: a.date, status: a.status, type: a.type })),
      });
    }
    return out;
  }

  async getVacantBerths(
    trainNo: string,
    date: string,
    from: string,
    to: string,
    opts?: CallOptions,
  ): Promise<VacantBerths | null> {
    const { body } = await this.get<IrctcChartVacantResponse>(
      `/api/v1/trains/${trainNo}/chart-vacant?boardingStation=${from}&date=${date}&class=ALL`,
      opts,
    );
    if (!body.chartStatus.isChartPrepared) return null;
    return {
      source: 'irctcdev',
      observedAt: body.syncedAt,
      trainNo,
      date,
      from,
      to,
      phase: body.chartStatus.phase,
      total: body.totalVacantBerths,
      byClass: body.summaryByClass,
    };
  }

  async getFare(
    trainNo: string,
    from: string,
    to: string,
    classes: string[],
    opts?: CallOptions,
  ): Promise<Fare[]> {
    const { body, fetchedAt } = await this.get<IrctcFareResponse>(
      `/api/v1/trains/${trainNo}/fare?from=${from}&to=${to}&class=all&quota=GN`,
      opts,
    );
    return body.fares
      .filter((f) => classes.length === 0 || classes.includes(f.class))
      .map((f) => ({
        source: 'irctcdev' as const,
        observedAt: iso(fetchedAt),
        trainNo,
        from,
        to,
        class: f.class,
        className: f.className,
        quota: body.quota,
        tatkal: false,
        totalFare: f.totalFare,
      }));
  }

  async getCancellations(date: string, opts?: CallOptions): Promise<CancellationInfo[]> {
    // The endpoint takes no date; it returns the latest synced list. We filter by run start date.
    const { body } = await this.get<IrctcCancelledResponse>('/api/v1/trains/cancelled', opts);
    return body.trains
      .filter((t) => ddmmyyyy(t.startDate) === date)
      .map((t) => ({
        source: 'irctcdev' as const,
        observedAt: body.syncedAt,
        trainNo: t.trainNumber,
        trainName: t.trainName,
        startDate: date,
        type: t.cancellationType.toLowerCase(),
        cancelledFrom: t.cancelledFromStation,
        cancelledTo: t.cancelledToStation,
      }));
  }

  async getCoachPosition(): Promise<CoachPosition | null> {
    throw new NotSupportedError(this.name, 'getCoachPosition');
  }

  async getRouteGeometry(): Promise<GeoJsonFeature | null> {
    throw new NotSupportedError(this.name, 'getRouteGeometry');
  }
}
