import type { RiskSnapshot } from '@fogmode/core';
import { delayLabel, istTime } from './format';
import { layoutTimeline, type Span } from './layout';

const css = (s: Span) => ({ left: `${s.from}%`, width: `${Math.max(0, s.to - s.from)}%` });

/** Two bars on ONE time axis. The coloured block between them is the gap you have left. */
export function Timeline({ s }: { s: RiskSnapshot }) {
  const t = layoutTimeline(s);
  const gap = Math.round(t.gapMinutes);
  const need = s.transferMin;
  const summary =
    `Leg 1, train ${s.leg1.trainNo}, arrives ${istTime(s.leg1.projected)} (timetable ${istTime(s.leg1.scheduled)}). ` +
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
        <div className="tl-bar tl-leg1" style={css(t.leg1)} />
        {t.leg1Late && <div className="tl-late" style={css(t.leg1Late)} />}
        <div className="tl-unc" style={css(t.leg1Uncertainty)} />
        <div className="tl-mark" style={{ left: `${t.leg1ScheduledAt}%` }} />
        <span
          className="tl-tag"
          style={{ left: `${t.leg1ProjectedAt}%`, transform: 'translateX(-100%)' }}
        >
          {s.leg1.trainNo} arrives {istTime(s.leg1.projected)}
        </span>
      </div>

      <div className="tl-row tl-gaprow" aria-hidden="true">
        <div className="tl-transfer" style={css(t.transferZone)} />
        {t.gap && <div className={`tl-gap tl-gap-${s.state}`} style={css(t.gap)} />}
      </div>

      <div className="tl-row" aria-hidden="true">
        <div className="tl-bar tl-leg2" style={css(t.leg2)} />
        <div className="tl-unc" style={css(t.leg2Uncertainty)} />
        <div className="tl-mark" style={{ left: `${t.leg2ScheduledAt}%` }} />
        <span className="tl-tag" style={{ left: `${t.leg2ProjectedAt}%` }}>
          {s.leg2.trainNo} leaves {istTime(s.leg2.projected)}
        </span>
      </div>

      <figcaption>
        <strong className={`gapnum gap-${s.state}`}>
          {gap >= 0 ? `Gap ${gap} min` : `Short by ${-gap} min`}
        </strong>{' '}
        (you need {need} min to change trains)
        <ul className="legend">
          <li>
            <i className="sw sw-leg1" /> Leg 1 {s.leg1.trainNo}: timetable{' '}
            {istTime(s.leg1.scheduled)}, expected {istTime(s.leg1.projected)} (
            {delayLabel(s.leg1.delayMin)})
          </li>
          <li>
            <i className="sw sw-leg2" /> Leg 2 {s.leg2.trainNo}: timetable{' '}
            {istTime(s.leg2.scheduled)}, expected {istTime(s.leg2.projected)} (
            {delayLabel(s.leg2.delayMin)})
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
