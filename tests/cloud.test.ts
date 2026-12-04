import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkConnectInput, type CloudStatus } from '@shared/cloud';
import {
  excelEditsToOps,
  fold,
  keepPrivate,
  shareable,
  withBillNo,
  type LogRow,
} from '@shared/oplog';
import { applyOp, nextBillNo, webBillPrefix, type Op } from '@shared/ops';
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
import { Store, WORKBOOK_NAME } from '../src/main/store/repository';
import { bufferToData, workbookToBuffer } from '../src/main/store/workbook';
import { id, line, payment, pricedData, run, stay } from './fixtures';

const at = '2026-12-04 11:00';

/** The item at index i, which the test knows is there. */
function pick<T>(items: T[], i: number): T {
  const item = items[i];
  if (item === undefined) throw new Error(`no item ${i}`);
  return item;
}

const checkoutOp = (stayId: string, billNo?: string): Op => ({
  type: 'checkout',
  at,
  stayId,
  billId: id('B'),
  checkOut: '2026-12-04',
  nightsOverride: null,
  discount: null,
  payment: null,
  ...(billNo ? { billNo } : {}),
});

describe('sharing rules', () => {
  it('never shares ID-proof numbers, and the PC keeps its own', () => {
    const s = stay({ idProof: 'AADHAAR 1234' });
    const create: Op = { type: 'stay.create', at, stay: s, advance: null };
    expect(JSON.stringify(shareable(create))).not.toContain('AADHAAR');
    const update: Op = { type: 'stay.update', at, id: s.id, patch: { idProof: 'X', guests: 3 } };
    expect(shareable(update)).toEqual({ ...update, patch: { guests: 3 } });
    const local = run(pricedData(), create);
    const snap: Op = { type: 'snapshot', at, data: local };
    expect(JSON.stringify(shareable(snap))).not.toContain('AADHAAR');
    const shared = run(pricedData(), shareable(create));
    expect(keepPrivate(shared, local).stays[0]?.idProof).toBe('AADHAAR 1234');
    expect(keepPrivate(shared, pricedData())).toBe(shared);
    const plain = checkoutOp('x');
    expect(shareable(plain)).toBe(plain);
  });

  it('fixes the bill number inside the op so replaying gives the same number', () => {
    const s = stay();
    const before = run(pricedData(), { type: 'stay.create', at, stay: s, advance: null });
    const op = checkoutOp(s.id);
    const after = applyOp(before, op);
    const fixed = withBillNo(op, before, after);
    expect(fixed).toMatchObject({ billNo: 'KH-0001' });
    expect(withBillNo(fixed, before, after)).toBe(fixed);
    const cancel: Op = { type: 'bill.cancel', at, billNo: 'KH-0001', reason: 'x' };
    expect(withBillNo(cancel, before, after)).toBe(cancel);
  });

  it('gives the website its own bill series and keeps the PC series unbroken', () => {
    const a = stay();
    const b = stay({ roomNumber: '201', roomType: '4 bedded room', ratePaise: 300000 });
    let d = run(
      pricedData(),
      { type: 'stay.create', at, stay: a, advance: null },
      { type: 'stay.create', at, stay: b, advance: null },
    );
    const web = webBillPrefix(d.settings);
    expect(web).toBe('KHW');
    expect(nextBillNo(d, web)).toBe('KHW-0001');
    d = run(d, checkoutOp(a.id, 'KHW-0001'), checkoutOp(b.id));
    expect(d.bills.map((x) => [x.number, x.seq])).toEqual([
      ['KHW-0001', 1],
      ['KH-0001', 2],
    ]);
    expect(nextBillNo(d, 'KH')).toBe('KH-0002');
    const c = stay({ roomNumber: '301', roomType: 'Deluxe room', ratePaise: 350000 });
    const d2 = run(d, { type: 'stay.create', at, stay: c, advance: null });
    expect(() => applyOp(d2, checkoutOp(c.id, 'KHW-0001'))).toThrow(/already used/);
    expect(() => applyOp(d2, checkoutOp(c.id, 'oops'))).toThrow(/not valid/);
    const walk: Op = {
      type: 'walkin.issue',
      at,
      billId: id('B'),
      guestName: 'Walk-in',
      phone: '',
      lines: [line('', 'Tea', 1, 2000)],
      discount: null,
      payment: null,
      replacesBillNo: '',
      billNo: 'KHW-0002',
    };
    expect(applyOp(d2, walk).bills.at(-1)?.number).toBe('KHW-0002');
  });

  it('builds the same data from the log, skipping ops that no longer fit', () => {
    const s = stay();
    const t = stay({ guestName: 'Other' });
    const rows: LogRow[] = [
      { id: 1, op_id: 'early', op: { type: 'stay.create', at, stay: s, advance: null } },
      { id: 2, op_id: 'snap', op: { type: 'snapshot', at, data: pricedData() } },
      { id: 3, op_id: 'a', op: { type: 'stay.create', at, stay: s, advance: null } },
      { id: 4, op_id: 'b', op: { type: 'stay.create', at, stay: t, advance: null } },
    ];
    const all = fold(null, 0, rows);
    expect(all.cursor).toBe(4);
    expect(all.data?.stays.map((x) => x.guestName)).toEqual(['Pema Sherpa']);
    expect([...all.rejected.keys()]).toEqual(['early', 'b']);
    expect(all.rejected.get('b')).toMatch(/occupied/);
    const half = fold(null, 0, rows.slice(0, 2));
    const rest = fold(half.data, half.cursor, rows);
    expect(rest.data).toEqual(all.data);
    expect(() => applyOp(pricedData(), { type: 'snapshot', at, data: {} as AppData })).toThrow(
      /damaged/,
    );
  });

  it('turns Excel edits to prices, rooms and details into ops, and lists the rest', () => {
    const before = pricedData();
    const after: AppData = structuredClone(before);
    after.settings.phone = '+91 00000 00000';
    Object.assign(pick(after.rooms, 0), { ratePaise: 250000 });
    after.rooms.push({ number: '999', type: 'Deluxe room', ratePaise: 1, active: true });
    Object.assign(pick(after.menu, 0), { pricePaise: 4200, name: 'Fish thali (big)' });
    after.menu.push({ id: 'M999', name: 'Momo', pricePaise: 9000, active: true, sort: 99 });
    after.stays.push(stay());
    const { ops, ignored } = excelEditsToOps(before, after, at);
    expect(ops.map((o) => o.type)).toEqual([
      'settings.update',
      'room.update',
      'room.add',
      'menu.update',
      'menu.add',
    ]);
    expect(ops[3]).toMatchObject({ patch: { pricePaise: 4200, name: 'Fish thali (big)' } });
    expect(ignored).toEqual(['Guests']);
    const removed: AppData = {
      ...before,
      rooms: before.rooms.slice(1),
      menu: before.menu.slice(1),
    };
    expect(excelEditsToOps(before, removed, at).ignored).toEqual([
      'Rooms (deleted rows)',
      'Menu (deleted rows)',
    ]);
    const other: AppData = structuredClone(before);
    Object.assign(pick(other.rooms, 0), { type: 'Deluxe room', active: false });
    Object.assign(pick(other.menu, 1), { active: false, sort: 77 });
    expect(excelEditsToOps(before, other, at).ops).toHaveLength(2);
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

/** An in-memory stand-in for one Supabase project with the shared log. */
function fakeSupabase() {
  const server = {
    log: [] as { id: number; op_id: string; device: string; op: Op }[],
    offline: false,
    busy: false,
    role: 'sync' as string | null,
    expireNext: false,
    logins: 0,
    noTable: false,
  };
  const reply = (status: number, body: unknown) => ({
    ok: status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  /** What append_op does (see supabase/migrations/20261206000000_shared_ops.sql). */
  const append = (op_id: string, device: string, op: Op): number => {
    const found = server.log.find((r) => r.op_id === op_id);
    if (found) return found.id;
    if (op.type === 'snapshot' && server.log.length > 0) throw new Error('already started');
    if (/"idProof":"[^"]/.test(JSON.stringify(op))) throw new Error('ops_no_id_proof');
    const row = { id: server.log.length + 1, op_id, device, op: structuredClone(op) };
    server.log.push(row);
    return row.id;
  };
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
    if (server.noTable) return reply(404, { code: 'PGRST205', message: 'no table' });
    if (u.pathname === '/rest/v1/rpc/append_op') {
      const b = JSON.parse(init.body ?? '{}') as { p_op_id: string; p_device: string; p_op: Op };
      expect(b.p_device).toBe('pc');
      try {
        return reply(200, append(b.p_op_id, b.p_device, b.p_op));
      } catch (e) {
        return reply(400, { code: '23514', message: (e as Error).message });
      }
    }
    if (u.pathname === '/rest/v1/ops') {
      const after = Number((u.searchParams.get('id') ?? 'gt.0').replace('gt.', ''));
      const limit = Number(u.searchParams.get('limit') ?? 1000);
      const rows = server.log.filter((r) => r.id > after).slice(0, limit);
      return reply(
        200,
        rows.map((r) => ({ id: r.id, op_id: r.op_id, op: r.op })),
      );
    }
    return reply(404, 'not found');
  };
  /** Something done on the website. */
  const web = (op: Op): number => append(crypto.randomUUID(), 'web', op);
  return { server, fetch, web };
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

describe('sharing the PC data with the website', () => {
  let dir: string;
  let statuses: CloudStatus[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'kinley-share-'));
    statuses = [];
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** A PC with priced data, a store and a sync wired like main/index.ts. */
  async function pc(fetch: HttpFetch, over: Partial<Secrets> = {}, start = pricedData()) {
    await writeFile(path.join(dir, WORKBOOK_NAME), await workbookToBuffer(start));
    const store = new Store({ dir, fs: nodeFs, now: () => new Date(2026, 11, 4, 11, 0) });
    const sync = new CloudSync({
      dir,
      fs: nodeFs,
      fetch,
      secrets: { ...secrets, ...over },
      store: {
        exclusive: (fn) => store.exclusive(fn),
        adopt: (fn) => store.adopt(fn),
        report: (notes) => store.report(notes),
        backupTo: (name) => store.backupTo(name),
      },
      onStatus: (s) => statuses.push(s),
      now: () => new Date(2026, 11, 4, 11, 0),
      debounceMs: 60_000,
    });
    await store.open();
    await sync.open();
    store.share = sync;
    return { store, sync };
  }

  const fileData = async (): Promise<AppData> =>
    bufferToData(await readFile(path.join(dir, WORKBOOK_NAME)));

  it('is off until connected', async () => {
    const { fetch } = fakeSupabase();
    const { sync } = await pc(fetch);
    expect(sync.status().state).toBe('off');
    expect(sync.active()).toBe(false);
    expect((await sync.syncNow()).state).toBe('off');
    sync.kick();
  });

  it('starts the shared data from the PC, without ID numbers, and sends each change', async () => {
    const { server, fetch } = fakeSupabase();
    const { store, sync } = await pc(fetch);
    const s = stay({ idProof: 'PASSPORT Z123' });
    await store.dispatch({ type: 'stay.create', at, stay: s, advance: payment(s.id, 50000) });
    expect(await sync.connect(input)).toEqual({ ok: true });
    expect(server.log.map((r) => r.op.type)).toEqual(['snapshot']);
    expect(JSON.stringify(server.log)).not.toContain('PASSPORT');

    await store.dispatch(checkoutOp(s.id));
    expect(sync.status().pending).toBe(1);
    const st = await sync.syncNow();
    expect(st).toMatchObject({ state: 'synced', pending: 0 });
    expect(server.log[1]?.op).toMatchObject({ type: 'checkout', billNo: 'KH-0001' });
    expect(store.snapshot().data.stays[0]?.idProof).toBe('PASSPORT Z123');
    const config = await readFile(path.join(dir, CONFIG_FILE), 'utf8');
    expect(config).not.toContain('"right"');
    // Sending again changes nothing.
    await sync.syncNow();
    expect(server.log).toHaveLength(2);
  });

  it('brings changes made on the website into the PC and its Excel file', async () => {
    const { fetch, web } = fakeSupabase();
    const { store, sync } = await pc(fetch);
    await sync.connect(input);
    const s = stay({ guestName: 'Web Guest' });
    web({ type: 'stay.create', at, stay: s, advance: null });
    web(checkoutOp(s.id, 'KHW-0001'));
    await sync.syncNow();
    expect(store.snapshot().data.bills.map((b) => b.number)).toEqual(['KHW-0001']);
    expect((await fileData()).bills.map((b) => b.number)).toEqual(['KHW-0001']);
    // The PC's own series is not affected.
    const t = stay({ roomNumber: '201', roomType: '4 bedded room', ratePaise: 300000 });
    await store.dispatch({ type: 'stay.create', at, stay: t, advance: null });
    await store.dispatch(checkoutOp(t.id));
    expect(store.snapshot().data.bills.map((b) => b.number)).toEqual(['KHW-0001', 'KH-0001']);
  });

  it('keeps working offline and sends everything when the internet is back', async () => {
    const { server, fetch } = fakeSupabase();
    const { store, sync } = await pc(fetch);
    await sync.connect(input);
    server.offline = true;
    const s = stay();
    await store.dispatch({ type: 'stay.create', at, stay: s, advance: null });
    await store.dispatch(checkoutOp(s.id));
    const st = await sync.syncNow();
    expect(st).toMatchObject({ state: 'waiting', pending: 2 });
    expect(st.message).toMatch(/No internet/);
    server.offline = false;
    server.busy = true;
    expect((await sync.syncNow()).message).toMatch(/busy or paused/);
    server.busy = false;
    expect(await sync.syncNow()).toMatchObject({ state: 'synced', pending: 0 });
    expect(server.log.map((r) => r.op.type)).toEqual(['snapshot', 'stay.create', 'checkout']);

    // After a restart the PC carries on where it was.
    const again = await pc(fetch, {}, await fileData());
    expect(again.sync.status()).toMatchObject({ state: 'waiting' });
    expect(again.sync.active()).toBe(true);
  });

  it('when both sides used the same room, the one that reached the website first wins', async () => {
    const { server, fetch, web } = fakeSupabase();
    const { store, sync } = await pc(fetch);
    await sync.connect(input);
    server.offline = true;
    const mine = stay({ guestName: 'PC Guest' });
    await store.dispatch({ type: 'stay.create', at, stay: mine, advance: null });
    web({ type: 'stay.create', at, stay: stay({ guestName: 'Web Guest' }), advance: null });
    server.offline = false;
    await sync.syncNow();
    const snap = store.snapshot();
    expect(snap.data.stays.map((x) => x.guestName)).toEqual(['Web Guest']);
    expect(snap.save.dropped.join(' ')).toMatch(/Check-in of PC Guest was not kept: Room 101/);
    expect(sync.status().pending).toBe(0);
  });

  it('drops an unsent change that no longer fits after website changes arrive', async () => {
    const { server, fetch, web } = fakeSupabase();
    const { store, sync } = await pc(fetch);
    const s = stay();
    await store.dispatch({ type: 'stay.create', at, stay: s, advance: null });
    await sync.connect(input);
    // The website bills the stay; the PC, offline, adds food to it.
    web(checkoutOp(s.id, 'KHW-0001'));
    server.offline = true;
    await store.dispatch({ type: 'order.add', at, lines: [line(s.id, 'Tea', 2, 2000)] });
    // It cannot send, but rebuilding with the website's checkout drops the food.
    server.offline = false;
    server.busy = true;
    await sync.syncNow();
    server.busy = false;
    const st = await sync.syncNow();
    expect(st.pending).toBe(0);
    expect(store.snapshot().save.dropped.join(' ')).toMatch(/Food added .* was not kept/);
    expect(store.snapshot().data.orders).toHaveLength(0);
  });

  it('a PC joining existing shared data takes it, after saving a copy of its own file', async () => {
    const { server, fetch, web } = fakeSupabase();
    const startData = pricedData();
    startData.settings.hotelName = 'From the website';
    server.log.push({
      id: 1,
      op_id: 'snap',
      device: 'web',
      op: { type: 'snapshot', at, data: startData },
    });
    web({ type: 'stay.create', at, stay: stay({ guestName: 'Online' }), advance: null });
    const { store, sync } = await pc(fetch);
    expect(await sync.connect(input)).toEqual({ ok: true });
    expect(store.snapshot().data.settings.hotelName).toBe('From the website');
    expect((await fileData()).stays.map((x) => x.guestName)).toEqual(['Online']);
    const backups = await readdir(path.join(dir, 'backups'));
    expect(backups).toContain('kinley-data-before-sharing-2026-12-04.xlsx');
  });

  it('refuses a log with no starting data', async () => {
    const { fetch, web } = fakeSupabase();
    web({ type: 'stay.create', at, stay: stay(), advance: null });
    const { sync } = await pc(fetch);
    const r = await sync.connect(input);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/no starting point/) });
    expect(sync.active()).toBe(false);
  });

  it('takes price edits made in Excel and shares them', async () => {
    const { server, fetch } = fakeSupabase();
    const { store, sync } = await pc(fetch);
    await sync.connect(input);
    const edited = await fileData();
    Object.assign(pick(edited.menu, 0), { pricePaise: 12345 });
    edited.stays.push(stay({ guestName: 'Typed in Excel' }));
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(path.join(dir, WORKBOOK_NAME), await workbookToBuffer(edited));
    await store.reload();
    expect(store.snapshot().data.menu[0]?.pricePaise).toBe(12345);
    expect(store.snapshot().data.stays).toHaveLength(0);
    expect(store.snapshot().save.dropped.join(' ')).toMatch(/Edits made in Excel to Guests/);
    await sync.syncNow();
    expect(server.log.at(-1)?.op).toMatchObject({
      type: 'menu.update',
      patch: { pricePaise: 12345 },
    });
    // The same happens when the edit is found while saving a change.
    const again = await fileData();
    Object.assign(pick(again.menu, 1), { pricePaise: 777 });
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(path.join(dir, WORKBOOK_NAME), await workbookToBuffer(again));
    await store.dispatch({ type: 'stay.create', at, stay: stay(), advance: null });
    expect(store.snapshot().data.menu[1]?.pricePaise).toBe(777);
    expect(sync.status().pending).toBe(2);
  });

  it('signs in again when the session expires', async () => {
    const { server, fetch } = fakeSupabase();
    const { store, sync } = await pc(fetch);
    await sync.connect(input);
    server.expireNext = true;
    await store.dispatch({ type: 'stay.create', at, stay: stay(), advance: null });
    expect(await sync.syncNow()).toMatchObject({ state: 'synced', pending: 0 });
    expect(server.logins).toBe(2);
  });

  it('explains what is wrong when it cannot connect', async () => {
    const { server, fetch } = fakeSupabase();
    const { sync } = await pc(fetch);
    expect(await sync.connect({ ...input, url: 'nope' })).toMatchObject({ ok: false });
    expect(await sync.connect({ ...input, password: 'wrong' })).toEqual({
      ok: false,
      error: 'Wrong email or password for the website.',
    });
    server.role = 'viewer';
    expect((await sync.connect(input)) as { error: string }).toMatchObject({
      error: expect.stringMatching(/may not make changes/),
    });
    server.role = 'sync';
    server.noTable = true;
    expect(await sync.connect(input)).toMatchObject({ error: expect.stringMatching(/missing/) });
    server.noTable = false;
    server.offline = true;
    expect(await sync.connect(input)).toMatchObject({
      error: expect.stringMatching(/No internet/),
    });
    const noVault = await pc(fetch, { available: () => false });
    expect(await noVault.sync.connect(input)).toMatchObject({
      error: expect.stringMatching(/safely/),
    });
  });

  it('needs attention when the saved password cannot be read', async () => {
    const { fetch } = fakeSupabase();
    const first = await pc(fetch);
    await first.sync.connect(input);
    const broken = await pc(fetch, {
      decrypt: () => {
        throw new Error('DPAPI');
      },
    });
    await broken.store.dispatch({ type: 'stay.create', at, stay: stay(), advance: null });
    const st = await broken.sync.syncNow();
    expect(st).toMatchObject({ state: 'error', pending: 1 });
    expect(st.message).toMatch(/Connect again/);
  });

  it('stops sharing on Turn off, and asks to connect again after the old one-way copy', async () => {
    const { fetch } = fakeSupabase();
    const { sync } = await pc(fetch);
    await sync.connect(input);
    expect((await sync.disconnect()).state).toBe('off');
    expect(await readdir(dir)).not.toContain(STATE_FILE);
    await writeFile(path.join(dir, CONFIG_FILE), JSON.stringify({ version: 1, url: input.url }));
    await writeFile(path.join(dir, 'cloud-synced.json'), '{}');
    const old = await pc(fetch);
    expect(old.sync.status()).toMatchObject({
      state: 'off',
      message: expect.stringMatching(/Connect again/),
    });
    await old.sync.connect(input);
    expect(await readdir(dir)).not.toContain('cloud-synced.json');
  });

  it('runs one sync at a time and on a timer', async () => {
    const { fetch } = fakeSupabase();
    const { sync } = await pc(fetch);
    await sync.connect(input);
    const a = sync.syncNow();
    const b = sync.syncNow();
    expect(a).toBe(b);
    await a;
    sync.start(60_000);
    sync.kick();
    sync.stop();
  });

  it('explains Supabase errors', () => {
    expect(explain(404, '')).toMatch(/missing/);
    expect(explain(400, '{"code":"PGRST202"}')).toMatch(/missing/);
    expect(explain(403, '{}')).toMatch(/may not/);
    expect(explain(401, '{}')).toMatch(/key/);
    expect(explain(400, '{"message":"bad"}')).toBe('Supabase error 400: bad');
    expect(explain(400, 'plain')).toBe('Supabase error 400: plain');
  });
});
