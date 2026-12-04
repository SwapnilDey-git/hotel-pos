import { runningSummary, sumPayments, type RunningSummary } from './billing';
import type { ISODate } from './dates';
import type { Paise } from './money';
import type { AppData, Bill, OrderLine, Payment, PaymentMode, Room, Stay } from './types';
import { PAYMENT_MODES } from './types';

export interface OpenStayView {
  stay: Stay;
  lines: OrderLine[];
  payments: Payment[];
  summary: RunningSummary;
}

/** Index orders and payments by stay once, so the dashboard stays O(n) with 50+ stays. */
function indexByStay<T extends { stayId: string }>(items: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    if (!item.stayId) continue;
    const list = map.get(item.stayId);
    if (list) list.push(item);
    else map.set(item.stayId, [item]);
  }
  return map;
}

export function openStays(data: AppData, today: ISODate): OpenStayView[] {
  const orders = indexByStay(data.orders);
  const payments = indexByStay(data.payments);
  return data.stays
    .filter((s) => s.status === 'in-house' || s.status === 'correcting' || s.status === 'booked')
    .map((stay) => {
      const lines = orders.get(stay.id) ?? [];
      const pays = payments.get(stay.id) ?? [];
      return { stay, lines, payments: pays, summary: runningSummary(stay, lines, pays, today) };
    });
}

export interface RoomTile {
  room: Room;
  occupant: OpenStayView | null;
}

export function roomTiles(data: AppData, views: readonly OpenStayView[]): RoomTile[] {
  const byRoom = new Map<string, OpenStayView>();
  for (const v of views) if (v.stay.status === 'in-house') byRoom.set(v.stay.roomNumber, v);
  return data.rooms
    .filter((r) => r.active || byRoom.has(r.number))
    .slice()
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
    .map((room) => ({ room, occupant: byRoom.get(room.number) ?? null }));
}

export interface DaySummary {
  date: ISODate;
  byMode: Record<PaymentMode, Paise>;
  totalPaise: Paise;
  billsIssued: number;
  billsCancelled: number;
  billedPaise: Paise;
}

/** Collections on a day, by payment mode. Refunds count as negative; voided payments are excluded. */
export function daySummary(data: AppData, date: ISODate): DaySummary {
  const byMode = Object.fromEntries(PAYMENT_MODES.map((m) => [m, 0])) as Record<PaymentMode, Paise>;
  for (const p of data.payments) {
    if (p.voided || p.date !== date) continue;
    byMode[p.mode] += p.amountPaise;
  }
  const issuedToday = data.bills.filter((b) => b.issuedAt.slice(0, 10) === date);
  return {
    date,
    byMode,
    totalPaise: PAYMENT_MODES.reduce((s, m) => s + byMode[m], 0),
    billsIssued: issuedToday.filter((b) => b.status === 'issued').length,
    billsCancelled: issuedToday.filter((b) => b.status === 'cancelled').length,
    billedPaise: issuedToday
      .filter((b) => b.status === 'issued')
      .reduce((s, b) => s + b.totalPaise, 0),
  };
}

/** Search by bill number, guest name, phone (digits), and/or issue date. Newest first. */
export function searchBills(bills: readonly Bill[], query: string, date: ISODate | ''): Bill[] {
  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  return bills
    .filter((b) => {
      if (date && b.issuedAt.slice(0, 10) !== date) return false;
      if (!q) return true;
      if (b.number.toLowerCase().includes(q)) return true;
      if (b.guestName.toLowerCase().includes(q)) return true;
      if (b.roomNumber && b.roomNumber.toLowerCase() === q) return true;
      return digits.length >= 3 && b.phone.replace(/\D/g, '').includes(digits);
    })
    .slice()
    .sort((a, b) => b.seq - a.seq);
}

export function stayPaid(data: AppData, stayId: string): Paise {
  return sumPayments(data.payments.filter((p) => p.stayId === stayId));
}

/** Anything still priced at ₹0 that the owner needs to set. */
export function missingPrices(data: AppData): { rooms: Room[]; menuCount: number } {
  return {
    rooms: data.rooms.filter((r) => r.active && r.ratePaise === 0),
    menuCount: data.menu.filter((m) => m.active && m.pricePaise === 0).length,
  };
}

/**
 * The advances (and earlier payments) behind a room bill's "Advance paid" figure, for listing
 * each with its date and mode. Returns [] unless they add up exactly to what the bill recorded,
 * so the printed list can never disagree with the bill's total.
 */
export function billEarlierPayments(data: AppData, bill: Bill): Payment[] {
  if (bill.kind !== 'room' || bill.advancePaise === 0) return [];
  const list = data.payments.filter(
    (p) =>
      p.stayId === bill.stayId &&
      !p.voided &&
      p.billNo !== bill.number &&
      p.recordedAt <= bill.issuedAt,
  );
  return sumPayments(list) === bill.advancePaise ? list : [];
}
