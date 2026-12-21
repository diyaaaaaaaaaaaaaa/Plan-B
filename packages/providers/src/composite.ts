import type { SourceName, TrainDataProvider } from '@fogmode/core';
import { AllProvidersFailedError } from './errors.js';

export type ProviderMethod = Exclude<keyof TrainDataProvider, 'name'>;
type Method = ProviderMethod;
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

/** Sources the app can call live (replay is never configurable). */
export const LIVE_SOURCES = ['irctcdev', 'railradar'] as const;
export type LiveSource = (typeof LIVE_SOURCES)[number];

/**
 * Phase 2.4: provider choice is configuration, not code. One JSON value (template parameter ProviderConfig, env
 * PROVIDER_CONFIG):
 *   routes:    per-method preference order, merged over DEFAULT_ROUTES
 *   liveOrder: the poller's [primary, fallback] for live status (default irctc.dev first, RailRadar as the tight-budget
 *              fallback: see NOTES "F1.4 poller")
 * Adding a new source = a provider class + one entry in createAwsProviders; switching to it = this config.
 */
export interface ProviderConfig {
  routes: Record<Method, Route>;
  liveOrder: readonly [LiveSource, LiveSource];
}

export const DEFAULT_PROVIDER_CONFIG: ProviderConfig = {
  routes: DEFAULT_ROUTES,
  liveOrder: ['irctcdev', 'railradar'],
};

/** Parses and validates PROVIDER_CONFIG. Empty = defaults. Throws on anything unknown, so a typo fails the deploy's first call loudly. */
export function parseProviderConfig(raw: string | undefined): ProviderConfig {
  if (!raw?.trim()) return DEFAULT_PROVIDER_CONFIG;
  const v = JSON.parse(raw) as { routes?: Record<string, unknown>; liveOrder?: unknown };
  const isSource = (x: unknown): x is LiveSource => LIVE_SOURCES.includes(x as LiveSource);
  const routes: Record<Method, Route> = { ...DEFAULT_ROUTES };
  for (const [m, r] of Object.entries(v.routes ?? {})) {
    if (!(m in DEFAULT_ROUTES)) throw new Error(`PROVIDER_CONFIG: unknown method ${m}`);
    if (!Array.isArray(r) || r.length === 0 || !r.every(isSource))
      throw new Error(
        `PROVIDER_CONFIG: route for ${m} must be a non-empty list of ${LIVE_SOURCES.join('/')}`,
      );
    routes[m as Method] = r as LiveSource[];
  }
  let liveOrder = DEFAULT_PROVIDER_CONFIG.liveOrder;
  if (v.liveOrder !== undefined) {
    const o = v.liveOrder;
    if (!Array.isArray(o) || o.length !== 2 || !o.every(isSource) || o[0] === o[1])
      throw new Error('PROVIDER_CONFIG: liveOrder must be two different sources');
    liveOrder = [o[0] as LiveSource, o[1] as LiveSource] as const;
  }
  return { routes, liveOrder };
}
