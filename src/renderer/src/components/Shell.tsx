import { useState } from 'react';
import {
  AlertTriangle,
  BedDouble,
  Check,
  CloudOff,
  Receipt,
  Settings,
  UtensilsCrossed,
} from 'lucide-react';
import { formatStamp } from '@shared/dates';
import { isWeb, useApp, type Route } from '../lib/app';

const NAV: {
  name: Route['name'];
  label: string;
  icon: typeof BedDouble;
  match: Route['name'][];
}[] = [
  {
    name: 'rooms',
    label: 'Rooms',
    icon: BedDouble,
    match: ['rooms', 'checkin', 'stay', 'checkout'],
  },
  { name: 'walkin', label: 'Restaurant bill', icon: UtensilsCrossed, match: ['walkin'] },
  { name: 'bills', label: 'Bills', icon: Receipt, match: ['bills', 'bill'] },
  { name: 'settings', label: 'Settings', icon: Settings, match: ['settings'] },
];

function SaveChip() {
  const { snap } = useApp();
  const s = snap.save;
  if (s.status === 'error' && isWeb()) {
    return (
      <span className="save-chip error">
        <CloudOff size={18} aria-hidden="true" /> Offline
      </span>
    );
  }
  if (s.status === 'locked' || s.status === 'error') {
    return (
      <span className={`save-chip ${s.status}`}>
        <CloudOff size={18} aria-hidden="true" /> {s.pending} change{s.pending === 1 ? '' : 's'} not
        saved yet
      </span>
    );
  }
  if (s.status === 'saving') return <span className="save-chip">Saving…</span>;
  return (
    <span
      className="save-chip"
      title={s.lastSavedAt ? `Last saved ${formatStamp(s.lastSavedAt)}` : undefined}
    >
      <Check size={18} aria-hidden="true" /> All saved
    </span>
  );
}

export function TopBar() {
  const { data, route, go } = useApp();
  return (
    <header className="topbar no-print">
      <div className="brand">
        <b>{data.settings.hotelName}</b>
        <span>Billing</span>
      </div>
      <nav className="nav" aria-label="Main">
        {NAV.map(({ name, label, icon: Icon, match }) => (
          <button
            key={name}
            type="button"
            aria-current={match.includes(route.name) ? 'page' : undefined}
            onClick={() => go(name === 'walkin' ? { name: 'walkin' } : ({ name } as Route))}
          >
            <Icon size={20} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <SaveChip />
    </header>
  );
}

/** Shown while changes are waiting to be written to the workbook. Nothing is lost while it shows. */
export function SaveBanner() {
  const { snap, setSnap } = useApp();
  const [busy, setBusy] = useState(false);
  const s = snap.save;
  const show = s.status === 'locked' || s.status === 'error' || s.dropped.length > 0;
  if (!show) return null;

  const retry = async (force: boolean) => {
    setBusy(true);
    try {
      setSnap(await window.kinley.retrySave(force));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`banner no-print ${s.status === 'error' ? 'error' : ''}`} role="alert">
      <AlertTriangle size={24} aria-hidden="true" />
      <p>
        {s.status === 'locked' ? (
          <>
            <b>Close the file in Excel, then retry.</b> The data file is open in another program, so{' '}
            {s.pending} change{s.pending === 1 ? ' is' : 's are'} waiting. Nothing is lost: you can
            keep working, and the changes are saved when the file is closed.
          </>
        ) : s.status === 'error' && isWeb() ? (
          <>
            <b>Not connected.</b> {s.message}
          </>
        ) : s.status === 'error' ? (
          <>
            <b>Could not save.</b> {s.message} {s.pending} change{s.pending === 1 ? ' is' : 's are'}{' '}
            kept safely and will be saved on retry.
          </>
        ) : null}
        {s.dropped.length > 0 && (
          <>
            {' '}
            <b>Some changes could not be kept:</b> {s.dropped.join('; ')}. Please check them and
            enter them again if needed.
          </>
        )}
      </p>
      {(s.status === 'locked' || s.status === 'error') && (
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => void retry(false)}
        >
          {busy ? 'Trying…' : 'Retry'}
        </button>
      )}
      {s.status === 'locked' && (
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          title="Use this only if Excel is closed and the message stays. Excel sometimes leaves a lock note behind after a crash."
          onClick={() => void retry(true)}
        >
          Excel is closed, save anyway
        </button>
      )}
      {s.dropped.length > 0 && s.status === 'saved' && (
        <button type="button" className="btn" disabled={busy} onClick={() => void retry(false)}>
          OK
        </button>
      )}
    </div>
  );
}
