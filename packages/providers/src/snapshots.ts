import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import type { TrainDataProvider } from '@fogmode/core';
import { IrctcDevProvider } from './irctcdev.js';

/** One raw irctc.dev response recorded by the snapshotter (services/recorder/src/snapshot.ts). */
export interface SnapshotRecord {
  kind: 'board' | 'search' | 'fare' | 'availability' | 'chart';
  trainNo?: string;
  class?: string;
  path: string;
  fetchedAt: string;
  status: number;
  body: unknown;
}

export interface SnapshotStore {
  /** Snapshot instants (epoch ms) of one IST date, oldest first. */
  stamps(date: string): Promise<number[]>;
  get(date: string, stampMs: number, file: string): Promise<SnapshotRecord | null>;
}

const compact = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** `20261219T192339Z` -> epoch ms. */
export function parseStamp(s: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s);
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) : null;
}

export function s3SnapshotStore(bucket: string, s3 = new S3Client({})): SnapshotStore {
  return {
    async stamps(date) {
      const out: number[] = [];
      let token: string | undefined;
      do {
        const r = await s3.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: `snapshots/${date}/`,
            Delimiter: '/',
            ContinuationToken: token,
          }),
        );
        for (const p of r.CommonPrefixes ?? []) {
          const ms = parseStamp(p.Prefix?.split('/').at(-2) ?? '');
          if (ms !== null) out.push(ms);
        }
        token = r.NextContinuationToken;
      } while (token);
      return out.sort((a, b) => a - b);
    },
    async get(date, stampMs, file) {
      try {
        const r = await s3.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: `snapshots/${date}/${compact(stampMs)}/${file}`,
          }),
        );
        return JSON.parse(await r.Body!.transformToString()) as SnapshotRecord;
      } catch (e) {
        if ((e as Error).name === 'NoSuchKey') return null;
        throw e;
      }
    },
  };
}

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

const LOOKBACK = 6; // snapshots to scan back for a file that wasn't taken every time (e.g. charts)
const LABEL: Record<SnapshotRecord['kind'], string> = {
  board: 'platforms',
  search: 'train list',
  fare: 'fares (fixed for the day)',
  availability: 'seats',
  chart: 'vacant berths',
};

/**
 * Serves irctc.dev requests from recorded snapshots: for each request the newest snapshot AT OR BEFORE the virtual time
 * that contains that response. Used as the `fetch` of a real IrctcDevProvider, so the mappers are the live ones.
 */
export class SnapshotFetcher {
  private used = new Map<SnapshotRecord['kind'], Set<string>>();
  private stampList?: Promise<number[]>;
  constructor(
    private store: SnapshotStore,
    private date: string,
    private now: () => number,
  ) {}

  private stamps() {
    return (this.stampList ??= this.store.stamps(this.date));
  }
  async hasData(): Promise<boolean> {
    return (await this.stamps()).length > 0;
  }

  /** Files that can answer this request, best first. */
  private files(url: URL): { files: string[]; legacyClass?: string; anyTime?: boolean } | null {
    const p = url.pathname;
    let m: RegExpExecArray | null;
    if (/^\/api\/v1\/live\/station\//.test(p)) return { files: ['board.json'] };
    if (p === '/api/v1/trains/search') return { files: ['search.json'] };
    if ((m = /^\/api\/v1\/trains\/(\w+)\/fare$/.exec(p)))
      return { files: [`fare_${m[1]}.json`], anyTime: true };
    if ((m = /^\/api\/v1\/trains\/(\w+)\/chart-vacant$/.exec(p)))
      return { files: [`chart_${m[1]}.json`] };
    if ((m = /^\/api\/v1\/trains\/(\w+)\/availability$/.exec(p))) {
      const cls = url.searchParams.get('class') ?? '';
      return {
        files: [`availability_${m[1]}_${cls}.json`, `availability_${m[1]}.json`],
        legacyClass: cls,
      };
    }
    return null;
  }

  fetch: typeof fetch = async (input) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const want = this.files(url);
    const nowMs = this.now();
    const notRecorded = (why: string) =>
      new Response(JSON.stringify({ code: 'NOT_RECORDED', message: why }), { status: 404 });
    if (!want) return notRecorded('not a recorded endpoint');
    const all = await this.stamps();
    const before = all.filter((s) => s <= nowMs).reverse();
    // Fares do not change within the day and are only recorded on the first run: any snapshot of the day will do,
    // the newest at or before the virtual time first, then the nearest after it.
    const stamps = want.anyTime
      ? [...before, ...all.filter((s) => s > nowMs)]
      : before.slice(0, LOOKBACK);
    for (const stamp of stamps) {
      for (const [i, file] of want.files.entries()) {
        const rec = await this.store.get(this.date, stamp, file);
        if (!rec) continue;
        // search is recorded for one pair and date only; the legacy availability file holds one class
        if (rec.kind === 'search' && rec.path !== url.pathname + url.search) continue;
        if (i === 1 && rec.class === undefined && !rec.path.includes(`class=${want.legacyClass}`))
          continue;
        (this.used.get(rec.kind) ?? this.used.set(rec.kind, new Set()).get(rec.kind)!).add(
          hhmm(rec.fetchedAt),
        );
        return new Response(JSON.stringify(rec.body), { status: rec.status });
      }
    }
    return notRecorded(`no snapshot at or before ${new Date(nowMs).toISOString()}`);
  };

  /** e.g. "Replay: seats as recorded at 09:00, platforms as recorded at 09:00 (newest snapshot at or before the replay time)." */
  notes(): string[] {
    if (!this.used.size) return [];
    const parts = [...this.used].map(
      ([kind, times]) => `${LABEL[kind]} as recorded at ${[...times].sort().join('/')}`,
    );
    return [`Replay: ${parts.join(', ')} (newest snapshot at or before the replay time).`];
  }
}

/** The data provider for a replayed Plan B: snapshot-served irctc.dev endpoints, everything else from `base`. */
export function withSnapshots(base: TrainDataProvider, snaps: SnapshotFetcher): TrainDataProvider {
  const irctc = new IrctcDevProvider({ apiKey: 'snapshot', fetch: snaps.fetch });
  return {
    name: 'snapshots',
    getLiveStatus: (...a) => base.getLiveStatus(...a),
    getSchedule: (...a) => base.getSchedule(...a),
    getCancellations: (...a) => base.getCancellations(...a),
    getCoachPosition: (...a) => base.getCoachPosition(...a),
    getRouteGeometry: (...a) => base.getRouteGeometry(...a),
    getStationBoard: (...a) => irctc.getStationBoard(...a),
    searchBetween: (...a) => irctc.searchBetween(...a),
    getAvailability: (...a) => irctc.getAvailability(...a),
    getVacantBerths: (...a) => irctc.getVacantBerths(...a),
    getFare: (...a) => irctc.getFare(...a),
  };
}
