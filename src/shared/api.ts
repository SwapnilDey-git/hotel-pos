import type { CloudConnectInput, CloudStatus } from './cloud';
import type { Op } from './ops';
import type { AppData } from './types';

export type SaveStatus = 'saved' | 'saving' | 'locked' | 'error';

export interface SaveState {
  status: SaveStatus;
  /** Changes held in memory + journal, not yet in the workbook. */
  pending: number;
  message: string;
  /** Changes that could not be re-applied after the workbook was edited outside the app. */
  dropped: string[];
  lastSavedAt: string;
}

export interface Snapshot {
  data: AppData;
  save: SaveState;
  dataDir: string;
  workbookPath: string;
  /** Set if the workbook could not be read at start; the app shows it and refuses to overwrite. */
  loadError: string;
}

export type DispatchResult = { ok: true; snapshot: Snapshot } | { ok: false; error: string };

export interface KinleyApi {
  /** 'web' is the website (Supabase); 'desktop' the Windows app. */
  platform: 'desktop' | 'web';
  /** The signed-in account on the website. */
  account?: { email: string; signOut(): Promise<void> };
  load(): Promise<Snapshot>;
  /** The data changed from elsewhere (the other side of the shared log). */
  onData(cb: (s: Snapshot) => void): () => void;
  dispatch(op: Op): Promise<DispatchResult>;
  retrySave(force: boolean): Promise<Snapshot>;
  reload(): Promise<Snapshot>;
  onSaveState(cb: (s: SaveState) => void): () => void;
  print(): Promise<{ ok: boolean; error?: string }>;
  savePdf(suggestedName: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  openDataFolder(): Promise<void>;
  backupNow(): Promise<{ ok: boolean; path?: string; error?: string }>;
  sampleReady(): void;
  /** Sharing with the website (Supabase). Off until the owner connects it in Settings. */
  cloudStatus(): Promise<CloudStatus>;
  cloudConnect(input: CloudConnectInput): Promise<{ ok: true } | { ok: false; error: string }>;
  cloudDisconnect(): Promise<CloudStatus>;
  cloudSyncNow(): Promise<CloudStatus>;
  onCloudStatus(cb: (s: CloudStatus) => void): () => void;
}
