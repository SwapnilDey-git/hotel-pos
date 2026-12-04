import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkConnectInput,
  cleanSearch,
  cloudDaySummary,
  fingerprint,
  fromCloudRow,
  rowsToSync,
  toCloudRow,
  type CloudBillRow,
  type CloudStatus,
} from '@shared/cloud';
import type { AppData } from '@shared/types';
import {
  CloudSync,
  CONFIG_FILE,
  explain,
  STATE_FILE,
  type HttpFetch,
  type Secrets,
} from '../src/main/cloud/sync';
import { nodeFs } from '../src/main/store/fsx';
import { id, payment, pricedData, run, stay } from './fixtures';

const at = '2026-12-04 11:00';

/** Two stays checked out: KH-0001 (with an advance that has a private note) and KH-0002. */
function billedData(): AppData {
  const a = stay({ phone: '98320 12345', idProof: 'AADHAAR 1234 5678' });
  const b = stay({ roomNumber: '201', roomType: '4 bedded room', ratePaise: 300000 });
  return run(
    pricedData(),
    {
      type: 'stay.create',
      at,
      stay: a,
      advance: payment(a.id, 100000, { mode: 'upi', note: 'paid by brother, call 99999' }),
    },
    { type: 'stay.create', at, stay: b, advance: null },
    {
      type: 'checkout',
      at,
      stayId: a.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: null,
      payment: payment(a.id, 500000, { kind: 'settlement', mode: 'cash', date: '2026-12-04' }),
    },
    {
      type: 'checkout',
      at: '2026-12-04 12:30',
      stayId: b.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: null,
      payment: null,
    },
  );
}

describe('the online copy of a bill', () => {
  it('never carries the guest phone, ID number or payment notes', () => {
    const data = billedData();
    const bill = data.bills[0];
    if (!bill) throw new Error('no bill');
    const row = toCloudRow(data, bill);
    const text = JSON.stringify(row);
    expect(text).not.toContain('98320');
    expect(text).not.toContain('AADHAAR');
    expect(text).not.toContain('brother');
    expect(row.bill.phone).toBe('');
    expect(row.guest_name).toBe('Pema Sherpa');
    expect(row.issued_date).toBe('2026-12-04');
    expect(row.advances.map((p) => p.amountPaise)).toEqual([100000]);
    expect(row.hotel.hotelName).toBe(data.settings.hotelName);
  });

  it('round-trips into what the bill sheet needs', () => {
    const data = billedData();
    const bill = data.bills[0];
    if (!bill) throw new Error('no bill');
    const back = fromCloudRow(toCloudRow(data, bill));
    expect(back.bill.totalPaise).toBe(bill.totalPaise);
    expect(back.settings.address).toBe(data.settings.address);
    expect(back.earlier).toHaveLength(1);
  });

  it('is pending until uploaded, and again after the bill is cancelled', () => {
    const data = billedData();
    const pending = rowsToSync(data, {});
    expect(pending.map((p) => p.row.bill_no)).toEqual(['KH-0001', 'KH-0002']);
    const synced = Object.fromEntries(pending.map((p) => [p.row.bill_no, p.fp]));
    expect(rowsToSync(data, synced)).toEqual([]);

    const cancelled = run(data, { type: 'bill.cancel', at, billNo: 'KH-0002', reason: 'Typo' });
    const again = rowsToSync(cancelled, synced);
    expect(again.map((p) => p.row.bill_no)).toEqual(['KH-0002']);
    expect(again[0]?.row.status).toBe('cancelled');
  });

  it('fingerprints are stable and change with content', () => {
    const data = billedData();
    const bill = data.bills[0];
    if (!bill) throw new Error('no bill');
    const row = toCloudRow(data, bill);
    expect(fingerprint(row)).toBe(fingerprint(toCloudRow(data, bill)));
    expect(fingerprint({ ...row, status: 'cancelled' })).not.toBe(fingerprint(row));
  });

  it('checks what the owner types in Settings', () => {
    const ok = {
      url: ' https://abcd1234.supabase.co/ ',
      publishableKey: 'sb_publishable_0123456789abcdef',
      email: 'desk@example.com',
      password: 'pw',
    };
    expect(checkConnectInput(ok)).toEqual({
      value: { ...ok, url: 'https://abcd1234.supabase.co' },
      error: '',
    });
    expect(checkConnectInput({ ...ok, url: 'http://abcd.supabase.co' }).error).toMatch(/URL/);
    expect(checkConnectInput({ ...ok, url: 'http://127.0.0.1:54321' }).error).toBe('');
    expect(checkConnectInput({ ...ok, publishableKey: 'x' }).error).toMatch(/key/);
    expect(checkConnectInput({ ...ok, email: 'nope' }).error).toMatch(/email/);
    expect(checkConnectInput({ ...ok, password: '' }).error).toMatch(/password/);
  });
});

