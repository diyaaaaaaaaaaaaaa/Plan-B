import { lazy, Suspense, useState } from 'react';
import type { PlanB, PlanBOption, RouteResponse } from '@fogmode/core';
import { istDateTime, istTime } from './format';
import { ageLabel } from './format';
import {
  chipsFor,
  dayShift,
  durationShort,
  filterSort,
  platformLine,
  SCORE_PARTS,
  seatsLine,
  spareLine,
  scorePct,
  type ClassChip,
  type SortKey,
} from './planb';
import { SourceAge } from './SourceAge';

// MapLibre is only downloaded when someone opens a map.
const RouteMap = lazy(() => import('./RouteMap').then((m) => ({ default: m.RouteMap })));
const MAP_KEY = import.meta.env.VITE_MAP_API_KEY as string | undefined;
export type RouteLoader = (trainNo: string) => Promise<RouteResponse>;

function MapToggle({ o, load }: { o: PlanBOption; load: RouteLoader }) {
  const [open, setOpen] = useState(false);
  const [route, setRoute] = useState<RouteResponse | null>(null);
  const [error, setError] = useState('');
  const toggle = async () => {
    if (open) return setOpen(false);
    setOpen(true);
    if (!route)
      try {
        setRoute(await load(o.trainNo));
        setError('');
      } catch (e) {
        setError((e as Error).message);
      }
  };
  return (
    <div className="pb-map">
      <button className="ghost" onClick={toggle} aria-expanded={open}>
        {open ? 'Hide route map' : 'Show route on map'}
      </button>
      {open &&
        (!MAP_KEY ? (
          <p className="muted small">The map is not set up here (no map key).</p>
        ) : error ? (
          <p className="error small">Could not load the route: {error}</p>
        ) : !route ? (
          <p className="muted small">Loading route…</p>
        ) : (
          <Suspense fallback={<p className="muted small">Loading map…</p>}>
            <RouteMap route={route} boardAt={o.boardAt} alightAt={o.alightAt} apiKey={MAP_KEY} />
          </Suspense>
        ))}
    </div>
  );
}

function Chip({ c, now, replay }: { c: ClassChip; now: number; replay: boolean }) {
  const label = c.seat?.label;
  const tone = label?.tone ?? 'unknown';
  return (
    <li className="pb-cell">
      <span className="pb-cls-age">
        {c.seat
          ? replay
            ? `as recorded at ${istTime(c.seat.observedAt)}`
            : ageLabel(c.seat.observedAt, now)
          : '\u00a0'}
      </span>
      <span className={`pb-cls pb-${tone}`}>
        <span className="pb-cls-top">
          <strong>
            {c.class}
            {c.tatkal && <span className="pb-tatkal">Tatkal</span>}
          </strong>
          <span>{c.fare !== undefined ? `₹${c.fare}` : '₹ —'}</span>
        </span>
        <span className="pb-cls-seat">{label?.text ?? '—'}</span>
        <span className="pb-cls-note">{label?.note ?? 'No seat data'}</span>
      </span>
    </li>
  );
}

