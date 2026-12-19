import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import type {
  Availability,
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
import { istIso, scheduleInstant } from '@fogmode/core';
import { NotSupportedError, ProviderError } from './errors.js';
import { IrctcDevProvider } from './irctcdev.js';
import { RailRadarProvider } from './railradar.js';

/** What the F0.5 recorder wrote: one raw provider response plus when it was fetched. */
export interface Recording {
  provider: 'irctcdev' | 'railradar';
  trainNo: string;
  startDate: string;
  fetchedAt: string;
  status: number;
  body: unknown;
}

export interface RecordingRef {
  key: string;
  atMs: number;
}

export interface RecordingStore {
  /** Recordings of one run, oldest first. */
  list(trainNo: string, date: string): Promise<RecordingRef[]>;
  get(key: string): Promise<Recording>;
}

/** Key tail `20261219T102512Z.json` -> epoch ms. */
export function parseRecordingTs(key: string): number | null {
  const m = /(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.json$/.exec(key);
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) : null;
}

export function s3RecordingStore(bucket: string, s3 = new S3Client({})): RecordingStore {
  return {
    async list(trainNo, date) {
      const out: RecordingRef[] = [];
      let token: string | undefined;
      do {
        const r = await s3.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: `recordings/${trainNo}/${date}/`,
            ContinuationToken: token,
          }),
        );
        for (const o of r.Contents ?? []) {
          const atMs = o.Key ? parseRecordingTs(o.Key) : null;
          if (o.Key && atMs !== null) out.push({ key: o.Key, atMs });
        }
        token = r.NextContinuationToken;
      } while (token);
      return out.sort((a, b) => a.atMs - b.atMs);
    },
    async get(key) {
      const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return JSON.parse(await r.Body!.transformToString()) as Recording;
    },
  };
}

/** First and last recorded instants over the given trains (ms), or null when the first train has none. */
export async function recordingWindow(
  store: RecordingStore,
  trainNos: string[],
  date: string,
): Promise<{ startMs: number; endMs: number; counts: Record<string, number> } | null> {
  const lists = await Promise.all(trainNos.map((t) => store.list(t, date)));
  const counts = Object.fromEntries(trainNos.map((t, i) => [t, lists[i]!.length]));
  if (!lists[0]?.length) return null; // the monitored (first) train must have recordings
  const all = lists.flat();
  return {
    startMs: lists[0][0]!.atMs,
    endMs: Math.max(...all.map((r) => r.atMs)),
    counts,
  };
}

/**
 * Serves live status from recordings, as of a virtual clock. It reuses the real providers' mappers by feeding them the
 * recorded response, so replay and live data have the same shape. Everything it returns is labelled source 'replay'.
 */
export class ReplayProvider implements TrainDataProvider {
  readonly name = 'replay';
  private lists = new Map<string, Promise<RecordingRef[]>>();
  constructor(
    private store: RecordingStore,
    private recordedDate: string,
    private now: () => number,
  ) {}

  private refs(trainNo: string): Promise<RecordingRef[]> {
    let p = this.lists.get(trainNo);
    if (!p) this.lists.set(trainNo, (p = this.store.list(trainNo, this.recordedDate)));
    return p;
  }

  async getLiveStatus(trainNo: string): Promise<LiveStatus> {
    const now = this.now();
    const ref = (await this.refs(trainNo)).filter((r) => r.atMs <= now).at(-1);
    if (!ref)
      throw new ProviderError(
        'replay',
        404,
        'NO_RECORDING_YET',
        `no recording of ${trainNo} at or before ${istIso(now)}`,
      );
    const rec = await this.store.get(ref.key);
    const fetchedAt = ref.atMs;
    const fakeFetch = (async () =>
      new Response(JSON.stringify(rec.body), { status: rec.status })) as typeof fetch;
    const o = { apiKey: 'replay', fetch: fakeFetch, now: () => fetchedAt };
    const real = rec.provider === 'railradar' ? new RailRadarProvider(o) : new IrctcDevProvider(o);
    const live = await real.getLiveStatus(trainNo, rec.startDate);
    return { ...live, source: 'replay', observedAt: istIso(fetchedAt) };
  }

  private async no(method: string): Promise<never> {
    throw new NotSupportedError('replay', method);
  }
  getStationBoard(): Promise<StationBoardEntry[]> {
    return this.no('getStationBoard');
  }
  searchBetween(): Promise<TrainSummary[]> {
    return this.no('searchBetween');
  }
  getSchedule(): Promise<Schedule> {
    return this.no('getSchedule');
  }
  getAvailability(): Promise<Availability[]> {
    return this.no('getAvailability');
  }
  getVacantBerths(): Promise<VacantBerths> {
    return this.no('getVacantBerths');
  }
  getFare(): Promise<Fare[]> {
    return this.no('getFare');
  }
  getCancellations(): Promise<CancellationInfo[]> {
    return this.no('getCancellations');
  }
  getCoachPosition(): Promise<CoachPosition> {
    return this.no('getCoachPosition');
  }
  getRouteGeometry(): Promise<GeoJsonFeature | null> {
    return this.no('getRouteGeometry');
  }
}

/**
 * The recorder only starts shortly before a train's scheduled departure, so earlier in a replay there is simply no
 * recording of it. If the timetable says the train has not left its origin yet at that virtual instant, report it as
 * 'not-started' (inferred from the schedule, nothing else is invented); otherwise let the "no recording" error stand.
 */
export function withPreStart(
  inner: TrainDataProvider,
  schedules: TrainDataProvider,
  recordedDate: string,
  now: () => number,
): TrainDataProvider {
  return new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop !== 'getLiveStatus') return Reflect.get(target, prop, receiver);
      return async (trainNo: string, startDate: string): Promise<LiveStatus> => {
        try {
          return await target.getLiveStatus(trainNo, startDate);
        } catch (e) {
          if (!/no recording/.test((e as Error).message)) throw e;
          const first = (await schedules.getSchedule(trainNo)).stops[0];
          const dep = first?.departure
            ? scheduleInstant(recordedDate, first.departure, first.departureDay ?? 1)
            : null;
          if (dep === null || now() >= dep) throw e;
          return {
            source: 'replay',
            observedAt: istIso(now()),
            trainNo,
            startDate: recordedDate,
            runStatus: 'not-started',
            delayMinutes: null,
            stops: [],
            exceptions: [],
          };
        }
      };
    },
  });
}
