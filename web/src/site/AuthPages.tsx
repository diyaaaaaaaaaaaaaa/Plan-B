import { useState, type FormEvent, type ReactNode } from 'react';
import { normalizePhone } from '@fogmode/core';
import { Mascot } from '../Mascot';
import { DitherClouds } from './DitherClouds';
import {
  confirmSignup,
  friendlyError,
  resendConfirmation,
  startSignIn,
  startSignUp,
  submitOtp,
  type Step,
} from '../auth';

type Mode = 'login' | 'signup';
type Stage = 'form' | 'otp' | 'confirm-signup';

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

function Err({ text }: { text: string }) {
  return text ? (
    <p role="alert" className="error s-auth-error">
      {text}
    </p>
  ) : null;
}

const PERKS = [
  'Alerts by email, WhatsApp and phone notification',
  'Plan B trains with seats and fares',
  'Keep a family member in the loop',
  'No password to remember: we email you a code',
];

/** Log-in and sign-up pages: promo panel on the left, the form card on the right. */
export function AuthPage({
  mode,
  notice,
  onSignedIn,
}: {
  mode: Mode;
  notice?: string;
  onSignedIn: () => void;
}) {
  const [stage, setStage] = useState<Stage>('form');
  const [email, setEmail] = useState('');
  const [lastMode, setLastMode] = useState(mode);
  if (mode !== lastMode) {
    setLastMode(mode);
    setStage('form');
  }
  const after = (s: Step) => (s === 'done' ? onSignedIn() : setStage(s));

  let body: ReactNode;
  if (stage === 'otp')
    body = <OtpStep email={email} onDone={onSignedIn} onBack={() => setStage('form')} />;
  else if (stage === 'confirm-signup') body = <ConfirmStep email={email} onNext={after} />;
  else if (mode === 'login') body = <LoginForm email={email} setEmail={setEmail} onNext={after} />;
  else body = <SignUpForm setEmail={setEmail} onNext={after} />;

  return (
    <section className="s-auth">
      <div className="s-wrap s-auth-grid">
        <aside className="s-auth-promo">
          <DitherClouds palette="dusk" seed={mode === 'login' ? 5 : 14} density={0.38} />
          <div className="s-auth-promo-in">
            <h2 className="s-hand">{mode === 'login' ? 'Welcome back!' : 'Travel calmer'}</h2>
            <div className="s-auth-promo-card">
              <Mascot mood="waving" size={64} />
              <p>
                {mode === 'login'
                  ? 'Log in to see your trips, alerts and Plan B options.'
                  : 'Create a free account and let Fog Mode watch your connecting trains.'}
              </p>
              <ul className="s-ticks">
                {PERKS.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          </div>
        </aside>
        <div className="s-auth-card">
          {stage === 'form' && (
            <nav className="s-auth-tabs" aria-label="Account">
              <a href="/login" className={mode === 'login' ? 'on' : ''}>
                Log in
              </a>
              <a href="/signup" className={mode === 'signup' ? 'on' : ''}>
                Sign up
              </a>
            </nav>
          )}
          {notice && stage === 'form' && <p className="s-auth-notice">{notice}</p>}
          {body}
        </div>
      </div>
    </section>
  );
}

function LoginForm({
  email,
  setEmail,
  onNext,
}: {
  email: string;
  setEmail: (e: string) => void;
  onNext: (s: Step) => void;
}) {
  const { busy, error, run } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => onNext(await startSignIn(email.trim().toLowerCase())));
  };
  return (
    <form onSubmit={submit}>
      <h1>Log in to Fog Mode</h1>
      <p className="muted">We’ll email you a one-time code. No password needed.</p>
      <label>
        Email address
        <input
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <button className="s-auth-submit" disabled={busy}>
        {busy ? 'Sending…' : 'Email me a code'}
      </button>
      <Err text={error} />
      <p className="muted small">
        By continuing you agree to the <a href="/terms">Terms</a> and{' '}
        <a href="/privacy">Privacy policy</a>.
      </p>
      <p className="s-auth-switch">
        New to Fog Mode? <a href="/signup">Create an account</a>
      </p>
    </form>
  );
}

function SignUpForm({
  setEmail,
  onNext,
}: {
  setEmail: (e: string) => void;
  onNext: (s: Step) => void;
}) {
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
        // Already registered (maybe never confirmed): signing in routes to the right step.
        if ((err as Error).name !== 'UsernameExistsException') throw err;
        return onNext(await startSignIn(lower));
      }
      onNext('confirm-signup');
    });
  };
  return (
    <form onSubmit={submit}>
      <h1>Create your account</h1>
      <p className="muted">Free during beta. Takes less than a minute.</p>
      <label>
        Email address
        <input
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          value={mail}
          onChange={(e) => setMail(e.target.value)}
        />
      </label>
      <label>
        Mobile number
        <div className="s-phone">
          <span>+91</span>
          <input
            type="tel"
            required
            autoComplete="tel"
            placeholder="98765 43210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <small>For WhatsApp alerts. Using another country? Type the number with its + code.</small>
      </label>
      <button className="s-auth-submit" disabled={busy}>
        {busy ? 'Creating…' : 'Create account'}
      </button>
      <Err text={error} />
      <p className="muted small">
        By creating an account you agree to the <a href="/terms">Terms</a> and{' '}
        <a href="/privacy">Privacy policy</a>.
      </p>
      <p className="s-auth-switch">
        Already have an account? <a href="/login">Log in</a>
      </p>
    </form>
  );
}

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Code
      <input
        className="s-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        maxLength={8}
        placeholder="••••••"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\s/g, ''))}
      />
    </label>
  );
}

function ConfirmStep({ email, onNext }: { email: string; onNext: (s: Step) => void }) {
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await confirmSignup(email, code.trim());
      onNext(await startSignIn(email));
    });
  };
  return (
    <form onSubmit={submit}>
      <h1>Confirm your email</h1>
      <p className="muted">
        We sent a code to <b>{email}</b>. It can take a minute to arrive; check spam too.
      </p>
      <CodeInput value={code} onChange={setCode} />
      <button className="s-auth-submit" disabled={busy}>
        Confirm
      </button>
      <button
        type="button"
        className="link"
        onClick={() =>
          run(async () => (await resendConfirmation(email), setNote('Code sent again.')))
        }
      >
        Resend code
      </button>
      {note && <p role="status">{note}</p>}
      <Err text={error} />
    </form>
  );
}

function OtpStep({
  email,
  onDone,
  onBack,
}: {
  email: string;
  onDone: () => void;
  onBack: () => void;
}) {
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await submitOtp(code.trim());
      onDone();
    });
  };
  return (
    <form onSubmit={submit}>
      <h1>Check your email</h1>
      <p className="muted">
        We emailed a sign-in code to <b>{email}</b>.
      </p>
      <CodeInput value={code} onChange={setCode} />
      <button className="s-auth-submit" disabled={busy}>
        {busy ? 'Checking…' : 'Log in'}
      </button>
      <Err text={error} />
      <p className="s-auth-switch">
        <button type="button" className="link" onClick={onBack}>
          Use a different email
        </button>
      </p>
    </form>
  );
}
