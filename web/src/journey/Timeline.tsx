import type { RiskSnapshot } from '@fogmode/core';
import { delayLabel, istTime, STOPPED_LABEL, trendLabel, trendMin } from './format';
import { layoutTimeline, type Span } from './layout';

const css = (s: Span) => ({ left: `${s.from}%`, width: `${Math.max(0, s.to - s.from)}%` });

/** Two bars on ONE time axis. The coloured block between them is the gap you have left. */
type Stopped = 'cancelled' | 'short-terminated' | null;

export function Timeline({
  s,
  stopped,
  held = false,
}: {
  s: RiskSnapshot;
  stopped: { 1: Stopped; 2: Stopped };
  /** The confirmed state is being held against this reading: the gap is shown neutral so it cannot contradict the badge. */
  held?: boolean;
}) {
  const tone = held ? 'HELD' : s.state;
  const t = layoutTimeline(s);
  const gap = Math.round(t.gapMinutes);
  const need = s.transferMin;
  // A cancelled or short-terminated leg has no real time at the interchange, so there is no gap to show.
  const off = stopped[1]
    ? { n: 1 as const, train: s.leg1.trainNo, why: stopped[1] }
    : stopped[2]
      ? { n: 2 as const, train: s.leg2.trainNo, why: stopped[2] }
      : null;
  const offText =
    off &&
    `No connection: ${off.train} ${off.why === 'cancelled' ? 'is cancelled' : 'terminates early'}.`;
  const trend1 = trendLabel(trendMin(s.leg1));
  const summary = offText
    ? `${offText} Leg 1 ${s.leg1.trainNo}, leg 2 ${s.leg2.trainNo}.`
    : `Leg 1, train ${s.leg1.trainNo}, arrives ${istTime(s.leg1.projected)} (timetable ${istTime(s.leg1.scheduled)}). ` +
      `Leg 2, train ${s.leg2.trainNo}, leaves ${istTime(s.leg2.projected)} (timetable ${istTime(s.leg2.scheduled)}). ` +
      `Gap ${gap} minutes, ${need} needed.`;
  return (
    <figure className="tl" role="img" aria-label={summary}>
      <div className="tl-axis" aria-hidden="true">
        {t.ticks.map((k) => (
          <span key={k.ms} style={{ left: `${k.pct}%` }}>
            {istTime(new Date(k.ms).toISOString())}
          </span>
        ))}
      </div>

      <div className="tl-row" aria-hidden="true">
        <div className={`tl-bar tl-leg1${stopped[1] ? ' tl-stopped' : ''}`} style={css(t.leg1)} />
        {t.leg1Late && <div className="tl-late" style={css(t.leg1Late)} />}
        <div className="tl-unc" style={css(t.leg1Uncertainty)} />
        <div className="tl-mark" style={{ left: `${t.leg1ScheduledAt}%` }} />
        <span
          className="tl-tag"
          style={{ left: `${t.leg1ProjectedAt}%`, transform: 'translateX(-100%)' }}
        >
          {stopped[1]
            ? `${s.leg1.trainNo} ${STOPPED_LABEL[stopped[1]].toLowerCase()}`
            : `${s.leg1.trainNo} arrives ${istTime(s.leg1.projected)}`}
        </span>
      </div>

      <div className="tl-row tl-gaprow" aria-hidden="true">
        <div className="tl-transfer" style={css(t.transferZone)} />
        {t.gap && !off && <div className={`tl-gap tl-gap-${tone}`} style={css(t.gap)} />}
      </div>

      <div className="tl-row" aria-hidden="true">
        <div className={`tl-bar tl-leg2${stopped[2] ? ' tl-stopped' : ''}`} style={css(t.leg2)} />
        <div className="tl-unc" style={css(t.leg2Uncertainty)} />
        <div className="tl-mark" style={{ left: `${t.leg2ScheduledAt}%` }} />
        <span className="tl-tag" style={{ left: `${t.leg2ProjectedAt}%` }}>
          {stopped[2]
            ? `${s.leg2.trainNo} ${STOPPED_LABEL[stopped[2]].toLowerCase()}`
            : `${s.leg2.trainNo} leaves ${istTime(s.leg2.projected)}`}
        </span>
      </div>

      <figcaption>
        {offText ? (
          <strong className="gapnum gap-CANCELLED">{offText}</strong>
        ) : (
          <>
            <strong className={`gapnum gap-${tone}`}>
              {gap >= 0 ? `Gap ${gap} min` : `Short by ${-gap} min`}
            </strong>{' '}
            (you need {need} min to change trains)
          </>
        )}
        <ul className="legend">
          <li>
            <i className="sw sw-leg1" /> Leg 1 {s.leg1.trainNo}:{' '}
            {stopped[1] ? (
              STOPPED_LABEL[stopped[1]]
            ) : (
              <>
                timetable {istTime(s.leg1.scheduled)}, expected {istTime(s.leg1.projected)} (
                {delayLabel(s.leg1.delayMin)} now{trend1 && `, ${trend1}`})
              </>
            )}
          </li>
          <li>
            <i className="sw sw-leg2" /> Leg 2 {s.leg2.trainNo}:{' '}
            {stopped[2] ? (
              STOPPED_LABEL[stopped[2]]
            ) : (
              <>
                timetable {istTime(s.leg2.scheduled)}, expected {istTime(s.leg2.projected)} (
                {delayLabel(s.leg2.delayMin)})
              </>
            )}
          </li>
          <li>
            <i className="sw sw-late" /> time beyond the timetable &nbsp;{' '}
            <i className="sw sw-unc" /> uncertainty &nbsp; <i className="sw sw-transfer" /> time you
            need to change
          </li>
        </ul>
      </figcaption>
    </figure>
  );
}
