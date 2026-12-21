import type { LiveStatus, TrainDataProvider } from '@fogmode/core';
import { describe, expect, it } from 'vitest';
import {
  CompositeProvider,
  DEFAULT_PROVIDER_CONFIG,
  DEFAULT_ROUTES,
  parseProviderConfig,
} from './composite.js';
import {
  AllProvidersFailedError,
  NotSupportedError,
  ProviderError,
  QuotaExceededError,
} from './errors.js';
import { IrctcDevProvider } from './irctcdev.js';
import { MemoryQuotaStore, QuotaGuard } from './quota.js';
import { RailRadarProvider } from './railradar.js';
import { fakeFetch, fixture } from './testing.js';

const live = (source: 'irctcdev' | 'railradar'): LiveStatus => ({
  source,
  observedAt: '2026-12-19T00:00:00Z',
  trainNo: '12006',
  startDate: '2026-12-19',
  runStatus: 'running',
  delayMinutes: 5,
  stops: [],
  exceptions: [],
});
const fake = (name: string, impl: () => Promise<LiveStatus>): TrainDataProvider =>
  ({ name, getLiveStatus: impl }) as unknown as TrainDataProvider;

describe('CompositeProvider', () => {
  it('uses the preferred provider and does not call the fallback', async () => {
    let irctcCalls = 0;
    const c = new CompositeProvider({
      railradar: fake('railradar', async () => live('railradar')),
      irctcdev: fake('irctcdev', async () => (irctcCalls++, live('irctcdev'))),
    });
    expect((await c.getLiveStatus('12006', '2026-12-19')).source).toBe('railradar');
    expect(irctcCalls).toBe(0);
  });

  it('falls back on error, timeout and unsupported', async () => {
    for (const err of [
      new ProviderError('railradar', 503, 'DOWN', 'x'),
      new ProviderError('railradar', 0, 'TIMEOUT', 'x'),
      new NotSupportedError('railradar', 'getLiveStatus'),
    ]) {
      const logs: unknown[] = [];
      const c = new CompositeProvider(
        {
          railradar: fake('railradar', async () => {
            throw err;
          }),
          irctcdev: fake('irctcdev', async () => live('irctcdev')),
        },
        undefined,
        (e) => logs.push(e),
      );
      expect((await c.getLiveStatus('12006', '2026-12-19')).source).toBe('irctcdev');
      expect(logs).toHaveLength(1);
    }
  });

  it('throws AllProvidersFailedError with every cause when all fail', async () => {
    const boom = (n: string) =>
      fake(n, async () => {
        throw new Error(`${n} down`);
      });
    const c = new CompositeProvider({ railradar: boom('railradar'), irctcdev: boom('irctcdev') });
    const e = await c.getLiveStatus('12006', '2026-12-19').catch((x) => x);
    expect(e).toBeInstanceOf(AllProvidersFailedError);
    expect(e.causes).toHaveLength(2);
  });

  it('single-provider methods do not fall back to the wrong provider', async () => {
    const c = new CompositeProvider({
      railradar: fake('railradar', async () => live('railradar')),
      irctcdev: {
        name: 'irctcdev',
        getCoachPosition: async () => {
          throw new Error('should not be called');
        },
      } as unknown as TrainDataProvider,
    });
    // coach position is routed to railradar only; the fake has no such method -> TypeError -> AllProvidersFailed
    await expect(c.getCoachPosition('12420', 'NDLS')).rejects.toBeInstanceOf(
      AllProvidersFailedError,
    );
  });

  it('real providers + fixtures: RailRadar 500 falls back to irctc.dev live status', async () => {
    const rr = new RailRadarProvider({
      apiKey: 'k',
      fetch: fakeFetch({ '/live': { status: 500, body: { code: 'X' } } }).fetch,
    });
    const ir = new IrctcDevProvider({
      apiKey: 'k',
      fetch: fakeFetch({ '/api/v1/live/12420': fixture('irctcdev', 'live_12420') }).fetch,
    });
    const s = await new CompositeProvider({ railradar: rr, irctcdev: ir }).getLiveStatus(
      '12420',
      '2026-12-19',
    );
    expect(s.source).toBe('irctcdev');
  });

  it('a quota refusal on the primary falls back to the other provider', async () => {
    const store = new MemoryQuotaStore();
    const guard = new QuotaGuard(store, { limits: { railradar: 10, irctcdev: 100 } });
    for (let i = 0; i < 9; i++) await guard.reserve('railradar', true); // 9/10 -> non-critical refused
    const rr = new RailRadarProvider({
      apiKey: 'k',
      guard,
      fetch: fakeFetch({ '/live': fixture('railradar', 'live_12006') }).fetch,
    });
    const ir = new IrctcDevProvider({
      apiKey: 'k',
      guard,
      fetch: fakeFetch({ '/api/v1/live/12006': fixture('irctcdev', 'live_12420') }).fetch,
    });
    const logs: Record<string, unknown>[] = [];
    const s = await new CompositeProvider({ railradar: rr, irctcdev: ir }, undefined, (e) =>
      logs.push(e),
    ).getLiveStatus('12006', '2026-12-19');
    expect(s.source).toBe('irctcdev');
    expect(String(logs[0]!.error)).toContain('daily budget');
    expect(QuotaExceededError).toBeDefined();
  });
});

describe('parseProviderConfig (2.4 swappable providers)', () => {
  it('empty means the defaults', () => {
    expect(parseProviderConfig(undefined)).toBe(DEFAULT_PROVIDER_CONFIG);
    expect(parseProviderConfig('  ')).toBe(DEFAULT_PROVIDER_CONFIG);
  });

  it('switching the live source is a config change', () => {
    const c = parseProviderConfig(
      JSON.stringify({
        routes: { getLiveStatus: ['irctcdev'] },
        liveOrder: ['railradar', 'irctcdev'],
      }),
    );
    expect(c.routes.getLiveStatus).toEqual(['irctcdev']);
    expect(c.routes.getFare).toEqual(DEFAULT_ROUTES.getFare);
    expect(c.liveOrder).toEqual(['railradar', 'irctcdev']);
  });

  it('rejects unknown methods, sources and bad orders', () => {
    expect(() => parseProviderConfig('{"routes":{"getWeather":["irctcdev"]}}')).toThrow(
      /unknown method/,
    );
    expect(() => parseProviderConfig('{"routes":{"getFare":["acme"]}}')).toThrow(/non-empty list/);
    expect(() => parseProviderConfig('{"routes":{"getFare":[]}}')).toThrow(/non-empty list/);
    expect(() => parseProviderConfig('{"liveOrder":["irctcdev","irctcdev"]}')).toThrow(
      /two different/,
    );
    expect(() => parseProviderConfig('{"liveOrder":["replay","irctcdev"]}')).toThrow(
      /two different/,
    );
  });
});
