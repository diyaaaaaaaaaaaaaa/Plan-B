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
  return (
    <div className="jshell">
      <header className="jhead">
        <a className="brand" href="#/journeys">
          <Mascot size={36} /> Fog Mode
        </a>
        <nav aria-label="Main">
          <a href="#/journeys">Journeys</a>
          <a href="#/journeys/new">New</a>
          <a href="#/">Profile</a>
          <button className="link" onClick={onLogout}>
            Sign out
          </button>
        </nav>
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
    </div>
  );
}
