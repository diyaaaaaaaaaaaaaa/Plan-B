// 1.6 legal pages. Plain-language first drafts written for a free beta: have them reviewed before launch.
const CONTACT = (import.meta.env.VITE_CONTACT_EMAIL as string | undefined) || '';
const UPDATED = '31 December 2026';

function Contact() {
  return CONTACT ? (
    <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
  ) : (
    <em>(contact email not set yet)</em>
  );
}

export const DATA_NOTICE =
  'Train data comes from independent third-party services (irctc.dev, RailRadar). It is not official Indian Railways data and can be late or wrong.';

export function Privacy() {
  return (
    <article className="legal">
      <h2>Privacy policy</h2>
      <p className="muted small">Last updated {UPDATED}</p>
      <p>
        Fog Mode watches a two-train journey and warns you, and anyone you choose, if the connection
        is at risk. This page says what we keep, why, who else handles it, and how to delete it.
      </p>

      <h3>What we keep</h3>
      <ul>
        <li>
          <strong>Your account:</strong> email address and mobile number (to sign you in with a
          one-time code and to send alerts).
        </li>
        <li>
          <strong>Your journeys:</strong> train numbers, stations and dates, our readings of the
          trains, the risk we worked out, Plan B options and which one you chose.
        </li>
        <li>
          <strong>Alert settings and history:</strong> which channels you turned on (email,
          WhatsApp, phone notifications), when each alert was sent and whether it arrived. Your
          WhatsApp and Telegram replies (for example "1" to choose a Plan B).
        </li>
        <li>
          <strong>A family contact, if you add one:</strong> their name, mobile number and email,
          and whether they agreed to get your alerts. You must have their agreement before adding
          them, and nothing is sent to them until they confirm it themselves.
        </li>
        <li>
          <strong>Phone notifications:</strong> the address your browser gives us for sending
          notifications to that device.
        </li>
        <li>
          <strong>Telegram, if you connect it:</strong> your Telegram chat number and username, for
          you or for your family contact once they press Start.
        </li>
      </ul>
      <p>
        We do not sell your data, show ads, or use it for anything other than running Fog Mode.
        Train providers receive only train numbers and dates, never your details.
      </p>

      <h3>Who else handles it</h3>
      <ul>
        <li>Amazon Web Services (Mumbai region): storage, sign-in, email (SES) and voice notes.</li>
        <li>Vercel: serves the web app.</li>
        <li>Twilio or Meta: deliver WhatsApp messages, if you turn WhatsApp on.</li>
        <li>Telegram: delivers messages, if you connect Telegram.</li>
        <li>
          Your browser's push service (Google, Apple or Mozilla): delivers phone notifications, if
          you turn them on.
        </li>
      </ul>

      <h3>How long we keep it</h3>
      <ul>
        <li>
          Train readings, Plan Bs and alert records: about 30 days, then deleted automatically.
        </li>
        <li>Server logs: 14 days.</li>
        <li>Your account, journeys and family contact: until you delete your account.</li>
      </ul>

      <h3>Your choices and rights</h3>
      <p>
        Under India's Digital Personal Data Protection Act, 2023 you can ask what we hold, correct
        it, withdraw consent and have it erased. You can turn off any alert channel in your profile,
        stop WhatsApp or Telegram by sending STOP, and stop emails with the link in each email.
      </p>
      <p>
        <strong>Delete my account</strong> (in your profile) removes your account, all your
        journeys, alert history, voice notes, family contact and notification subscriptions straight
        away. Messages already delivered to phones or inboxes cannot be recalled.
      </p>

      <h3>Contact</h3>
      <p>
        Questions, requests or complaints: <Contact />.
      </p>
      <p>
        <a href="/">Back to Fog Mode</a>
      </p>
    </article>
  );
}

export function Terms() {
  return (
    <article className="legal">
      <h2>Terms of use</h2>
      <p className="muted small">Last updated {UPDATED}</p>

      <h3>What Fog Mode is</h3>
      <p>
        A free beta that estimates whether you will make a train connection and suggests other
        trains if you might not. It does not book tickets: Plan B links take you to IRCTC, where you
        book yourself.
      </p>

      <h3>Not official data, no guarantee</h3>
      <p>
        {DATA_NOTICE} Fog Mode is not affiliated with Indian Railways or IRCTC. Estimates, seat
        numbers, fares and platforms can be wrong or out of date, and alerts can be late or not
        arrive. Always check station announcements and the official IRCTC / NTES services before you
        act. You decide what to do; we are not responsible for missed trains, tickets bought or
        other losses that come from using the service.
      </p>

      <h3>Using it fairly</h3>
      <ul>
        <li>Add a family contact only with their agreement.</li>
        <li>Do not misuse the service, try to break it, or collect data from it automatically.</li>
        <li>One account per person.</li>
      </ul>

      <h3>Changes</h3>
      <p>
        This is a beta: features may change or stop. If these terms change in a way that matters, we
        will tell you in the app. You can delete your account at any time from your profile.
      </p>

      <h3>Law</h3>
      <p>These terms are governed by the laws of India.</p>

      <h3>Contact</h3>
      <p>
        <Contact />
      </p>
      <p>
        <a href="/">Back to Fog Mode</a>
      </p>
    </article>
  );
}

/** Footer line with the data notice and links, used on every screen. */
export function LegalFooter() {
  return (
    <>
      {DATA_NOTICE}{' '}
      <span className="legal-links">
        <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>
      </span>
    </>
  );
}
