import { useEffect, useState, type FormEvent } from 'react';
import { REPLAY_SPEEDS } from '@fogmode/core';
import { createJourney } from './api';
import { buildRequest, DEMO, type FormValues } from './request';
import { Mascot } from '../Mascot';
import { clearDraft, readDraft } from '../site/router';

/** Start from a trip typed on the landing page, if there is one. */
function initialValues(): FormValues {
  const d = readDraft();
  if (!d) return DEMO;
  return {
    ...DEMO,
    leg1Train: d.train1,
    leg1From: d.from,
    leg1To: d.via,
    leg1Date: d.date,
    leg2Train: d.train2,
    leg2From: d.via,
    leg2To: d.to,
    leg2Date: d.date,
  };
}

export function NewJourney() {
  const [v, setV] = useState<FormValues>(initialValues);
  useEffect(() => {
    clearDraft();
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [famConsent, setFamConsent] = useState(false);
  const set = <K extends keyof FormValues>(k: K, val: FormValues[K]) =>
    setV((c) => ({ ...c, [k]: val }));
  const text = (k: keyof FormValues, props: Record<string, unknown> = {}) => ({
    value: v[k] as string,
    onChange: (e: { target: { value: string } }) => set(k, e.target.value as never),
    ...props,
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const b = buildRequest(v);
    if (!b.ok) return setError(b.error);
    // 1.6: a family contact's number or email is someone else's personal data.
    if ((v.famPhone.trim() || v.famEmail.trim()) && !famConsent)
      return setError('Please confirm your family contact agreed to get your alerts.');
    setBusy(true);
    setError('');
    try {
      const r = await createJourney(b.req);
      window.location.hash = `#/journeys/${r.journey.id}`;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="greet greet-happy">
        <Mascot mood="waving" size={80} />
        <div>
          <p className="greet-hi">Add your trip</p>
          <p className="greet-line">
            Tell me both trains. I’ll tell you if the connection is at risk.
          </p>
        </div>
      </div>
      <ol className="stepper" aria-hidden="true">
        <li>Train 1</li>
        <li>Train 2</li>
        <li>Family</li>
      </ol>
      <form onSubmit={submit} className="tripform">
        <fieldset>
          <legend>Leg 1 (the train you take first)</legend>
          <label>
            Train number
            <input inputMode="numeric" maxLength={5} {...text('leg1Train')} />
          </label>
          <div className="two">
            <label>
              From (code)
              <input autoCapitalize="characters" {...text('leg1From')} />
            </label>
            <label>
              To (code)
              <input
                autoCapitalize="characters"
                {...text('leg1To', {
                  onChange: (e: { target: { value: string } }) => {
                    set('leg1To', e.target.value);
                    set('leg2From', e.target.value);
                  },
                })}
              />
            </label>
          </div>
          {!v.replay && (
            <label>
              Date this train leaves its first station
              <input
                type="date"
                {...text('leg1Date', {
                  onChange: (e: { target: { value: string } }) => {
                    set('leg1Date', e.target.value);
                    if (!v.leg2Date) set('leg2Date', e.target.value);
                  },
                })}
              />
              <small>Not your boarding date. For an overnight train, the day it started.</small>
            </label>
          )}
        </fieldset>

        <fieldset>
          <legend>Leg 2 (the connection)</legend>
          <label>
            Train number
            <input inputMode="numeric" maxLength={5} {...text('leg2Train')} />
          </label>
          <div className="two">
            <label>
              From (code)
              <input autoCapitalize="characters" {...text('leg2From')} />
            </label>
            <label>
              To (code)
              <input autoCapitalize="characters" {...text('leg2To')} />
            </label>
          </div>
          {!v.replay && (
            <label>
              Date this train leaves its first station
              <input type="date" {...text('leg2Date')} />
            </label>
          )}
        </fieldset>

        <fieldset>
          <legend>Family contact (optional)</legend>
          <small>
            They get your alerts and Plan B after they agree to receive them. Nothing is sent before
            that.
          </small>
          <label>
            Name
            <input {...text('famName', { placeholder: 'Papa' })} />
          </label>
          <label>
            Mobile (WhatsApp)
            <input
              type="tel"
              inputMode="tel"
              {...text('famPhone', { placeholder: '98765 43210' })}
            />
          </label>
          <label>
            Email
            <input type="email" inputMode="email" {...text('famEmail')} />
          </label>
          {(v.famPhone.trim() || v.famEmail.trim()) && (
            <label className="check">
              <input
                type="checkbox"
                checked={famConsent}
                onChange={(e) => setFamConsent(e.target.checked)}
              />{' '}
              {v.famName.trim() || 'My family contact'} knows Fog Mode will message them about this
              journey and agreed. They can stop at any time.
            </label>
          )}
        </fieldset>

        <details>
          <summary>More options</summary>
          <label>
            Minimum time to change trains (minutes)
            <input inputMode="numeric" {...text('minTransfer', { placeholder: '30' })} />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={v.replay}
              onChange={(e) => set('replay', e.target.checked)}
            />{' '}
            Replay a recorded day instead of watching live
          </label>
          {v.replay && (
            <>
              <label>
                Recorded day
                <input type="date" {...text('recordedDate')} />
              </label>
              <label>
                Starting speed
                <select
                  value={v.speed}
                  onChange={(e) => set('speed', Number(e.target.value) as FormValues['speed'])}
                >
                  {REPLAY_SPEEDS.map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </details>

        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button disabled={busy} type="submit" className="cta">
          {busy ? 'Creating…' : v.replay ? 'Create replay journey' : 'Start watching'}
        </button>
      </form>
    </section>
  );
}
