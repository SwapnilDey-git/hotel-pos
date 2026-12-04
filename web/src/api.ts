/**
 * The website's side of the shared log (see src/shared/oplog.ts). It gives the app screens the
 * same `window.kinley` they have on the hotel PC, backed by Supabase instead of the Excel file.
 *
 * The website needs the internet to make changes. A change is checked here first, sent, and only
 * shown once it is back from the log in its final order, so what you see is what the PC gets.
 * Changes from the PC are read every 15 seconds and whenever the page comes back into view.
 */
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { DispatchResult, KinleyApi, SaveState, Snapshot } from '@shared/api';
import type { CloudStatus } from '@shared/cloud';
import { localStamp } from '@shared/dates';
import { fold, shareable, type LogRow } from '@shared/oplog';
import { applyOp, nextBillNo, webBillPrefix, type Op } from '@shared/ops';
import { seedData } from '@shared/seed';
import type { AppData } from '@shared/types';
import { downloadBillPdf } from './pdf';

const PAGE = 500;
const POLL_MS = 15_000;
const OFFLINE = 'No internet connection. Changes cannot be made until it is back.';

const OFF: CloudStatus = {
  state: 'off',
  url: '',
  email: '',
  pending: 0,
  lastSyncedAt: '',
  message: '',
};

interface Cache {
  cursor: number;
  data: AppData | null;
}

const errorText = (e: unknown): string => {
  const m =
    e instanceof Error
      ? e.message
      : typeof e === 'object' && e && 'message' in e
        ? String((e as { message: unknown }).message)
        : String(e);
  if (/fetch|network|load failed/i.test(m)) return OFFLINE;
  if (/may not make changes|42501/i.test(m))
    return 'This account can look but not make changes. Ask the owner to make it a staff account.';
  return m;
};

export interface WebData {
  api: KinleyApi;
  /** No starting data online yet: the hotel PC has not connected and nobody started here. */
  empty(): boolean;
  /** Start the shared data here, from scratch (first-run setup follows). */
  startFresh(): Promise<void>;
}

