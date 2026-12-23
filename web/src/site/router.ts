import { useEffect, useState } from 'react';

// Tiny path router for the public site. The signed-in app keeps its hash routes (#/journeys, #/profile),
// so links already sent in alerts (/#/journeys/<id>) keep working.
const NAV_EVENT = 'fogmode:navigate';

export interface Loc {
  path: string;
  hash: string;
}

const read = (): Loc => ({
  path: window.location.pathname.replace(/\/+$/, '') || '/',
  hash: window.location.hash,
});

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (opts.replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.dispatchEvent(new Event(NAV_EVENT));
  if (!to.includes('#') || to.startsWith('/#')) window.scrollTo(0, 0);
}

export function useLocation(): Loc {
  const [loc, setLoc] = useState(read);
  useEffect(() => {
    const on = () => setLoc(read());
    const events = ['popstate', 'hashchange', NAV_EVENT] as const;
    events.forEach((e) => window.addEventListener(e, on));
    return () => events.forEach((e) => window.removeEventListener(e, on));
  }, []);
  return loc;
}

/** Same-origin page links ("/login", "/#/journeys") navigate without a full reload. */
export function useLinkInterception() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target || a.hasAttribute('download')) return;
      const href = a.getAttribute('href') ?? '';
      if (!href.startsWith('/') || href.startsWith('//')) return;
      if (/^\/(assets|icons)\/|\.(js|json|webmanifest|png|svg)$/.test(href)) return;
      e.preventDefault();
      navigate(href);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
}

/** A trip typed on the landing page, carried to the "Add trip" form (after sign-up if needed). */
export interface TripDraft {
  from: string;
  via: string;
  to: string;
  date: string;
  train1: string;
  train2: string;
}

const DRAFT_KEY = 'fogmode.tripDraft';

export function saveDraft(d: TripDraft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* private mode: the form just starts empty */
  }
}

export function readDraft(): TripDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as TripDraft) : null;
  } catch {
    return null;
  }
}

export function clearDraft() {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* nothing stored */
  }
}

export function hasDraft(): boolean {
  try {
    return sessionStorage.getItem(DRAFT_KEY) !== null;
  } catch {
    return false;
  }
}
