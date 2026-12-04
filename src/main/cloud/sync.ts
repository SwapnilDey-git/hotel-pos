/**
 * Shares the hotel PC's data with the website through the owner's Supabase project, both ways.
 * How the two sides stay in step is explained in src/shared/oplog.ts.
 *
 * - Billing never waits on the internet. Each change is applied and saved to Excel at once, and
 *   also queued in an outbox (`cloud-share.json`). The outbox is sent when the internet is there.
 * - Every half minute (and soon after each change) the PC sends its outbox and reads new ops from
 *   the log. When ops from the website arrive, or one of ours was refused, the data is rebuilt
 *   from the log plus whatever is still in the outbox, and written to Excel.
 * - The sign-in password is stored encrypted with the OS key store (Windows DPAPI via safeStorage).
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { checkConnectInput, type CloudConnectInput, type CloudStatus } from '@shared/cloud';
import { localDate, localStamp } from '@shared/dates';
import { fold, keepPrivate, shareable, shareableData, type LogRow } from '@shared/oplog';
import { replay, type Op } from '@shared/ops';
import type { AppData } from '@shared/types';
import { writeAtomic } from '../store/atomic';
import type { Fs } from '../store/fsx';
import { describeOp, type ShareHook } from '../store/repository';

export const CONFIG_FILE = 'cloud.json';
export const STATE_FILE = 'cloud-share.json';
/** File from the earlier one-way bill copy; removed when sharing is set up. */
const OLD_FILES = ['cloud-synced.json'];
const PAGE = 500;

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

/** What sync needs from the Store. */
export interface StoreLink {
  /** Run `fn` while no change is half-done, with the current data. */
  exclusive<T>(fn: (data: AppData) => Promise<T>): Promise<T>;
  adopt(rebuild: (current: AppData) => AppData): Promise<unknown>;
  report(notes: string[]): void;
  /** Save a copy of the workbook into the backups folder under this name. */
  backupTo(name: string): Promise<void>;
}

interface ConfigFile {
  version: 1;
  url: string;
  publishableKey: string;
  email: string;
  passwordSealed: string;
}

interface StateFile {
  version: 2;
  url: string;
  /** Last log number applied to `shared`. */
  cursor: number;
  /** The data as the shared log says, without this PC's unsent changes. */
  shared: AppData | null;
  /** Changes made here, not yet seen back in the log, in the order they were made. */
  outbox: Op[];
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
  store: StoreLink;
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

const emptyState = (url: string): StateFile => ({
  version: 2,
  url,
  cursor: 0,
  shared: null,
  outbox: [],
  lastSyncedAt: '',
});

export class CloudSync implements ShareHook {
  private config: ConfigFile | null = null;
  private state: StateFile = emptyState('');
  private token: { value: string; expiresAt: number } | null = null;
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
    this.current = { ...this.current, ...patch, pending: this.state.outbox.length };
    this.o.onStatus(this.current);
    return this.current;
  }

  // ShareHook: the Store calls these for every change made on this PC.
  active(): boolean {
    return this.config !== null && this.state.shared !== null;
  }

  async record(op: Op): Promise<void> {
    this.state.outbox.push(shareable({ ...op, opId: op.opId ?? randomUUID() }));
    await this.saveState();
    this.set({});
    this.kick();
  }

  async open(): Promise<CloudStatus> {
    this.config = await this.readJson<ConfigFile>(CONFIG_FILE);
    const state = await this.readJson<StateFile>(STATE_FILE);
    if (!this.config) return this.set(OFF);
    if (state?.version === 2 && state.url === this.config.url && state.shared) {
      this.state = state;
      return this.set({
        state: 'waiting',
        url: this.config.url,
        email: this.config.email,
        lastSyncedAt: this.state.lastSyncedAt,
        message: '',
      });
    }
    // Settings from the earlier one-way copy of bills: sharing must be set up again.
    this.config = null;
    return this.set({
      ...OFF,
      message: 'Connect again to share with the website (the app was updated).',
    });
  }

