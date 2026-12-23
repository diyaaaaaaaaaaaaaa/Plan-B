import { useEffect, useState } from 'react';
import { JourneyDetail } from './JourneyDetail';
import { JourneyList } from './JourneyList';
import { NewJourney } from './NewJourney';
import { useHash } from './useHash';
import './journey.css';
import '../theme.css';
import { Mascot } from '../Mascot';
import { ProfilePage } from '../Account';
import { SiteFooter } from '../site/SiteLayout';

/** Signed-in app: same shell as the public site (pill nav, paper background, blue footer). */
export function JourneyApp({ email, onLogout }: { email: string; onLogout: () => void }) {
  const hash = useHash();
  const profile = /^#\/profile\b/.test(hash);
  const path = profile ? '' : hash.replace(/^#\/journeys\/?/, '');
  const tab = profile ? 'profile' : path === '' ? 'list' : path === 'new' ? 'new' : 'detail';
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    setOpen(false);
  }, [hash]);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab, path]);

  return (
    <div className="site app">
      <header className={`s-header${scrolled ? ' scrolled' : ''}${open ? ' open' : ''}`}>
        <div className="s-navpill">
          <a className="s-brand" href="/" aria-label="Fog Mode home">
            <Mascot size={30} />
            <span>Fog Mode</span>
          </a>
          <nav aria-label="Main" className="s-nav">
            <a href="#/journeys" className={tab === 'list' || tab === 'detail' ? 'on' : ''}>
              My trips
            </a>
            <a href="#/profile" className={tab === 'profile' ? 'on' : ''}>
              Account
            </a>
            <a href="/faq">Help</a>
            <button type="button" className="link s-nav-logout" onClick={onLogout}>
              Log out
            </button>
            <a href="#/journeys/new" className={`s-chip s-chip-blue${tab === 'new' ? ' on' : ''}`}>
              Add trip
            </a>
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

      <main className="s-main app-main">
        <div className="s-wrap app-wrap">
          <div className="jmain">
            {tab === 'profile' && (
              <ProfilePage email={email} onLogout={onLogout} onDeleted={onLogout} />
            )}
            {tab === 'list' && <JourneyList />}
            {tab === 'new' && <NewJourney />}
            {tab === 'detail' && <JourneyDetail key={path} id={path.split('/')[0]!} />}
          </div>
          <p className="app-note">Times are expected, not guaranteed.</p>
        </div>
      </main>

      <SiteFooter />

      <nav className="tabbar" aria-label="App">
        <a href="#/journeys" className={tab === 'list' || tab === 'detail' ? 'on' : ''}>
          <span aria-hidden="true">🚆</span>Trips
        </a>
        <a href="#/journeys/new" className={`tab-add${tab === 'new' ? ' on' : ''}`}>
          <span aria-hidden="true">＋</span>Add trip
        </a>
        <a href="#/profile" className={tab === 'profile' ? 'on' : ''}>
          <span aria-hidden="true">👤</span>Account
        </a>
      </nav>
    </div>
  );
}
