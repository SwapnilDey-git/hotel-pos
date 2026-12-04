/**
 * Every change to the data is an Op. Ops are pure and deterministic: they carry their own ids and
 * timestamps, so the same list of ops replays to the same result. This is what lets the main
 * process keep unsaved changes in a journal and re-apply them if the workbook was locked or
 * edited in Excel in the meantime.
 */
import {
  computeNights,
  computeTotals,
  discountAmount,
  sumPayments,
  toBillLines,
  BillingError,
} from './billing';
import { isISODate, type ISODate, type Stamp } from './dates';
import type {
  AppData,
  Bill,
  Discount,
  MenuItem,
  OrderLine,
  Payment,
  Room,
  Settings,
  Stay,
} from './types';
import { ROOM_TYPES, PAYMENT_MODES } from './types';

export class DomainError extends Error {}

export type StayPatch = Partial<
  Pick<
    Stay,
    | 'guestName'
    | 'phone'
    | 'idProof'
    | 'guests'
    | 'expectedCheckOut'
    | 'checkIn'
    | 'notes'
    | 'roomNumber'
    | 'ratePaise'
  >
>;

/**
 * Every op may carry `opId`, a unique id given when it is first made. Shared ops (see oplog.ts)
 * are stored online under it, so sending the same op twice changes nothing.
 */
export type Op = OpBody & { opId?: string };

type OpBody =
  | { type: 'settings.update'; at: Stamp; patch: Partial<Settings> }
  | { type: 'room.add'; at: Stamp; room: Room }
  | { type: 'room.update'; at: Stamp; number: string; patch: Partial<Omit<Room, 'number'>> }
  | { type: 'menu.add'; at: Stamp; item: MenuItem }
  | { type: 'menu.update'; at: Stamp; id: string; patch: Partial<Omit<MenuItem, 'id'>> }
  | { type: 'stay.create'; at: Stamp; stay: Stay; advance: Payment | null }
  | { type: 'stay.update'; at: Stamp; id: string; patch: StayPatch }
  | { type: 'stay.arrive'; at: Stamp; id: string; date: ISODate }
  | { type: 'stay.cancelBooking'; at: Stamp; id: string; reason: string; refund: Payment | null }
  | { type: 'order.add'; at: Stamp; lines: OrderLine[] }
  | { type: 'order.void'; at: Stamp; lineId: string }
  | { type: 'payment.add'; at: Stamp; payment: Payment }
  | {
      type: 'checkout';
      at: Stamp;
      stayId: string;
      billId: string;
      checkOut: ISODate;
      nightsOverride: number | null;
      discount: Discount | null;
      payment: Payment | null;
      /** Fixed when the bill is first issued, so it never changes when ops are shared. */
      billNo?: string;
    }
  | {
      type: 'walkin.issue';
      at: Stamp;
      billId: string;
      guestName: string;
      phone: string;
      lines: OrderLine[];
      discount: Discount | null;
      payment: Payment | null;
      replacesBillNo: string;
      /** Fixed when the bill is first issued, so it never changes when ops are shared. */
      billNo?: string;
    }
  | { type: 'bill.cancel'; at: Stamp; billNo: string; reason: string }
  /** The whole starting state of a shared log: the hotel PC's data when it was first shared. */
  | { type: 'snapshot'; at: Stamp; data: AppData };

function fail(message: string): never {
  throw new DomainError(message);
}

const OCCUPYING: ReadonlySet<Stay['status']> = new Set(['in-house']);

function findStay(data: AppData, id: string): Stay {
  return data.stays.find((s) => s.id === id) ?? fail('That stay no longer exists');
}

function replaceStay(data: AppData, stay: Stay): Stay[] {
  return data.stays.map((s) => (s.id === stay.id ? stay : s));
}

function assertRoomFree(data: AppData, roomNumber: string, exceptStayId: string): void {
  const busy = data.stays.find(
    (s) => s.roomNumber === roomNumber && OCCUPYING.has(s.status) && s.id !== exceptStayId,
  );
  if (busy) fail(`Room ${roomNumber} is occupied by ${busy.guestName}`);
}

