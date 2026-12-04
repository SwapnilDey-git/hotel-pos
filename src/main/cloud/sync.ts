/**
 * Copies issued and cancelled bills to the owner's Supabase project, one way, in the background.
 *
 * - The workbook stays the master copy. Billing never waits on the internet: a failed upload only
 *   leaves the bill "pending" and it is retried later.
 * - What was uploaded is remembered per bill as a fingerprint in `cloud-synced.json`, so an upload is
 *   idempotent and a cancelled bill is sent again with its new status.
 * - The sign-in password is stored encrypted with the OS key store (Windows DPAPI via safeStorage).
 */
import path from 'node:path';
import {
  checkConnectInput,
  rowsToSync,
  type CloudBillRow,
  type CloudConnectInput,
  type CloudStatus,
} from '@shared/cloud';
import { localStamp } from '@shared/dates';
import type { AppData } from '@shared/types';
import { writeAtomic } from '../store/atomic';
import type { Fs } from '../store/fsx';

export const CONFIG_FILE = 'cloud.json';
export const STATE_FILE = 'cloud-synced.json';
const BATCH = 100;
/**
 * Supabase pauses free projects that see too little database activity in a week. When no bill
 * has gone up for this long, one tiny read keeps the project awake (see docs/online-copy.md).
 */
export const HEARTBEAT_MS = 12 * 3600_000;

export interface Secrets {
  available(): boolean;
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}
export type HttpFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<HttpResponse>;

interface ConfigFile {
  version: 1;
  url: string;
  publishableKey: string;
  email: string;
  passwordSealed: string;
}

interface StateFile {
  version: 1;
  url: string;
  synced: Record<string, string>;
  lastSyncedAt: string;
}

/** A failure worth retrying later (no internet, server busy) vs one that needs the owner. */
class SyncError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
    readonly status = 0,
  ) {
    super(message);
  }
}

interface Options {
  dir: string;
  fs: Fs;
  fetch: HttpFetch;
  secrets: Secrets;
  getData: () => AppData;
  onStatus: (s: CloudStatus) => void;
  now?: () => Date;
  timeoutMs?: number;
  debounceMs?: number;
}

const OFF: CloudStatus = {
  state: 'off',
  url: '',
  email: '',
  pending: 0,
  lastSyncedAt: '',
  message: '',
};

