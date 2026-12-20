import { lazy, Suspense, useState } from 'react';
import type { PlanB, PlanBOption, RouteResponse } from '@fogmode/core';
import { istDateTime, istTime } from './format';
import { cheapestFare, dayShift, durationLabel, SCORE_PARTS, scorePct, seatTone } from './planb';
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

function Card({
  o,
  now,
  name,
  loadRoute,
}: {
  o: PlanBOption;
  now: number;
  name: (code: string) => string;
  loadRoute?: RouteLoader;
}) {
  const cheap = cheapestFare(o.fares);
  const shift = dayShift(o.departure.projected, o.arrival.projected);
  return (
    <li className={`pb-card${o.rank === 1 ? ' pb-best' : ''}`}>
      <header className="pb-head">
        <span className="pb-rank" aria-label={`Option ${o.rank}`}>
          {o.rank}
        </span>
        <div>
          <h4>
            {o.trainNo} {o.trainName}
          </h4>
          <p className="muted small">
            {name(o.boardAt)} → {name(o.alightAt)}
          </p>
        </div>
      </header>

      <p className="pb-times">
        <span>
          Leaves <strong>{istTime(o.departure.projected)}</strong>
        </span>
        <span aria-hidden="true">→</span>
        <span>
          Arrives <strong>{istTime(o.arrival.projected)}</strong>
          {shift && <span className="pb-shift"> {shift}</span>}
        </span>
        <span className="muted small">{durationLabel(o.durationMin)}</span>
      </p>
      <p className="muted small">
        Times expected, timetable {istTime(o.departure.scheduled)}.{' '}
        <SourceAge source={o.departure.source} at={o.departure.observedAt} now={now} />
      </p>

      <dl className="pb-facts">
        <dt>Seats</dt>
        <dd>
          {o.seats.length === 0 ? (
            <span className="muted">Unknown</span>
          ) : (
            <span className="pb-chips">
              {o.seats.map((s) => (
                <span key={s.class} className={`pb-chip pb-${seatTone(s.type)}`}>
                  {s.class} {s.status}
                </span>
              ))}{' '}
              <SourceAge source={o.seats[0]!.source} at={o.seats[0]!.observedAt} now={now} />
            </span>
          )}
          {o.vacantBerths && (
            <span className="small">
              {' '}
              · {o.vacantBerths.total} vacant berths after chart ({o.vacantBerths.phase}){' '}
              <SourceAge source={o.vacantBerths.source} at={o.vacantBerths.observedAt} now={now} />
            </span>
          )}
        </dd>

        <dt>Fare</dt>
        <dd>
          {o.fares.length === 0 ? (
            <span className="muted">Unknown</span>
          ) : (
            <>
              {cheap && (
                <strong>
                  from ₹{cheap.totalFare} ({cheap.class})
                </strong>
              )}{' '}
              <span className="small muted">
                {o.fares
                  .map((f) => `${f.class} ₹${f.totalFare}${f.tatkal ? ' Tatkal' : ''}`)
                  .join(' · ')}
              </span>{' '}
              <SourceAge source={o.fares[0]!.source} at={o.fares[0]!.observedAt} now={now} />
            </>
          )}
        </dd>

        <dt>Platform</dt>
        <dd>
          {o.platform ? (
            <>
              <strong>{o.platform.number}</strong> <span className="small">(tentative)</span>{' '}
              <SourceAge source={o.platform.source} at={o.platform.observedAt} now={now} />
            </>
          ) : (
            <span className="muted">Not announced</span>
          )}
        </dd>

        {o.coach && (
          <>
            <dt>
              Coach order
              {o.coach.platform && o.coach.platform !== o.platform?.number
                ? ` (layout is for platform ${o.coach.platform})`
                : o.platform
                  ? ` on platform ${o.platform.number}`
                  : ''}
            </dt>
            <dd>
              <span className="pb-formation">{o.coach.formation.split('-').join(' · ')}</span>{' '}
              <SourceAge source={o.coach.source} at={o.coach.observedAt} now={now} />
            </dd>
          </>
        )}
      </dl>

      {o.why.length > 0 && (
        <ul className="pb-why">
          {o.why.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {o.warnings.length > 0 && (
        <ul className="pb-warn">
          {o.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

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

      {o.stops.length > 0 && (
        <details className="pb-stops">
          <summary>Route: {o.stops.length} stops</summary>
          <p className="small">{o.stops.map((s) => s.name).join(' → ')}</p>
        </details>
      )}

      {loadRoute && <MapToggle o={o} load={loadRoute} />}

      <a className="pb-book" href={o.bookUrl} target="_blank" rel="noopener noreferrer">
        Book on IRCTC ↗
      </a>
    </li>
  );
}

/** Ranked Plan B cards. Every value carries its source and age; platforms are always tentative. */
export function PlanBPanel({
  planB,
  now,
  name = (c) => c,
  loadRoute,
}: {
  planB: PlanB;
  now: number;
  name?: (code: string) => string;
  /** Fetches a train's route for the map; omit to hide the map button. */
  loadRoute?: RouteLoader;
}) {
  const options = [...planB.options].sort((a, b) => a.rank - b.rank);
  return (
    <section className="planb-panel" aria-label="Plan B">
      <h3>Plan B: {options.length} other trains</h3>
      <p className="muted small">
        Built {istDateTime(planB.generatedAt)} IST when the connection became{' '}
        {planB.trigger.state === 'CANCELLED' ? 'cancelled' : 'likely missed'}. Best option first.
        Booking happens on IRCTC; Fog Mode never books for you.
      </p>
      <ol className="pb-list">
        {options.map((o) => (
          <Card key={o.trainNo} o={o} now={now} name={name} loadRoute={loadRoute} />
        ))}
      </ol>
    </section>
  );
}
