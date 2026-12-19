import { useCallback, useEffect, useState } from 'react';
import type { GetJourneyResponse, LegSnapshot, ReplayClock } from '@fogmode/core';
import { getJourney, stopJourney } from './api';
import { delayLabel, istDateTime, istTime, STATE_BLURB, STATE_LABEL } from './format';
import { ReplayControls } from './ReplayControls';
import { SourceAge } from './SourceAge';
import { Timeline } from './Timeline';

function LegCard({
  title,
  leg,
  stationName,
  now,
  kind,
}: {
  title: string;
  leg: LegSnapshot;
  stationName: string;
  now: number;
  kind: 'arrives' | 'leaves';
}) {
  return (
    <div className="legcard">
      <h3>{title}</h3>
      <dl>
        <dt>Delay</dt>
        <dd>
          <strong>{delayLabel(leg.delayMin)}</strong>{' '}
          <SourceAge source={leg.source} at={leg.observedAt} now={now} />
        </dd>
        <dt>
          Timetable {kind === 'arrives' ? 'arrival' : 'departure'} at {stationName}
        </dt>
        <dd>{istTime(leg.scheduled)}</dd>
        <dt>Expected (tentative)</dt>
        <dd>
          <strong>{istTime(leg.projected)}</strong>
        </dd>
        <dt>Last report</dt>
        <dd>
          {leg.lastReportedAt ? (
            <>
              {leg.lastReportedStation ? `${leg.lastReportedStation}, ` : ''}
              {istTime(leg.lastReportedAt)} IST
            </>
          ) : (
            'The train has not reported a position'
          )}
        </dd>
      </dl>
    </div>
  );
}

export function JourneyDetail({ id }: { id: string }) {
  const [data, setData] = useState<GetJourneyResponse | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(Date.now());
  const [stopped, setStopped] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getJourney(id));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
    setTick(Date.now());
  }, [id]);

  const replayRunning = data?.replayClock?.running ?? false;
  useEffect(() => {
    void load();
    const t = setInterval(load, replayRunning ? 5_000 : 30_000);
    return () => clearInterval(t);
  }, [load, replayRunning]);

  if (!data) {
    return error ? (
      <section>
        <p role="alert" className="error">
          {error}
        </p>
        <a href="#/journeys">Back to journeys</a>
      </section>
    ) : (
      <p>Loading…</p>
    );
  }

  const { journey: j, latest, history, replayClock } = data;
  // Replay pages measure ages against the replay's own time, never the wall clock.
  const now = replayClock ? Date.parse(replayClock.virtualNow) : tick;
  const names = j.stationNames;
  const ic = names[j.interchange] ?? j.interchange;
  const nm = (code: string) => names[code] ?? code;

  return (
    <section className="detail">
      <p>
        <a href="#/journeys">← All journeys</a>
      </p>
      {replayClock && (
        <ReplayControls
          id={j.id}
          clock={replayClock}
          onClock={(c: ReplayClock) => {
            setData((d) => (d ? { ...d, replayClock: c } : d));
            setTimeout(load, 1500);
          }}
        />
      )}
      <h2>
        {j.leg1.trainNo} {nm(j.leg1.from)} → {nm(j.leg1.to)}, then {j.leg2.trainNo} →{' '}
        {nm(j.leg2.to)}
      </h2>
      <p className="muted">
        Train 1 started {j.leg1.startDate}
        {j.status !== 'active' && ` · journey ${j.status === 'cancelled' ? 'stopped' : j.status}`}
      </p>

      {latest ? (
        <>
          <div className={`hero hero-${latest.state}`}>
            <span className={`badge badge-${latest.state} big`}>{STATE_LABEL[latest.state]}</span>
            <p className="blurb">{STATE_BLURB[latest.state]}</p>
            <p className="muted">
              Checked {istDateTime(latest.at)} IST{replayClock ? ' (replay time)' : ''}. Times are
              expected, not guaranteed.
            </p>
          </div>

          <h3>Time at {ic}</h3>
          <Timeline s={latest} />
          <p className="muted small">
            Gap worked out from: {latest.leg1.trainNo}{' '}
            <SourceAge source={latest.leg1.source} at={latest.leg1.observedAt} now={now} />,{' '}
            {latest.leg2.trainNo}{' '}
            <SourceAge source={latest.leg2.source} at={latest.leg2.observedAt} now={now} />.
            Uncertainty ±{Math.round(latest.uncertaintyMin.total)} min.
          </p>

          <h3>Why</h3>
          <ul className="reasons">
            {latest.reasons.map((r, i) => (
              <li key={`${r.code}${i}`}>{r.text}</li>
            ))}
          </ul>

          <div className="legs">
            <LegCard
              title={`Train ${latest.leg1.trainNo} (leg 1)`}
              leg={latest.leg1}
              stationName={ic}
              now={now}
              kind="arrives"
            />
            <LegCard
              title={`Train ${latest.leg2.trainNo} (leg 2)`}
              leg={latest.leg2}
              stationName={ic}
              now={now}
              kind="leaves"
            />
          </div>
        </>
      ) : (
        <div className="hero hero-NONE">
          <span className="badge badge-NONE big">Waiting for first reading</span>
          <p className="blurb">
            Fog Mode starts checking about an hour before train {j.leg1.trainNo} leaves its first
            station
            {replayClock ? '. Press Start to begin the replay.' : '.'}
          </p>
        </div>
      )}

      {latest && latest.state !== 'SAFE' && (
        <div className="planb">
          <h3>Plan B</h3>
          {data.planB ? (
            <p>Alternatives are ready ({data.planB.options.length}).</p>
          ) : (
            <p className="muted">No Plan B yet. It is built when the connection is at risk.</p>
          )}
        </div>
      )}

      <h3>Who gets alerts</h3>
      <p>
        You (email and WhatsApp, per your profile)
        {j.familyContact ? (
          <>
            {' '}
            and {j.familyContact.name}: WhatsApp {optLabel(j.familyContact.optIn.whatsapp)}, email{' '}
            {optLabel(j.familyContact.optIn.email)}.
          </>
        ) : (
          '.'
        )}
      </p>

      <h3>History</h3>
      {history.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Time (IST)</th>
                <th>State</th>
                <th>Gap</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.at}>
                  <td>{istDateTime(h.at)}</td>
                  <td>
                    <span className={`badge badge-${h.state}`}>{STATE_LABEL[h.state]}</span>
                  </td>
                  <td>{Math.round(h.bufferMin)} min</td>
                  <td>
                    <SourceAge source={h.leg1.source} at={h.leg1.observedAt} now={now} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {error && (
        <p role="alert" className="error">
          Could not refresh: {error}
        </p>
      )}
      <p className="muted small">Last refreshed {istDateTime(new Date(tick).toISOString())} IST.</p>

      {j.status === 'active' && !stopped && (
        <button
          className="ghost danger"
          onClick={async () => {
            if (!window.confirm('Stop watching this journey? Its history is kept.')) return;
            try {
              await stopJourney(j.id);
              setStopped(true);
              window.location.hash = '#/journeys';
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Stop watching
        </button>
      )}
    </section>
  );
}

const optLabel = (s: string) =>
  ({
    verified: 'connected',
    pending: 'waiting for them to confirm',
    'not-requested': 'not set up yet',
    'opted-out': 'turned off',
  })[s] ?? s;