/** An in-memory stand-in for one Supabase project. */
function fakeSupabase() {
  const server = {
    rows: new Map<string, CloudBillRow>(),
    offline: false,
    busy: false,
    role: 'sync' as string | null,
    expireNext: false,
    posts: 0,
    reads: 0,
    logins: 0,
    noTable: false,
  };
  const reply = (status: number, body: unknown) => ({
    ok: status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const fetch: HttpFetch = async (url, init) => {
    if (server.offline) throw new TypeError('fetch failed');
    if (server.busy) return reply(503, 'Service Unavailable');
    const u = new URL(url);
    if (u.pathname === '/auth/v1/token') {
      const body = JSON.parse(init.body ?? '{}') as { password?: string };
      if (body.password !== 'right') return reply(400, { error_description: 'Invalid login' });
      server.logins++;
      return reply(200, { access_token: `tok-${server.logins}`, expires_in: 3600 });
    }
    if (init.headers.Authorization === undefined) return reply(401, { message: 'no auth' });
    if (server.expireNext) {
      server.expireNext = false;
      return reply(401, { message: 'JWT expired' });
    }
    if (u.pathname === '/rest/v1/app_users')
      return reply(200, server.role ? [{ role: server.role }] : []);
    if (u.pathname === '/rest/v1/bills') {
      if (server.noTable) return reply(404, { code: 'PGRST205', message: 'no table' });
      if (init.method === 'GET') {
        server.reads++;
        return reply(200, []);
      }
      expect(init.headers.Prefer).toContain('resolution=merge-duplicates');
      expect(u.searchParams.get('on_conflict')).toBe('bill_no');
      server.posts++;
      for (const r of JSON.parse(init.body ?? '[]') as CloudBillRow[])
        server.rows.set(r.bill_no, r);
      return reply(201, '');
    }
    return reply(404, 'not found');
  };
  return { server, fetch };
}

const secrets: Secrets = {
  available: () => true,
  encrypt: (s) => `sealed:${Buffer.from(s).toString('base64')}`,
  decrypt: (s) => Buffer.from(s.replace('sealed:', ''), 'base64').toString(),
};

const input = {
  url: 'https://abcd1234.supabase.co',
  publishableKey: 'sb_publishable_0123456789abcdef',
  email: 'desk@example.com',
  password: 'right',
};

describe('copying bills to Supabase', () => {
  let dir: string;
  let data: AppData;
  let statuses: CloudStatus[];
  let clock: Date;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'kinley-cloud-'));
    data = billedData();
    statuses = [];
    clock = new Date('2026-12-04T13:00:00');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const make = (fetch: HttpFetch, over: Partial<Secrets> = {}) =>
    new CloudSync({
      dir,
      fs: nodeFs,
      fetch,
      secrets: { ...secrets, ...over },
      getData: () => data,
      onStatus: (s) => statuses.push(s),
      now: () => clock,
      debounceMs: 5,
    });

  it('is off until connected', async () => {
    const { fetch } = fakeSupabase();
    const sync = make(fetch);
    expect((await sync.open()).state).toBe('off');
    expect((await sync.syncNow()).state).toBe('off');
    sync.kick();
  });

  it('connects, uploads every bill once, and stores the password sealed', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    expect(await sync.connect(input)).toEqual({ ok: true });
    const done = await sync.syncNow();
    expect(done.state).toBe('synced');
    expect(done.pending).toBe(0);
    expect(done.lastSyncedAt).toBe('2026-12-04 13:00');
    expect([...server.rows.keys()].sort()).toEqual(['KH-0001', 'KH-0002']);

    const config = await readFile(path.join(dir, CONFIG_FILE), 'utf8');
    expect(config).not.toContain('"right"');
    expect(config).toContain('sealed:');

    // Nothing new: nothing sent.
    const posts = server.posts;
    await sync.syncNow();
    expect(server.posts).toBe(posts);

    // A restart remembers what was sent.
    const again = make(fetch);
    expect((await again.open()).pending).toBe(0);
  });

  it('sends a cancelled bill again with its new status', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    await sync.connect(input);
    await sync.syncNow();
    data = run(data, { type: 'bill.cancel', at, billNo: 'KH-0001', reason: 'Wrong room' });
    sync.kick();
    expect(sync.status().pending).toBe(1);
    await sync.syncNow();
    expect(server.rows.get('KH-0001')?.status).toBe('cancelled');
  });

  it('keeps bills pending while offline and copies them when the internet is back', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    await sync.connect(input);
    await sync.syncNow();
    data = run(data, { type: 'bill.cancel', at, billNo: 'KH-0002', reason: 'x' });
    server.offline = true;
    const waiting = await sync.syncNow();
    expect(waiting.state).toBe('waiting');
    expect(waiting.pending).toBe(1);
    expect(waiting.message).toMatch(/No internet/);

    server.offline = false;
    server.busy = true;
    expect((await sync.syncNow()).state).toBe('waiting');
    server.busy = false;
    expect((await sync.syncNow()).state).toBe('synced');
  });

  it('checks in twice a day when there is nothing to send, so Supabase does not pause', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    await sync.connect(input);
    await sync.syncNow();
    const reads = server.reads;
    await sync.syncNow();
    expect(server.reads).toBe(reads);

    clock = new Date('2026-12-05T02:00:00');
    expect((await sync.syncNow()).state).toBe('synced');
    expect(server.reads).toBe(reads + 1);
    await sync.syncNow();
    expect(server.reads).toBe(reads + 1);

    clock = new Date('2026-12-05T15:00:00');
    server.offline = true;
    expect((await sync.syncNow()).state).toBe('waiting');
    server.offline = false;
    server.expireNext = true;
    expect((await sync.syncNow()).state).toBe('synced');
    expect(server.reads).toBe(reads + 2);
  });

  it('signs in again when the session expires', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    await sync.connect(input);
    await sync.syncNow();
    data = run(data, { type: 'bill.cancel', at, billNo: 'KH-0001', reason: 'x' });
    server.expireNext = true;
    expect((await sync.syncNow()).state).toBe('synced');
    expect(server.logins).toBe(2);
    expect(server.rows.get('KH-0001')?.status).toBe('cancelled');
  });

  it('refuses wrong passwords, view-only accounts and a missing table without saving', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    expect(await sync.connect({ ...input, password: 'wrong' })).toEqual({
      ok: false,
      error: 'Wrong email or password for the online copy.',
    });
    server.role = 'viewer';
    const viewer = await sync.connect(input);
    expect(viewer.ok).toBe(false);
    server.role = 'sync';
    server.noTable = true;
    const noTable = await sync.connect(input);
    expect(!noTable.ok && noTable.error).toMatch(/table is missing/);
    expect((await sync.connect({ ...input, url: 'nope' })).ok).toBe(false);
    server.offline = true;
    expect((await sync.connect(input)).ok).toBe(false);
    expect(sync.status().state).toBe('off');

    const noKeyStore = make(fetch, { available: () => false });
    expect((await noKeyStore.connect(input)).ok).toBe(false);
  });

  it('asks for attention when the saved password cannot be read', async () => {
    const { fetch } = fakeSupabase();
    await make(fetch).connect(input);
    const broken = make(fetch, {
      decrypt: () => {
        throw new Error('DPAPI');
      },
    });
    await broken.open();
    const s = await broken.syncNow();
    expect(s.state).toBe('error');
    expect(s.message).toMatch(/Connect again/);
  });

  it('starts over when pointed at a different project, and forgets everything when turned off', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    await sync.connect(input);
    await sync.syncNow();
    await sync.connect({ ...input, url: 'https://other1234.supabase.co' });
    expect(sync.status().pending).toBe(2);
    await sync.syncNow();
    expect(server.posts).toBeGreaterThanOrEqual(2);

    expect((await sync.disconnect()).state).toBe('off');
    const fresh = make(fetch);
    expect((await fresh.open()).state).toBe('off');
  });

  it('ignores a damaged state file', async () => {
    const { fetch } = fakeSupabase();
    await make(fetch).connect(input);
    await writeFile(path.join(dir, STATE_FILE), '{not json');
    const sync = make(fetch);
    expect((await sync.open()).pending).toBe(2);
  });

  it('runs once at a time and on a timer', async () => {
    const { server, fetch } = fakeSupabase();
    const sync = make(fetch);
    await sync.open();
    await sync.connect(input);
    const [a, b] = [sync.syncNow(), sync.syncNow()];
    expect(a).toBe(b);
    await a;
    sync.start(60_000);
    sync.kick();
    await new Promise((r) => setTimeout(r, 30));
    sync.stop();
    expect(server.rows.size).toBe(2);
    expect(statuses.some((s) => s.state === 'syncing')).toBe(true);
  });
});

