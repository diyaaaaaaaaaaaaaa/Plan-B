import type { AlertEvent, LegSnapshot, PlanBOption, RiskState, SourceAge } from '@fogmode/core';
import { waLink } from '../whatsapp.js';

export type Role = 'traveller' | 'family';

export interface Rendered {
  subject: string;
  /** Plain-text email body. */
  text: string;
  html: string;
  /** Short free-form WhatsApp text (used only if the account allows free-form). */
  short: string;
  /** Variables for a WhatsApp Content template: 1 = headline, 2 = details. */
  vars: { '1': string; '2': string };
}

export interface RenderCtx {
  role: Role;
  travellerName?: string;
  /** One-click email opt-out link (email only). */
  optOutUrl?: string;
  /** For WINDOW_REMINDER: the WhatsApp sender and join phrase. */
  sender?: string;
  joinPhrase?: string;
  /** The recipient can reply on WhatsApp (verified and opted in): mention "reply 1, 2 or 3". */
  whatsappConnected?: boolean;
  /** A Hindi voice note exists for this alert (played on the journey page). */
  voiceNote?: boolean;
}

const STATE: Record<RiskState, string> = {
  SAFE: 'Connection safe',
  AT_RISK: 'Connection at risk',
  LIKELY_MISSED: 'Connection likely missed',
  CANCELLED: 'Train cancelled',
};
const SOURCE: Record<SourceAge['source'], string> = {
  irctcdev: 'irctc.dev',
  railradar: 'RailRadar',
  replay: 'recorded data',
};
const SKIP_WHY = new Set(['HELD_PENDING_CONFIRMATION', 'ESCALATED_IMMEDIATELY']);

/** "10:58" in IST. */
export function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "19 Dec" in IST. */
function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
  });
}

const delayNow = (n: number) => {
  const r = Math.round(n);
  return r === 0 ? 'on time now' : r > 0 ? `${r} min late now` : `${-r} min early now`;
};
/** The risk engine's trend term: what the projection adds on top of the current delay. */
const trendPart = (leg: LegSnapshot) => {
  const t = Math.round(
    (Date.parse(leg.projected) - Date.parse(leg.scheduled)) / 60000 - leg.delayMin,
  );
  return t >= 1
    ? `, +${t} min if the delay keeps growing`
    : t <= -1
      ? `, ${-t} min sooner if it keeps recovering`
      : '';
};
/** "is cancelled" / "terminates early" for a leg, from the risk engine's reasons. */
function stopped(e: AlertEvent, leg: 1 | 2): string | null {
  const codes = new Set(e.snapshot.reasons.map((r) => r.code));
  if (codes.has(`LEG${leg}_CANCELLED`)) return 'is cancelled';
  if (codes.has(`LEG${leg}_SHORT_TERMINATED`))
    return leg === 1 ? 'terminates before the interchange' : 'terminates before its destination';
  return null;
}
const minsBetween = (from: string, to: string) =>
  Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000));

/** "now" for ages: the virtual clock in replay, otherwise when the alert was created. */
const nowOf = (e: AlertEvent) => e.replay?.virtualNow ?? e.createdAt;

/** Source and age of one leg's data, e.g. "RailRadar as of 10:21, last reported at Panipat 12 min ago". */
export function sourceLine(leg: LegSnapshot, now: string): string {
  const parts = [`${SOURCE[leg.source]} as of ${hhmm(leg.observedAt)}`];
  if (leg.lastReportedAt) {
    const where = leg.lastReportedStation ? ` at ${leg.lastReportedStation}` : '';
    parts.push(`last reported${where} ${minsBetween(leg.lastReportedAt, now)} min ago`);
  }
  return parts.join(', ');
}

function why(e: AlertEvent): string | undefined {
  return e.snapshot.reasons.find((r) => !SKIP_WHY.has(r.code))?.text;
}

function headline(e: AlertEvent, ctx: RenderCtx): string {
  const replay = e.mode === 'replay' ? 'REPLAY · ' : '';
  const whose = ctx.role === 'family' ? `${ctx.travellerName ?? 'Your family member'}: ` : '';
  const trains = `${e.snapshot.leg1.trainNo} → ${e.snapshot.leg2.trainNo}`;
  if (e.kind === 'ALTERNATIVE_CHOSEN') return `${replay}Fog Mode · ${whose}new plan (${trains})`;
  if (e.kind === 'WINDOW_REMINDER')
    return `${replay}Fog Mode · keep WhatsApp alerts on (${trains})`;
  return `${replay}Fog Mode · ${whose}${STATE[e.state]} (${trains})`;
}

function chosenOption(e: AlertEvent): PlanBOption | undefined {
  return e.chosen && e.planB?.options.find((o) => o.trainNo === e.chosen!.trainNo);
}