function assertRoom(data: AppData, roomNumber: string): Room {
  const room = data.rooms.find((r) => r.number === roomNumber);
  if (!room) fail(`Room ${roomNumber} does not exist`);
  if (!room.active) fail(`Room ${roomNumber} is switched off in Settings`);
  return room;
}

function assertPayment(p: Payment, expectedKind: Payment['kind'] | Payment['kind'][]): void {
  const kinds = Array.isArray(expectedKind) ? expectedKind : [expectedKind];
  if (!kinds.includes(p.kind)) fail('Wrong payment type');
  if (!PAYMENT_MODES.includes(p.mode)) fail('Choose a payment mode');
  if (!Number.isSafeInteger(p.amountPaise)) fail('Amount must be in whole paise');
  if (p.kind === 'refund' ? p.amountPaise >= 0 : p.amountPaise <= 0) {
    fail(p.kind === 'refund' ? 'Refund must be more than zero' : 'Amount must be more than zero');
  }
  if (!isISODate(p.date)) fail('Payment date is not valid');
}

function assertLines(lines: OrderLine[]): void {
  if (lines.length === 0) fail('Add at least one item');
  for (const l of lines) {
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 999)
      fail(`Quantity for ${l.itemName} must be 1–999`);
    if (!Number.isSafeInteger(l.ratePaise) || l.ratePaise < 0)
      fail(`Price for ${l.itemName} is not valid`);
    if (!l.itemName.trim()) fail('Item name is missing');
  }
}

function assertStayFields(
  stay: Pick<Stay, 'guestName' | 'guests' | 'checkIn' | 'expectedCheckOut' | 'ratePaise'>,
): void {
  if (!stay.guestName.trim()) fail('Enter the guest name');
  if (!Number.isInteger(stay.guests) || stay.guests < 1 || stay.guests > 20)
    fail('Number of guests must be 1–20');
  if (!isISODate(stay.checkIn)) fail('Check-in date is not valid');
  if (!isISODate(stay.expectedCheckOut)) fail('Expected check-out date is not valid');
  if (stay.expectedCheckOut < stay.checkIn) fail('Expected check-out is before check-in');
  if (!Number.isSafeInteger(stay.ratePaise) || stay.ratePaise < 0) fail('Room rate is not valid');
}

export function formatBillNo(prefix: string, seq: number): string {
  return `${prefix}-${seq.toString().padStart(4, '0')}`;
}

/** Bills made on the website get their own series (KHW-0001…) so they never clash with the PC's. */
export function webBillPrefix(settings: Settings): string {
  return `${settings.billPrefix || 'KH'}W`;
}

const BILL_NO = /^([A-Z0-9]{1,7})-(\d{4,})$/;

/** The next free number in a series: one more than the highest number used with that prefix. */
export function nextBillNo(data: AppData, prefix: string): string {
  let max = 0;
  for (const b of data.bills) {
    const m = BILL_NO.exec(b.number);
    if (m && m[1] === prefix) max = Math.max(max, Number(m[2]));
  }
  return formatBillNo(prefix, max + 1);
}

/**
 * The number for a new bill. An op that already carries one (shared ops) keeps it; otherwise the
 * PC series continues. The PC series skips website numbers: KH-0007 follows KH-0006 even if
 * KHW-0001 came in between.
 */
function nextBill(data: AppData, wanted: string | undefined): { seq: number; number: string } {
  const seq = data.bills.reduce((max, b) => Math.max(max, b.seq), 0) + 1;
  if (wanted === undefined) {
    const prefix = data.settings.billPrefix || 'KH';
    if (prefix === webBillPrefix(data.settings)) fail('Bill prefix is not valid');
    return { seq, number: nextBillNo(data, prefix) };
  }
  if (!BILL_NO.test(wanted)) fail(`Bill number ${wanted} is not valid`);
  if (data.bills.some((b) => b.number === wanted)) fail(`Bill number ${wanted} is already used`);
  return { seq, number: wanted };
}

