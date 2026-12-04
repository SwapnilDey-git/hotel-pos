import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { SaveState, Snapshot } from '@shared/api';
import { localDate, localStamp } from '@shared/dates';
import type { Op } from '@shared/ops';
import type { AppData } from '@shared/types';

export type Route =
  | { name: 'rooms' }
  | { name: 'checkin'; room?: string }
  | { name: 'stay'; id: string }
  | { name: 'checkout'; id: string }
  | { name: 'walkin'; replaces?: string }
  | { name: 'bills' }
  | { name: 'bill'; number: string; fresh?: boolean }
  | { name: 'settings' };

interface AppContextValue {
  snap: Snapshot;
  data: AppData;
  today: string;
  route: Route;
  go: (route: Route) => void;
  /** Apply a change. Resolves to an error message for the person, or null when done. */
  run: (op: Op) => Promise<string | null>;
  /** Apply several changes in order; stops at the first error. */
  runAll: (ops: Op[]) => Promise<string | null>;
  setSnap: (snap: Snapshot) => void;
  notify: (message: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp outside AppProvider');
  return ctx;
}

/** True on the website, where the data lives online and there is no Excel file. */
export function isWeb(): boolean {
  return window.kinley.platform === 'web';
}

export function stamp(): string {
  return localStamp(new Date());
}

function useToday(): string {
  const [today, setToday] = useState(() => localDate(new Date()));
  useEffect(() => {
    const t = window.setInterval(() => setToday(localDate(new Date())), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return today;
}

export function AppProvider({ initial, children }: { initial: Snapshot; children: ReactNode }) {
  const [snap, setSnap] = useState(initial);
  const [route, setRoute] = useState<Route>({ name: 'rooms' });
  const [toast, setToast] = useState('');
  const toastTimer = useRef(0);
  const today = useToday();

  useEffect(
    () =>
      window.kinley.onSaveState((save: SaveState) => {
        setSnap((s) => ({ ...s, save }));
      }),
    [],
  );
  // Changes from the other side (website ↔ hotel PC) arrive here.
  useEffect(() => window.kinley.onData((next) => setSnap(next)), []);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3200);
  }, []);

  const run = useCallback(async (op: Op): Promise<string | null> => {
    try {
      const result = await window.kinley.dispatch(op);
      if (!result.ok) return result.error;
      setSnap(result.snapshot);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'Something went wrong';
    }
  }, []);

  const runAll = useCallback(
    async (ops: Op[]): Promise<string | null> => {
      for (const op of ops) {
        const err = await run(op);
        if (err) return err;
      }
      return null;
    },
    [run],
  );

  const go = useCallback((next: Route) => {
    setRoute(next);
    window.scrollTo({ top: 0 });
  }, []);

  const value = useMemo(
    () => ({ snap, data: snap.data, today, route, go, run, runAll, setSnap, notify }),
    [snap, today, route, go, run, runAll, notify],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="sr-only">
        {toast}
      </div>
      {toast && (
        <div className="toast" aria-hidden="true">
          {toast}
        </div>
      )}
    </AppContext.Provider>
  );
}
