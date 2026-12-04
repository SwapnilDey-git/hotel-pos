import { applyOp, type Op } from '@shared/ops';
import { seedData } from '@shared/seed';
import type { AppData, OrderLine, Payment, PaymentMode, Stay } from '@shared/types';

let counter = 0;
export const id = (p: string): string => `${p}-${++counter}`;

/** Seed data with real prices set: rooms ₹2,000/₹3,000/₹3,500, menu items ₹10 × (index+1)·10. */
export function pricedData(): AppData {
  const d = seedData();
  const rates: Record<string, number> = {
    'View room': 200000,
    '4 bedded room': 300000,
    'Deluxe room': 350000,
  };
  d.rooms = d.rooms.map((r) => ({ ...r, ratePaise: rates[r.type] ?? 0 }));
  d.menu = d.menu.map((m, i) => ({ ...m, pricePaise: (i + 1) * 1000 }));
  return d;
}

export function stay(over: Partial<Stay> = {}): Stay {
  return {
    id: id('S'),
    status: 'in-house',
    guestName: 'Pema Sherpa',
    phone: '98320 12345',
    idProof: '',
    guests: 2,
    roomNumber: '101',
    roomType: 'View room',
    ratePaise: 200000,
    checkIn: '2026-12-01',
    expectedCheckOut: '2026-12-04',
    checkOut: '',
    nightsOverride: null,
    billNo: '',
    notes: '',
    createdAt: '2026-12-01 12:00',
    ...over,
  };
}

export function payment(stayId: string, amountPaise: number, over: Partial<Payment> = {}): Payment {
  return {
    id: id('P'),
    stayId,
    billNo: '',
    kind: 'advance',
    date: '2026-12-01',
    amountPaise,
    mode: 'cash' as PaymentMode,
    note: '',
    recordedAt: '2026-12-01 12:00',
    voided: false,
    ...over,
  };
}

export function line(
  stayId: string,
  itemName: string,
  qty: number,
  ratePaise: number,
  over: Partial<OrderLine> = {},
): OrderLine {
  return {
    id: id('L'),
    stayId,
    billNo: '',
    date: '2026-12-02',
    itemId: 'M001',
    itemName,
    qty,
    ratePaise,
    addedAt: `2026-12-02 ${String(10 + (counter % 10)).padStart(2, '0')}:00`,
    voided: false,
    ...over,
  };
}

export function run(data: AppData, ...ops: Op[]): AppData {
  return ops.reduce(applyOp, data);
}