/** Facts shared by every channel, one per line. Every number comes from the event. */
function factLines(e: AlertEvent, ctx: RenderCtx): string[] {
  const s = e.snapshot;
  const now = nowOf(e);
  const lines: string[] = [];
  if (e.mode === 'replay' && e.replay)
    lines.push(
      `REPLAY of ${day(`${e.replay.recordedDate}T12:00:00+05:30`)} at ${e.replay.speed}x, virtual time ${hhmm(now)}.`,
    );
  if (e.kind === 'ALTERNATIVE_CHOSEN' && e.chosen) {
    const o = chosenOption(e);
    const who = ctx.role === 'family' ? (ctx.travellerName ?? 'Your family member') : 'You';
    lines.push(
      o
        ? `${who} chose option ${e.chosen.option}: ${o.trainNo} ${o.trainName}, departs ${hhmm(o.departure.projected)}, arrives ${hhmm(o.arrival.projected)} (projected).`
        : `${who} chose option ${e.chosen.option}: train ${e.chosen.trainNo}.`,
    );
    return lines;
  }
  const stop1 = stopped(e, 1);
  const stop2 = stopped(e, 2);
  lines.push(
    stop1
      ? `${s.leg1.trainNo} ${stop1}.`
      : `${s.leg1.trainNo} projected at the interchange ${hhmm(s.leg1.projected)} (scheduled ${hhmm(s.leg1.scheduled)}; ${delayNow(s.leg1.delayMin)}${trendPart(s.leg1)}).`,
    stop2
      ? `${s.leg2.trainNo} ${stop2}.`
      : `${s.leg2.trainNo} projected to depart ${hhmm(s.leg2.projected)} (scheduled ${hhmm(s.leg2.scheduled)}; ${delayNow(s.leg2.delayMin)}).`,
  );
  // With a leg cancelled there is no real gap to report.
  if (!stop1 && !stop2)
    lines.push(
      `Buffer ${s.bufferMin} min after ${s.transferMin} min transfer, uncertainty ±${s.uncertaintyMin.total} min.`,
    );
  const w = why(e);
  if (w) lines.push(`Why: ${w}`);
  lines.push(
    `Data: ${s.leg1.trainNo} ${sourceLine(s.leg1, now)}; ${s.leg2.trainNo} ${sourceLine(s.leg2, now)}.`,
  );
  return lines;
}

const esc = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Short IST day of an instant, for "+1 day". */
const istDay = (iso: string) =>
  new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 10);
function dayShift(o: PlanBOption): string {
  const d = Math.round(
    (Date.parse(istDay(o.arrival.projected)) - Date.parse(istDay(o.departure.projected))) /
      86_400_000,
  );
  return d > 0 ? ` (+${d} day)` : '';
}
const duration = (min: number) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
};
/** Cheapest regular (non-Tatkal) fare. */
function cheapest(o: PlanBOption): string {
  const f = o.fares.filter((x) => !x.tatkal).sort((x, y) => x.totalFare - y.totalFare)[0];
  return f ? `from ₹${f.totalFare} (${f.class})` : 'fare unknown';
}
const seatLine = (o: PlanBOption) =>
  o.seats[0]
    ? `${o.seats[0].class} ${o.seats[0].status} (as of ${hhmm(o.seats[0].observedAt)})`
    : 'seats unknown';

function planBText(options: PlanBOption[]): string[] {
  return options.map((o) => {
    const pf = o.platform ? `, platform ${o.platform.number} (tentative)` : '';
    return `${o.rank}. ${o.trainNo} ${o.trainName}: departs ${hhmm(o.departure.projected)}, arrives ${hhmm(o.arrival.projected)}${dayShift(o)}, ${duration(o.durationMin)}, ${seatLine(o)}, ${cheapest(o)}${pf}. Book: ${o.bookUrl}`;
  });
}

/** The WhatsApp list: top 3 only, one short line each. */
export function planBWhatsApp(options: PlanBOption[]): string[] {
  return [...options]
    .sort((x, y) => x.rank - y.rank)
    .slice(0, 3)
    .map((o, i) => {
      const seat = o.seats[0] ? `${o.seats[0].class} ${o.seats[0].status}` : 'seats unknown';
      const fare = o.fares.length ? `, ${cheapest(o)}` : '';
      return `${i + 1}. ${o.trainNo} ${o.trainName}, dep ${hhmm(o.departure.projected)} → arr ${hhmm(o.arrival.projected)}${dayShift(o)}, ${seat}${fare}`;
    });
}

function planBHtml(options: PlanBOption[]): string {
  const rows = options
    .map((o) => {
      const seats =
        o.seats.map((x) => `${esc(x.class)} ${esc(x.status)}`).join('<br>') || 'unknown';
      const asOf = o.seats[0] ? `<br><small>as of ${hhmm(o.seats[0].observedAt)}</small>` : '';
      const fares =
        o.fares
          .map((f) => `${esc(f.class)} ₹${f.totalFare}${f.tatkal ? ' (Tatkal)' : ''}`)
          .join('<br>') || 'unknown';
      const pf = o.platform ? `${esc(o.platform.number)} (tentative)` : '—';
      return `<tr><td>${o.rank}</td><td>${esc(o.trainNo)} ${esc(o.trainName)}</td><td>${hhmm(o.departure.projected)}</td><td>${hhmm(o.arrival.projected)}${esc(dayShift(o))}</td><td>${duration(o.durationMin)}</td><td>${seats}${asOf}</td><td>${fares}</td><td>${pf}</td><td><a href="${esc(o.bookUrl)}">Book on IRCTC</a></td></tr>`;
    })
    .join('');
  return `<h3>Plan B</h3><table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse"><tr><th>#</th><th>Train</th><th>Departs</th><th>Arrives</th><th>Time</th><th>Seats</th><th>Fare</th><th>Platform</th><th></th></tr>${rows}</table><p>Times are projected. Seats and fares are as of the time shown.</p>`;
}

