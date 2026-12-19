import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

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
