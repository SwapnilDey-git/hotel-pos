import { mkdtemp, readdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyOp, type Op } from '@shared/ops';
import type { SaveState } from '@shared/api';
import { writeAtomic } from '../src/main/store/atomic';
import { backupName, dailyBackup, pruneBackups } from '../src/main/store/backup';
import { isLockError, nodeFs, type Fs } from '../src/main/store/fsx';
import { appendJournal, readJournal } from '../src/main/store/journal';
import { describeOp, LOCKED_MESSAGE, Store, WORKBOOK_NAME } from '../src/main/store/repository';
import { bufferToData, workbookToBuffer, WorkbookError } from '../src/main/store/workbook';
import { id, line, payment, pricedData, run, stay } from './fixtures';

const at = '2026-12-04 11:00';
let dir: string;

function sheet(wb: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
  const ws = wb.getWorksheet(name);
  if (!ws) throw new Error(`no sheet ${name}`);
  return ws;
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'kinley-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A file system where renames onto the workbook fail as they do on Windows while Excel has it open. */
function lockableFs(): Fs & { locked: boolean } {
  const fs = {
    ...nodeFs,
    locked: false,
    rename: async (from: string, to: string) => {
      if (fs.locked && to.endsWith(WORKBOOK_NAME)) {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      return nodeFs.rename(from, to);
    },
  };
  return fs;
}

function fullData() {
  const s = stay({ guestName: 'Dorje "DJ" Lama, Jr.', notes: 'Late arrival; needs extra blanket' });
  return run(
    pricedData(),
    {
      type: 'stay.create',
      at,
      stay: s,
      advance: payment(s.id, 150050, { mode: 'bank', note: 'Ref 77' }),
    },
    {
      type: 'order.add',
      at,
      lines: [line(s.id, 'Bread & butter', 2, 4550), line(s.id, 'Tea', 3, 2000)],
    },
    {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: { kind: 'percent', bp: 750 },
      payment: payment(s.id, 100, { kind: 'settlement', mode: 'upi' }),
    },
    { type: 'bill.cancel', at, billNo: 'KH-0001', reason: 'Wrong discount' },
    {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: 2,
      discount: { kind: 'amount', valuePaise: 1050 },
      payment: null,
    },
    { type: 'settings.update', at, patch: { taxEnabled: true, taxRateBp: 1250 } },
    { type: 'menu.update', at, id: 'M012', patch: { active: false } },
  );
}

describe('workbook round-trip', () => {
  it('writes and reads back exactly the same data', async () => {
    const data = fullData();
    const back = await bufferToData(await workbookToBuffer(data));
    expect(back.settings).toEqual(data.settings);
    expect(back.rooms).toEqual(data.rooms);
    expect(back.menu).toEqual(data.menu);
    expect(back.stays).toEqual(data.stays);
    expect(back.orders).toEqual(data.orders);
    expect(back.payments).toEqual(data.payments);
    expect(back.bills.map((b) => ({ ...b, id: '' }))).toEqual(
      data.bills.map((b) => ({ ...b, id: '' })),
    );
  });

  it('has the sheets and readable headers the owner expects', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await workbookToBuffer(fullData())) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Settings',
      'Rooms',
      'Menu',
      'Guests',
      'Orders',
      'Payments',
      'Bills',
    ]);
    expect(wb.getWorksheet('Menu')?.getRow(1).getCell(3).value).toBe('Price (₹)');
    expect(wb.getWorksheet('Menu')?.getRow(2).getCell(3).value).toBe(10); // ₹10, not 1000 paise
    expect(wb.getWorksheet('Settings')?.getRow(2).getCell(2).value).toBe('Kinley Homestay');
  });

  it('accepts edits made by the owner in Excel: new prices, re-ordered columns', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await workbookToBuffer(pricedData())) as unknown as ArrayBuffer);
    const menu = sheet(wb, 'Menu');
    menu.getRow(2).getCell(3).value = 125.5; // Fish thali → ₹125.50
    // Move "Item ID" from the first column to the last.
    menu.spliceColumns(1, 1);
    menu.getRow(1).getCell(5).value = 'Item ID';
    for (let r = 2; r <= 13; r++)
      menu.getRow(r).getCell(5).value = `M${String(r - 1).padStart(3, '0')}`;
    sheet(wb, 'Rooms').getRow(2).getCell(3).value = '2,500';
    const back = await bufferToData(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(back.menu.find((m) => m.id === 'M001')?.pricePaise).toBe(12550);
    expect(back.rooms[0]?.ratePaise).toBe(250000);
  });

  it('names the sheet, row and column when the owner typed something invalid', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await workbookToBuffer(pricedData())) as unknown as ArrayBuffer);
    sheet(wb, 'Menu').getRow(3).getCell(3).value = 'free';
    await expect(bufferToData(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toThrow(
      'Menu sheet, row 3, column "Price (₹)": "free" is not a number',
    );
  });

  it('rejects duplicates, missing key columns and non-workbooks', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await workbookToBuffer(pricedData())) as unknown as ArrayBuffer);
    sheet(wb, 'Rooms').getRow(3).getCell(1).value = '101';
    await expect(bufferToData(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toThrow(
      '"101" twice',
    );
    sheet(wb, 'Rooms').spliceColumns(1, 1);
    await expect(bufferToData(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toThrow(
      'missing the "Room No" column',
    );
    await expect(bufferToData(Buffer.from('not a zip'))).rejects.toBeInstanceOf(WorkbookError);
  });

  it('refuses to load when a sheet was deleted, instead of treating it as empty', async () => {
    for (const name of ['Bills', 'Settings']) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await workbookToBuffer(pricedData())) as unknown as ArrayBuffer);
      wb.removeWorksheet(sheet(wb, name).id);
      await expect(bufferToData(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toThrow(
        `The ${name} sheet is missing`,
      );
    }
  });
});

