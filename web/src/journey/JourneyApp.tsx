import { JourneyDetail } from './JourneyDetail';
import { JourneyList } from './JourneyList';
import { NewJourney } from './NewJourney';
import { useHash } from './useHash';
import './journey.css';
import '../theme.css';
import { Mascot } from '../Mascot';
import { LegalFooter } from '../Legal';
import { ProfilePage } from '../Account';

export function JourneyApp({ email, onLogout }: { email: string; onLogout: () => void }) {
  const hash = useHash();
  const profile = /^#\/profile\b/.test(hash);
  const path = profile ? '' : hash.replace(/^#\/journeys\/?/, '');
  const tab = profile ? 'profile' : path === '' ? 'list' : path === 'new' ? 'new' : 'detail';
  return (
    <div className="jshell">
      <header className="jhead">
        <a className="brand" href="/" title="Fog Mode home">
          <Mascot size={40} /> Fog Mode
        </a>
        <nav aria-label="Main" className="topnav">
          <a href="#/journeys" className={tab === 'list' || tab === 'detail' ? 'on' : ''}>
            My trips
          </a>
          <a href="#/journeys/new" className={tab === 'new' ? 'on' : ''}>
            Add trip
          </a>
          <a href="#/profile" className={tab === 'profile' ? 'on' : ''}>
            Account
          </a>
          <a href="/faq">Help</a>
          <button className="link" onClick={onLogout}>
            Log out
          </button>
        </nav>
        <button className="link signout-m" onClick={onLogout} aria-label="Log out">
          Log out
        </button>
      </header>
      <main className="jmain">
        {tab === 'profile' && (
          <ProfilePage email={email} onLogout={onLogout} onDeleted={onLogout} />
        )}
        {tab === 'list' && <JourneyList />}
        {tab === 'new' && <NewJourney />}
        {tab === 'detail' && <JourneyDetail key={path} id={path.split('/')[0]!} />}
      </main>
      <footer className="jfoot">
        <LegalFooter /> Times are expected, not guaranteed.
      </footer>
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
