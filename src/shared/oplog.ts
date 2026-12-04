/**
 * The shared log: how the hotel PC and the website keep one set of data.
 *
 * Every change is an Op (ops.ts). Both sides send their ops to one table online (`ops`), which
 * gives each op a number in the order the server received it. Everyone builds the data the same
 * way: start from the first op (a snapshot of the PC's data) and apply the rest in that order.
 * An op that no longer fits when its turn comes (say, a room was taken by the other side a moment
 * earlier) is skipped by everyone alike, and the side that made it is told.
 *
 * Bill numbers are fixed inside the op when the bill is issued (PC: KH-0001…, website:
 * KHW-0001…), so a printed number never changes when ops from the other side arrive.
 *
 * Privacy: ID-proof numbers never leave the PC. They are blanked in every op that is shared,
 * and the PC puts its own copies back after it rebuilds the data (`keepPrivate`).
 */
import { applyOp, type Op } from './ops';
import type { AppData, MenuItem, Room, Settings } from './types';

/** One row of the online `ops` table. */
export interface LogRow {
  id: number;
  op_id: string;
  op: Op;
}

export type Device = 'pc' | 'web';

/** The op as it may be shared: no ID-proof numbers. */
export function shareable(op: Op): Op {
  switch (op.type) {
    case 'stay.create':
      return { ...op, stay: { ...op.stay, idProof: '' } };
    case 'stay.update': {
      const patch = { ...op.patch };
      delete patch.idProof;
      return { ...op, patch };
    }
    case 'snapshot':
      return { ...op, data: shareableData(op.data) };
    default:
      return op;
  }
}

export function shareableData(data: AppData): AppData {
  return { ...data, stays: data.stays.map((s) => ({ ...s, idProof: '' })) };
}

/** Put the PC's own ID-proof numbers back into data rebuilt from the shared log. */
export function keepPrivate(shared: AppData, local: AppData): AppData {
  const ids = new Map(local.stays.filter((s) => s.idProof).map((s) => [s.id, s.idProof]));
  if (ids.size === 0) return shared;
  return {
    ...shared,
    stays: shared.stays.map((s) => (ids.has(s.id) ? { ...s, idProof: ids.get(s.id) ?? '' } : s)),
  };
}

/**
 * The bill number an op issued, written into the op so that replaying it later gives the same
 * number. `after` is the data right after applying the op.
 */
export function withBillNo(op: Op, before: AppData, after: AppData): Op {
  if ((op.type !== 'checkout' && op.type !== 'walkin.issue') || op.billNo) return op;
  const added = after.bills.find((b) => !before.bills.some((x) => x.id === b.id));
  return added ? { ...op, billNo: added.number } : op;
}

export interface Folded {
  data: AppData | null;
  cursor: number;
  /** Ops that were skipped, by op id, with the reason. */
  rejected: Map<string, string>;
}

/** Apply log rows (in id order) on top of `data`. Rows at or below `cursor` are ignored. */
export function fold(data: AppData | null, cursor: number, rows: readonly LogRow[]): Folded {
  const rejected = new Map<string, string>();
  for (const row of rows) {
    if (row.id <= cursor) continue;
    cursor = row.id;
    if (data === null && row.op.type !== 'snapshot') {
      rejected.set(row.op_id, 'The shared data has not been started yet');
      continue;
    }
    try {
      data = applyOp(data as AppData, row.op);
    } catch (e) {
      rejected.set(row.op_id, e instanceof Error ? e.message : String(e));
    }
  }
  return { data, cursor, rejected };
}

/**
 * The owner may change prices, rooms and hotel details by editing the Excel file. While the data
 * is shared, those edits become ops so the website gets them too. Other edits made in Excel
 * (guests, food, payments, bills) cannot be shared safely and are reported instead.
 */
export function excelEditsToOps(
  before: AppData,
  after: AppData,
  at: string,
): { ops: Op[]; ignored: string[] } {
  const ops: Op[] = [];
  const patch: Partial<Settings> = {};
  for (const k of Object.keys(after.settings) as (keyof Settings)[]) {
    if (k === 'setupDone') continue;
    if (after.settings[k] !== before.settings[k])
      (patch as Record<string, unknown>)[k] = after.settings[k];
  }
  if (Object.keys(patch).length > 0) ops.push({ type: 'settings.update', at, patch });

  for (const room of after.rooms) {
    const old = before.rooms.find((r) => r.number === room.number);
    if (!old) ops.push({ type: 'room.add', at, room });
    else {
      const p: Partial<Omit<Room, 'number'>> = {};
      if (old.type !== room.type) p.type = room.type;
      if (old.ratePaise !== room.ratePaise) p.ratePaise = room.ratePaise;
      if (old.active !== room.active) p.active = room.active;
      if (Object.keys(p).length > 0)
        ops.push({ type: 'room.update', at, number: room.number, patch: p });
    }
  }
  for (const item of after.menu) {
    const old = before.menu.find((m) => m.id === item.id);
    if (!old) ops.push({ type: 'menu.add', at, item });
    else {
      const p: Partial<Omit<MenuItem, 'id'>> = {};
      if (old.name !== item.name) p.name = item.name;
      if (old.pricePaise !== item.pricePaise) p.pricePaise = item.pricePaise;
      if (old.active !== item.active) p.active = item.active;
      if (old.sort !== item.sort) p.sort = item.sort;
      if (Object.keys(p).length > 0) ops.push({ type: 'menu.update', at, id: item.id, patch: p });
    }
  }

  const ignored: string[] = [];
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const sheets: [keyof AppData, string][] = [
    ['stays', 'Guests'],
    ['orders', 'Orders'],
    ['payments', 'Payments'],
    ['bills', 'Bills'],
  ];
  for (const [key, sheet] of sheets) {
    const a = key === 'stays' ? shareableData(before).stays : before[key];
    const b = key === 'stays' ? shareableData(after).stays : after[key];
    if (!same(a, b)) ignored.push(sheet);
  }
  if (before.rooms.some((r) => !after.rooms.some((x) => x.number === r.number)))
    ignored.push('Rooms (deleted rows)');
  if (before.menu.some((m) => !after.menu.some((x) => x.id === m.id)))
    ignored.push('Menu (deleted rows)');
  return { ops, ignored };
}
