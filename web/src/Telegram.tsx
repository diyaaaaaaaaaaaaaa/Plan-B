import { useEffect, useState } from 'react';
import { getTelegram, linkTelegram, unlinkTelegram, type TelegramState, type Who } from './api';

/**
 * 3.2: connect a Telegram chat. For yourself the button opens the bot; for the family contact you get a link to
 * send them, and nothing reaches them until they open it and press Start.
 */
export function TelegramConnect({ who, name }: { who: Who; name?: string }) {
  const [state, setState] = useState<TelegramState | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
  const reload = async () => setState(await getTelegram());
  useEffect(() => {
    run(reload);
  }, [name]);

  if (!state) return error ? <p className="error small">{error}</p> : null;
  if (!state.configured)
    return <p className="muted small">Telegram alerts are not switched on yet. Coming soon.</p>;
  const ch = who === 'self' ? state.self : state.family;
  if (!ch) return null;

  if (ch.linked)
    return (
      <div className="tg-row">
        <p className="small">
          <span className={`tg-dot${ch.optedIn ? ' on' : ''}`} />
          Telegram {ch.optedIn ? 'connected' : 'paused (send ON in the chat to resume)'}
          {ch.username ? ` · @${ch.username}` : ''}
        </p>
        <button
          className="link"
          disabled={busy}
          onClick={() =>
            run(async () => (await unlinkTelegram(who), setLink(null), await reload()))
          }
        >
          Disconnect Telegram
        </button>
        {error && <p className="error small">{error}</p>}
      </div>
    );

  const get = () =>
    run(async () => {
      const r = await linkTelegram(who);
      setLink(r.link);
      if (who === 'self') window.open(r.link, '_blank', 'noopener');
    });

  return (
    <div className="tg-row">
      {who === 'self' ? (
        <p className="small">
          Free alerts in Telegram, with buttons to pick a Plan B. Tap below, then press <b>Start</b>{' '}
          in Telegram.
        </p>
      ) : (
        <p className="small">
          Send {name || 'your family contact'} a link. Alerts reach them on Telegram only after they
          open it and press <b>Start</b>.
        </p>
      )}
      {!link ? (
        <button className="ghost" disabled={busy} onClick={get}>
          {who === 'self' ? 'Connect Telegram' : 'Get a Telegram link'}
        </button>
      ) : (
        <div className="tg-link">
          <a href={link} target="_blank" rel="noopener noreferrer">
            {who === 'self' ? 'Open Telegram' : link}
          </a>
          {who === 'family' && (
            <button
              className="link"
              onClick={() =>
                navigator.clipboard
                  ?.writeText(link)
                  .then(() => setCopied(true))
                  .catch(() => {})
              }
            >
              {copied ? 'Copied' : 'Copy link'}
            </button>
          )}
          <button className="link" disabled={busy} onClick={() => run(reload)}>
            I’ve pressed Start
          </button>
          <small>The link works for 24 hours.</small>
        </div>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
