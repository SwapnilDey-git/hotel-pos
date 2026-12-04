/** Data for docs/sample-bill.pdf: a realistic 3-night stay with food, two advances and a discount. */
import type { Op } from '@shared/ops';
import type { OrderLine, Payment } from '@shared/types';

const at = '2026-12-04 11:20';
const STAY = 'S-SAMPLE01';

const prices: Record<string, number> = {
  M001: 22000,
  M002: 20000,
  M003: 15000,
  M004: 16000,
  M005: 18000,
  M006: 16000,
  M007: 20000,
  M008: 9000,
  M009: 6000,
  M010: 5000,
  M011: 2000,
  M012: 3000,
};

function food(
  n: number,
  date: string,
  itemId: string,
  itemName: string,
  qty: number,
  time: string,
): OrderLine {
  return {
    id: `L-SAMPLE${n}`,
    stayId: STAY,
    billNo: '',
    date,
    itemId,
    itemName,
    qty,
    ratePaise: prices[itemId] ?? 0,
    addedAt: `${date} ${time}`,
    voided: false,
  };
}

function pay(
  n: number,
  kind: Payment['kind'],
  amountPaise: number,
  mode: Payment['mode'],
  date: string,
  note: string,
): Payment {
  return {
    id: `P-SAMPLE${n}`,
    stayId: STAY,
    billNo: '',
    kind,
    date,
    amountPaise,
    mode,
    note,
    recordedAt: `${date} 10:00`,
    voided: false,
  };
}

export function buildSampleData(): Op[] {
  return [
    { type: 'settings.update', at, patch: { setupDone: true } },
    ...Object.entries(prices).map(([id, pricePaise]): Op => ({
      type: 'menu.update',
      at,
      id,
      patch: { pricePaise },
    })),
    { type: 'room.update', at, number: '301', patch: { ratePaise: 350000 } },
    {
      type: 'stay.create',
      at: '2026-12-01 13:05',
      stay: {
        id: STAY,
        status: 'in-house',
        guestName: 'Ananya Sharma',
        phone: '+91 98300 11223',
        idProof: 'Aadhaar XXXX-4821',
        guests: 2,
        roomNumber: '301',
        roomType: 'Deluxe room',
        ratePaise: 350000,
        checkIn: '2026-12-01',
        expectedCheckOut: '2026-12-04',
        checkOut: '',
        nightsOverride: null,
        billNo: '',
        notes: '',
        createdAt: '2026-12-01 13:05',
      },
      advance: pay(1, 'advance', 300000, 'upi', '2026-11-20', 'Booking advance'),
    },
    { type: 'payment.add', at, payment: pay(2, 'advance', 200000, 'cash', '2026-12-02', '') },
    {
      type: 'order.add',
      at,
      lines: [
        food(1, '2026-12-01', 'M011', 'Tea', 2, '16:30'),
        food(2, '2026-12-01', 'M002', 'Chicken thali', 2, '20:15'),
        food(3, '2026-12-02', 'M009', 'Aloor paratha', 4, '08:40'),
        food(4, '2026-12-02', 'M012', 'Coffee', 2, '08:45'),
        food(5, '2026-12-02', 'M001', 'Fish thali', 1, '13:30'),
        food(6, '2026-12-02', 'M003', 'Veg thali', 1, '13:31'),
        food(7, '2026-12-03', 'M010', 'Bread & butter', 2, '08:20'),
        food(8, '2026-12-03', 'M011', 'Tea', 4, '08:21'),
        food(9, '2026-12-03', 'M006', 'Paneer sabji', 1, '20:00'),
        food(10, '2026-12-03', 'M008', 'Aloor dum', 1, '20:01'),
      ],
    },
    {
      type: 'checkout',
      at,
      stayId: STAY,
      billId: 'B-SAMPLE',
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: { kind: 'percent', bp: 500 },
      payment: pay(3, 'settlement', 643800, 'card', '2026-12-04', ''),
    },
  ];
}
