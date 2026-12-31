import { useEffect, useState } from 'react';
import { deleteMe, getProfile, saveProfile, type Profile } from './api';
import { WhatsAppPanels } from './WhatsApp';
import { TelegramConnect } from './Telegram';
import { disablePush, enablePush, pushState, type PushState } from './push';

/** 1.5: phone notifications for this device. */
export function PushPanel() {
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    pushState().then(setState, () => setState('unsupported'));
  }, []);
  const act = (fn: () => Promise<PushState>) => async () => {
    setBusy(true);
    setError('');
    try {
      setState(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset>
      <legend>Phone notifications</legend>
      {state === 'loading' && <p className="muted small">Checking this device…</p>}
      {state === 'unsupported' && (
        <p className="muted small">
          This browser cannot show notifications. Email and WhatsApp still work.
        </p>
      )}
      {state === 'needs-install' && (
        <p className="small">
          On iPhone and iPad, first add Fog Mode to your home screen: tap Share, then “Add to Home
          Screen”, open it from there and come back here. (Needs iOS 16.4 or later.)
        </p>
      )}
      {state === 'denied' && (
        <p className="small">
          Notifications are blocked for this site. Allow them in your browser’s site settings, then
          reload.
        </p>
      )}
      {state === 'off' && (
        <>
          <p className="small">Get alerts on this device even when Fog Mode is closed. Free.</p>
          <button disabled={busy} onClick={act(enablePush)}>
            Turn on notifications
          </button>
        </>
      )}
      {state === 'on' && (
        <>
          <p className="small">On for this device.</p>
          <button className="link" disabled={busy} onClick={act(disablePush)}>
            Turn off on this device
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="error small">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** 1.7: delete everything, after typing DELETE. */
export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await disablePush().catch(() => 'off');
      await deleteMe();
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <fieldset className="danger">
      <legend>Delete my account</legend>
      {!open ? (
        <button className="link danger-link" onClick={() => setOpen(true)}>
          Delete my account and all my data…
        </button>
      ) : (
        <>
          <p className="small">
            This removes your account, all your journeys, alert history, voice notes, family contact
            and notification subscriptions straight away. It cannot be undone.
          </p>
          <label>
            Type DELETE to confirm
            <input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" />
          </label>
          <div className="row wrap">
            <button className="danger-btn" disabled={busy || word !== 'DELETE'} onClick={go}>
              {busy ? 'Deleting…' : 'Delete everything'}
            </button>
            <button className="link" disabled={busy} onClick={() => (setOpen(false), setWord(''))}>
              Cancel
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="error small">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Account page inside the signed-in app (#/profile): alert channels, WhatsApp, push, delete. */
export function ProfilePage({
  email,
  onLogout,
  onDeleted,
}: {
  email: string;
  onLogout: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [p, setP] = useState<Profile | null>(null);
  const [saved, setSaved] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    run(async () => setP(await getProfile()));
  }, []);
  const toggle =
    (k: 'emailAlerts' | 'whatsappAlerts' | 'telegramAlerts') =>
    (e: { target: { checked: boolean } }) => {
      setSaved(false);
      setP((cur) => (cur ? { ...cur, [k]: e.target.checked } : cur));
    };
  return (
    <section className="profile">
      <div className="profile-card">
        <h2>My account</h2>
        <p className="profile-id">
          <b>{p?.email ?? email}</b>
          <span className="muted">Mobile: {p ? p.phone || 'not set' : '…'}</span>
        </p>
        <button className="link" onClick={onLogout}>
          Log out
        </button>
      </div>
      {p && (
        <>
          <fieldset>
            <legend>Journey alerts</legend>
            <label className="check">
              <input type="checkbox" checked={p.emailAlerts} onChange={toggle('emailAlerts')} />{' '}
              Email
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={p.whatsappAlerts}
                onChange={toggle('whatsappAlerts')}
              />{' '}
              WhatsApp
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={p.telegramAlerts !== false}
                onChange={toggle('telegramAlerts')}
              />{' '}
              Telegram
            </label>
            <small>WhatsApp and Telegram need the one-time connection below.</small>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setP(
                    await saveProfile({
                      emailAlerts: p.emailAlerts,
                      whatsappAlerts: p.whatsappAlerts,
                      telegramAlerts: p.telegramAlerts !== false,
                    }),
                  );
                  setSaved(true);
                })
              }
            >
              Save
            </button>
            {saved && <p role="status">Saved.</p>}
          </fieldset>
          <PushPanel />
          <fieldset>
            <legend>Telegram</legend>
            <TelegramConnect who="self" />
          </fieldset>
          <WhatsAppPanels />
          <DeleteAccount onDeleted={onDeleted} />
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
