import { useState } from 'react';
import { Mascot, MOOD_LABEL, MOODS, type Mood } from '../Mascot';
import { DitherClouds } from './DitherClouds';
import { DepartureBoard, StationScene, TrackStrip } from './TrainArt';
import type { TripDraft } from './router';
import { ExampleAlert, Faq, ReadyToGo, TripSearch } from './Sections';

const ROUTES: { from: string; via: string; to: string; names: string; tag: string }[] = [
  {
    from: 'CDG',
    via: 'NDLS',
    to: 'LKO',
    names: 'Chandigarh → New Delhi → Lucknow',
    tag: 'Punjab–UP',
  },
  {
    from: 'ASR',
    via: 'NDLS',
    to: 'PNBE',
    names: 'Amritsar → New Delhi → Patna',
    tag: 'Punjab–Bihar',
  },
  {
    from: 'JAT',
    via: 'NDLS',
    to: 'BSB',
    names: 'Jammu Tawi → New Delhi → Varanasi',
    tag: 'J&K–UP',
  },
  { from: 'JP', via: 'AGC', to: 'PRYJ', names: 'Jaipur → Agra → Prayagraj', tag: 'Rajasthan–UP' },
];

export function Landing({ signedIn }: { signedIn: boolean }) {
  const [preset, setPreset] = useState<Partial<TripDraft>>();
  const pick = (r: (typeof ROUTES)[number]) => {
    setPreset({ from: r.from, via: r.via, to: r.to });
    document.getElementById('search')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const start = signedIn ? '/#/journeys/new' : '/signup';
  return (
    <>
      {/* Hero */}
      <section className="s-hero">
        <div className="s-wrap">
          <p className="s-announce">
            <span className="s-announce-dot" /> Fog season is here · Alerts for connecting trains in
            India
          </p>
          <h1 className="s-display">
            Where foggy train delays <br />
            turn into a calm <em className="s-hand s-accent">Plan&nbsp;B</em>
          </h1>
          <div className="s-hero-row">
            <p className="s-lead">
              Changing trains at New Delhi, Kanpur or Prayagraj this winter? Fog Mode watches both
              of your trains, warns you early if a late first train puts the change at risk, and
              lines up other trains with seats and fares.
            </p>
            <div className="s-cta-pair">
              <a className="s-btn s-btn-blue" href={start}>
                Start for free
              </a>
              <a className="s-btn s-btn-outline" href="/how-it-works">
                See how it works
              </a>
            </div>
          </div>
          <div id="search" className="s-hero-search">
            <TrackStrip />
            <span className="s-hero-owl">
              <Mascot mood="waving" size={92} />
            </span>
            <TripSearch signedIn={signedIn} preset={preset} />
          </div>
        </div>
      </section>

      {/* Station scene: the product in one picture */}
      <section className="s-scene-sec">
        <div className="s-wrap">
          <header className="s-scene-head">
            <p className="s-hand s-kicker">Made for the change</p>
            <h2>Your first train is late. Your second one won’t wait.</h2>
            <p>
              Fog Mode watches the gap between the two, so you hear about it on the first train, not
              on the platform.
            </p>
          </header>
          <StationScene />
        </div>
      </section>

      {/* Dark promise panel */}
      <section className="s-band">
        <div className="s-wrap">
          <div className="s-dark">
            <h2>
              <span className="s-grad">Most delay alerts only tell you a train is late.</span>{' '}
              <br />
              With Fog Mode, you know what to do next.
            </h2>
            <div className="s-dark-cols">
              <div>
                <i className="dot dot-violet" />
                <h3>Warnings that arrive early</h3>
                <p>
                  We work out the gap at your change station, so you hear about a problem while
                  there is still time to act.
                </p>
              </div>
              <div>
                <i className="dot dot-rose" />
                <h3>Plan B with real seats</h3>
                <p>
                  Other trains from your change station, ranked, with seat status by class and
                  fares.
                </p>
              </div>
              <div>
                <i className="dot dot-peach" />
                <h3>Family stays in the loop</h3>
                <p>
                  Whoever is picking you up gets the same update, after they agree to it themselves.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Intro line */}
      <section className="s-intro">
        <div className="s-wrap">
          <p>
            Getting you there through four simple steps: <a href="/how-it-works">Watch</a>,{' '}
            <a href="/how-it-works">Warn</a>, <a href="/features">Plan B</a>, and{' '}
            <a href="/faq">Book</a>.
          </p>
        </div>
      </section>

      {/* Product panels */}
      <section className="s-band">
        <div className="s-wrap">
          <article className="s-panel">
            <DitherClouds palette="sky" seed={11} density={0.55} className="s-panel-clouds" />
            <div className="s-panel-copy">
              <h2>
                Two trains, <br />
                one watch
              </h2>
              <p>
                A connection is only as good as the gap between the trains. Fog Mode follows both,
                matches them to your stations, and tells you if the gap is shrinking, with the
                reason in plain words.
              </p>
              <a className="s-btn s-btn-outline" href="/how-it-works">
                How we decide
              </a>
            </div>
            <DepartureBoard />
            <blockquote className="s-panel-note">
              “If the first train is late but the second one is too, you may still make it. We count
              both.”
              <cite>How Fog Mode reads a connection</cite>
            </blockquote>
          </article>

          <article className="s-panel s-panel-flip">
            <DitherClouds palette="sky" seed={23} density={0.5} className="s-panel-clouds" />
            <div className="s-panel-copy">
              <h2>
                A Plan B <br />
                before you ask
              </h2>
              <p>
                When the connection looks shaky, Fog Mode lines up other trains from your change
                station. Pick one on the web or reply 1, 2 or 3 on WhatsApp, then book it on IRCTC.
              </p>
              <a className="s-btn s-btn-outline" href="/features">
                Explore Plan B
              </a>
            </div>
            <ExampleAlert />
          </article>
        </div>
      </section>

      {/* Numbers */}
      <section className="s-stats">
        <div className="s-wrap">
          <h2>Why travel with Fog Mode?</h2>
          <div className="s-stats-row">
            <div>
              <p className="s-hand">Reach you anywhere</p>
              <strong>
                3<sup>ways</sup>
              </strong>
              <span>email, WhatsApp and phone notifications</span>
            </div>
            <div>
              <p className="s-hand">Free while in beta</p>
              <strong>
                ₹0<sup>/trip</sup>
              </strong>
              <span>no card, no catch, cancel any time</span>
            </div>
            <div>
              <p className="s-hand">Your data, your call</p>
              <strong>
                1<sup>tap</sup>
              </strong>
              <span>to delete your account and everything in it</span>
            </div>
          </div>
        </div>
      </section>

      {/* Routes as cards */}
      <section className="s-cards">
        <div className="s-wrap s-cards-grid">
          <header>
            <h2>Routes where fog hits hardest</h2>
            <p>
              Winter fog across the north slows trains for hours. Tap a route to fill in the
              stations above, then add your train numbers.
            </p>
          </header>
          {ROUTES.map((r, i) => (
            <button type="button" key={r.names} className="s-card link" onClick={() => pick(r)}>
              <span className="s-card-art">
                <DitherClouds palette={i % 2 ? 'mist' : 'dusk'} seed={31 + i * 5} density={0.5} />
                <b>
                  {r.from} → {r.via} → {r.to}
                </b>
              </span>
              <small>{r.tag}</small>
              <span className="s-card-title">{r.names}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Mascot */}
      <MeetDhundhu />

      {/* FAQ */}
      <section className="s-faqsec">
        <div className="s-wrap s-faq-grid">
          <header>
            <h2>Questions, answered</h2>
            <a className="s-btn s-btn-outline" href="/faq">
              All questions
            </a>
          </header>
          <Faq limit={5} />
        </div>
      </section>

      <ReadyToGo signedIn={signedIn} />
    </>
  );
}

const MOOD_STORY: Record<Mood, string> = {
  waving: 'Says hello when you add your first trip.',
  happy: 'Your connection has room to spare.',
  thinking: 'Checking the latest on your trains, or waiting for fresher data.',
  worried: 'The gap at your change station is shrinking.',
  frustrated: 'Your connecting train leaves soon and you may not make it. Time to look at Plan B.',
  sad: 'This connection won’t work. Your Plan B options are ready.',
  shocked: 'One of your trains was cancelled.',
  celebrating: 'You made the connection!',
  sleepy: 'No trip to watch right now.',
};

/** Interactive mood gallery: pick a mood to see Dhundhu react. */
function MeetDhundhu() {
  const [mood, setMood] = useState<Mood>('frustrated');
  return (
    <section className="s-meet">
      <div className="s-wrap">
        <div className="s-meet-grid">
          <div className="s-meet-stage">
            <Mascot mood={mood} size={220} />
          </div>
          <div className="s-meet-copy">
            <p className="s-hand s-kicker">Meet Dhundhu</p>
            <h2>A little owl that feels your connection</h2>
            <p>
              Owls see through the dark and the fog, so Dhundhu keeps watch while you sleep on the
              first train. One look tells you how your trip is going.
            </p>
            <p className="s-meet-now" aria-live="polite">
              <b>{MOOD_LABEL[mood]}</b> · {MOOD_STORY[mood]}
            </p>
          </div>
        </div>
        <div className="s-moods" role="group" aria-label="Dhundhu's moods">
          {MOODS.map((m) => (
            <button
              type="button"
              key={m}
              className={`s-mood link${m === mood ? ' on' : ''}`}
              aria-pressed={m === mood}
              onClick={() => setMood(m)}
            >
              <Mascot mood={m} size={64} label />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
