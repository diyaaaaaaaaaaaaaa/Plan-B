import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
// CSS first, in cascade order: base, journey, theme last.
import './styles.css';
import './journey/journey.css';
import './theme.css';
import { App } from './App';

// Dev-only preview of the Plan B panel on sample data; not part of production builds.
const PlanBPreview =
  import.meta.env.DEV && window.location.hash === '#/preview/planb'
    ? lazy(() => import('./journey/PlanBPreview').then((m) => ({ default: m.PlanBPreview })))
    : null;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {PlanBPreview ? (
      <Suspense fallback={null}>
        <PlanBPreview />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