function assertSnapshot(d: AppData): AppData {
  const ok =
    typeof d === 'object' &&
    d !== null &&
    typeof d.settings === 'object' &&
    ['rooms', 'menu', 'stays', 'orders', 'payments', 'bills'].every((k) =>
      Array.isArray((d as unknown as Record<string, unknown>)[k]),
    );
  if (!ok) fail('The shared starting data is damaged');
  return d;
}

export function applyOp(data: AppData, op: Op): AppData {
  switch (op.type) {
    case 'settings.update': {
      const settings = { ...data.settings, ...op.patch };
      if (!settings.hotelName.trim()) fail('Hotel name cannot be empty');
      if (
        !Number.isInteger(settings.taxRateBp) ||
        settings.taxRateBp < 0 ||
        settings.taxRateBp > 5000
      ) {
        fail('Tax rate must be between 0% and 50%');
      }
      if (!/^[A-Z0-9]{1,6}$/.test(settings.billPrefix))
        fail('Bill prefix must be 1–6 capital letters/digits');
      return { ...data, settings };
    }

    case 'room.add': {
      const number = op.room.number.trim();
      if (!number) fail('Enter a room number');
      if (data.rooms.some((r) => r.number === number)) fail(`Room ${number} already exists`);
      if (!ROOM_TYPES.includes(op.room.type)) fail('Choose a room type');
      if (!Number.isSafeInteger(op.room.ratePaise) || op.room.ratePaise < 0)
        fail('Rate is not valid');
      return { ...data, rooms: [...data.rooms, { ...op.room, number }] };
    }

    case 'room.update': {
      const room =
        data.rooms.find((r) => r.number === op.number) ?? fail(`Room ${op.number} not found`);
      const next = { ...room, ...op.patch };
      if (!ROOM_TYPES.includes(next.type)) fail('Choose a room type');
      if (!Number.isSafeInteger(next.ratePaise) || next.ratePaise < 0) fail('Rate is not valid');
      if (
        !next.active &&
        data.stays.some((s) => s.roomNumber === room.number && OCCUPYING.has(s.status))
      ) {
        fail(`Room ${room.number} has a guest in it; check them out first`);
      }
      return { ...data, rooms: data.rooms.map((r) => (r.number === op.number ? next : r)) };
    }

    case 'menu.add': {
      const name = op.item.name.trim();
      if (!name) fail('Enter the item name');
      if (data.menu.some((m) => m.id === op.item.id)) fail('Item already exists');
      if (data.menu.some((m) => m.name.toLowerCase() === name.toLowerCase()))
        fail(`"${name}" is already on the menu`);
      if (!Number.isSafeInteger(op.item.pricePaise) || op.item.pricePaise < 0)
        fail('Price is not valid');
      return { ...data, menu: [...data.menu, { ...op.item, name }] };
    }

    case 'menu.update': {
      const item = data.menu.find((m) => m.id === op.id) ?? fail('Item not found');
      const next = { ...item, ...op.patch, name: (op.patch.name ?? item.name).trim() };
      if (!next.name) fail('Item name cannot be empty');
      if (
        data.menu.some((m) => m.id !== item.id && m.name.toLowerCase() === next.name.toLowerCase())
      ) {
        fail(`"${next.name}" is already on the menu`);
      }
      if (!Number.isSafeInteger(next.pricePaise) || next.pricePaise < 0) fail('Price is not valid');
      return { ...data, menu: data.menu.map((m) => (m.id === op.id ? next : m)) };
    }

    case 'stay.create': {
      const { stay, advance } = op;
      if (data.stays.some((s) => s.id === stay.id)) fail('Stay already exists');
      if (stay.status !== 'booked' && stay.status !== 'in-house')
        fail('New stay must be booked or in-house');
      assertStayFields(stay);
      assertRoom(data, stay.roomNumber);
      if (stay.status === 'in-house') assertRoomFree(data, stay.roomNumber, stay.id);
      const payments = data.payments.slice();
      if (advance) {
        assertPayment(advance, 'advance');
        if (advance.stayId !== stay.id) fail('Advance does not match the stay');
        payments.push(advance);
      }
      return { ...data, stays: [...data.stays, stay], payments };
    }

    case 'stay.update': {
      const stay = findStay(data, op.id);
      if (!['booked', 'in-house', 'correcting'].includes(stay.status))
        fail('This stay is closed and cannot be changed');
      const next: Stay = { ...stay, ...op.patch };
      if (op.patch.roomNumber && op.patch.roomNumber !== stay.roomNumber) {
        const room = assertRoom(data, op.patch.roomNumber);
        next.roomType = room.type;
        if (stay.status === 'in-house') assertRoomFree(data, room.number, stay.id);
      }
      assertStayFields(next);
      return { ...data, stays: replaceStay(data, next) };
    }

    case 'stay.arrive': {
      const stay = findStay(data, op.id);
      if (stay.status !== 'booked') fail('Only a booking can be marked as arrived');
      if (!isISODate(op.date)) fail('Arrival date is not valid');
      assertRoom(data, stay.roomNumber);
      assertRoomFree(data, stay.roomNumber, stay.id);
      const expectedCheckOut = stay.expectedCheckOut < op.date ? op.date : stay.expectedCheckOut;
      return {
        ...data,
        stays: replaceStay(data, {
          ...stay,
          status: 'in-house',
          checkIn: op.date,
          expectedCheckOut,
        }),
      };
    }

    case 'stay.cancelBooking': {
      const stay = findStay(data, op.id);
      if (stay.status !== 'booked') fail('Only a booking that has not arrived can be cancelled');
      const payments = data.payments.slice();
      if (op.refund) {
        assertPayment(op.refund, 'refund');
        const held = sumPayments(data.payments.filter((p) => p.stayId === stay.id));
        if (-op.refund.amountPaise > held) fail('Refund is more than the advance received');
        payments.push(op.refund);
      }
      const notes = [stay.notes, `Booking cancelled: ${op.reason}`].filter(Boolean).join(' | ');
      return {
        ...data,
        stays: replaceStay(data, { ...stay, status: 'cancelled', notes }),
        payments,
      };
    }

    case 'order.add': {
      assertLines(op.lines);
      for (const line of op.lines) {
        const stay = findStay(data, line.stayId);
        if (stay.status !== 'in-house' && stay.status !== 'correcting')
          fail(`${stay.guestName} is not checked in`);
        if (data.orders.some((o) => o.id === line.id)) fail('Duplicate order line');
      }
      return { ...data, orders: [...data.orders, ...op.lines] };
    }

    case 'order.void': {
      const line = data.orders.find((o) => o.id === op.lineId) ?? fail('Item not found');
      if (!line.stayId) fail('Items on an issued bill cannot be removed');
      const stay = findStay(data, line.stayId);
      if (stay.status !== 'in-house' && stay.status !== 'correcting')
        fail('This stay is already billed');
      return {
        ...data,
        orders: data.orders.map((o) => (o.id === line.id ? { ...o, voided: true } : o)),
      };
    }

    case 'payment.add': {
      assertPayment(op.payment, 'advance');
      const stay = findStay(data, op.payment.stayId);
      if (!['booked', 'in-house', 'correcting'].includes(stay.status))
        fail('This stay is already billed');
      return { ...data, payments: [...data.payments, op.payment] };
    }

    case 'checkout':
      return checkout(data, op);

    case 'walkin.issue':
      return issueWalkIn(data, op);

    case 'bill.cancel':
      return cancelBill(data, op);

    case 'snapshot':
      return assertSnapshot(op.data);
  }
}