/** How to choose an option, for this recipient. */
function chooseLine(ctx: RenderCtx): string {
  if (ctx.role === 'family')
    return `${ctx.travellerName ?? 'Your family member'} will choose an option; you will be told which train.`;
  return ctx.whatsappConnected
    ? 'To choose, reply 1, 2 or 3 on WhatsApp, or open the journey page.'
    : 'To choose, open the journey page.';
}

export function renderAlert(e: AlertEvent, ctx: RenderCtx): Rendered {
  const subject = headline(e, ctx);
  const facts = factLines(e, ctx);
  const plan = e.kind !== 'ALTERNATIVE_CHOSEN' && e.planB?.options.length ? e.planB.options : [];
  const footer =
    'Train data comes from independent third-party services, not official Indian Railways data.';

  if (e.kind === 'WINDOW_REMINDER') {
    const on = ctx.sender ? waLink(ctx.sender, 'ON') : '';
    const join = ctx.sender && ctx.joinPhrase ? waLink(ctx.sender, ctx.joinPhrase) : '';
    const text = [
      subject,
      'To keep getting alerts on WhatsApp during your journey, send ON to Fog Mode on WhatsApp.',
      on && `Send ON: ${on}`,
      join && `If WhatsApp says you left the trial, first send the join phrase: ${join}`,
      ctx.optOutUrl && `Stop these emails: ${ctx.optOutUrl}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    const html = `<p><strong>${esc(subject)}</strong></p><p>To keep getting alerts on WhatsApp during your journey, send ON to Fog Mode on WhatsApp.</p>${on ? `<p><a href="${esc(on)}">Send ON on WhatsApp</a></p>` : ''}${join ? `<p>If WhatsApp says you left the trial, <a href="${esc(join)}">send the join phrase</a> first.</p>` : ''}${ctx.optOutUrl ? `<p><small><a href="${esc(ctx.optOutUrl)}">Stop these emails</a></small></p>` : ''}`;
    return {
      subject,
      text,
      html,
      short: `${subject}. Reply ON to keep alerts on.`,
      vars: { '1': subject, '2': 'Reply ON to keep alerts on.' },
    };
  }

  const text = [
    subject,
    facts.join('\n'),
    plan.length ? ['Plan B:', ...planBText(plan), chooseLine(ctx)].join('\n') : '',
    ctx.voiceNote ? `🔊 Hindi voice note: listen on the journey page, ${e.journeyUrl}` : '',
    `Journey: ${e.journeyUrl}`,
    footer,
    ctx.optOutUrl ? `Stop these emails: ${ctx.optOutUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const html = [
    `<p><strong>${esc(subject)}</strong></p>`,
    `<p>${facts.map(esc).join('<br>')}</p>`,
    plan.length ? `${planBHtml(plan)}<p><strong>${esc(chooseLine(ctx))}</strong></p>` : '',
    ctx.voiceNote
      ? `<p>🔊 <a href="${esc(e.journeyUrl)}">Listen to the Hindi voice note on the journey page</a></p>`
      : '',
    `<p><a href="${esc(e.journeyUrl)}">Open the journey</a></p>`,
    `<p><small>${esc(footer)}</small></p>`,
    ctx.optOutUrl
      ? `<p><small><a href="${esc(ctx.optOutUrl)}">Stop these emails</a></small></p>`
      : '',
  ].join('');
  // WhatsApp stays short: state, key times, one line of why, link; then the top 3 to reply to.
  const waFacts = facts.filter((l) => !l.startsWith('Data:'));
  const details = [...waFacts, `Data ${sourceLine(e.snapshot.leg1, nowOf(e))}.`, e.journeyUrl].join(
    ' ',
  );
  const top = plan.length ? planBWhatsApp(plan) : [];
  const ask =
    ctx.role === 'family'
      ? `${ctx.travellerName ?? 'Your family member'} will choose.`
      : `Reply ${top
          .map((_, i) => i + 1)
          .join(', ')
          .replace(/, (\d)$/, ' or $1')}.`;
  const list = top.length ? `\n\nPlan B:\n${top.join('\n')}\n${ask}` : '';
  return {
    subject,
    text,
    html,
    short: `${subject}\n${details}${list}`,
    vars: {
      '1': subject,
      '2': top.length ? `${details} Plan B: ${top.join(' ')} ${ask}` : details,
    },
  };
}