describe('the web viewer helpers', () => {
  it('makes search text safe for a PostgREST filter', () => {
    expect(cleanSearch('  KH-0001 ')).toBe('KH-0001');
    expect(cleanSearch('a,b.c(d)*%:"e\\')).toBe('a b c d e');
    expect(cleanSearch('x'.repeat(60))).toHaveLength(40);
  });

  it('sums a day of bills, leaving cancelled ones out', () => {
    const data = run(billedData(), { type: 'bill.cancel', at, billNo: 'KH-0002', reason: 'x' });
    const rows = data.bills.map((b) => ({ ...toCloudRow(data, b), synced_at: '' }));
    const first = rows[0];
    if (!first) throw new Error('no rows');
    const walkIn = {
      ...first,
      bill_no: 'KH-0003',
      payment_mode: '' as const,
      paid_now_paise: 5000,
    };
    const s = cloudDaySummary([...rows, walkIn]);
    expect(s.issued).toBe(2);
    expect(s.cancelled).toBe(1);
    expect(s.billedPaise).toBe((rows[0]?.total_paise ?? 0) * 2);
    expect(s.paidByMode).toEqual({ cash: 505000 });
    expect(s.paidPaise).toBe(505000);
  });
});

describe('explaining Supabase errors', () => {
  it('turns codes into plain sentences', () => {
    expect(explain(404, '')).toMatch(/table is missing/);
    expect(explain(403, '{"code":"42501"}')).toMatch(/not allowed/);
    expect(explain(401, '{}')).toMatch(/publishable key/);
    expect(explain(400, '{"message":"bad column"}')).toBe('Supabase error 400: bad column');
    expect(explain(418, 'teapot')).toBe('Supabase error 418: teapot');
  });
});