function checkout(data: AppData, op: Extract<Op, { type: 'checkout' }>): AppData {
  const stay = findStay(data, op.stayId);
  if (stay.status !== 'in-house' && stay.status !== 'correcting')
    fail(`${stay.guestName} is not checked in`);
  if (!isISODate(op.checkOut)) fail('Check-out date is not valid');
  if (op.checkOut < stay.checkIn) fail('Check-out date is before check-in date');
  let nights: number;
  try {
    nights = computeNights(stay.checkIn, op.checkOut, op.nightsOverride);
  } catch (e) {
    fail(e instanceof BillingError ? e.message : 'Nights are not valid');
  }
  const lines = toBillLines(data.orders.filter((o) => o.stayId === stay.id));
  const paidBefore = sumPayments(data.payments.filter((p) => p.stayId === stay.id));
  const { seq, number } = nextBill(data, op.billNo);
  const payments = data.payments.slice();
  let paidNow = 0;
  if (op.payment) {
    assertPayment(op.payment, 'settlement');
    payments.push({ ...op.payment, stayId: stay.id, billNo: number });
    paidNow = op.payment.amountPaise;
  }
  const totals = safeTotals(() =>
    computeTotals({
      nights,
      ratePaise: stay.ratePaise,
      lines,
      discount: op.discount,
      settings: data.settings,
      paidBeforePaise: paidBefore,
      paidNowPaise: paidNow,
    }),
  );
  const replacesBillNo = stay.status === 'correcting' ? stay.billNo : '';
  const bill: Bill = {
    id: op.billId,
    number,
    seq,
    kind: 'room',
    status: 'issued',
    issuedAt: op.at,
    stayId: stay.id,
    guestName: stay.guestName,
    phone: stay.phone,
    roomNumber: stay.roomNumber,
    roomType: stay.roomType,
    guests: stay.guests,
    checkIn: stay.checkIn,
    checkOut: op.checkOut,
    nights,
    ratePaise: stay.ratePaise,
    roomChargesPaise: totals.roomChargesPaise,
    lines,
    foodTotalPaise: totals.foodTotalPaise,
    subtotalPaise: totals.subtotalPaise,
    discount: op.discount,
    discountPaise: totals.discountPaise,
    taxLabel: data.settings.taxEnabled ? data.settings.taxLabel : '',
    taxRateBp: data.settings.taxEnabled ? data.settings.taxRateBp : 0,
    taxPaise: totals.taxPaise,
    roundOffPaise: totals.roundOffPaise,
    totalPaise: totals.totalPaise,
    advancePaise: paidBefore,
    paidNowPaise: paidNow,
    paymentMode: op.payment?.mode ?? '',
    balancePaise: totals.balancePaise,
    cancelledAt: '',
    cancelReason: '',
    replacesBillNo,
    replacedByBillNo: '',
  };
  const bills = data.bills.map((b) =>
    b.number === replacesBillNo ? { ...b, replacedByBillNo: number } : b,
  );
  return {
    ...data,
    stays: replaceStay(data, {
      ...stay,
      status: 'checked-out',
      checkOut: op.checkOut,
      nightsOverride: op.nightsOverride,
      billNo: number,
    }),
    payments,
    bills: [...bills, bill],
  };
}

