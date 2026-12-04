import type { ISODate, Stamp } from './dates';
import type { Paise } from './money';

export const ROOM_TYPES = ['View room', '4 bedded room', 'Deluxe room'] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export const PAYMENT_MODES = ['cash', 'upi', 'card', 'bank'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank: 'Bank transfer',
};

export interface Settings {
  hotelName: string;
  address: string;
  phone: string;
  /** GST is off for now; when on, tax is charged on (subtotal − discount). */
  taxEnabled: boolean;
  /** Basis points: 12% = 1200. */
  taxRateBp: number;
  taxLabel: string;
  /** Round the bill total to the nearest rupee and show a "Round off" line. */
  roundToRupee: boolean;
  billPrefix: string;
  /** True once the owner has gone through first-run price setup. */
  setupDone: boolean;
}

export interface Room {
  number: string;
  type: RoomType;
  ratePaise: Paise;
  active: boolean;
}

export interface MenuItem {
  id: string;
  name: string;
  pricePaise: Paise;
  active: boolean;
  sort: number;
}

/**
 * booked: advance taken, guest not arrived yet.
 * in-house: occupying the room.
 * correcting: the bill was cancelled and the stay is open again to be re-billed.
 * checked-out: billed.
 * cancelled: booking cancelled before arrival.
 */
export type StayStatus = 'booked' | 'in-house' | 'correcting' | 'checked-out' | 'cancelled';

export interface Stay {
  id: string;
  status: StayStatus;
  guestName: string;
  phone: string;
  idProof: string;
  guests: number;
  roomNumber: string;
  roomType: RoomType;
  /** Captured at check-in so later price changes don't alter running stays. */
  ratePaise: Paise;
  checkIn: ISODate;
  expectedCheckOut: ISODate;
  checkOut: ISODate | '';
  nightsOverride: number | null;
  billNo: string;
  notes: string;
  createdAt: Stamp;
}

export interface OrderLine {
  id: string;
  /** Room stay this line belongs to, or '' for a walk-in. */
  stayId: string;
  /** Walk-in bill number ('' for room lines; room lines are linked through the stay). */
  billNo: string;
  date: ISODate;
  itemId: string;
  itemName: string;
  qty: number;
  ratePaise: Paise;
  addedAt: Stamp;
  voided: boolean;
}

export type PaymentKind = 'advance' | 'settlement' | 'walk-in' | 'refund';

export interface Payment {
  id: string;
  stayId: string;
  billNo: string;
  kind: PaymentKind;
  date: ISODate;
  /** Positive for money received, negative for a refund. */
  amountPaise: Paise;
  mode: PaymentMode;
  note: string;
  recordedAt: Stamp;
  /** A voided payment is excluded from collections (walk-in bill cancelled). */
  voided: boolean;
}

export type Discount = { kind: 'amount'; valuePaise: Paise } | { kind: 'percent'; bp: number };

export interface BillLine {
  date: ISODate;
  itemName: string;
  qty: number;
  ratePaise: Paise;
  amountPaise: Paise;
}

/** A bill is a frozen snapshot: once issued it is never edited, only cancelled. */
export interface Bill {
  id: string;
  number: string;
  seq: number;
  kind: 'room' | 'walk-in';
  status: 'issued' | 'cancelled';
  issuedAt: Stamp;
  stayId: string;
  guestName: string;
  phone: string;
  roomNumber: string;
  roomType: string;
  guests: number;
  checkIn: ISODate | '';
  checkOut: ISODate | '';
  nights: number;
  ratePaise: Paise;
  roomChargesPaise: Paise;
  lines: BillLine[];
  foodTotalPaise: Paise;
  subtotalPaise: Paise;
  discount: Discount | null;
  discountPaise: Paise;
  taxLabel: string;
  taxRateBp: number;
  taxPaise: Paise;
  roundOffPaise: Paise;
  totalPaise: Paise;
  /** Advances and any earlier payments for this stay. */
  advancePaise: Paise;
  paidNowPaise: Paise;
  paymentMode: PaymentMode | '';
  balancePaise: Paise;
  cancelledAt: Stamp | '';
  cancelReason: string;
  replacesBillNo: string;
  replacedByBillNo: string;
}

export interface AppData {
  settings: Settings;
  rooms: Room[];
  menu: MenuItem[];
  stays: Stay[];
  orders: OrderLine[];
  payments: Payment[];
  bills: Bill[];
}