describe('atomic write', () => {
  it('replaces the file and leaves no temp files behind, even when the rename fails', async () => {
    const target = path.join(dir, WORKBOOK_NAME);
    await writeFile(target, 'old');
    await writeAtomic(nodeFs, target, Buffer.from('new'));
    expect(await readFile(target, 'utf8')).toBe('new');
    const fs = lockableFs();
    fs.locked = true;
    await expect(writeAtomic(fs, target, Buffer.from('newer'))).rejects.toMatchObject({
      code: 'EBUSY',
    });
    expect(await readFile(target, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual([WORKBOOK_NAME]);
  });
});

describe('backups', () => {
  it('makes one backup on the first save of a day', async () => {
    const wbPath = path.join(dir, WORKBOOK_NAME);
    const backups = path.join(dir, 'backups');
    expect(await dailyBackup(nodeFs, wbPath, backups, '2026-12-04')).toBeNull(); // nothing to back up yet
    await writeFile(wbPath, 'v1');
    expect(await dailyBackup(nodeFs, wbPath, backups, '2026-12-04')).toBe(
      path.join(backups, backupName('2026-12-04')),
    );
    await writeFile(wbPath, 'v2');
    expect(await dailyBackup(nodeFs, wbPath, backups, '2026-12-04')).toBeNull();
    expect(await readFile(path.join(backups, backupName('2026-12-04')), 'utf8')).toBe('v1');
  });

  it('keeps 60 days and leaves other files alone', async () => {
    const backups = path.join(dir, 'backups');
    await nodeFs.mkdir(backups);
    const keep = ['2026-12-04', '2026-11-01', '2026-10-06'];
    const drop = ['2026-10-05', '2026-01-01', '2025-12-31'];
    for (const d of [...keep, ...drop]) await writeFile(path.join(backups, backupName(d)), d);
    await writeFile(path.join(backups, 'my-copy.xlsx'), 'mine');
    const removed = await pruneBackups(nodeFs, backups, '2026-12-04');
    expect(removed.sort()).toEqual(drop.map(backupName).sort());
    expect((await readdir(backups)).sort()).toEqual(
      [...keep.map(backupName), 'my-copy.xlsx'].sort(),
    );
  });
});

describe('journal', () => {
  it('ignores a half-written last line', async () => {
    const file = path.join(dir, 'j');
    const op: Op = { type: 'settings.update', at, patch: { phone: '1' } };
    await appendJournal(nodeFs, file, op);
    await writeFile(file, `${await readFile(file, 'utf8')}{"type":"order.ad`);
    expect(await readJournal(nodeFs, file)).toEqual([op]);
    expect(await readJournal(nodeFs, path.join(dir, 'missing'))).toEqual([]);
  });
});

describe('store', () => {
  const s = stay();
  const checkIn: Op = { type: 'stay.create', at, stay: s, advance: payment(s.id, 50000) };

  async function openPriced(fs: Fs = nodeFs, onSaveState?: (st: SaveState) => void) {
    // First run creates the workbook from the seed; give it prices so check-in works.
    await writeFile(path.join(dir, WORKBOOK_NAME), await workbookToBuffer(pricedData()));
    const store = new Store({ dir, fs, now: () => new Date(2026, 11, 4, 11, 0), onSaveState });
    await store.open();
    return store;
  }

  it('creates the workbook on first run', async () => {
    const store = new Store({ dir, fs: nodeFs, now: () => new Date(2026, 11, 4) });
    const snap = await store.open();
    expect(snap.save.status).toBe('saved');
    expect(await nodeFs.exists(path.join(dir, WORKBOOK_NAME))).toBe(true);
    expect(snap.data.menu).toHaveLength(12);
  });

  it('saves every change to the workbook', async () => {
    const store = await openPriced();
    const snap = await store.dispatch(checkIn);
    expect(snap.save).toMatchObject({ status: 'saved', pending: 0 });
    const onDisk = await bufferToData(await readFile(path.join(dir, WORKBOOK_NAME)));
    expect(onDisk.stays[0]?.guestName).toBe('Pema Sherpa');
    expect(await readFile(store.journalPath, 'utf8')).toBe('');
    expect(await readdir(path.join(dir, 'backups'))).toEqual([backupName('2026-12-04')]);
  });

  it('never saves an invalid change', async () => {
    const store = await openPriced();
    await expect(store.dispatch({ ...checkIn, stay: { ...s, guestName: '' } })).rejects.toThrow(
      'guest name',
    );
    expect(store.snapshot().data.stays).toHaveLength(0);
  });

  it('when Excel has the file open: keeps changes, says so, and saves on retry', async () => {
    const states: SaveState[] = [];
    const fs = lockableFs();
    const store = await openPriced(fs, (st) => states.push(st));
    fs.locked = true;
    const snap = await store.dispatch(checkIn);
    expect(snap.save.status).toBe('locked');
    expect(snap.save.message).toBe(LOCKED_MESSAGE);
    expect(snap.save.pending).toBe(1);
    expect(snap.data.stays).toHaveLength(1); // the desk keeps working
    expect(states.at(-1)?.status).toBe('locked');
    // More work while locked piles up safely.
    const more = await store.dispatch({
      type: 'order.add',
      at,
      lines: [line(s.id, 'Tea', 2, 2000)],
    });
    expect(more.save.pending).toBe(2);
    expect((await readJournal(nodeFs, store.journalPath)).map((o) => o.type)).toEqual([
      'stay.create',
      'order.add',
    ]);
    // Still nothing in the workbook.
    expect((await bufferToData(await readFile(store.workbookPath))).stays).toHaveLength(0);

    fs.locked = false;
    const after = await store.retry(false);
    expect(after.save).toMatchObject({ status: 'saved', pending: 0 });
    const onDisk = await bufferToData(await readFile(store.workbookPath));
    expect(onDisk.stays).toHaveLength(1);
    expect(onDisk.orders).toHaveLength(1);
  });

  it('survives the app closing while locked: the journal is replayed on next start', async () => {
    const fs = lockableFs();
    const store = await openPriced(fs);
    fs.locked = true;
    await store.dispatch(checkIn);
    // App closes. Next day Excel is closed and the app starts again.
    const reopened = new Store({ dir, fs: nodeFs, now: () => new Date(2026, 11, 5, 9, 0) });
    const snap = await reopened.open();
    expect(snap.save.status).toBe('saved');
    expect(snap.data.stays[0]?.id).toBe(s.id);
    expect((await bufferToData(await readFile(reopened.workbookPath))).stays).toHaveLength(1);
  });

  it('treats an Excel owner-lock file as locked, unless told to save anyway', async () => {
    const store = await openPriced();
    await writeFile(path.join(dir, `~$${WORKBOOK_NAME}`), '');
    expect((await store.dispatch(checkIn)).save.status).toBe('locked');
    expect((await store.retry(true)).save.status).toBe('saved');
  });

  it('merges with edits the owner saved in Excel in the meantime', async () => {
    const fs = lockableFs();
    const store = await openPriced(fs);
    fs.locked = true;
    await store.dispatch(checkIn);
    // Owner changes the tea price in Excel and saves (this bypasses our lock simulation).
    const edited = applyOp(pricedData(), {
      type: 'menu.update',
      at,
      id: 'M011',
      patch: { pricePaise: 2500 },
    });
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(store.workbookPath, await workbookToBuffer(edited));
    fs.locked = false;
    const snap = await store.retry(false);
    expect(snap.save.status).toBe('saved');
    expect(snap.data.menu.find((m) => m.id === 'M011')?.pricePaise).toBe(2500);
    expect(snap.data.stays).toHaveLength(1);
  });

  it('reports changes that no longer fit after an outside edit', async () => {
    const fs = lockableFs();
    const store = await openPriced(fs);
    fs.locked = true;
    await store.dispatch(checkIn);
    // Someone deleted room 101 from the Rooms sheet.
    const edited = pricedData();
    edited.rooms = edited.rooms.filter((r) => r.number !== '101');
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(store.workbookPath, await workbookToBuffer(edited));
    fs.locked = false;
    const snap = await store.retry(false);
    expect(snap.save.dropped[0]).toContain('Check-in of Pema Sherpa');
    expect(snap.data.stays).toHaveLength(0);
    // Once seen, the next successful retry clears the list.
    expect((await store.retry(false)).save.dropped).toEqual([]);
  });

  it('refuses to overwrite a workbook it could not read', async () => {
    await writeFile(path.join(dir, WORKBOOK_NAME), 'garbage');
    const store = new Store({ dir, fs: nodeFs });
    const snap = await store.open();
    expect(snap.loadError).not.toBe('');
    expect(snap.save.status).toBe('error');
    await expect(store.dispatch(checkIn)).rejects.toThrow('could not be read');
    expect(await readFile(path.join(dir, WORKBOOK_NAME), 'utf8')).toBe('garbage');
  });

  it('reports other save errors plainly and exports a copy', async () => {
    const fs: Fs = {
      ...nodeFs,
      rename: () => Promise.reject(Object.assign(new Error('disk full'), { code: 'ENOSPC' })),
    };
    await writeFile(path.join(dir, WORKBOOK_NAME), await workbookToBuffer(pricedData()));
    const store = new Store({ dir, fs });
    await store.open();
    const snap = await store.dispatch(checkIn);
    expect(snap.save.status).toBe('error');
    expect(snap.save.message).toContain('disk full');
    const ok = await openPriced();
    await ok.exportCopy(path.join(dir, 'usb.xlsx'));
    expect((await bufferToData(await readFile(path.join(dir, 'usb.xlsx')))).rooms).toHaveLength(6);
    expect((await ok.reload()).save.status).toBe('saved');
  });

  it('describes ops for people', () => {
    expect(describeOp({ type: 'order.add', at, lines: [line('x', 'Tea', 2, 1)] })).toBe(
      'Food added (2 × Tea)',
    );
    expect(describeOp({ type: 'bill.cancel', at, billNo: 'KH-0001', reason: '' })).toContain(
      'KH-0001',
    );
    expect(describeOp({ type: 'payment.add', at, payment: payment('x', 5000) })).toContain('₹50');
    expect(isLockError(Object.assign(new Error(), { code: 'EPERM' }))).toBe(true);
    expect(isLockError(new Error())).toBe(false);
  });
});