function issueWalkIn(data: AppData, op: Extract<Op, { type: 'walkin.issue' }>): AppData {
  assertLines(op.lines);
  if (op.lines.some((l) => l.stayId)) fail('Walk-in items cannot belong to a room');
  const { seq, number } = nextBill(data, op.billNo);
  const date = op.at.slice(0, 10);
  const filled = op.lines.map((l) => ({ ...l, billNo: number, date: l.date || date }));
  const lines = toBillLines(filled);
  let paidNow = 0;
  const payments = data.payments.slice();
  if (op.payment) {
    assertPayment(op.payment, 'walk-in');
    payments.push({ ...op.payment, billNo: number, stayId: '' });
    paidNow = op.payment.amountPaise;
  }
  if (op.replacesBillNo) {
    const old = data.bills.find((b) => b.number === op.replacesBillNo);
    if (!old || old.status !== 'cancelled') fail('Only a cancelled bill can be replaced');
  }
  const totals = safeTotals(() =>
    computeTotals({
      nights: 0,
      ratePaise: 0,
      lines,
      discount: op.discount,
      settings: data.settings,
      paidBeforePaise: 0,
      paidNowPaise: paidNow,
    }),
  );
  const bill: Bill = {
    id: op.billId,
    number,
    seq,
    kind: 'walk-in',
    status: 'issued',
    issuedAt: op.at,
    stayId: '',
    guestName: op.guestName.trim(),
    phone: op.phone.trim(),
    roomNumber: '',
    roomType: '',
    guests: 0,
    checkIn: '',
    checkOut: '',
    nights: 0,
    ratePaise: 0,
    roomChargesPaise: 0,
    lines,
    foodTotalPaise: totals.foodTotalPaise,
    subtotalPaise: totals.subtotalPaise,
    discount: op.discount,
    discountPaise: totals.discountPaise,
    taxLabel: data.settings.taxEnabled ? data.settings.taxLabel : '',
    taxRateBp: data.settings.taxEnabled ? data.settings.taxRateBp : 0,
    taxPaise: totals.taxPaise,
    roundOffPaise: totals.roundOffPaise,
    totalPaise: totals.totalPaise,
    advancePaise: 0,
    paidNowPaise: paidNow,
    paymentMode: op.payment?.mode ?? '',
    balancePaise: totals.balancePaise,
    cancelledAt: '',
    cancelReason: '',
    replacesBillNo: op.replacesBillNo,
    replacedByBillNo: '',
  };
  const bills = data.bills.map((b) =>
    b.number === op.replacesBillNo ? { ...b, replacedByBillNo: number } : b,
  );
  const orders = [...data.orders, ...filled];
  return { ...data, orders, payments, bills: [...bills, bill] };
}

