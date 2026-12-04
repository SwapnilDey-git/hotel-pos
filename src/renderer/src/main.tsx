import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/app.css';
import './styles/bill.css';
import type { Snapshot } from '@shared/api';
import { AppProvider, useApp } from './lib/app';
import { SaveBanner, TopBar } from './components/Shell';
import { Rooms } from './screens/Rooms';
import { CheckIn } from './screens/CheckIn';
import { StayView } from './screens/StayView';
import { Checkout } from './screens/Checkout';
import { WalkIn } from './screens/WalkIn';
import { Bills } from './screens/Bills';
import { BillView } from './screens/BillView';
import { SettingsScreen } from './screens/Settings';
import { Setup } from './screens/Setup';
import { SampleBill } from './screens/SampleBill';

function Screen() {
  const { route } = useApp();
  switch (route.name) {
    case 'rooms':
      return <Rooms />;
    case 'checkin':
      return <CheckIn room={route.room} />;
    case 'stay':
      return <StayView id={route.id} />;
    case 'checkout':
      return <Checkout id={route.id} />;
    case 'walkin':
      return <WalkIn key={route.replaces ?? 'new'} replaces={route.replaces} />;
    case 'bills':
      return <Bills />;
    case 'bill':
      return <BillView key={route.number} number={route.number} fresh={route.fresh} />;
    case 'settings':
      return <SettingsScreen />;
  }
}

function App() {
  const { data, route } = useApp();
  return (
    <div className="shell">
      <a className="skip-link no-print" href="#main">
        Skip to content
      </a>
      <TopBar />
      <SaveBanner />
      <main className="main" id="main" tabIndex={-1}>
        {data.settings.setupDone ? <Screen key={route.name} /> : <Setup />}
      </main>
    </div>
  );
}

function LoadFailed({ snap }: { snap: Snapshot }) {
  return (
    <div className="load-failed" role="alert">
      <h1>The data file could not be opened</h1>
      <p>{snap.loadError}</p>
      <p>
        The file is <code className="path">{snap.workbookPath}</code>. Nothing has been changed. If
        you edited it in Excel, open it there and check that it still has the sheets Settings,
        Rooms, Menu, Guests, Orders, Payments and Bills. You can also copy the newest file from the{' '}
        <b>backups</b> folder in its place.
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={() => void window.kinley.openDataFolder()}>
          Open data folder
        </button>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    </div>
  );
}

function Root() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    window.kinley
      .load()
      .then(setSnap)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) {
    return (
      <div className="load-failed" role="alert">
        <h1>The app could not start</h1>
        <p>{error}</p>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    );
  }
  if (!snap) {
    return (
      <div className="loading" role="status">
        Opening your data…
      </div>
    );
  }
  if (window.location.hash === '#sample') return <SampleBill snap={snap} />;
  if (snap.loadError) return <LoadFailed snap={snap} />;
  return (
    <AppProvider initial={snap}>
      <App />
    </AppProvider>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}
