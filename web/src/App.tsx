import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { normalizePhone } from '@fogmode/core';
import { getProfile, saveProfile, type Profile } from './api';
import { WhatsAppPanels } from './WhatsApp';
import { JourneyApp } from './journey/JourneyApp';
import { useHash } from './journey/useHash';
import { Mascot } from './Mascot';
import { DeleteAccount, PushPanel } from './Account';
import { LegalFooter, Privacy, Terms } from './Legal';
import {
  confirmSignup,
  currentUserEmail,
  friendlyError,
  logout,
  resendConfirmation,
  startSignIn,
  startSignUp,
  submitOtp,
} from './auth';

type View = 'loading' | 'login' | 'signup' | 'confirm-signup' | 'otp' | 'profile';

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="shell">
      <header>
        <div className="brandrow">
          <Mascot size={64} />
          <div>
            <h1>Fog Mode</h1>
            <p>Calm until your connection is at risk. Then a plan B.</p>
          </div>
        </div>
      </header>
      <main>{children}</main>
      <footer>
        <LegalFooter />
      </footer>
    </div>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function App() {
  const [view, setView] = useState<View>('loading');
  const [email, setEmail] = useState('');
  const hash = useHash();
  const page = window.location.pathname.replace(/\/+$/, '');

  useEffect(() => {
    if (page === '/privacy' || page === '/terms') return; // public pages: no sign-in check
    currentUserEmail().then((e) => {
      if (e) setEmail(e);
      setView(e ? 'profile' : 'login');
    });
  }, []);

  // 1.6: public legal pages (Vercel rewrites every path to the app).
  if (page === '/privacy')
    return (
      <Shell>
        <Privacy />
      </Shell>
    );
  if (page === '/terms')
    return (
      <Shell>
        <Terms />
      </Shell>
    );
  if (view === 'loading') return <Shell>Loading…</Shell>;
  if (view === 'profile' && hash.startsWith('#/journeys'))
    return <JourneyApp onLogout={() => logout().then(() => setView('login'))} />;
  return (
    <Shell>
      {view === 'login' && <Login email={email} setEmail={setEmail} go={setView} />}
      {view === 'signup' && <SignUp setEmail={setEmail} go={setView} />}
      {view === 'confirm-signup' && <ConfirmSignUp email={email} go={setView} />}
      {view === 'otp' && <Otp email={email} go={setView} />}
      {view === 'profile' && (
        <p>
          <a href="#/journeys">My journeys</a>
        </p>
      )}
      {view === 'profile' && (
        <ProfilePage
          email={email}
          onLogout={() => logout().then(() => setView('login'))}
          onDeleted={() => logout().then(() => setView('login'))}
        />
      )}
    </Shell>
  );
}

function Login({
  email,
  setEmail,
  go,
}: {
  email: string;
  setEmail: (e: string) => void;
  go: (v: View) => void;
}) {
  const { busy, error, run } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () =>
      go(await startSignIn(email.trim().toLowerCase()).then((s) => (s === 'done' ? 'profile' : s))),
    );
  };
  return (
    <form onSubmit={submit}>
      <h2>Sign in</h2>
      <label>
        Email
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <button disabled={busy}>Email me a code</button>
      <p className="muted small">
        By continuing you agree to the <a href="/terms">Terms</a> and{' '}
        <a href="/privacy">Privacy policy</a>.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <p className="alt">
        New here?{' '}
        <a href="#" onClick={(e) => (e.preventDefault(), go('signup'))}>
          Create an account
        </a>
      </p>
    </form>
  );
}

function SignUp({ setEmail, go }: { setEmail: (e: string) => void; go: (v: View) => void }) {
  const { busy, error, run } = useAction();
  const [mail, setMail] = useState('');
  const [phone, setPhone] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const e164 = normalizePhone(phone);
      if (!e164)
        throw new Error('Enter a valid mobile number, e.g. 98765 43210 (or with a +country code).');
      const lower = mail.trim().toLowerCase();
      setEmail(lower);
      try {
        await startSignUp(lower, e164);
      } catch (err) {
        // Already registered (possibly never confirmed): signing in routes to the right step.
        if ((err as Error).name !== 'UsernameExistsException') throw err;
        return go('login');
      }
      go('confirm-signup');
    });
  };
  return (
    <form onSubmit={submit}>
      <h2>Create account</h2>
      <label>
        Email
        <input
          type="email"
          required
          autoComplete="email"
          value={mail}
          onChange={(e) => setMail(e.target.value)}
        />
      </label>
      <label>
        Mobile (for WhatsApp alerts)
        <input
          type="tel"
          required
          autoComplete="tel"
          placeholder="98765 43210"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <small>
          No password. We email you a code each time you sign in. Numbers without a country code are
          treated as +91.
        </small>
      </label>
      <button disabled={busy}>Continue</button>
      <p className="muted small">
        By creating an account you agree to the <a href="/terms">Terms</a> and{' '}
        <a href="/privacy">Privacy policy</a>.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <p className="alt">
        Have an account?{' '}
        <a href="#" onClick={(e) => (e.preventDefault(), go('login'))}>
          Sign in
        </a>
      </p>
    </form>
  );
}

function ConfirmSignUp({ email, go }: { email: string; go: (v: View) => void }) {
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await confirmSignup(email, code.trim());
      go(await startSignIn(email).then((s) => (s === 'done' ? 'profile' : s)));
    });
  };
  return (
    <form onSubmit={submit}>
      <h2>Confirm your email</h2>
      <p>We sent a code to {email}.</p>
      <label>
        Code
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      <button disabled={busy}>Confirm</button>
      <button
        type="button"
        className="link"
        onClick={() =>
          run(async () => (await resendConfirmation(email), setNote('Code sent again.')))
        }
      >
        Resend code
      </button>
      {note && <p>{note}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

function Otp({ email, go }: { email: string; go: (v: View) => void }) {
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await submitOtp(code.trim());
      go('profile');
    });
  };
  return (
    <form onSubmit={submit}>
      <h2>Enter your code</h2>
      <p>We emailed a sign-in code to {email}.</p>
      <label>
        Code
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      <button disabled={busy}>Sign in</button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <p className="alt">
        <a href="#" onClick={(e) => (e.preventDefault(), go('login'))}>
          Use a different email
        </a>
      </p>
    </form>
  );
}

function ProfilePage({
  email,
  onLogout,
  onDeleted,
}: {
  email: string;
  onLogout: () => void;
  onDeleted: () => void;
}) {
  const { busy, error, run } = useAction();
  const [p, setP] = useState<Profile | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    run(async () => setP(await getProfile()));
  }, []);
  const toggle = (k: 'emailAlerts' | 'whatsappAlerts') => (e: { target: { checked: boolean } }) => {
    setSaved(false);
    setP((cur) => (cur ? { ...cur, [k]: e.target.checked } : cur));
  };
  return (
    <section>
      <h2>Your profile</h2>
      <p>{p?.email ?? email}</p>
      {p && (
        <>
          <p>Mobile: {p.phone || 'not set'}</p>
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
            <small>WhatsApp alerts need the one-time connection below.</small>
          </fieldset>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                setP(
                  await saveProfile({
                    emailAlerts: p.emailAlerts,
                    whatsappAlerts: p.whatsappAlerts,
                  }),
                );
                setSaved(true);
              })
            }
          >
            Save
          </button>
          {saved && <p role="status">Saved.</p>}
          <PushPanel />
          <WhatsAppPanels />
          <DeleteAccount onDeleted={onDeleted} />
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <p className="alt">
        <button className="link" onClick={onLogout}>
          Sign out
        </button>
      </p>
    </section>
  );
}
