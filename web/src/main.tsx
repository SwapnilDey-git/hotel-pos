import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import '@fontsource-variable/inter';
import '../../src/renderer/src/styles/tokens.css';
import '../../src/renderer/src/styles/app.css';
import '../../src/renderer/src/styles/bill.css';
import './web.css';
import { supabase } from './supabase';
import { fetchRole } from './data';
import { BillPage, BillsPage, Login, Shell } from './pages';

function useHashRoute(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="load-failed" role="alert">
      <h1>{title}</h1>
      {children}
    </div>
  );
}

function SignedIn({ session }: { session: Session }) {
  const hash = useHashRoute();
  const [role, setRole] = useState<'viewer' | 'sync' | null | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchRole()
      .then(setRole)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [session.user.id]);

  const signOut = () => void supabase?.auth.signOut();

  if (error)
    return (
      <Message title="Could not open the bills">
        <p>{error}</p>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          Try again
        </button>
      </Message>
    );
  if (role === undefined)
    return (
      <div className="loading" role="status">
        Checking your access…
      </div>
    );
  if (role === null)
    return (
      <Message title="This account has no access">
        <p>
          You are signed in as <b>{session.user.email}</b>, but this account is not on the list of
          people who may see bills. Ask whoever set up the online copy to add it to the{' '}
          <code className="path">app_users</code> table.
        </p>
        <button type="button" className="btn" onClick={signOut}>
          Sign out
        </button>
      </Message>
    );

  const bill = /^#\/bill\/(.+)$/.exec(hash)?.[1];
  return (
    <Shell email={session.user.email ?? ''} onSignOut={signOut}>
      {bill ? <BillPage key={bill} billNo={decodeURIComponent(bill)} /> : <BillsPage />}
    </Shell>
  );
}

function Root() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase)
    return (
      <Message title="The bill viewer is not set up yet">
        <p>
          This site was built without its Supabase settings. Set <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> and build again (see docs/online-copy.md).
        </p>
      </Message>
    );
  if (session === undefined)
    return (
      <div className="loading" role="status">
        Opening…
      </div>
    );
  return session ? <SignedIn session={session} /> : <Login />;
}

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
