import { useEffect, useState } from 'react';
import type { JourneySummary } from '@fogmode/core';
import { listJourneys } from './api';
import { ageLabel, STATE_LABEL } from './format';

export function StateBadge({ state }: { state?: JourneySummary['currentState'] }) {
  return state ? (
    <span className={`badge badge-${state}`}>{STATE_LABEL[state]}</span>
  ) : (
    <span className="badge badge-NONE">Waiting for first reading</span>
  );
}

export function JourneyList() {
  const [items, setItems] = useState<JourneySummary[] | null>(null);
  const [error, setError] = useState('');
  const now = Date.now();
  useEffect(() => {
    listJourneys().then(
      (r) => setItems(r.journeys),
      (e: Error) => setError(e.message),
    );
  }, []);
  return (
    <section>
      <div className="row">
        <h2>Your journeys</h2>
        <a className="btn" href="#/journeys/new">
          New journey
        </a>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!items && !error && <p>Loading…</p>}
      {items?.length === 0 && <p>No journeys yet. Add one to start watching your connection.</p>}
      <ul className="cards">
        {items?.map((j) => (
          <li key={j.id}>
            <a className="card" href={`#/journeys/${j.id}`}>
              <div className="row">
                <strong>
                  {j.leg1.trainNo} {j.leg1.from}→{j.leg1.to}, then {j.leg2.trainNo} {j.leg2.from}→
                  {j.leg2.to}
                </strong>
                <StateBadge state={j.status === 'active' ? j.currentState : undefined} />
              </div>
              <div className="muted">
                {j.mode === 'replay' && <span className="tag-replay">REPLAY</span>}
                {j.leg1.startDate}
                {j.status !== 'active' && ` · ${j.status === 'cancelled' ? 'stopped' : j.status}`}
                {j.familyContactName && ` · alerts also to ${j.familyContactName}`}
                {j.currentStateAt &&
                  j.status === 'active' &&
                  ` · updated ${ageLabel(j.currentStateAt, now)}`}
              </div>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
