import { lazy, Suspense, useState } from 'react';
import type { PlanB, PlanBOption, RouteResponse } from '@fogmode/core';
import { istDateTime, istTime } from './format';
import { ageLabel } from './format';
import {
  chipsFor,
  dayShift,
  durationLabel,
  filterSort,
  SCORE_PARTS,
  scorePct,
  spareMin,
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

function Chip({
  c,
  now,
  replay,
  noSeats,
}: {
  c: ClassChip;
  now: number;
  replay: boolean;
  noSeats: boolean;
}) {
  const seat = c.seat;
  const tone = seat?.label.tone ?? 'unknown';
  return (
    <li className={`pb-cls pb-${noSeats ? 'fareonly' : tone}`}>
      {!noSeats && (
        <span className="pb-cls-age">
          {seat
            ? replay
              ? `as recorded at ${istTime(seat.observedAt)}`
              : `updated ${ageLabel(seat.observedAt, now)}`
            : 'no seat data'}
        </span>
      )}
      <span className="pb-cls-top">
        <strong>{c.class}</strong>
        {c.fare !== undefined && <span>₹{c.fare}</span>}
        {c.tatkal && <span className="pb-tatkal">Tatkal</span>}
      </span>
      {!noSeats && <span className="pb-cls-seat">{seat?.label.text ?? 'Unknown'}</span>}
    </li>
  );
}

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
  onChoose?: (option: 1 | 2 | 3) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chooseError, setChooseError] = useState('');
  const chips = chipsFor(o);
  const noSeats = o.seats.length === 0;
  const shift = dayShift(o.departure.projected, o.arrival.projected);
  const spare = legArrival ? spareMin(legArrival, o.departure.projected) : undefined;
  const notes = [...o.why, ...o.warnings];
  return (
    <li className={`pb-card${o.rank === 1 ? ' pb-best' : ''}${chosen ? ' pb-chosen' : ''}`}>
      <header className="pb-row1">
        <span className="pb-rank" aria-label={`Option ${o.rank}`}>
          {o.rank}
        </span>
        <button
          className="pb-title"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={`${o.trainNo} ${o.trainName}, ${open ? 'hide' : 'show'} details`}
        >
          <strong>
            {o.trainNo} {o.trainName}
          </strong>
          <span className="pb-chev" aria-hidden="true">
            {open ? '⌄' : '›'}
          </span>
        </button>
        <span className="pb-score-pill" title="Match score out of 100">
          {scorePct(o.score.total)}/100
        </span>
      </header>

      <div className="pb-row2">
        <span className="pb-time">
          <strong>{istTime(o.departure.projected)}</strong>
          <small>{o.boardAt}</small>
        </span>
        <span className="pb-dur">{durationLabel(o.durationMin)}</span>
        <span className="pb-time pb-time-end">
          <strong>
            {istTime(o.arrival.projected)}
            {shift && <em className="pb-shift"> {shift}</em>}
          </strong>
          <small>{o.alightAt}</small>
        </span>
      </div>

      {chips.length > 0 ? (
        <>
          <ul className="pb-classes" aria-label="Classes, fares and seats">
            {chips.map((c) => (
              <Chip key={c.class} c={c} now={now} replay={replay} noSeats={noSeats} />
            ))}
          </ul>
          {noSeats && (
            <p className="muted small pb-noseats">
              Seat status not available for this train today (irctc.dev).
            </p>
          )}
        </>
      ) : (
        <p className="muted small">No fare or seat data for this train.</p>
      )}

      {chosen && <p className="pb-yours">✓ Your choice</p>}
      {onChoose && o.rank <= 3 && !chosen && (
        <>
          <button
            className="pb-choose"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setChooseError('');
              try {
                await onChoose(o.rank as 1 | 2 | 3);
              } catch (e) {
                setChooseError((e as Error).message);
              }
              setBusy(false);
            }}
          >
            {busy ? 'Saving…' : `I'll take option ${o.rank}`}
          </button>
          {chooseError && (
            <p role="alert" className="error small">
              {chooseError}
            </p>
          )}
        </>
      )}
      <p className="pb-row4 small">
        {o.platform ? (
          <>
            Platform <strong>{o.platform.number}</strong> (tentative)
          </>
        ) : (
          <>Platform not announced</>
        )}
        {spare !== undefined && (
          <>
            {' · '}
            {spare >= 0 ? `${spare} min` : `${-spare} min before`} at {name(o.boardAt)}
            {spare >= 0 ? ' after train 1' : ''}
          </>
        )}
      </p>

      {open && (
        <div className="pb-more">
          {o.coach && (
            <p className="small">
              <strong>
                Coach order
                {o.coach.platform && o.coach.platform !== o.platform?.number
                  ? ` (layout is for platform ${o.coach.platform})`
                  : o.platform
                    ? ` on platform ${o.platform.number}`
                    : ''}
              </strong>
              <br />
              <span className="pb-formation">{o.coach.formation.split('-').join(' · ')}</span>{' '}
              <SourceAge source={o.coach.source} at={o.coach.observedAt} now={now} />
            </p>
          )}
          {o.vacantBerths && (
            <p className="small">
              {o.vacantBerths.total} vacant berths after chart ({o.vacantBerths.phase}){' '}
              <SourceAge source={o.vacantBerths.source} at={o.vacantBerths.observedAt} now={now} />
            </p>
          )}

          {o.stops.length > 0 && (
            <details className="pb-stops">
              <summary>Route: {o.stops.length} stops</summary>
              <p className="small">{o.stops.map((s) => s.name).join(' → ')}</p>
            </details>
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
                  Platform is tentative.{' '}
                  <SourceAge source={o.platform.source} at={o.platform.observedAt} now={now} />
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
  onChoose?: (option: 1 | 2 | 3) => Promise<void>;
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
