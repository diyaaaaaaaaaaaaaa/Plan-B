import { useState } from 'react';
import {
  REPLAY_SPEEDS,
  type ReplayAction,
  type ReplayClock,
  type ReplaySpeed,
} from '@fogmode/core';
import { setReplay } from './api';
import { istDateTime } from './format';

/** Banner + controls for a replay journey. Everything on a replay page is recorded data, never live. */
export function ReplayControls({
  id,
  clock,
  onClock,
}: {
  id: string;
  clock: ReplayClock;
  onClock: (c: ReplayClock) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send(body: { action?: ReplayAction; speed?: ReplaySpeed }) {
    setBusy(true);
    setError('');
    try {
      onClock((await setReplay(id, body)).replayClock);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const status = clock.finished ? 'Finished' : clock.running ? 'Running' : 'Paused';
  return (
    <aside className="replay" aria-label="Replay controls">
      <p className="replay-banner">
        <strong>REPLAY</strong> of {clock.recordedDate} · not live data
      </p>
      <p className="replay-time">
        Replay time <strong>{istDateTime(clock.virtualNow)} IST</strong> · {status} · {clock.speed}×
      </p>
      <div className="row wrap">
        <button
          disabled={busy}
          onClick={() => send({ action: clock.running ? 'pause' : 'start' })}
          aria-label={
            clock.running ? 'Pause replay' : clock.finished ? 'Restart replay' : 'Start replay'
          }
        >
          {clock.running ? 'Pause' : clock.finished ? 'Restart' : 'Start'}
        </button>
        <div className="seg" role="group" aria-label="Replay speed">
          {REPLAY_SPEEDS.map((s) => (
            <button
              key={s}
              disabled={busy}
              className={s === clock.speed ? 'on' : ''}
              aria-pressed={s === clock.speed}
              onClick={() => send({ speed: s })}
            >
              {s}×
            </button>
          ))}
        </div>
        <button
          className="ghost"
          disabled={busy}
          onClick={() => {
            if (window.confirm('Reset this replay? Its readings and history are cleared.'))
              send({ action: 'reset' });
          }}
        >
          Reset
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </aside>
  );
}
