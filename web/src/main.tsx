/**
 * The website: the same billing app as on the hotel PC, sharing one set of data with it through
 * Supabase (see src/shared/oplog.ts). Sign in, check the account may use it, then run the app.
 */
import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { Root as App } from '../../src/renderer/src/root';
import './web.css';
import { connectWebData, type WebData } from './api';
import { Login } from './login';
import { supabase } from './supabase';

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="load-failed" role="alert">
      <h1>{title}</h1>
      {children}
    </div>
  );
}

type Role = 'viewer' | 'staff' | 'sync';

function SignedIn({ session }: { session: Session }) {
  const [role, setRole] = useState<Role | null | undefined>(undefined);
  const [web, setWeb] = useState<WebData | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    void (async () => {
      try {
        const { data, error: err } = await client.from('app_users').select('role').limit(1);
        if (err) throw new Error(err.message);
        const r = (data as { role: string }[] | null)?.[0]?.role;
        const known = r === 'viewer' || r === 'staff' || r === 'sync' ? r : null;
        setRole(known);
        if (!known) return;
        const w = await connectWebData(client, session);
        window.kinley = w.api;
        setWeb(w);
        setReady(!w.empty());
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        setError(/fetch|network/i.test(m) ? 'No internet connection. Check it and try again.' : m);
      }
    })();
  }, [session]);

  const signOut = () => void supabase?.auth.signOut();

  if (error)
    return (
      <Message title="Could not open the billing">
        <p>{error}</p>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          Try again
        </button>
      </Message>
    );
  if (role === null)
    return (
      <Message title="This account has no access">
        <p>
          You are signed in as <b>{session.user.email}</b>, but this account is not on the list of
          people who may use the billing. Ask the owner to add it to the{' '}
          <code className="path">app_users</code> table.
        </p>
        <button type="button" className="btn" onClick={signOut}>
          Sign out
        </button>
      </Message>
    );
  if (!web)
    return (
      <div className="loading" role="status">
        Opening the billing…
      </div>
    );
  if (!ready)
    return (
      <Message title="Not started yet">
        <p>
          There is no data online yet. Usually the hotel PC starts it: open the billing app there,
          go to <b>Settings → Share with the website</b> and connect. Its rooms, prices, guests and
          bills then appear here.
        </p>
        <p>
          If the hotel PC will not be used, you can start fresh here instead. You will set room and
          food prices first.
        </p>
        <div className="row wrap">
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Check again
          </button>
          {role !== 'viewer' && (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                web
                  .startFresh()
                  .then(() => setReady(true))
                  .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? 'Starting…' : 'Start fresh on the website'}
            </button>
          )}
          <button type="button" className="btn ghost" onClick={signOut}>
            Sign out
          </button>
        </div>
      </Message>
    );
  return <App />;
}

function Root() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      // Token refreshes keep the same person signed in; only a real change reloads the app.
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'INITIAL_SESSION')
        setSession((old) => (old?.user.id === s?.user.id && old ? old : s));
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase)
    return (
      <Message title="The website is not set up yet">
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
  return session ? <SignedIn key={session.user.id} session={session} /> : <Login />;
}

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