  /**
   * Check the details work, then start sharing. If the website has no data yet, this PC's data
   * becomes the starting point. If it has (the website was started first, or this is a new PC),
   * this PC takes the shared data, after saving a copy of its own file in backups.
   */
  async connect(input: CloudConnectInput): Promise<{ ok: true } | { ok: false; error: string }> {
    const { value, error } = checkConnectInput(input);
    if (error) return { ok: false, error };
    if (!this.o.secrets.available())
      return { ok: false, error: 'This computer cannot store the password safely.' };
    const config: ConfigFile = {
      version: 1,
      url: value.url,
      publishableKey: value.publishableKey,
      email: value.email,
      passwordSealed: '',
    };
    try {
      this.token = await this.signIn(value.url, value.publishableKey, value.email, value.password);
      const roles = JSON.parse(await this.get(config, '/rest/v1/app_users?select=role')) as {
        role?: string;
      }[];
      if (!roles.some((r) => r.role === 'sync' || r.role === 'staff'))
        return {
          ok: false,
          error:
            'This account may not make changes. Use the front-desk (sync) account from the setup guide.',
        };
      const first = JSON.parse(
        await this.get(config, '/rest/v1/ops?select=id&order=id&limit=1'),
      ) as { id: number }[];
      config.passwordSealed = this.o.secrets.encrypt(value.password);
      if (first.length === 0) await this.startShared(config);
      else await this.joinShared(config);
    } catch (e) {
      this.config = null;
      this.state = emptyState('');
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    for (const f of OLD_FILES) {
      const p = path.join(this.o.dir, f);
      if (await this.o.fs.exists(p)) await this.o.fs.unlink(p);
    }
    this.set({
      state: 'synced',
      url: config.url,
      email: config.email,
      lastSyncedAt: this.state.lastSyncedAt,
      message: '',
    });
    return { ok: true };
  }

  /** No shared data yet: this PC's data is the starting point. */
  private async startShared(config: ConfigFile): Promise<void> {
    await this.o.store.exclusive(async (data) => {
      const snapshot: Op = {
        type: 'snapshot',
        at: localStamp(this.now),
        data: shareableData(data),
        opId: randomUUID(),
      };
      const id = await this.append(config, snapshot);
      this.state = {
        version: 2,
        url: config.url,
        cursor: id,
        shared: snapshot.data,
        outbox: [],
        lastSyncedAt: localStamp(this.now),
      };
      // From here on every change made on this PC is recorded for sending.
      this.config = config;
      await this.saveState();
      await this.writeJson(CONFIG_FILE, config);
    });
  }

  /** Shared data exists: take it, keeping a copy of this PC's own file. */
  private async joinShared(config: ConfigFile): Promise<void> {
    const rows = await this.pullAll(config, 0);
    const { data, cursor } = fold(null, 0, rows);
    if (!data) throw new SyncError('The shared data online has no starting point.', false);
    await this.o.store.backupTo(`kinley-data-before-sharing-${localDate(this.now)}.xlsx`);
    await this.o.store.exclusive(async () => {
      this.state = {
        version: 2,
        url: config.url,
        cursor,
        shared: data,
        outbox: [],
        lastSyncedAt: localStamp(this.now),
      };
      this.config = config;
      await this.saveState();
      await this.writeJson(CONFIG_FILE, config);
    });
    await this.rebuild();
  }

  /** Stop sharing. This PC keeps its data; changes not yet sent stay only here. */
  async disconnect(): Promise<CloudStatus> {
    this.config = null;
    this.token = null;
    for (const f of [CONFIG_FILE, STATE_FILE, ...OLD_FILES]) {
      const p = path.join(this.o.dir, f);
      if (await this.o.fs.exists(p)) await this.o.fs.unlink(p);
    }
    this.state = emptyState('');
    return this.set(OFF);
  }

  /** Data changed: send soon, but let a burst of changes settle first. */
  kick(): void {
    if (!this.config) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.syncNow(), this.o.debounceMs ?? 1500);
  }