function cancelBill(data: AppData, op: Extract<Op, { type: 'bill.cancel' }>): AppData {
  const bill =
    data.bills.find((b) => b.number === op.billNo) ?? fail(`Bill ${op.billNo} not found`);
  if (bill.status === 'cancelled') fail(`Bill ${bill.number} is already cancelled`);
  if (!op.reason.trim()) fail('Write a short reason for cancelling');
  const cancelled: Bill = {
    ...bill,
    status: 'cancelled',
    cancelledAt: op.at,
    cancelReason: op.reason.trim(),
  };
  const bills = data.bills.map((b) => (b.number === bill.number ? cancelled : b));
  if (bill.kind === 'room') {
    const stay = findStay(data, bill.stayId);
    if (stay.billNo !== bill.number) fail('Only the latest bill for a stay can be cancelled');
    // The stay reopens for correction. Money already received stays on record and counts as
    // "paid earlier" on the corrected bill.
    return { ...data, bills, stays: replaceStay(data, { ...stay, status: 'correcting' }) };
  }
  // Walk-in: the payment for the cancelled bill no longer counts as a collection.
  const payments = data.payments.map((p) =>
    p.billNo === bill.number ? { ...p, voided: true } : p,
  );
  return { ...data, bills, payments };
}

function safeTotals<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof BillingError) fail(e.message);
    throw e;
  }
}

/** Preview helper used by the UI: same maths as checkout without changing anything. */
export function previewDiscount(subtotal: number, discount: Discount | null): number {
  return discountAmount(subtotal, discount);
}

/** Apply ops one by one; ops that no longer apply (e.g. after an external edit) are reported. */
export function replay(
  base: AppData,
  ops: readonly Op[],
): { data: AppData; rejected: { op: Op; reason: string }[] } {
  let data = base;
  const rejected: { op: Op; reason: string }[] = [];
  for (const op of ops) {
    try {
      data = applyOp(data, op);
    } catch (e) {
      rejected.push({ op, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { data, rejected };
}
