import { RR_DAILY_CAP, RR_MONTH_RESERVE, TARGETS, type Target } from './config.js';
import { dueCalls, istDate, recordingKey } from './plan.js';

export interface CallResult {
  status: number;
  body: unknown;
  ms: number;
  /** RailRadar only: x-ratelimit-remaining-month */
  monthRemaining?: number;
}

export interface Deps {
  now(): number;
  loadTerminal(dates: string[]): Promise<Set<string>>;
  markTerminal(trainNo: string, startDate: string, status: string): Promise<void>;
  /** Atomically reserve one RailRadar call for `date`; false when the daily cap is reached. */
  reserveRrCall(date: string, cap: number): Promise<boolean>;
  getRrMonthRemaining(): Promise<number | undefined>;
  setRrMonthRemaining(n: number): Promise<void>;
  countIrctcCall(date: string): Promise<void>;
  call(target: Target, startDate: string): Promise<CallResult>;
  put(key: string, json: unknown): Promise<void>;
  sleep(ms: number): Promise<void>;
  log(entry: Record<string, unknown>): void;
}

/** Keep irctc.dev under its 10 requests/minute limit. */
export const IRCTC_GAP_MS = 7_000;

export async function runTick(deps: Deps, targets: Target[] = TARGETS): Promise<void> {
  const nowMs = deps.now();
  const dates = [istDate(nowMs), istDate(nowMs - 86_400_000)];
  const due = dueCalls(nowMs, targets, await deps.loadTerminal(dates));
  due.sort((a, b) =>
    a.target.provider === b.target.provider ? 0 : a.target.provider === 'railradar' ? -1 : 1,
  );
  let lastIrctcAt = 0;

  for (const { target, startDate } of due) {
    const base = { trainNo: target.trainNo, provider: target.provider, startDate };
    if (target.provider === 'railradar') {
      const remaining = await deps.getRrMonthRemaining();
      if (remaining !== undefined && remaining < RR_MONTH_RESERVE) {
        deps.log({ ...base, event: 'skipped_month_reserve', remaining });
        continue;
      }
      if (!(await deps.reserveRrCall(istDate(nowMs), RR_DAILY_CAP))) {
        deps.log({ ...base, event: 'skipped_daily_cap', cap: RR_DAILY_CAP });
        continue;
      }
    } else {
      const wait = lastIrctcAt + IRCTC_GAP_MS - deps.now();
      if (lastIrctcAt && wait > 0) await deps.sleep(wait);
      lastIrctcAt = deps.now();
      await deps.countIrctcCall(istDate(nowMs));
    }

    const fetchedAt = deps.now();
    let res: CallResult;
    try {
      res = await deps.call(target, startDate);
    } catch (e) {
      deps.log({ ...base, event: 'call_error', error: String((e as Error).message) });
      continue;
    }
    await deps.put(recordingKey(target.trainNo, startDate, fetchedAt), {
      provider: target.provider,
      trainNo: target.trainNo,
      startDate,
      fetchedAt: new Date(fetchedAt).toISOString(),
      status: res.status,
      ms: res.ms,
      body: res.body,
    });
    deps.log({ ...base, event: 'recorded', status: res.status, ms: res.ms });

    if (target.provider === 'railradar') {
      if (res.monthRemaining !== undefined) await deps.setRrMonthRemaining(res.monthRemaining);
      const runStatus = (res.body as { data?: { status?: string } } | null)?.data?.status;
      if (runStatus === 'cancelled' || runStatus === 'completed') {
        await deps.markTerminal(target.trainNo, startDate, runStatus);
        deps.log({ ...base, event: 'run_terminal', runStatus });
      }
    }
  }
}
