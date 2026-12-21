import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { TrainDataProvider } from '@fogmode/core';
import { CachedProvider, DynamoCache } from './cache.js';
import {
  CompositeProvider,
  parseProviderConfig,
  type LiveSource,
  type ProviderConfig,
} from './composite.js';
import { IrctcDevProvider } from './irctcdev.js';
import { DynamoQuotaStore, QuotaGuard } from './quota.js';
import { RailRadarProvider } from './railradar.js';
import { DynamoSharedLiveStore, SharedLiveProvider } from './shared-live.js';

export interface AwsProviderOptions {
  /** SSM prefix holding `<prefix>/<provider>/apiKey`, e.g. /fogmode/dev (template parameter SsmPrefix). */
  ssmPrefix: string;
  table: string;
  /** Daily app budgets, separate from the recorder's own caps. Owner-set: RailRadar 20, irctc.dev 600. */
  limits?: { railradar: number; irctcdev: number };
  log?: (entry: Record<string, unknown>) => void;
  /** Routing (2.4). Default: parsed from env PROVIDER_CONFIG (empty = DEFAULT_PROVIDER_CONFIG). */
  config?: ProviderConfig;
}

export const DEFAULT_APP_LIMITS = { railradar: 20, irctcdev: 600 } as const;

export interface AwsProviders {
  /** Default routing with fallback (RailRadar first for live status). */
  composite: TrainDataProvider;
  /** The cached, quota-guarded individual providers, for callers with their own routing policy (the poller). */
  railradar: TrainDataProvider;
  irctcdev: TrainDataProvider;
  /** The poller's live-status order from config: primary first, fallback when it fails, is stale or it is critical. */
  live: { primary: TrainDataProvider; fallback: TrainDataProvider };
}

/** The production provider stack: cached per provider, quota-guarded, composed with fallback. */
export function createAwsProvider(o: AwsProviderOptions): TrainDataProvider {
  return createAwsProviders(o).composite;
}

export function createAwsProviders(o: AwsProviderOptions): AwsProviders {
  const ssm = new SSMClient({});
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const memo = new Map<string, Promise<string>>();
  const key = (provider: 'railradar' | 'irctcdev') => () => {
    let p = memo.get(provider);
    if (!p) {
      p = ssm
        .send(
          new GetParameterCommand({
            Name: `${o.ssmPrefix}/${provider}/apiKey`,
            WithDecryption: true,
          }),
        )
        .then((r) => r.Parameter!.Value!);
      memo.set(provider, p);
      p.catch(() => memo.delete(provider)); // do not cache a failed lookup
    }
    return p;
  };
  const log = o.log ?? ((e) => console.log(JSON.stringify(e)));
  const guard = new QuotaGuard(new DynamoQuotaStore(ddb, o.table), {
    limits: o.limits ?? DEFAULT_APP_LIMITS,
    onWarn: (provider, used, limit) => log({ event: 'quota_warn', provider, used, limit }),
  });
  const cache = new DynamoCache(ddb, o.table);
  // Live status is shared per train run across every journey and Plan B (2.1); everything else is cached per call.
  const shared = new DynamoSharedLiveStore(ddb, o.table);
  const stack = (p: TrainDataProvider) =>
    new SharedLiveProvider(new CachedProvider(p, cache), shared, { log });
  const railradar = stack(new RailRadarProvider({ apiKey: key('railradar'), guard }));
  const irctcdev = stack(new IrctcDevProvider({ apiKey: key('irctcdev'), guard }));
  const byName: Record<LiveSource, TrainDataProvider> = { railradar, irctcdev };
  const config = o.config ?? parseProviderConfig(process.env.PROVIDER_CONFIG);
  return {
    composite: new CompositeProvider(byName, config.routes, log),
    railradar,
    irctcdev,
    live: { primary: byName[config.liveOrder[0]], fallback: byName[config.liveOrder[1]] },
  };
}
