import { JourneyDetail } from './JourneyDetail';
import { JourneyList } from './JourneyList';
import { NewJourney } from './NewJourney';
import { useHash } from './useHash';
import './journey.css';
import '../theme.css';
import { Mascot } from '../Mascot';

export function JourneyApp({ onLogout }: { onLogout: () => void }) {
  const hash = useHash();
  const path = hash.replace(/^#\/journeys\/?/, '');
  const tab = path === '' ? 'list' : path === 'new' ? 'new' : 'detail';
  return (
    <div className="jshell">
      <header className="jhead">
        <a className="brand" href="#/journeys">
          <Mascot size={40} /> Fog Mode
        </a>
        <nav aria-label="Main" className="topnav">
          <a href="#/journeys" className={tab === 'list' ? 'on' : ''}>
            Journeys
          </a>
          <a href="#/journeys/new" className={tab === 'new' ? 'on' : ''}>
            New
          </a>
          <a href="#/">Profile</a>
          <button className="link" onClick={onLogout}>
            Sign out
          </button>
        </nav>
        <button className="link signout-m" onClick={onLogout} aria-label="Sign out">
          Sign out
        </button>
      </header>
      <main className="jmain">
        {path === '' && <JourneyList />}
        {path === 'new' && <NewJourney />}
        {path !== '' && path !== 'new' && <JourneyDetail key={path} id={path.split('/')[0]!} />}
      </main>
      <footer className="jfoot">
        Train data comes from independent third-party services (irctc.dev, RailRadar), not official
        Indian Railways data. Times are expected, not guaranteed.
      </footer>
      <nav className="tabbar" aria-label="App">
        <a href="#/journeys" className={tab !== 'new' ? 'on' : ''}>
          <span aria-hidden="true">🚆</span>Trips
        </a>
        <a href="#/journeys/new" className={`tab-add${tab === 'new' ? ' on' : ''}`}>
          <span aria-hidden="true">＋</span>Add trip
        </a>
        <a href="#/">
          <span aria-hidden="true">👤</span>Profile
        </a>
      </nav>
    </div>
  );
}
