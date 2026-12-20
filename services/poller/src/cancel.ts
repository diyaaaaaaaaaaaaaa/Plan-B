import {
  cancellationEffect,
  istIso,
  type CancellationEffect,
  type CancellationInfo,
  type Journey,
  type Reason,
  type Schedule,
  type TrainDataProvider,
} from '@fogmode/core';

export interface LegCancellation {
  effect: CancellationEffect;
  /** The reason shown on the journey page. */
  reason: Reason;
}

export interface CancellationCheck {
  leg1?: LegCancellation;
  leg2?: LegCancellation;
}

const hhmm = (iso: string) => istIso(Date.parse(iso)).slice(11, 16);

function describe(
  trainNo: string,
  date: string,
  info: CancellationInfo,
  effect: CancellationEffect,
  nowMs: number,
  leg: 1 | 2,
): Reason {
  const day = istIso(nowMs).slice(0, 10) === date ? "today's" : `the ${date}`;
  const where = `${info.source === 'irctcdev' ? 'irctc.dev' : 'RailRadar'}, list updated ${hhmm(info.observedAt)} IST`;
  const text =
    effect === 'cancelled'
      ? `${trainNo} appears on ${day} cancelled-trains list (${where}).`
      : `${trainNo} appears on ${day} cancelled-trains list as partly cancelled, from ${info.cancelledFrom} to ${info.cancelledTo}, which covers your stretch (${where}).`;
  return {
    code:
      effect === 'cancelled'
        ? leg === 1
          ? 'LEG1_CANCELLED'
          : 'LEG2_CANCELLED'
        : leg === 1
          ? 'LEG1_SHORT_TERMINATED'
          : 'LEG2_SHORT_TERMINATED',
    text,
  };
}

/**
 * F2.6: check both legs against the cancelled-trains list for each leg's start date. irctc.dev is asked (its list
 * names the cancelled stretch of a partial cancellation, and it does not spend RailRadar's small quota). The provider
 * caches the list for 1 h, so polling every few minutes costs at most one call per date per hour. A failed lookup is
 * logged and ignored: live-status exceptions still apply.
 */
export async function checkCancellations(
  provider: Pick<TrainDataProvider, 'getCancellations'>,
  j: Journey,
  s1: Schedule,
  s2: Schedule,
  nowMs: number,
  log: (e: Record<string, unknown>) => void,
): Promise<CancellationCheck> {
  const out: CancellationCheck = {};
  const legs = [
    { n: 1 as const, leg: j.leg1, s: s1, board: j.leg1.from, alight: j.interchange },
    { n: 2 as const, leg: j.leg2, s: s2, board: j.interchange, alight: j.leg2.to },
  ];
  for (const { n, leg, s, board, alight } of legs) {
    let list: CancellationInfo[];
    try {
      list = await provider.getCancellations(leg.startDate);
    } catch (e) {
      log({
        event: 'cancel_check_failed',
        journeyId: j.id,
        leg: n,
        message: (e as Error).message.slice(0, 120),
      });
      continue;
    }
    for (const info of list) {
      if (info.trainNo !== leg.trainNo) continue;
      const effect = cancellationEffect(info, { board, alight }, s.stops);
      if (!effect) continue;
      out[n === 1 ? 'leg1' : 'leg2'] = {
        effect,
        reason: describe(leg.trainNo, leg.startDate, info, effect, nowMs, n),
      };
      break;
    }
  }
  return out;
}
