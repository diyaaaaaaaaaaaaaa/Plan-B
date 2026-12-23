import { useEffect, useState, type ReactNode } from 'react';
import { Mascot } from '../Mascot';
import { DATA_NOTICE } from '../Legal';
import { useLocation } from './router';

const CONTACT = (import.meta.env.VITE_CONTACT_EMAIL as string | undefined) || '';

const NAV = [
  { href: '/how-it-works', label: 'How it works' },
  { href: '/features', label: 'Features' },
  { href: '/faq', label: 'FAQ' },
  { href: '/about', label: 'About' },
];

/** Floating pill navigation, centred over the page. */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const { path } = useLocation();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={`s-header${scrolled ? ' scrolled' : ''}${open ? ' open' : ''}`}>
      <div className="s-navpill">
        <a className="s-brand" href="/" aria-label="Fog Mode home">
          <Mascot size={30} />
          <span>Fog Mode</span>
          <small className="s-brand-tag">🚆 connecting trains</small>
        </a>
        <nav aria-label="Site" className="s-nav">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className={path === n.href ? 'on' : ''}>
              {n.label}
            </a>
          ))}
          {signedIn ? (
            <>
              <a href="/#/profile">Account</a>
              <a href="/#/journeys" className="s-chip s-chip-blue">
                My trips
              </a>
            </>
          ) : (
            <>
              <a href="/login" className={path === '/login' ? 'on' : ''}>
                Log in
              </a>
              <a href="/#/journeys/new" className="s-chip s-chip-soft">
                Add a trip
              </a>
              <a href="/signup" className="s-chip s-chip-blue">
                Try for free
              </a>
            </>
          )}
        </nav>
        <button
          type="button"
          className="s-menu"
          aria-expanded={open}
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((o) => !o)}
        >
          <span />
          <span />
        </button>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="s-footer">
      <div className="s-wrap s-footer-grid">
        <div>
          <h4>Product</h4>
          <a href="/how-it-works">How it works</a>
          <a href="/features">Features</a>
          <a href="/#/journeys/new">Add a trip</a>
          <a href="/signup">Create an account</a>
        </div>
        <div>
          <h4>Help</h4>
          <a href="/faq">FAQ</a>
          <a href="/login">Log in</a>
          {CONTACT && <a href={`mailto:${CONTACT}`}>Contact us</a>}
        </div>
        <div>
          <h4>Company</h4>
          <a href="/about">About</a>
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
        </div>
        <div className="s-footer-note">
          <h4>Good to know</h4>
          <p>{DATA_NOTICE}</p>
          <p>Not affiliated with Indian Railways or IRCTC. You book tickets on IRCTC.</p>
        </div>
      </div>
      <div className="s-wrap s-footer-base">
        <Mascot size={36} />
        <span>© 2026 Fog Mode</span>
      </div>
      <p className="s-wordmark" aria-hidden="true">
        Fog Mode
      </p>
    </footer>
  );
}

export function SiteLayout({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  return (
    <div className="site">
      <SiteHeader signedIn={signedIn} />
      <main className="s-main">{children}</main>
      <SiteFooter />
    </div>
  );
}

/** Title block at the top of every inner page: big headline, handwritten kicker. */
export function PageHero({
  kicker,
  title,
  accent,
  lead,
}: {
  kicker?: string;
  title: string;
  /** Word(s) set in the handwritten accent after the title. */
  accent?: string;
  lead?: string;
}) {
  return (
    <section className="s-pagehero">
      <div className="s-wrap">
        {kicker && <p className="s-hand s-kicker">{kicker}</p>}
        <h1>
          {title}
          {accent && (
            <>
              {' '}
              <em className="s-hand">{accent}</em>
            </>
          )}
        </h1>
        {lead && <p className="s-lead">{lead}</p>}
      </div>
    </section>
  );
}
