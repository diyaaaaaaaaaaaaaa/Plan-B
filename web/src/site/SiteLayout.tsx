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

export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const { path } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  return (
    <header className="s-header">
      <div className="s-wrap s-header-row">
        <a className="s-brand" href="/" aria-label="Fog Mode home">
          <Mascot size={36} />
          <span>Fog Mode</span>
          <em className="s-beta">Beta</em>
        </a>
        <nav aria-label="Site" className={`s-nav${open ? ' open' : ''}`}>
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className={path === n.href ? 'on' : ''}>
              {n.label}
            </a>
          ))}
          <span className="s-nav-auth">
            {signedIn ? (
              <>
                <a href="/#/profile" className="s-btn s-btn-ghost">
                  My account
                </a>
                <a href="/#/journeys" className="s-btn s-btn-solid">
                  My trips
                </a>
              </>
            ) : (
              <>
                <a href="/login" className={`s-btn s-btn-ghost${path === '/login' ? ' on' : ''}`}>
                  Log in
                </a>
                <a href="/signup" className="s-btn s-btn-solid">
                  Sign up free
                </a>
              </>
            )}
          </span>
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
          <a className="s-brand s-brand-light" href="/">
            <Mascot size={32} />
            <span>Fog Mode</span>
          </a>
          <p>
            Watches your connecting trains through India’s winter fog and hands you a Plan B before
            you miss the second one.
          </p>
        </div>
        <div>
          <h4>Product</h4>
          <a href="/how-it-works">How it works</a>
          <a href="/features">Features</a>
          <a href="/faq">FAQ</a>
          <a href="/signup">Create an account</a>
        </div>
        <div>
          <h4>Company</h4>
          <a href="/about">About us</a>
          {CONTACT && <a href={`mailto:${CONTACT}`}>Contact</a>}
        </div>
        <div>
          <h4>Legal</h4>
          <a href="/privacy">Privacy policy</a>
          <a href="/terms">Terms of use</a>
        </div>
      </div>
      <div className="s-wrap s-footer-base">
        <p>{DATA_NOTICE}</p>
        <p>
          © 2026 Fog Mode. Not affiliated with Indian Railways or IRCTC. Tickets are booked on
          IRCTC.
        </p>
      </div>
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

/** Blue title band used at the top of every inner page. */
export function PageHero({
  kicker,
  title,
  lead,
}: {
  kicker?: string;
  title: string;
  lead?: string;
}) {
  return (
    <section className="s-pagehero">
      <div className="s-wrap">
        {kicker && <p className="s-kicker">{kicker}</p>}
        <h1>{title}</h1>
        {lead && <p className="s-lead">{lead}</p>}
      </div>
    </section>
  );
}
