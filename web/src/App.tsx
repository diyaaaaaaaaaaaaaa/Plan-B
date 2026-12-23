import { useCallback, useEffect, useState } from 'react';
import { JourneyApp } from './journey/JourneyApp';
import { Mascot } from './Mascot';
import { currentUserEmail, logout } from './auth';
import { AuthPage } from './site/AuthPages';
import { Landing } from './site/Landing';
import {
  AboutPage,
  FaqPage,
  FeaturesPage,
  HowItWorksPage,
  LegalPage,
  NotFound,
} from './site/Pages';
import { hasDraft, navigate, useLinkInterception, useLocation } from './site/router';
import { SiteLayout } from './site/SiteLayout';

const TITLES: Record<string, string> = {
  '/': 'Fog Mode: never miss your connecting train',
  '/how-it-works': 'How it works · Fog Mode',
  '/features': 'Features · Fog Mode',
  '/faq': 'FAQ · Fog Mode',
  '/about': 'About us · Fog Mode',
  '/login': 'Log in · Fog Mode',
  '/signup': 'Sign up · Fog Mode',
  '/privacy': 'Privacy policy · Fog Mode',
  '/terms': 'Terms of use · Fog Mode',
};

/** The signed-in app lives under hash routes on any path: #/journeys…, #/profile. */
const isAppHash = (hash: string) => /^#\/(journeys|profile)\b/.test(hash);

export function App() {
  useLinkInterception();
  const { path, hash } = useLocation();
  // undefined = still checking, null = signed out
  const [email, setEmail] = useState<string | null | undefined>(undefined);

  const refresh = useCallback(() => currentUserEmail().then((e) => setEmail(e)), []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const inApp = isAppHash(hash);
  useEffect(() => {
    document.title = inApp ? 'My trips · Fog Mode' : (TITLES[path] ?? 'Fog Mode');
  }, [path, inApp]);

  // Signed-in visitors don't need the log-in / sign-up pages.
  useEffect(() => {
    if (email && (path === '/login' || path === '/signup') && !inApp)
      navigate(hasDraft() ? '/#/journeys/new' : '/#/journeys', { replace: true });
  }, [email, path, inApp]);

  const signOut = () =>
    logout().then(() => {
      setEmail(null);
      navigate('/');
    });
  const signedIn = () =>
    refresh().then(() => {
      if (!isAppHash(window.location.hash))
        navigate(hasDraft() ? '/#/journeys/new' : '/#/journeys', { replace: true });
    });

  if (inApp) {
    if (email === undefined)
      return (
        <div className="s-loading">
          <Mascot mood="thinking" size={72} />
          <p>Loading your trips…</p>
        </div>
      );
    if (email) return <JourneyApp email={email} onLogout={signOut} />;
    return (
      <SiteLayout signedIn={false}>
        <AuthPage mode="login" notice="Log in to see your trips." onSignedIn={signedIn} />
      </SiteLayout>
    );
  }

  const isIn = !!email;
  let page;
  switch (path) {
    case '/':
      page = <Landing signedIn={isIn} />;
      break;
    case '/how-it-works':
      page = <HowItWorksPage signedIn={isIn} />;
      break;
    case '/features':
      page = <FeaturesPage signedIn={isIn} />;
      break;
    case '/faq':
      page = <FaqPage signedIn={isIn} />;
      break;
    case '/about':
      page = <AboutPage signedIn={isIn} />;
      break;
    case '/login':
    case '/signup':
      page = <AuthPage mode={path === '/login' ? 'login' : 'signup'} onSignedIn={signedIn} />;
      break;
    case '/privacy':
      page = <LegalPage which="privacy" />;
      break;
    case '/terms':
      page = <LegalPage which="terms" />;
      break;
    default:
      page = <NotFound />;
  }
  return <SiteLayout signedIn={isIn}>{page}</SiteLayout>;
}
