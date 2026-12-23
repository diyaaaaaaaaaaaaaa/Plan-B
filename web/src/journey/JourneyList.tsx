import { useEffect, useState } from 'react';
import type { JourneySummary } from '@fogmode/core';
import { listJourneys } from './api';
import { ageLabel, STATE_LABEL } from './format';
import { Mascot, moodFor, type Mood } from '../Mascot';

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
  const active = items?.filter((j) => j.status === 'active') ?? [];
  const worst =
    active.find((j) => j.currentState === 'LIKELY_MISSED' || j.currentState === 'CANCELLED') ??
    active.find((j) => j.currentState === 'AT_RISK');
  const mood: Mood = error
    ? 'shocked'
    : !items
      ? 'thinking'
      : items.length === 0
        ? 'waving'
        : active.length === 0
          ? 'sleepy'
          : moodFor(worst?.currentState);
  const line = error
    ? 'I can’t reach the Fog Mode servers right now. Check your internet and try again.'
    : !items
      ? 'Checking on your trains…'
      : items.length === 0
        ? 'Namaste! Add your two trains and I’ll watch the connection for you.'
        : active.length === 0
          ? 'No trip is being watched right now. Add one and I’ll wake up.'
          : worst
            ? worst.currentState === 'AT_RISK'
              ? 'One connection is getting tight. I’m watching closely.'
              : 'A connection looks likely to be missed. Open it for your Plan B.'
            : 'All your connections look fine. Relax, I’m on watch.';
  return (
    <section>
      <div className={`greet greet-${mood}`}>
        <Mascot mood={mood} size={96} />
        <div>
          <p className="greet-hi">Hi, I’m Dhundhu</p>
          <p className="greet-line">{line}</p>
        </div>
      </div>

      {items?.length === 0 && (
        <ol className="howto">
          <li>
            <b>Add your trip</b>
            <span>Train 1, the change station, train 2.</span>
          </li>
          <li>
            <b>I watch it live</b>
            <span>Running status, delays and cancellations.</span>
          </li>
          <li>
            <b>You hear early</b>
            <span>WhatsApp + email, with a ranked Plan B.</span>
          </li>
        </ol>
      )}

      <div className="row listhead">
        <h2>Your trips</h2>
        <a className="btn" href="#/journeys/new">
          + Add trip
        </a>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!items && !error && (
        <ul className="cards">
          <li className="skeleton" />
          <li className="skeleton" />
        </ul>
      )}
      <ul className="cards">
        {items?.map((j) => (
          <li key={j.id}>
            <a
              className={`card ticket ticket-${j.status === 'active' ? (j.currentState ?? 'NONE') : 'NONE'}`}
              href={`#/journeys/${j.id}`}
            >
              <div className="ticket-top">
                <StateBadge state={j.status === 'active' ? j.currentState : undefined} />
                {j.mode === 'replay' && <span className="tag-replay">REPLAY</span>}
              </div>
              <div className="ticket-route">
                <div>
                  <b>{j.leg1.from}</b>
                  <small>{j.leg1.trainNo}</small>
                </div>
                <i aria-hidden="true">🚆</i>
                <div>
                  <b>{j.leg1.to}</b>
                  <small>change</small>
                </div>
                <i aria-hidden="true">🚆</i>
                <div>
                  <b>{j.leg2.to}</b>
                  <small>{j.leg2.trainNo}</small>
                </div>
              </div>
              <div className="ticket-foot muted">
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
