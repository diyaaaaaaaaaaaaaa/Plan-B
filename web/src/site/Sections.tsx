import { useState, type FormEvent } from 'react';
import { DitherClouds } from './DitherClouds';
import { navigate, saveDraft, type TripDraft } from './router';

// Building blocks shared by the landing page and the inner pages.

export const STATIONS: [code: string, name: string][] = [
  ['NDLS', 'New Delhi'],
  ['DLI', 'Delhi Jn'],
  ['ANVT', 'Anand Vihar Terminal'],
  ['CDG', 'Chandigarh'],
  ['ASR', 'Amritsar Jn'],
  ['JAT', 'Jammu Tawi'],
  ['LKO', 'Lucknow Charbagh'],
  ['CNB', 'Kanpur Central'],
  ['PRYJ', 'Prayagraj Jn'],
  ['BSB', 'Varanasi Jn'],
  ['GKP', 'Gorakhpur Jn'],
  ['PNBE', 'Patna Jn'],
  ['HWH', 'Howrah Jn'],
  ['AGC', 'Agra Cantt'],
  ['JP', 'Jaipur Jn'],
  ['BPL', 'Bhopal Jn'],
  ['ADI', 'Ahmedabad Jn'],
  ['MMCT', 'Mumbai Central'],
];

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const EMPTY: TripDraft = { from: '', via: '', to: '', date: '', train1: '', train2: '' };

