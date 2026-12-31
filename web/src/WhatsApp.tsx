import { useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  deleteFamily,
  getWhatsApp,
  optOut,
  requestOptin,
  saveFamily,
  type Channel,
  type Family,
  type FamilyChannels,
  type OptinCode,
  type WhatsAppState,
  type Who,
} from './api';
import { TelegramConnect } from './Telegram';

const time = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

function Qr({ text }: { text: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(text, { margin: 1, width: 160 }).then(setSrc, () => setSrc(''));
  }, [text]);
  return src ? <img className="qr" src={src} alt="" width={160} height={160} /> : null;
}

/** Step link: a wa.me button, with a QR code for scanning from a desktop screen. */
function Step({ n, label, href, text }: { n: number; label: string; href: string; text: string }) {
  return (
    <li className="wa-step">
      <p>
        <strong>Step {n}.</strong> {label}: <code>{text}</code>
      </p>
      <a className="button" href={href} target="_blank" rel="noreferrer">
        Open WhatsApp
      </a>
      <Qr text={href} />
    </li>
  );
}

function Status({ ch }: { ch: Channel }) {
  if (!ch.verified) return <p className="wa-status">Not connected.</p>;
  return (
    <p className="wa-status">
      {ch.optedIn ? 'Connected, alerts on.' : 'Connected, alerts off (replied STOP).'}{' '}
      {ch.window.open && ch.window.closesAt
        ? `WhatsApp can message until ${time(ch.window.closesAt)}.`
        : 'Chat window closed: send any message (e.g. ON) to reopen it for 24 hours.'}
    </p>
  );
}

function Connect({
  who,
  state,
  ch,
  phone,
  run,
  busy,
  reload,
}: {
  who: Who;
  state: WhatsAppState;
  ch: Channel;
  phone: string;
  run: (fn: () => Promise<void>) => Promise<void>;
  busy: boolean;
  reload: () => Promise<void>;
}) {
  const [consent, setConsent] = useState(false);
  const [code, setCode] = useState<OptinCode | null>(null);
  // A connected number shows its saved consent; the consent box appears only to (re)connect.
  const [reconnecting, setReconnecting] = useState(false);
  const self = who === 'self';
  const asking = !code && (!ch.verified || reconnecting);
  return (
    <div className="wa-connect">
      <Status ch={ch} />
      {ch.verified && !code && !reconnecting && (
        <>
          {ch.consentAt && (
            <p className="muted small">
              {self ? 'You' : 'Your family contact'} agreed to WhatsApp alerts on{' '}
              {time(ch.consentAt)}.
            </p>
          )}
          <div className="row wrap">
            {ch.optedIn && (
              <button
                className="link"
                disabled={busy}
                onClick={() => run(async () => (await optOut(who), await reload()))}
              >
                Turn off WhatsApp alerts
              </button>
            )}
            <button className="link" disabled={busy} onClick={() => setReconnecting(true)}>
              {ch.optedIn ? 'Reconnect (new code)' : 'Turn alerts back on (new code)'}
            </button>
          </div>
        </>
      )}
      {asking && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{' '}
            {self
              ? 'Send me journey alerts on WhatsApp'
              : `My family contact agreed to get my journey alerts on WhatsApp`}
          </label>
          <div className="row wrap">
            <button
              disabled={busy || !consent}
              onClick={() => run(async () => setCode(await requestOptin(who)))}
            >
              {ch.verified ? 'Get a new code' : 'Connect WhatsApp'}
            </button>
            {reconnecting && (
              <button
                className="link"
                disabled={busy}
                onClick={() => (setReconnecting(false), setConsent(false))}
              >
                Cancel
              </button>
            )}
          </div>
        </>
      )}
      {code && (
        <>
          <p>
            {self ? 'From' : 'Ask them to send these from'} <strong>{phone}</strong>, in this order:
          </p>
          <ol className="wa-steps">
            <Step n={1} label="Join" href={code.joinLink} text={state.joinPhrase} />
            <Step n={2} label="Confirm" href={code.startLink} text={`START ${code.code}`} />
          </ol>
          <small>The code works once, until {time(code.expiresAt)}.</small>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await reload();
                setCode(null);
                setReconnecting(false);
                setConsent(false);
              })
            }
          >
            I've sent both, check again
          </button>
        </>
      )}
    </div>
  );
}