export class CloudSync {
  private config: ConfigFile | null = null;
  private sync: StateFile = { version: 1, url: '', synced: {}, lastSyncedAt: '' };
  private token: { value: string; expiresAt: number } | null = null;
  /** When Supabase last answered us (ms), for the heartbeat. */
  private lastContact = 0;
  private current: CloudStatus = OFF;
  private running: Promise<CloudStatus> | null = null;
  private again = false;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly o: Options) {}

  private get now(): Date {
    return this.o.now ? this.o.now() : new Date();
  }

  status(): CloudStatus {
    return this.current;
  }

  private set(patch: Partial<CloudStatus>): CloudStatus {
    this.current = { ...this.current, ...patch };
    this.o.onStatus(this.current);
    return this.current;
  }

  private pendingCount(): number {
    return rowsToSync(this.o.getData(), this.sync.synced).length;
  }

  async open(): Promise<CloudStatus> {
    this.config = await this.readJson<ConfigFile>(CONFIG_FILE);
    const state = await this.readJson<StateFile>(STATE_FILE);
    if (state && this.config && state.url === this.config.url) this.sync = state;
    if (!this.config) return this.set(OFF);
    return this.set({
      state: 'waiting',
      url: this.config.url,
      email: this.config.email,
      pending: this.pendingCount(),
      lastSyncedAt: this.sync.lastSyncedAt,
      message: '',
    });
  }

  /** Check the details really work (sign in, table there, account may write) before saving them. */
  async connect(input: CloudConnectInput): Promise<{ ok: true } | { ok: false; error: string }> {
    const { value, error } = checkConnectInput(input);
    if (error) return { ok: false, error };
    if (!this.o.secrets.available())
      return { ok: false, error: 'This computer cannot store the password safely.' };
    try {
      const token = await this.signIn(value.url, value.publishableKey, value.email, value.password);
      const role = await this.request(value.url, value.publishableKey, token.value, {
        method: 'GET',
        path: '/rest/v1/app_users?select=role',
      });
      const roles = JSON.parse(role) as { role?: string }[];
      if (!roles.some((r) => r.role === 'sync'))
        return {
          ok: false,
          error:
            'This account is not allowed to upload bills. Use the front-desk (sync) account from the setup guide.',
        };
      await this.request(value.url, value.publishableKey, token.value, {
        method: 'GET',
        path: '/rest/v1/bills?select=bill_no&limit=1',
      });
      this.token = token;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    const config: ConfigFile = {
      version: 1,
      url: value.url,
      publishableKey: value.publishableKey,
      email: value.email,
      passwordSealed: this.o.secrets.encrypt(value.password),
    };
    await this.writeJson(CONFIG_FILE, config);
    if (this.sync.url !== config.url)
      this.sync = { version: 1, url: config.url, synced: {}, lastSyncedAt: '' };
    this.config = config;
    this.set({
      state: 'waiting',
      url: config.url,
      email: config.email,
      pending: this.pendingCount(),
      lastSyncedAt: this.sync.lastSyncedAt,
      message: '',
    });
    void this.syncNow();
    return { ok: true };
  }

  /** Stop copying. Bills already online stay there; nothing is deleted. */
  async disconnect(): Promise<CloudStatus> {
    this.config = null;
    this.token = null;
    for (const f of [CONFIG_FILE, STATE_FILE]) {
      const p = path.join(this.o.dir, f);
      if (await this.o.fs.exists(p)) await this.o.fs.unlink(p);
    }
    this.sync = { version: 1, url: '', synced: {}, lastSyncedAt: '' };
    return this.set(OFF);
  }

  /** Data changed: copy soon, but let a burst of changes settle first. */
  kick(): void {
    if (!this.config) return;
    this.set({ pending: this.pendingCount() });
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.syncNow(), this.o.debounceMs ?? 2000);
  }

  start(everyMs = 120_000): void {
    this.stop();
    this.interval = setInterval(() => void this.syncNow(), everyMs);
    void this.syncNow();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    if (this.debounce) clearTimeout(this.debounce);
    this.interval = null;
    this.debounce = null;
  }

  /** Upload whatever is pending. Only one run at a time; a call during a run queues one more. */
  syncNow(): Promise<CloudStatus> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.run().finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        void this.syncNow();
      }
    });
    return this.running;
  }

  private async run(): Promise<CloudStatus> {
    const config = this.config;
    if (!config) return this.set(OFF);
    const pending = rowsToSync(this.o.getData(), this.sync.synced);
    const quiet = this.now.getTime() - this.lastContact >= HEARTBEAT_MS;
    if (pending.length === 0 && !quiet)
      return this.set({ state: 'synced', pending: 0, message: '' });
    if (pending.length > 0) this.set({ state: 'syncing', pending: pending.length, message: '' });
    try {
      if (pending.length === 0) {
        await this.withSession(config, (token) =>
          this.request(config.url, config.publishableKey, token, {
            method: 'GET',
            path: '/rest/v1/bills?select=bill_no&limit=1',
          }),
        );
        this.lastContact = this.now.getTime();
        return this.set({ state: 'synced', pending: 0, message: '' });
      }
      for (let i = 0; i < pending.length; i += BATCH) {
        const batch = pending.slice(i, i + BATCH);
        await this.upsert(
          config,
          batch.map((p) => p.row),
        );
        for (const p of batch) this.sync.synced[p.row.bill_no] = p.fp;
        this.sync.lastSyncedAt = localStamp(this.now);
        await this.writeJson(STATE_FILE, this.sync);
      }
      this.lastContact = this.now.getTime();
      return this.set({
        state: 'synced',
        pending: this.pendingCount(),
        lastSyncedAt: this.sync.lastSyncedAt,
        message: '',
      });
    } catch (e) {
      const err = e instanceof SyncError ? e : new SyncError(String(e), true);
      return this.set({
        state: err.retry ? 'waiting' : 'error',
        pending: this.pendingCount(),
        lastSyncedAt: this.sync.lastSyncedAt,
        message: err.message,
      });
    }
  }

  private async upsert(config: ConfigFile, rows: CloudBillRow[]): Promise<void> {
    await this.withSession(config, (token) =>
      this.request(config.url, config.publishableKey, token, {
        method: 'POST',
        path: '/rest/v1/bills?on_conflict=bill_no',
        body: JSON.stringify(rows),
        prefer: 'resolution=merge-duplicates,return=minimal',
      }),
    );
  }

  /** Run a request with a session; if the session expired or was revoked, sign in again once. */
  private async withSession<T>(
    config: ConfigFile,
    send: (token: string) => Promise<T>,
  ): Promise<T> {
    try {
      return await send(await this.accessToken(config));
    } catch (e) {
      if (e instanceof SyncError && e.status === 401) {
        this.token = null;
        return send(await this.accessToken(config));
      }
      throw e;
    }
  }

  private async accessToken(config: ConfigFile): Promise<string> {
    if (this.token && this.token.expiresAt > this.now.getTime() + 60_000) return this.token.value;
    let password: string;
    try {
      password = this.o.secrets.decrypt(config.passwordSealed);
    } catch {
      throw new SyncError(
        'The saved password could not be read. Connect again in Settings.',
        false,
      );
    }
    this.token = await this.signIn(config.url, config.publishableKey, config.email, password);
    return this.token.value;
  }

  private async signIn(
    url: string,
    key: string,
    email: string,
    password: string,
  ): Promise<{ value: string; expiresAt: number }> {
    let text: string;
    try {
      text = await this.request(url, key, '', {
        method: 'POST',
        path: '/auth/v1/token?grant_type=password',
        body: JSON.stringify({ email, password }),
      });
    } catch (e) {
      if (e instanceof SyncError && (e.status === 400 || e.status === 401))
        throw new SyncError('Wrong email or password for the online copy.', false, e.status);
      throw e;
    }
    const body = JSON.parse(text) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new SyncError('Supabase did not return a session.', false);
    return {
      value: body.access_token,
      expiresAt: this.now.getTime() + (body.expires_in ?? 3600) * 1000,
    };
  }

  private async request(
    url: string,
    key: string,
    token: string,
    r: { method: string; path: string; body?: string; prefer?: string },
  ): Promise<string> {
    const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (r.prefer) headers.Prefer = r.prefer;
    let res: HttpResponse;
    try {
      res = await this.o.fetch(`${url}${r.path}`, {
        method: r.method,
        headers,
        ...(r.body === undefined ? {} : { body: r.body }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
      });
    } catch {
      throw new SyncError('No internet connection. Bills will be copied when it is back.', true);
    }
    const text = await res.text();
    if (res.ok) return text;
    if (res.status >= 500 || res.status === 429)
      throw new SyncError('Supabase is busy or paused. Will try again.', true, res.status);
    throw new SyncError(explain(res.status, text), false, res.status);
  }

  private async readJson<T>(name: string): Promise<T | null> {
    const p = path.join(this.o.dir, name);
    if (!(await this.o.fs.exists(p))) return null;
    try {
      return JSON.parse(await this.o.fs.readText(p)) as T;
    } catch {
      return null;
    }
  }

  private async writeJson(name: string, value: unknown): Promise<void> {
    await writeAtomic(
      this.o.fs,
      path.join(this.o.dir, name),
      Buffer.from(JSON.stringify(value, null, 2)),
    );
  }
}

/** Turn a Supabase error body into a sentence the owner can act on. */
export function explain(status: number, text: string): string {
  let body: { message?: string; msg?: string; error_description?: string; code?: string } = {};
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    /* not JSON */
  }
  const detail = body.message ?? body.msg ?? body.error_description ?? text.slice(0, 200);
  if (body.code === '42P01' || body.code === 'PGRST205' || status === 404)
    return 'The bills table is missing. Run the setup SQL from docs/online-copy.md.';
  if (body.code === '42501' || status === 403)
    return 'This account is not allowed to upload bills. Check the app_users table.';
  if (status === 401) return 'Supabase refused the key or session. Check the publishable key.';
  return `Supabase error ${status}: ${detail}`;
}
