import { useState } from 'react';
import { Mascot } from '../Mascot';
import type { TripDraft } from './router';
import { CtaBand, ExampleAlert, Faq, FeatureGrid, Steps, TripSearch } from './Sections';

const ROUTES: { from: string; via: string; to: string; names: string }[] = [
  { from: 'CDG', via: 'NDLS', to: 'LKO', names: 'Chandigarh → New Delhi → Lucknow' },
  { from: 'ASR', via: 'NDLS', to: 'PNBE', names: 'Amritsar → New Delhi → Patna' },
  { from: 'JAT', via: 'NDLS', to: 'BSB', names: 'Jammu Tawi → New Delhi → Varanasi' },
  { from: 'NDLS', via: 'CNB', to: 'GKP', names: 'New Delhi → Kanpur → Gorakhpur' },
  { from: 'JP', via: 'AGC', to: 'PRYJ', names: 'Jaipur → Agra → Prayagraj' },
  { from: 'NDLS', via: 'PRYJ', to: 'HWH', names: 'New Delhi → Prayagraj → Howrah' },
];

export function Landing({ signedIn }: { signedIn: boolean }) {
  const [preset, setPreset] = useState<Partial<TripDraft>>();
  const pick = (r: (typeof ROUTES)[number]) => {
    setPreset({ from: r.from, via: r.via, to: r.to });
    document.getElementById('search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return (
    <>
      <section className="s-hero">
        <div className="s-wrap">
          <div className="s-hero-copy">
            <p className="s-kicker s-kicker-light">For connecting trains in fog season</p>
            <h1>
              Don’t miss your
              <br />
              connecting train.
            </h1>
            <p className="s-lead">
              Fog Mode watches both of your trains, tells you early if the change is at risk, and
              lines up a Plan B with seats and fares.
            </p>
          </div>
          <div id="search" className="s-hero-search">
            <TripSearch signedIn={signedIn} preset={preset} />
          </div>
          <ul className="s-trust">
            <li>
              <b>Every few minutes</b>
              <span>both trains checked</span>
            </li>
            <li>
              <b>3 ways</b>
              <span>email, WhatsApp, phone</span>
            </li>
            <li>
              <b>Seats + fares</b>
              <span>on every Plan B</span>
            </li>
            <li>
              <b>₹0</b>
              <span>free during beta</span>
            </li>
          </ul>
        </div>
      </section>

      <section className="s-section">
        <div className="s-wrap">
          <header className="s-sechead">
            <p className="s-kicker">Popular connections</p>
            <h2>Routes where fog hits hardest</h2>
            <p>Tap one to fill in the stations, then add your train numbers.</p>
          </header>
          <div className="s-routes">
            {ROUTES.map((r) => (
              <button type="button" key={r.names} className="s-route link" onClick={() => pick(r)}>
                <span className="s-route-codes">
                  {r.from} <i>→</i> {r.via} <i>→</i> {r.to}
                </span>
                <span className="s-route-names">{r.names}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="s-section s-section-alt">
        <div className="s-wrap">
          <header className="s-sechead">
            <p className="s-kicker">How it works</p>
            <h2>From worry to Plan B in four steps</h2>
          </header>
          <Steps />
          <p className="s-more">
            <a href="/how-it-works">More about how it works →</a>
          </p>
        </div>
      </section>

      <section className="s-section">
        <div className="s-wrap s-split">
          <div>
            <p className="s-kicker">What you get</p>
            <h2>An alert that tells you what to do next</h2>
            <p className="s-split-lead">
              Not just “train late”. Fog Mode works out whether you will still make the change, says
              why, and shows trains you can switch to with live seat status.
            </p>
            <ul className="s-ticks">
              <li>Expected gap at your change station, in minutes</li>
              <li>Plan B trains ranked by arrival, seats and fare</li>
              <li>Choose a Plan B on the web or by replying on WhatsApp</li>
              <li>Your family contact gets the same update</li>
            </ul>
            <a className="s-btn s-btn-solid" href={signedIn ? '/#/journeys/new' : '/signup'}>
              {signedIn ? 'Add a trip' : 'Get started free'}
            </a>
          </div>
          <ExampleAlert />
        </div>
      </section>

      <section className="s-section s-section-alt">
        <div className="s-wrap">
          <header className="s-sechead">
            <p className="s-kicker">Features</p>
            <h2>Everything you need on a foggy travel day</h2>
          </header>
          <FeatureGrid limit={6} />
          <p className="s-more">
            <a href="/features">See all features →</a>
          </p>
        </div>
      </section>

      <section className="s-section">
        <div className="s-wrap s-split s-split-mascot">
          <div className="s-mascot-card">
            <Mascot size={140} mood="worried" />
          </div>
          <div>
            <p className="s-kicker">Meet Dhundhu</p>
            <h2>Your little fog cloud on duty</h2>
            <p className="s-split-lead">
              Dhundhu keeps watch while you sleep on the first train. Happy when the gap is fine,
              worried when it shrinks, and ready with a Plan B when it’s not going to work.
            </p>
          </div>
        </div>
      </section>

      <section className="s-section s-section-alt">
        <div className="s-wrap s-narrow">
          <header className="s-sechead">
            <p className="s-kicker">Questions</p>
            <h2>Frequently asked</h2>
          </header>
          <Faq limit={5} />
          <p className="s-more">
            <a href="/faq">All questions →</a>
          </p>
        </div>
      </section>

      <CtaBand signedIn={signedIn} />
    </>
  );
}
