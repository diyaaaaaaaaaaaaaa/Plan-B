import { Mascot } from '../Mascot';
import { Privacy, Terms } from '../Legal';
import { PageHero } from './SiteLayout';
import { CtaBand, ExampleAlert, Faq, FeatureGrid, Steps } from './Sections';

export function HowItWorksPage({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <PageHero
        kicker="How it works"
        title="We watch the trains. You get a heads-up and a"
        accent="Plan B"
        lead="Fog Mode is built for one problem: a late first train that makes you miss the second one."
      />
      <section className="s-section">
        <div className="s-wrap">
          <Steps />
        </div>
      </section>
      <section className="s-section s-section-alt">
        <div className="s-wrap s-split">
          <div>
            <h2>How we decide if you’ll make it</h2>
            <p className="s-split-lead">
              We compare when your first train is expected at the change station with when your
              second train leaves, minus the time you need to walk between platforms.
            </p>
            <dl className="s-states">
              <div>
                <dt>
                  <span className="s-pill s-pill-ok">Safe</span>
                </dt>
                <dd>Plenty of time to change, even if the first train loses a few more minutes.</dd>
              </div>
              <div>
                <dt>
                  <span className="s-pill s-pill-warn">At risk</span>
                </dt>
                <dd>
                  The gap is tight or the data is old. We alert you and start finding a Plan B.
                </dd>
              </div>
              <div>
                <dt>
                  <span className="s-pill s-pill-bad">Likely missed</span>
                </dt>
                <dd>Even in the best case you won’t make it. Your Plan B options are ready.</dd>
              </div>
            </dl>
            <p className="muted small">
              When both trains are running late, a late second train can save the connection. We
              take that into account too.
            </p>
          </div>
          <ExampleAlert />
        </div>
      </section>
      <section className="s-section">
        <div className="s-wrap s-narrow">
          <h2>What Fog Mode does not do</h2>
          <ul className="s-ticks s-ticks-plain">
            <li>It does not book or cancel tickets. You book your Plan B on IRCTC.</li>
            <li>
              It is not official railway data. Always listen to station announcements as well.
            </li>
            <li>It cannot guarantee a seat: availability can change in minutes.</li>
          </ul>
        </div>
      </section>
      <CtaBand signedIn={signedIn} />
    </>
  );
}

export function FeaturesPage({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <PageHero
        kicker="Features"
        title="Built for foggy"
        accent="travel days"
        lead="Everything Fog Mode does to get you to your destination, even when the first train doesn’t."
      />
      <section className="s-section">
        <div className="s-wrap">
          <FeatureGrid />
        </div>
      </section>
      <section className="s-section s-section-alt">
        <div className="s-wrap">
          <header className="s-sechead">
            <h2>Choose how we reach you</h2>
          </header>
          <div className="s-channels">
            <article>
              <span aria-hidden="true">✉️</span>
              <h3>Email</h3>
              <p>Every change in status, with a link to the trip. One-click unsubscribe.</p>
            </article>
            <article>
              <span aria-hidden="true">💬</span>
              <h3>WhatsApp</h3>
              <p>Short updates you can answer: reply 1, 2 or 3 to pick a Plan B, STOP to stop.</p>
            </article>
            <article>
              <span aria-hidden="true">📲</span>
              <h3>Phone notifications</h3>
              <p>Install Fog Mode on your home screen and get alerts like any other app.</p>
            </article>
          </div>
        </div>
      </section>
      <CtaBand signedIn={signedIn} />
    </>
  );
}

export function FaqPage({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <PageHero
        kicker="Help"
        title="Frequently asked"
        accent="questions"
        lead="Can’t find your answer? Write to us from the Contact link at the bottom of the page."
      />
      <section className="s-section">
        <div className="s-wrap s-narrow">
          <Faq />
        </div>
      </section>
      <CtaBand signedIn={signedIn} />
    </>
  );
}

export function AboutPage({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <PageHero
        kicker="About us"
        title="Why we built"
        accent="Fog Mode"
        lead="Every winter, dense fog across North India makes trains hours late, and travellers with a connection find out too late."
      />
      <section className="s-section">
        <div className="s-wrap s-split s-split-mascot">
          <div className="s-mascot-card">
            <Mascot mood="waving" size={150} />
          </div>
          <div>
            <h2>A small team with one goal</h2>
            <p className="s-split-lead">
              Fog Mode started as a hackathon project by a two-person team. We wanted something that
              keeps an eye on both trains of a connection and says early, in plain words, what to do
              if the change won’t work.
            </p>
            <p>
              We are in beta. Fog Mode is free, has no ads and does not sell your data. If something
              is wrong or missing, tell us. It shapes what we build next.
            </p>
          </div>
        </div>
      </section>
      <section className="s-section s-section-alt">
        <div className="s-wrap">
          <div className="s-values">
            <article>
              <h3>Calm by default</h3>
              <p>No alert storms. We only message you when something changes.</p>
            </article>
            <article>
              <h3>Honest about data</h3>
              <p>We show how old each reading is and say when we are not sure.</p>
            </article>
            <article>
              <h3>Private</h3>
              <p>Train providers only ever see train numbers and dates, never your details.</p>
            </article>
          </div>
        </div>
      </section>
      <CtaBand signedIn={signedIn} />
    </>
  );
}

export function LegalPage({ which }: { which: 'privacy' | 'terms' }) {
  return (
    <>
      <PageHero kicker="Legal" title={which === 'privacy' ? 'Privacy policy' : 'Terms of use'} />
      <section className="s-section">
        <div className="s-wrap s-narrow s-legal">
          {which === 'privacy' ? <Privacy /> : <Terms />}
        </div>
      </section>
    </>
  );
}

export function NotFound() {
  return (
    <section className="s-section s-404">
      <div className="s-wrap s-narrow">
        <Mascot size={110} mood="shocked" />
        <h1>This platform doesn’t exist</h1>
        <p>The page you were looking for isn’t here. Let’s get you back on track.</p>
        <a className="s-btn s-btn-solid" href="/">
          Go to the home page
        </a>
      </div>
    </section>
  );
}