/** Booking-style search card: from / change at / to / date and both train numbers. */
export function TripSearch({
  signedIn,
  preset,
}: {
  signedIn: boolean;
  preset?: Partial<TripDraft>;
}) {
  const [d, setD] = useState<TripDraft>({ ...EMPTY, date: today(), ...preset });
  const [error, setError] = useState('');
  const presetKey = JSON.stringify(preset ?? {});
  const [lastPreset, setLastPreset] = useState(presetKey);
  if (presetKey !== lastPreset) {
    setLastPreset(presetKey);
    setD((cur) => ({ ...cur, ...preset }));
  }
  const field = (k: keyof TripDraft) => ({
    value: d[k],
    onChange: (e: { target: { value: string } }) =>
      setD((c) => ({
        ...c,
        [k]:
          k === 'train1' || k === 'train2'
            ? e.target.value.replace(/\D/g, '').slice(0, 5)
            : k === 'date'
              ? e.target.value
              : e.target.value.toUpperCase(),
      })),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const code = /^[A-Z]{2,5}$/;
    if (![d.from, d.via, d.to].every((c) => code.test(c.trim())))
      return setError('Use station codes, like CDG, NDLS or LKO (pick from the list).');
    if (d.via === d.from || d.via === d.to)
      return setError('The change station must be different from where you start and end.');
    if (![d.train1, d.train2].every((t) => /^\d{5}$/.test(t)))
      return setError('Train numbers have 5 digits, like 12006.');
    setError('');
    saveDraft({ ...d, from: d.from.trim(), via: d.via.trim(), to: d.to.trim() });
    navigate(signedIn ? '/#/journeys/new' : '/signup');
  };

  const swap = () => setD((c) => ({ ...c, from: c.to, to: c.from }));

  return (
    <form className="s-search" onSubmit={submit} aria-label="Watch a connection">
      <div className="s-search-tabs" role="presentation">
        <span className="on">🚆 Connecting trains</span>
        <span className="soon" title="Coming later">
          Single train <em>soon</em>
        </span>
      </div>
      <div className="s-search-grid">
        <label className="s-f s-f-from">
          <span>From</span>
          <input list="fm-stations" placeholder="CDG" required {...field('from')} />
          <small>Where you board</small>
        </label>
        <button type="button" className="s-swap link" onClick={swap} aria-label="Swap from and to">
          ⇄
        </button>
        <label className="s-f">
          <span>Change at</span>
          <input list="fm-stations" placeholder="NDLS" required {...field('via')} />
          <small>Your interchange</small>
        </label>
        <label className="s-f">
          <span>To</span>
          <input list="fm-stations" placeholder="LKO" required {...field('to')} />
          <small>Final destination</small>
        </label>
        <label className="s-f">
          <span>Journey date</span>
          <input type="date" required {...field('date')} />
          <small>First train leaves</small>
        </label>
        <label className="s-f">
          <span>Train 1</span>
          <input inputMode="numeric" placeholder="12006" required {...field('train1')} />
          <small>Train no. to the change</small>
        </label>
        <label className="s-f">
          <span>Train 2</span>
          <input inputMode="numeric" placeholder="15128" required {...field('train2')} />
          <small>Connecting train no.</small>
        </label>
      </div>
      <datalist id="fm-stations">
        {STATIONS.map(([c, n]) => (
          <option key={c} value={c}>
            {n}
          </option>
        ))}
      </datalist>
      {error && (
        <p role="alert" className="s-search-error">
          {error}
        </p>
      )}
      <div className="s-search-go">
        <p className="s-search-note">Free during beta · No card needed · Cancel any time</p>
        <button className="s-btn s-btn-cta">Watch my connection</button>
      </div>
    </form>
  );
}

export const STEPS = [
  {
    icon: '📝',
    title: 'Add both trains',
    text: 'Enter your first train, the station where you change, and your connecting train. It takes under a minute.',
  },
  {
    icon: '📡',
    title: 'We watch both trains',
    text: 'Fog Mode checks where your trains are every few minutes and works out the gap you will have to make the change.',
  },
  {
    icon: '🔔',
    title: 'Get warned early',
    text: 'If the gap shrinks you get an alert by email, WhatsApp or phone notification, with the reason in plain words.',
  },
  {
    icon: '🔀',
    title: 'Pick your Plan B',
    text: 'See other trains from your change station with seats, fares and platform. Choose one and book it on IRCTC.',
  },
];

export function Steps() {
  return (
    <ol className="s-steps">
      {STEPS.map((s, i) => (
        <li key={s.title}>
          <span className="s-step-n">{i + 1}</span>
          <span className="s-step-icon" aria-hidden="true">
            {s.icon}
          </span>
          <h3>{s.title}</h3>
          <p>{s.text}</p>
        </li>
      ))}
    </ol>
  );
}

export const FEATURES = [
  {
    icon: '🛰️',
    title: 'Live watch on both trains',
    text: 'Running status from two independent train-data services, matched to your stations.',
  },
  {
    icon: '🚦',
    title: 'Safe, at risk or likely missed',
    text: 'A clear verdict with the expected gap in minutes, how sure we are, and why.',
  },
  {
    icon: '🔀',
    title: 'Ranked Plan B trains',
    text: 'Alternatives from your change station with seat status by class, fares and timings.',
  },
  {
    icon: '💬',
    title: 'Alerts where you are',
    text: 'Email, WhatsApp and phone notifications. Reply 1, 2 or 3 on WhatsApp to pick a Plan B.',
  },
  {
    icon: '👨‍👩‍👧',
    title: 'Keep family in the loop',
    text: 'Add a family contact who gets the same updates, once they agree to it themselves.',
  },
  {
    icon: '🗺️',
    title: 'Route maps and platforms',
    text: 'See the route, the platform when it is announced and the coach order at your station.',
  },
  {
    icon: '📲',
    title: 'Works like an app',
    text: 'Install it on your phone’s home screen. No app store, no download size.',
  },
  {
    icon: '🔒',
    title: 'Your data stays yours',
    text: 'No ads, no selling data. Delete your account and everything in it in one tap.',
  },
];

export function FeatureGrid({ limit }: { limit?: number }) {
  return (
    <div className="s-features">
      {FEATURES.slice(0, limit).map((f) => (
        <article key={f.title} className="s-feature">
          <span className="s-feature-icon" aria-hidden="true">
            {f.icon}
          </span>
          <h3>{f.title}</h3>
          <p>{f.text}</p>
        </article>
      ))}
    </div>
  );
}

/** A static picture of what an alert looks like (sample data, labelled as such). */
export function ExampleAlert() {
  return (
    <div className="s-alert" aria-label="Example alert">
      <p className="s-alert-tag">Example alert</p>
      <div className="s-alert-head">
        <span className="s-pill s-pill-warn">At risk</span>
        <span className="s-alert-time">06:41</span>
      </div>
      <p className="s-alert-title">Your connection at New Delhi is at risk</p>
      <p className="s-alert-body">
        12006 is running about 52 min late. You would reach NDLS at 11:07, leaving 28 min for 15128
        (you need 30).
      </p>
      <div className="s-alert-legs">
        <div>
          <b>12006</b>
          <span>CDG → NDLS</span>
          <span className="s-late">+52 min</span>
        </div>
        <div>
          <b>15128</b>
          <span>NDLS → LKO</span>
          <span className="s-ontime">On time</span>
        </div>
      </div>
      <p className="s-alert-planb">Plan B</p>
      <ul className="s-alert-options">
        <li>
          <span>1</span>
          <b>12420 Gomti Express</b>
          <em>13:45 → 22:00</em>
          <i className="s-pill s-pill-ok">CC AVL</i>
        </li>
        <li>
          <span>2</span>
          <b>12230 Lucknow Mail</b>
          <em>22:05 → 06:40</em>
          <i className="s-pill s-pill-warn">3A RAC</i>
        </li>
      </ul>
      <p className="s-alert-foot">Reply 1 or 2 on WhatsApp to choose</p>
    </div>
  );
}

export const FAQS: [q: string, a: string][] = [
  [
    'Does Fog Mode book tickets?',
    'No. Fog Mode watches your trains and suggests alternatives. When you pick a Plan B, the Book button takes you to IRCTC, where you book it yourself.',
  ],
  [
    'Which journeys can I add?',
    'Any trip on Indian Railways with two trains and one change, for example Chandigarh → New Delhi → Lucknow. Longer trips with more changes are on our list.',
  ],
  [
    'How will I get alerts?',
    'By email, by WhatsApp (after a one-time opt-in) and as phone notifications if you install Fog Mode on your phone. You choose which ones in your account.',
  ],
  [
    'Where does the train data come from?',
    'From independent train-data services (irctc.dev and RailRadar). It is not official Indian Railways data and can be late or wrong, so always check station announcements too.',
  ],
  [
    'Is it free?',
    'Yes, Fog Mode is free while it is in beta. If we add paid extras later, we will tell you first and the basic watch stays free.',
  ],
  [
    'Can my family get the alerts too?',
    'Yes. Add a family contact to a trip with their mobile number or email. They only start getting alerts after they confirm it themselves.',
  ],
  [
    'How do I install it on my phone?',
    'Android Chrome: menu → Install app. iPhone: Share → Add to Home Screen, then open it from the home screen.',
  ],
  [
    'How do I delete my data?',
    'Account → Delete my account. It removes your account, trips, alert history and family contact straight away.',
  ],
];

export function Faq({ limit }: { limit?: number }) {
  return (
    <div className="s-faq">
      {FAQS.slice(0, limit).map(([q, a]) => (
        <details key={q}>
          <summary>{q}</summary>
          <p>{a}</p>
        </details>
      ))}
    </div>
  );
}

/** Closing block: dithered dusk clouds, handwritten headline, white card with the two actions. */
export function ReadyToGo({ signedIn }: { signedIn: boolean }) {
  return (
    <section className="s-ready">
      <div className="s-wrap">
        <div className="s-ready-art">
          <DitherClouds palette="dusk" seed={9} density={0.38} />
          <h2 className="s-hand">Ready to go?</h2>
          <div className="s-ready-card">
            <p>Add your connection in under a minute. We stay quiet unless it’s at risk.</p>
            <div className="s-cta-pair">
              <a className="s-btn s-btn-blue" href={signedIn ? '/#/journeys/new' : '/signup'}>
                {signedIn ? 'Add a trip' : 'Start for free'}
              </a>
              <a className="s-btn s-btn-outline" href="/how-it-works">
                How it works
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export const CtaBand = ReadyToGo;