/** Every option renders this same template, in this order; missing data shows a placeholder, never a missing row. */
function Card({
  o,
  now,
  name,
  loadRoute,
  legArrival,
  replay,
  chosen,
  onChoose,
}: {
  o: PlanBOption;
  now: number;
  name: (code: string) => string;
  loadRoute?: RouteLoader;
  legArrival?: string;
  replay: boolean;
  chosen: boolean;
  onChoose?: (option: number) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chooseError, setChooseError] = useState('');
  const chips = chipsFor(o);
  const shift = dayShift(o.departure.projected, o.arrival.projected);
  const notes = [seatsLine(o, now, replay), ...o.why, ...o.warnings];
  return (
    <li className={`pb-card${chosen ? ' pb-chosen' : ''}`}>
      {/* header: rank, number, name; Details; score */}
      <header className="pb-row1">
        <h4 className="pb-title">
          <span className="pb-rankno">{o.rank}.</span> {o.trainNo} {o.trainName}
        </h4>
        <button
          className="pb-details"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={`${o.trainNo} ${o.trainName}, ${open ? 'hide' : 'show'} details`}
        >
          Details
        </button>
        <span className="pb-score-pill" title="Match score out of 100">
          {scorePct(o.score.total)}/100
        </span>
      </header>

      {/* times, one line */}
      <div className="pb-row2">
        <strong>{istTime(o.departure.projected)}</strong>
        <span className="pb-stn">{o.boardAt}</span>
        <span className="pb-line" aria-hidden="true" />
        <span className="pb-dur">{durationShort(o.durationMin)}</span>
        <span className="pb-line" aria-hidden="true" />
        <span className="pb-arr">
          <strong>{istTime(o.arrival.projected)}</strong>
          {shift && <em className="pb-shift">{shift}</em>}
        </span>
        <span className="pb-stn">{o.alightAt}</span>
      </div>

      {/* classes: always a chip row */}
      <ul className="pb-classes" aria-label="Classes, fares and seats">
        {chips.length > 0 ? (
          chips.map((c) => <Chip key={c.class} c={c} now={now} replay={replay} />)
        ) : (
          <li className="pb-cell">
            <span className="pb-cls-age">&nbsp;</span>
            <span className="pb-cls pb-unknown pb-nofare">
              <span className="pb-cls-seat">Fares not recorded</span>
            </span>
          </li>
        )}
      </ul>

      {/* one grey line: platform, time at the interchange; the choose action on its right */}
      <div className="pb-foot">
        <p className="pb-row4">
          {platformLine(o)} · {spareLine(name(o.boardAt), legArrival, o.departure.projected)}
        </p>
        {chosen ? (
          <span className="pb-yours">✓ Your choice</span>
        ) : onChoose ? (
          <button
            className="pb-choose"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setChooseError('');
              try {
                await onChoose(o.rank);
              } catch (e) {
                setChooseError((e as Error).message);
              }
              setBusy(false);
            }}
          >
            {busy ? 'Saving…' : "I'll take this train"}
          </button>
        ) : null}
      </div>
      {chooseError && (
        <p role="alert" className="error small">
          {chooseError}
        </p>
      )}

      {open && (
        <div className="pb-more">
          <p className="small">
            <strong>
              Coach order
              {o.coach?.platform && o.coach.platform !== o.platform?.number
                ? ` (layout is for platform ${o.coach.platform})`
                : o.coach && o.platform
                  ? ` on platform ${o.platform.number}`
                  : ''}
            </strong>
            <br />
            {o.coach ? (
              <>
                <span className="pb-formation">{o.coach.formation.split('-').join(' · ')}</span>{' '}
                <SourceAge source={o.coach.source} at={o.coach.observedAt} now={now} />
              </>
            ) : (
              <span className="muted">Coach order not available</span>
            )}
          </p>

          {o.stops.length > 0 ? (
            <details className="pb-stops">
              <summary>Route: {o.stops.length} stops</summary>
              <p className="small">{o.stops.map((s) => s.name).join(' → ')}</p>
            </details>
          ) : (
            <p className="small muted">Route not available</p>
          )}
          {loadRoute && <MapToggle o={o} load={loadRoute} />}

          <details className="pb-score">
            <summary>
              Why rank {o.rank}? Score {scorePct(o.score.total)}/100
            </summary>
            <ul>
              {SCORE_PARTS.map((p) => (
                <li key={p.key}>
                  <span>{p.label}</span>
                  <span className="pb-bar" aria-hidden="true">
                    <i style={{ width: `${scorePct(o.score[p.key])}%` }} />
                  </span>
                  <span>{scorePct(o.score[p.key])}</span>
                </li>
              ))}
            </ul>
            <p className="muted small">
              Each part is 0–100; arrival time counts most, then seats, fare and transfer.
            </p>
          </details>

          <details className="pb-notes">
            <summary>Data notes ({notes.length + 1})</summary>
            <ul className="small">
              <li>
                Times are expected; timetable departure {istTime(o.departure.scheduled)}.{' '}
                <SourceAge source={o.departure.source} at={o.departure.observedAt} now={now} />
              </li>
              {o.platform && (
                <li>
                  Platform is expected, not confirmed.{' '}
                  <SourceAge source={o.platform.source} at={o.platform.observedAt} now={now} />
                </li>
              )}
              {o.vacantBerths && (
                <li>
                  {o.vacantBerths.total} vacant berths after chart ({o.vacantBerths.phase}).{' '}
                  <SourceAge
                    source={o.vacantBerths.source}
                    at={o.vacantBerths.observedAt}
                    now={now}
                  />
                </li>
              )}
              {notes.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </details>

          <a className="pb-book" href={o.bookUrl} target="_blank" rel="noopener noreferrer">
            Book on IRCTC ↗
          </a>
        </div>
      )}
    </li>
  );
}

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'best', label: 'Best match' },
  { key: 'departure', label: 'Departure' },
  { key: 'fare', label: 'Fare' },
];

/** Ranked Plan B cards. Every value carries its source and age; platforms are always tentative. */
export function PlanBPanel({
  planB,
  now,
  name = (c) => c,
  loadRoute,
  legArrival,
  replay = false,
  chosenTrainNo,
  onChoose,
}: {
  planB: PlanB;
  now: number;
  name?: (code: string) => string;
  /** Fetches a train's route for the map; omit to hide the map button. */
  loadRoute?: RouteLoader;
  /** Projected arrival of train 1 at the interchange, for "spare time" (omitted = not shown). */
  legArrival?: string;
  /** Replay: chips say "as recorded at HH:MM" instead of "updated X ago". */
  replay?: boolean;
  /** Train the traveller already chose (marks its card). */
  chosenTrainNo?: string;
  /** Saves "option n"; omit to hide the choose buttons. */
  onChoose?: (option: number) => Promise<void>;
}) {
  const [availableOnly, setAvailableOnly] = useState(false);
  const [acOnly, setAcOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>('best');
  const shown = filterSort(planB.options, { availableOnly, acOnly, sort });
  return (
    <section className="planb-panel" aria-label="Plan B">
      <h3>Plan B: {planB.options.length} other trains</h3>
      <p className="muted small">
        Built {istDateTime(planB.generatedAt)} IST when the connection became{' '}
        {planB.trigger.state === 'CANCELLED' ? 'cancelled' : 'likely missed'}. Best option first.
        Booking happens on IRCTC; Fog Mode never books for you.
      </p>
      <div className="pb-filters" role="group" aria-label="Filter and sort">
        <button
          className={`pb-toggle${availableOnly ? ' on' : ''}`}
          aria-pressed={availableOnly}
          onClick={() => setAvailableOnly(!availableOnly)}
        >
          Available only
        </button>
        <button
          className={`pb-toggle${acOnly ? ' on' : ''}`}
          aria-pressed={acOnly}
          onClick={() => setAcOnly(!acOnly)}
        >
          AC only
        </button>
        <label className="pb-sort">
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            {SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="muted">No train matches these filters. Turn one off to see all.</p>
      ) : (
        <ol className="pb-list">
          {shown.map((o) => (
            <Card
              key={o.trainNo}
              o={o}
              now={now}
              name={name}
              loadRoute={loadRoute}
              legArrival={legArrival}
              replay={replay}
              chosen={o.trainNo === chosenTrainNo}
              onChoose={onChoose}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