function FamilyForm({
  initial,
  run,
  busy,
  reload,
}: {
  initial: { name: string; phone: string; email: string };
  run: (fn: () => Promise<void>) => Promise<void>;
  busy: boolean;
  reload: () => Promise<void>;
}) {
  const [f, setF] = useState(initial);
  const [agreed, setAgreed] = useState(Boolean(initial.name));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => (await saveFamily(f), await reload()));
  };
  return (
    <form onSubmit={submit}>
      <label>
        Name
        <input value={f.name} onChange={set('name')} required maxLength={60} />
      </label>
      <label>
        Mobile (WhatsApp)
        <input value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="98xxxxxxxx" />
      </label>
      <label>
        Email
        <input value={f.email} onChange={set('email')} type="email" />
      </label>
      <label className="check">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />{' '}
        {f.name.trim() || 'This person'} knows Fog Mode will message them about my journeys and
        agreed. Their details are used only for my alerts and are deleted with my account.
      </label>
      <button disabled={busy || !agreed}>Save family contact</button>
    </form>
  );
}

/** 3.4: switch each of the family contact's channels on or off (saved straight away). */
function FamilyChannelsEditor({
  fam,
  run,
  busy,
  reload,
}: {
  fam: Family;
  run: (fn: () => Promise<void>) => Promise<void>;
  busy: boolean;
  reload: () => Promise<void>;
}) {
  const on = (k: keyof FamilyChannels) => fam.channels?.[k] !== false;
  const toggle = (k: keyof FamilyChannels) => (e: { target: { checked: boolean } }) =>
    run(async () => {
      await saveFamily({
        name: fam.name,
        phone: fam.phone ?? '',
        email: fam.email ?? '',
        channels: { ...fam.channels, [k]: e.target.checked },
      });
      await reload();
    });
  const items: { k: keyof FamilyChannels; label: string; show: boolean }[] = [
    { k: 'email', label: 'Email', show: Boolean(fam.email) },
    { k: 'whatsapp', label: 'WhatsApp', show: Boolean(fam.phone) },
    { k: 'telegram', label: 'Telegram', show: true },
  ];
  return (
    <div className="fam-channels">
      <span className="small muted">Send {fam.name} alerts by</span>
      {items
        .filter((i) => i.show)
        .map((i) => (
          <label key={i.k} className="check">
            <input type="checkbox" checked={on(i.k)} disabled={busy} onChange={toggle(i.k)} />{' '}
            {i.label}
          </label>
        ))}
    </div>
  );
}

export function WhatsAppPanels() {
  const [state, setState] = useState<WhatsAppState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editFamily, setEditFamily] = useState(false);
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
  const reload = async () => setState(await getWhatsApp());
  useEffect(() => {
    run(reload);
  }, []);
  if (!state)
    return error ? (
      <p role="alert" className="error">
        {error}
      </p>
    ) : null;
  const fam = state.family;
  return (
    <>
      <fieldset>
        <legend>WhatsApp</legend>
        <Connect
          who="self"
          state={state}
          ch={state.self}
          phone={state.self.phone}
          run={run}
          busy={busy}
          reload={reload}
        />
      </fieldset>
      <fieldset>
        <legend>Family contact</legend>
        <small>Gets every alert and plan B for your journeys, after they opt in themselves.</small>
        {(!fam || editFamily) && (
          <FamilyForm
            initial={{ name: fam?.name ?? '', phone: fam?.phone ?? '', email: fam?.email ?? '' }}
            run={(fn) => run(async () => (await fn(), setEditFamily(false)))}
            busy={busy}
            reload={reload}
          />
        )}
        {fam && !editFamily && (
          <>
            <p>
              {fam.name}
              {fam.phone && ` · ${fam.phone}`}
              {fam.email && ` · ${fam.email}`}{' '}
              <button className="link" onClick={() => setEditFamily(true)}>
                Edit
              </button>{' '}
              <button
                className="link"
                disabled={busy}
                onClick={() => run(async () => (await deleteFamily(), await reload()))}
              >
                Remove
              </button>
            </p>
            <FamilyChannelsEditor fam={fam} run={run} busy={busy} reload={reload} />
            {fam.phone && fam.channels?.whatsapp !== false && (
              <Connect
                who="family"
                state={state}
                ch={fam.whatsapp}
                phone={fam.phone}
                run={run}
                busy={busy}
                reload={reload}
              />
            )}
            {fam.channels?.telegram !== false && <TelegramConnect who="family" name={fam.name} />}
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
