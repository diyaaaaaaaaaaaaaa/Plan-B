import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
// CSS first, in cascade order: base, journey, theme last.
// Self-hosted fonts for the public site (no third-party font requests).
import '@fontsource-variable/inter-tight';
import '@fontsource/caveat/700.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles.css';
import './journey/journey.css';
import './theme.css';
import './site/site.css';
import './mascot.css';
import './app.css';
import { App } from './App';

// Dev-only preview of the Plan B panel on sample data; not part of production builds.
const PlanBPreview =
  import.meta.env.DEV && window.location.hash === '#/preview/planb'
    ? lazy(() => import('./journey/PlanBPreview').then((m) => ({ default: m.PlanBPreview })))
    : null;

// 1.4/1.5: offline shell and web push. Production only, so dev reloads are never served from a cache.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* the app still works without it */
    });
  });
}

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
