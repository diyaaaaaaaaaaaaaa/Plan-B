import { useCallback, useEffect, useState } from 'react';
import type { GetJourneyResponse, LegSnapshot, ReplayClock } from '@fogmode/core';
import { chooseOption, getJourney, getRoute, stopJourney } from './api';
import {
  ageLabel,
  checkingNote,
  connectionSummary,
  finalOutcome,
  delayLabel,
  tidyReason,
  istDateTime,
  istTime,
  legStopped,
  STATE_LABEL,
  STOPPED_LABEL,
  trendLabel,
  trendMin,
} from './format';
import { PlanBPanel } from './PlanBPanel';
import { ReplayControls } from './ReplayControls';
import { VoiceNote } from './VoiceNote';
import { Mascot, moodForSnapshot } from '../Mascot';
import { AlertChips, GapChart, GapGauge, RouteStrip, StatTiles } from './Overview';
import { SourceAge } from './SourceAge';
import { Timeline } from './Timeline';

function LegCard({
  title,
  leg,
  stationName,
  now,
  kind,
  stopped,
}: {
  title: string;
  leg: LegSnapshot;
  stationName: string;
  now: number;
  kind: 'arrives' | 'leaves';
  stopped: 'cancelled' | 'short-terminated' | null;
}) {
  const trend = trendLabel(trendMin(leg));
  const verb = kind === 'arrives' ? 'Reaches' : 'Leaves';
  return (
    <div className="legcard">
      <h3>{title}</h3>
      {stopped ? (
        <p className="leg-main stopped">
          {STOPPED_LABEL[stopped]}:{' '}
          {kind === 'arrives' ? `will not reach ${stationName}` : `will not leave ${stationName}`}
        </p>
      ) : (
        <p className="leg-main">
          {verb} {stationName} <strong>{istTime(leg.projected)}</strong>{' '}
          <span className="muted small">(expected)</span>
        </p>
      )}
      <ul className="leg-facts">
        <li>Timetable: {istTime(leg.scheduled)}</li>
        {!stopped && leg.lastReportedAt && (
          <li>
            Running <strong>{delayLabel(leg.delayMin)}</strong> now
            {trend && <>, {trend}</>}
          </li>
        )}
        <li>
          {leg.lastReportedAt
            ? `Last seen${leg.lastReportedStation ? ` at ${leg.lastReportedStation}` : ''} at ${istTime(leg.lastReportedAt)} (${ageLabel(leg.lastReportedAt, now)})`
            : now >= Date.parse(leg.projected)
              ? `Due to have ${kind === 'arrives' ? 'arrived' : 'left'} at ${istTime(leg.projected)}`
              : 'Not started yet'}
        </li>
        <li>
          Data: <SourceAge source={leg.source} at={leg.observedAt} now={now} />
        </li>
      </ul>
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
  const final = latest ? finalOutcome(latest, now, ic) : null;
  const checking = latest ? checkingNote(latest) : null;

  return (
    <section className="detail">
      <p className="backlink">
        <a href="#/journeys">← Trips</a>
      </p>
      <RouteStrip
        from={j.leg1.from}
        via={j.interchange}
        to={j.leg2.to}
        t1={j.leg1.trainNo}
        t2={j.leg2.trainNo}
        state={latest?.state}
      />
      <h2 className="dtitle">
        {nm(j.leg1.from)} → {nm(j.leg2.to)}
      </h2>
      <div className="metachips">
        <span>📅 {j.leg1.startDate}</span>
        <span>🔁 change at {ic}</span>
        <span>⏱ {j.minTransferMin} min needed</span>
        {j.status !== 'active' && <span>⏹ {j.status === 'cancelled' ? 'stopped' : j.status}</span>}
      </div>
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
      {latest ? (
        <>
          <div
            className={`hero hero-${final ? (final.kind === 'made' ? 'SAFE' : 'LIKELY_MISSED') : latest.state}`}
          >
            {final ? (
              <>
                <div className="hero-top">
                  <Mascot mood={moodForSnapshot(latest, now, final)} size={72} speak />
                </div>
                <span
                  className={`badge badge-${final.kind === 'made' ? 'SAFE' : 'LIKELY_MISSED'} big`}
                >
                  {final.label}
                </span>
                <p className="blurb">{final.text}</p>
                <p className="muted">
                  Final: no more alerts for this journey. Last check {istDateTime(latest.at)} IST
                  {replayClock ? ' (replay time)' : ''}.
                </p>
              </>
            ) : (
              <>
                <div className="hero-top">
                  <Mascot mood={moodForSnapshot(latest, now)} size={72} speak />
                </div>
                <div className="hero-main">
                  <GapGauge gap={latest.bufferMin} need={j.minTransferMin} state={latest.state} />
                  <div className="hero-side">
                    <span className={`badge badge-${latest.state} big`}>
                      {STATE_LABEL[latest.state]}
                    </span>
                    {checking && <span className="checking">{checking}</span>}
                    <p className="hero-check">
                      🕒 {istTime(latest.at)}
                      {replayClock ? ' replay time' : ' IST'}
                    </p>
                  </div>
                </div>
                {(legStopped(latest, 1) || legStopped(latest, 2)) && (
                  <p className="blurb">
                    {connectionSummary(
                      latest,
                      { 1: legStopped(latest, 1), 2: legStopped(latest, 2) },
                      ic,
                    )}
                  </p>
                )}
                <StatTiles s={latest} need={j.minTransferMin} stationCode={j.interchange} />
              </>
            )}
          </div>

          {!final && (latest.state === 'LIKELY_MISSED' || latest.state === 'CANCELLED') && (
            <VoiceNote journeyId={j.id} refreshKey={latest.at} />
          )}

          {history.length > 1 && (
            <>
              <h3>📈 Gap over time</h3>
              <GapChart history={history} need={j.minTransferMin} />
            </>
          )}

          <h3>🚉 Time at {ic}</h3>
          <Timeline
            s={latest}
            held={!!checking && !final}
            stopped={{ 1: legStopped(latest, 1), 2: legStopped(latest, 2) }}
          />
          <p className="muted small srcline">
            Data: {latest.leg1.trainNo}{' '}
            <SourceAge source={latest.leg1.source} at={latest.leg1.observedAt} now={now} />,{' '}
            {latest.leg2.trainNo}{' '}
            <SourceAge source={latest.leg2.source} at={latest.leg2.observedAt} now={now} />.
          </p>

          <h3>💡 Why</h3>
          <ul className={`reasons reasons-${latest.state}`}>
            {latest.reasons
              .filter((r) => !final || !/^HELD_/.test(r.code))
              .map((r, i) => (
                <li key={`${r.code}${i}`}>{tidyReason(r.text)}</li>
              ))}
          </ul>

          <h3>🚆 Your trains</h3>
          <div className="legs">
            <LegCard
              title={`Train ${latest.leg1.trainNo} (leg 1)`}
              leg={latest.leg1}
              stationName={ic}
              now={now}
              kind="arrives"
              stopped={legStopped(latest, 1)}
            />
            <LegCard
              title={`Train ${latest.leg2.trainNo} (leg 2)`}
              leg={latest.leg2}
              stationName={ic}
              now={now}
              kind="leaves"
              stopped={legStopped(latest, 2)}
            />
          </div>
        </>
      ) : (
        <div className="hero hero-NONE">
          <div className="hero-top">
            <Mascot mood="sleepy" size={72} />
          </div>
          <span className="badge badge-NONE big">Waiting for first reading</span>
          <p className="blurb">
            Fog Mode starts checking about an hour before train {j.leg1.trainNo} leaves its first
            station
            {replayClock ? '. Press Start to begin the replay.' : '.'}
          </p>
        </div>
      )}

      {j.chosenAlternative && (
        <div className="chosen-banner" role="status">
          <strong>
            You chose option {j.chosenAlternative.option}:{' '}
            {data.planB?.options.find((o) => o.trainNo === j.chosenAlternative!.trainNo)
              ?.trainName ?? ''}{' '}
            ({j.chosenAlternative.trainNo})
          </strong>
          <p className="small">
            Saved {istDateTime(j.chosenAlternative.chosenAt)} IST
            {j.chosenAlternative.via === 'whatsapp'
              ? ' from your WhatsApp reply'
              : j.chosenAlternative.via === 'telegram'
                ? ' from your Telegram reply'
                : ' on this page'}
            {replayClock ? ' (replay time)' : ''}. Fog Mode does not book: book it on IRCTC.
          </p>
        </div>
      )}

      {data.planB && data.planB.options.length > 0 ? (
        <PlanBPanel
          planB={data.planB}
          now={now}
          name={nm}
          loadRoute={(trainNo) => getRoute(j.id, trainNo)}
          legArrival={latest?.leg1.projected}
          replay={!!replayClock}
          chosenTrainNo={j.chosenAlternative?.trainNo}
          onChoose={
            j.status === 'active' && !final
              ? async (option) => {
                  await chooseOption(j.id, option);
                  await load();
                }
              : undefined
          }
        />
      ) : (
        latest &&
        latest.state !== 'SAFE' && (
          <div className="planb">
            <h3>Plan B</h3>
            <p className="muted">
              No Plan B yet. It is built when the connection is likely missed or a train is
              cancelled.
            </p>
          </div>
        )
      )}

      <h3>🔔 Who gets alerts</h3>
      <AlertChips family={j.familyContact} />

      {history.length > 0 && (
        <details className="histdetails">
          <summary>🗂 All readings ({history.length})</summary>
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
        </details>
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
