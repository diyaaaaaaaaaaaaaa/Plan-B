import type {
  Availability,
  CallOptions,
  CancellationInfo,
  CoachPosition,
  Fare,
  GeoJsonFeature,
  LiveStatus,
  RunStatus,
  Schedule,
  StationBoardEntry,
  TrainDataProvider,
  TrainSummary,
  VacantBerths,
} from '@fogmode/core';
import { NotSupportedError, ProviderError } from './errors.js';
import { getJson, type HttpOptions } from './http.js';
import type {
  RrBetweenData,
  RrBoardData,
  RrCoachPositionData,
  RrEnvelope,
  RrExceptionsData,
  RrLiveData,
  RrRouteData,
  RrScheduleStop,
} from './railradar/types.js';

const BASE = 'https://api.railradar.in/v1';

export interface RailRadarOptions extends HttpOptions {
  apiKey: string | (() => Promise<string>);
  baseUrl?: string;
}

function runStatus(d: RrLiveData): RunStatus {
  if (d.status === 'completed' || d.status === 'cancelled' || d.status === 'not-started')
    return d.status;
  // Only the three values above were seen in probing; anything else with a position means running.
  return d.currentLocation ? 'running' : 'unknown';
}

export class RailRadarProvider implements TrainDataProvider {
  readonly name = 'railradar';
  constructor(private o: RailRadarOptions) {}

  private async get<T>(path: string, opts?: CallOptions): Promise<RrEnvelope<T>> {
    const key = typeof this.o.apiKey === 'string' ? this.o.apiKey : await this.o.apiKey();
    const r = await getJson(
      'railradar',
      (this.o.baseUrl ?? BASE) + path,
      { Authorization: `Bearer ${key}` },
      this.o,
      opts?.critical,
    );
    return r.body as RrEnvelope<T>;
  }

  async getLiveStatus(trainNo: string, startDate: string, opts?: CallOptions): Promise<LiveStatus> {
    const env = await this.get<RrLiveData>(`/trains/${trainNo}/live?date=${startDate}`, opts);
    const d = env.data;
    const at = d.currentLocation ?? d.previousHalt;
    return {
      source: 'railradar',
      observedAt: d.lastUpdatedAt ?? env.meta.timestamp,
      trainNo,
      startDate,
      runStatus: runStatus(d),
      delayMinutes: d.delayMinutes ?? d.currentLocation?.delayMinutes ?? null,
      lastReportedStation: at ? { code: at.stationCode, name: at.stationName } : undefined,
      lastReportedAt: d.lastUpdatedAt,
      stops: d.route.map((s) => ({
        code: s.stationCode,
        name: s.stationName,
        sequence: s.sequence,
        scheduledArrival: s.scheduledArrival,
        scheduledDeparture: s.scheduledDeparture,
        actualArrival: s.actualArrival,
        actualDeparture: s.actualDeparture,
        delayMinutes:
          (s as { delayDeparture?: number }).delayDeparture ??
          (s as { delayArrival?: number }).delayArrival ??
          null,
        platform: s.platform,
        status: s.status,
      })),
      exceptions: d.exceptions ?? [],
    };
  }

  async getStationBoard(
    stationCode: string,
    window: { hours: 2 | 4 | 8 },
    opts?: CallOptions,
  ): Promise<StationBoardEntry[]> {
    const env = await this.get<RrBoardData>(
      `/stations/${stationCode}/live?hours=${window.hours}`,
      opts,
    );
    return env.data.trains.map((t) => ({
      source: 'railradar' as const,
      observedAt: env.meta.timestamp,
      trainNo: t.train.number,
      trainName: t.train.name,
      scheduledArrival: t.stop.arrival ?? undefined,
      scheduledDeparture: t.stop.departure ?? undefined,
      delayMinutes: t.live.delayMinutes,
      platform: t.stop.platform,
      platformTentative: true as const,
      status: t.live.type,
    }));
  }

  async searchBetween(
    from: string,
    to: string,
    date: string,
    opts?: CallOptions,
  ): Promise<TrainSummary[]> {
    const env = await this.get<RrBetweenData>(`/trains/between/${from}/${to}?date=${date}`, opts);
    return env.data.trains.map((t) => ({
      source: 'railradar' as const,
      observedAt: env.meta.timestamp,
      trainNo: t.train.number,
      name: t.train.name,
      from: t.from.code,
      to: t.to.code,
      departure: t.from.departure,
      arrival: t.to.arrival,
      durationMin: t.duration,
      runningDays: t.train.runDays,
    }));
  }

  async getSchedule(trainNo: string, opts?: CallOptions): Promise<Schedule> {
    const env = await this.get<{
      train: { number: string; name: string; runDays: string[] };
      route: (RrScheduleStop & { arrival?: string; arrivalDay?: number })[];
    }>(`/trains/${trainNo}`, opts);
    const { train, route } = env.data;
    return {
      source: 'railradar',
      observedAt: env.meta.timestamp,
      trainNo: train.number,
      name: train.name,
      runningDays: train.runDays,
      stops: route.map((s) => ({
        code: s.station.code,
        name: s.station.name,
        sequence: s.sequence,
        arrival: s.arrival,
        arrivalDay: s.arrivalDay,
        departure: s.departure,
        departureDay: s.departureDay,
        isHalt: s.isHalt,
        platform: s.platform,
        distanceKm: s.distance,
      })),
    };
  }

  async getAvailability(): Promise<Availability[]> {
    throw new NotSupportedError(this.name, 'getAvailability');
  }
  async getVacantBerths(): Promise<VacantBerths | null> {
    throw new NotSupportedError(this.name, 'getVacantBerths');
  }
  async getFare(): Promise<Fare[]> {
    throw new NotSupportedError(this.name, 'getFare');
  }

  async getCancellations(date: string, opts?: CallOptions): Promise<CancellationInfo[]> {
    const env = await this.get<RrExceptionsData>('/trains/exceptions?type=all', opts);
    return env.data.trains
      .filter((t) => t.startDate === date)
      .map((t) => ({
        source: 'railradar' as const,
        observedAt: t.lastUpdatedAt ?? env.meta.timestamp,
        trainNo: t.trainNumber,
        trainName: t.trainName,
        startDate: t.startDate,
        type: t.primaryType.toLowerCase(),
        message: t.message,
      }));
  }

  async getCoachPosition(
    trainNo: string,
    stationCode: string,
    opts?: CallOptions,
  ): Promise<CoachPosition | null> {
    try {
      const env = await this.get<RrCoachPositionData>(
        `/trains/${trainNo}/coaches/${stationCode}`,
        opts,
      );
      const d = env.data;
      return {
        source: 'railradar',
        observedAt: env.meta.timestamp,
        trainNo,
        stationCode: d.station.code,
        platform: d.station.platform,
        formation: d.formation,
        coaches: d.rake.map((c) => ({
          position: c.position,
          code: c.code,
          className: c.className,
          category: c.category,
        })),
      };
    } catch (e) {
      if (e instanceof ProviderError && e.status === 404) return null;
      throw e;
    }
  }

  async getRouteGeometry(trainNo: string, opts?: CallOptions): Promise<GeoJsonFeature | null> {
    try {
      const env = await this.get<RrRouteData>(`/trains/${trainNo}/route`, opts);
      // The stops (with coordinates) ride along in properties so the route endpoint needs only this one call.
      return {
        ...env.data.geojson,
        properties: { ...env.data.geojson.properties, stops: env.data.stops },
      };
    } catch (e) {
      if (e instanceof ProviderError && e.status === 404) return null;
      throw e;
    }
  }
}