export async function connectWebData(client: SupabaseClient, session: Session): Promise<WebData> {
  const cacheKey = `kinley-shared:${session.user.id}`;
  let state: Cache = { cursor: 0, data: null };
  try {
    const raw = localStorage.getItem(cacheKey);
    if (raw) state = JSON.parse(raw) as Cache;
  } catch {
    /* no cache */
  }
  let save: SaveState = { status: 'saved', pending: 0, message: '', dropped: [], lastSavedAt: '' };
  const dataListeners = new Set<(s: Snapshot) => void>();
  const saveListeners = new Set<(s: SaveState) => void>();

  const snapshot = (): Snapshot => ({
    data: state.data ?? seedData(),
    save,
    dataDir: '',
    workbookPath: '',
    loadError: '',
  });

  const setSave = (patch: Partial<SaveState>): void => {
    save = { ...save, ...patch };
    for (const cb of saveListeners) cb(save);
  };

  const remember = (): void => {
    try {
      localStorage.setItem(cacheKey, JSON.stringify(state));
    } catch {
      /* storage full or blocked: the log is read again next time */
    }
  };

  /** Read new ops from the log. Returns why each skipped op was skipped. */
  let pulling: Promise<Map<string, string>> | null = null;
  const pull = (): Promise<Map<string, string>> => {
    pulling ??= (async () => {
      const rejected = new Map<string, string>();
      let changed = false;
      try {
        for (;;) {
          const { data, error } = await client
            .from('ops')
            .select('id,op_id,op')
            .gt('id', state.cursor)
            .order('id')
            .limit(PAGE);
          if (error) throw new Error(error.message);
          const rows = (data ?? []) as LogRow[];
          if (rows.length === 0) break;
          const next = fold(state.data, state.cursor, rows);
          for (const [k, v] of next.rejected) rejected.set(k, v);
          state = { cursor: next.cursor, data: next.data };
          changed = true;
          if (rows.length < PAGE) break;
        }
        if (save.status !== 'saved') setSave({ status: 'saved', message: '' });
        setSave({ lastSavedAt: localStamp(new Date()) });
      } catch (e) {
        setSave({ status: 'error', message: errorText(e) });
        throw e;
      } finally {
        pulling = null;
      }
      if (changed) {
        remember();
        const s = snapshot();
        for (const cb of dataListeners) cb(s);
      }
      return rejected;
    })();
    return pulling;
  };

  const send = async (op: Op): Promise<void> => {
    const { error } = await client.rpc('append_op', {
      p_op_id: op.opId,
      p_device: 'web',
      p_op: op,
    });
    if (error) throw new Error(error.message);
  };

  /** One change at a time, in the order they were made. */
  let chain: Promise<unknown> = Promise.resolve();
  const dispatchOne = async (op: Op): Promise<DispatchResult> => {
    try {
      await pull();
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
    const ownNumber = (op.type === 'checkout' || op.type === 'walkin.issue') && Boolean(op.billNo);
    for (let attempt = 0; attempt < 3; attempt++) {
      const data = state.data;
      if (!data) return { ok: false, error: 'The shared data has not been started yet.' };
      let ready: Op = { ...op, opId: crypto.randomUUID() };
      if ((ready.type === 'checkout' || ready.type === 'walkin.issue') && !ownNumber)
        ready = { ...ready, billNo: nextBillNo(data, webBillPrefix(data.settings)) };
      try {
        applyOp(data, ready);
      } catch (e) {
        return { ok: false, error: errorText(e) };
      }
      let rejected: Map<string, string>;
      try {
        await send(shareable(ready));
        rejected = await pull();
      } catch (e) {
        return { ok: false, error: errorText(e) };
      }
      const reason = rejected.get(ready.opId ?? '');
      if (!reason) return { ok: true, snapshot: snapshot() };
      // Someone else on the website took the same bill number a moment earlier: take the next.
      if (/already used/.test(reason) && !ownNumber) continue;
      return { ok: false, error: `Not saved: ${reason}` };
    }
    return { ok: false, error: 'Could not get a free bill number. Please try again.' };
  };

  const api: KinleyApi = {
    platform: 'web',
    account: {
      email: session.user.email ?? '',
      signOut: async () => {
        localStorage.removeItem(cacheKey);
        await client.auth.signOut();
      },
    },
    load: async () => {
      await pull().catch(() => undefined);
      return snapshot();
    },
    onData: (cb) => {
      dataListeners.add(cb);
      return () => dataListeners.delete(cb);
    },
    dispatch: (op) => {
      const run = chain.then(() => dispatchOne(op));
      chain = run.catch(() => undefined);
      return run;
    },
    retrySave: async () => {
      if (save.dropped.length > 0) setSave({ dropped: [] });
      await pull().catch(() => undefined);
      return snapshot();
    },
    reload: async () => {
      await pull().catch(() => undefined);
      return snapshot();
    },
    onSaveState: (cb) => {
      saveListeners.add(cb);
      return () => saveListeners.delete(cb);
    },
    print: async () => {
      window.print();
      return { ok: true };
    },
    savePdf: async (name) => {
      const stage = document.querySelector<HTMLElement>('.bill-stage .bill');
      if (!stage) return { ok: false, error: 'Open a bill first.' };
      try {
        await downloadBillPdf(stage, name);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: `Could not make the PDF: ${errorText(e)}` };
      }
    },
    openDataFolder: async () => undefined,
    backupNow: async () => ({ ok: false, error: 'Backups are made on the hotel PC.' }),
    sampleReady: () => undefined,
    cloudStatus: async () => OFF,
    cloudConnect: async () => ({ ok: false, error: 'Not available on the website.' }),
    cloudDisconnect: async () => OFF,
    cloudSyncNow: async () => OFF,
    onCloudStatus: () => () => undefined,
  };

  await pull().catch(() => undefined);
  const refresh = (): void => {
    if (document.visibilityState === 'visible') void pull().catch(() => undefined);
  };
  window.setInterval(refresh, POLL_MS);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('online', refresh);

  return {
    api,
    empty: () => state.data === null,
    startFresh: async () => {
      const op: Op = {
        type: 'snapshot',
        at: localStamp(new Date()),
        data: seedData(),
        opId: crypto.randomUUID(),
      };
      await send(op);
      await pull();
    },
  };
}
