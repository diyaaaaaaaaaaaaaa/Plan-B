import type { SourceName, TrainDataProvider } from '@fogmode/core';
import { AllProvidersFailedError } from './errors.js';

type Method = Exclude<keyof TrainDataProvider, 'name'>;
type Route = readonly SourceName[];

/** Preferred provider first, then fallbacks. Split approved in F0.3. */
export const DEFAULT_ROUTES: Record<Method, Route> = {
  getLiveStatus: ['railradar', 'irctcdev'],
  getSchedule: ['railradar', 'irctcdev'],
  getCancellations: ['railradar', 'irctcdev'],
  getCoachPosition: ['railradar'],
  getRouteGeometry: ['railradar'],
  getStationBoard: ['irctcdev', 'railradar'],
  searchBetween: ['irctcdev', 'railradar'],
  getAvailability: ['irctcdev'],
  getVacantBerths: ['irctcdev'],
  getFare: ['irctcdev'],
};

export class CompositeProvider implements TrainDataProvider {
  readonly name = 'composite';
  constructor(
    private providers: Partial<Record<SourceName, TrainDataProvider>>,
    private routes: Record<Method, Route> = DEFAULT_ROUTES,
    private log: (entry: Record<string, unknown>) => void = () => {},
  ) {}

  private async route<T>(method: Method, call: (p: TrainDataProvider) => Promise<T>): Promise<T> {
    const causes: unknown[] = [];
    for (const name of this.routes[method]) {
      const p = this.providers[name];
      if (!p) continue;
      try {
        return await call(p);
      } catch (e) {
        causes.push(e);
        this.log({
          event: 'provider_fallback',
          method,
          provider: name,
          error: (e as Error).message,
        });
      }
    }
    throw new AllProvidersFailedError(method, causes);
  }

  getLiveStatus: TrainDataProvider['getLiveStatus'] = (...a) =>
    this.route('getLiveStatus', (p) => p.getLiveStatus(...a));
  getStationBoard: TrainDataProvider['getStationBoard'] = (...a) =>
    this.route('getStationBoard', (p) => p.getStationBoard(...a));
  searchBetween: TrainDataProvider['searchBetween'] = (...a) =>
    this.route('searchBetween', (p) => p.searchBetween(...a));
  getSchedule: TrainDataProvider['getSchedule'] = (...a) =>
    this.route('getSchedule', (p) => p.getSchedule(...a));
  getAvailability: TrainDataProvider['getAvailability'] = (...a) =>
    this.route('getAvailability', (p) => p.getAvailability(...a));
  getVacantBerths: TrainDataProvider['getVacantBerths'] = (...a) =>
    this.route('getVacantBerths', (p) => p.getVacantBerths(...a));
  getFare: TrainDataProvider['getFare'] = (...a) => this.route('getFare', (p) => p.getFare(...a));
  getCancellations: TrainDataProvider['getCancellations'] = (...a) =>
    this.route('getCancellations', (p) => p.getCancellations(...a));
  getCoachPosition: TrainDataProvider['getCoachPosition'] = (...a) =>
    this.route('getCoachPosition', (p) => p.getCoachPosition(...a));
  getRouteGeometry: TrainDataProvider['getRouteGeometry'] = (...a) =>
    this.route('getRouteGeometry', (p) => p.getRouteGeometry(...a));
}
