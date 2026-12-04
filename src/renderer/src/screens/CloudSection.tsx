import { useEffect, useState } from 'react';
import { CloudUpload, Unplug } from 'lucide-react';
import type { CloudStatus } from '@shared/cloud';
import { formatStamp } from '@shared/dates';
import { useApp } from '../lib/app';
import { Field, FormError } from '../components/ui';

const LABEL: Record<CloudStatus['state'], { text: string; tone: string }> = {
  off: { text: 'Off', tone: '' },
  syncing: { text: 'Copying…', tone: 'booked' },
  synced: { text: 'Up to date', tone: 'ok' },
  waiting: { text: 'Waiting for internet', tone: 'due' },
  error: { text: 'Needs attention', tone: 'danger' },
};

function useCloudStatus(): CloudStatus | null {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  useEffect(() => {
    let live = true;
    void window.kinley.cloudStatus().then((s) => live && setStatus(s));
    const off = window.kinley.onCloudStatus(setStatus);
    return () => {
      live = false;
      off();
    };
  }, []);
  return status;
}

/** Settings → Online copy of bills: connect the owner's Supabase project, see sync state. */
export function CloudSection() {
  const { notify } = useApp();
  const status = useCloudStatus();
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    setBusy(true);
    setError('');
    const r = await window.kinley.cloudConnect({ url, publishableKey: key, email, password });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setPassword('');
    notify('Online copy connected. Bills are being copied.');
  };

  const disconnect = async () => {
    setBusy(true);
    await window.kinley.cloudDisconnect();
    setBusy(false);
    notify('Online copy turned off. Bills already online stay there.');
  };

  const syncNow = async () => {
    setBusy(true);
    await window.kinley.cloudSyncNow();
    setBusy(false);
  };

  if (!status)
    return (
      <section className="panel" aria-labelledby="cl-h" aria-busy="true">
        <h2 id="cl-h">Online copy of bills</h2>
        <p className="muted">Loading…</p>
      </section>
    );

  const label = LABEL[status.state];
  const on = status.state !== 'off';

  return (
    <section className="panel" aria-labelledby="cl-h">
      <div className="section-title">
        <h2 id="cl-h">Online copy of bills</h2>
        <span className={`tag ${label.tone}`} role="status">
          {label.text}
        </span>
      </div>
      <p className="muted">
        Optional. Copies every bill to your own Supabase project so you can see bills from your
        phone. Billing never waits for the internet: the Excel file here stays the main copy. Guest
        phone numbers and ID numbers are never sent.
      </p>

      {on ? (
        <>
          <dl className="kv">
            <dt>Project</dt>
            <dd>
              <code className="path">{status.url}</code>
            </dd>
            <dt>Signed in as</dt>
            <dd>{status.email}</dd>
            <dt>Not copied yet</dt>
            <dd>
              {status.pending} bill{status.pending === 1 ? '' : 's'}
            </dd>
            <dt>Last copied</dt>
            <dd>{status.lastSyncedAt ? formatStamp(status.lastSyncedAt) : 'Not yet'}</dd>
          </dl>
          {status.state === 'error' ? (
            <FormError message={status.message} />
          ) : (
            status.message && <p className="muted">{status.message}</p>
          )}
          <div className="row wrap">
            <button
              type="button"
              className="btn"
              disabled={busy || status.state === 'syncing'}
              onClick={() => void syncNow()}
            >
              <CloudUpload size={20} aria-hidden="true" /> Copy now
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() => void disconnect()}
            >
              <Unplug size={20} aria-hidden="true" /> Turn off
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <p className="small muted">
            Use the front-desk account from the setup guide (docs/online-copy.md), not the
            owner&rsquo;s login.
          </p>
          <div className="form-grid">
            <Field label="Project URL" hint="Like https://abcd1234.supabase.co">
              {(p) => (
                <input
                  {...p}
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              )}
            </Field>
            <Field label="Publishable key">
              {(p) => (
                <input
                  {...p}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              )}
            </Field>
            <Field label="Front-desk email">
              {(p) => (
                <input
                  {...p}
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              )}
            </Field>
            <Field label="Password" hint="Stored encrypted on this computer">
              {(p) => (
                <input
                  {...p}
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
          </div>
          <FormError message={error} />
          <div className="row end">
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Checking…' : 'Connect'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