  start(everyMs = 30_000): void {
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

  /** Send and receive. Only one run at a time; a call during a run queues one more. */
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
    if (!config || !this.state.shared) return this.set(OFF);
    if (this.state.outbox.length > 0) this.set({ state: 'syncing', message: '' });
    try {
      for (const op of this.state.outbox.slice()) await this.append(config, op);
      const rows = await this.pullAll(config, this.state.cursor);
      if (this.config !== config) return this.current;
      const mine = new Map(this.state.outbox.map((op) => [op.opId ?? '', op]));
      const { data, cursor, rejected } = fold(this.state.shared, this.state.cursor, rows);
      const notes: string[] = [];
      let fromWebsite = 0;
      for (const row of rows) {
        const own = mine.get(row.op_id);
        if (!own) fromWebsite++;
        const reason = rejected.get(row.op_id);
        if (own && reason) notes.push(`${describeOp(own)} was not kept: ${reason}`);
      }
      const seen = new Set(rows.map((r) => r.op_id));
      this.state.outbox = this.state.outbox.filter((op) => !seen.has(op.opId ?? ''));
      this.state.shared = data;
      this.state.cursor = cursor;
      this.state.lastSyncedAt = localStamp(this.now);
      await this.saveState();
      this.o.store.report(notes);
      if (fromWebsite > 0 || notes.length > 0) await this.rebuild();
      return this.set({ state: 'synced', lastSyncedAt: this.state.lastSyncedAt, message: '' });
    } catch (e) {
      const err = e instanceof SyncError ? e : new SyncError(String(e), true);
      return this.set({
        state: err.retry ? 'waiting' : 'error',
        lastSyncedAt: this.state.lastSyncedAt,
        message: err.message,
      });
    }
  }

  /**
   * Make this PC's data = the shared data + its own unsent changes (+ its private ID numbers).
   * An unsent change that no longer fits is dropped from the outbox and reported.
   */
  private async rebuild(): Promise<void> {
    const notes: string[] = [];
    await this.o.store.adopt((current) => {
      const shared = this.state.shared;
      if (!shared) return current;
      const { data, rejected } = replay(shared, this.state.outbox);
      if (rejected.length > 0) {
        const dropped = new Set(rejected.map((r) => r.op));
        this.state.outbox = this.state.outbox.filter((op) => !dropped.has(op));
        for (const r of rejected) notes.push(`${describeOp(r.op)} was not kept: ${r.reason}`);
      }
      return keepPrivate(data, current);
    });
    if (notes.length > 0) {
      this.o.store.report(notes);
      await this.saveState();
    }
  }

  private async append(config: ConfigFile, op: Op): Promise<number> {
    const text = await this.withSession(config, (token) =>
      this.request(config.url, config.publishableKey, token, {
        method: 'POST',
        path: '/rest/v1/rpc/append_op',
        body: JSON.stringify({ p_op_id: op.opId, p_device: 'pc', p_op: op }),
      }),
    );
    return Number(JSON.parse(text));
  }

  private async pullAll(config: ConfigFile, after: number): Promise<LogRow[]> {
    const rows: LogRow[] = [];
    for (;;) {
      const page = JSON.parse(
        await this.get(
          config,
          `/rest/v1/ops?select=id,op_id,op&id=gt.${after}&order=id&limit=${PAGE}`,
        ),
      ) as LogRow[];
      rows.push(...page);
      const last = page[page.length - 1];
      if (page.length < PAGE || !last) return rows;
      after = last.id;
    }
  }

  private get(config: ConfigFile, p: string): Promise<string> {
    return this.withSession(config, (token) =>
      this.request(config.url, config.publishableKey, token, { method: 'GET', path: p }),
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
      if (e instanceof SyncError && e.status === 401 && config.passwordSealed) {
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
        throw new SyncError('Wrong email or password for the website.', false, e.status);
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
    r: { method: string; path: string; body?: string },
  ): Promise<string> {
    const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    let res: HttpResponse;
    try {
      res = await this.o.fetch(`${url}${r.path}`, {
        method: r.method,
        headers,
        ...(r.body === undefined ? {} : { body: r.body }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
      });
    } catch {
      throw new SyncError(
        'No internet connection. Changes are kept and sent when it is back.',
        true,
      );
    }
    const text = await res.text();
    if (res.ok) return text;
    if (res.status >= 500 || res.status === 429)
      throw new SyncError('Supabase is busy or paused. Will try again.', true, res.status);
    throw new SyncError(explain(res.status, text), false, res.status);
  }

  private saveState(): Promise<void> {
    return this.writeJson(STATE_FILE, this.state);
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
    await writeAtomic(this.o.fs, path.join(this.o.dir, name), Buffer.from(JSON.stringify(value)));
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
  if (['42P01', 'PGRST205', 'PGRST202'].includes(body.code ?? '') || status === 404)
    return 'The shared tables are missing. Run the setup SQL from docs/online-copy.md.';
  if (body.code === '42501' || status === 403)
    return 'This account may not make changes. Check the app_users table.';
  if (status === 401) return 'Supabase refused the key or session. Check the publishable key.';
  return `Supabase error ${status}: ${detail}`;
}
