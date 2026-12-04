/**
 * The online copy of bills (Supabase). The Excel workbook on the hotel PC stays the master copy;
 * this is a one-way, read-only mirror so the owner can see bills from anywhere.
 *
 * Privacy rule: guest phone numbers, ID-proof numbers and payment notes never leave the PC.
 * Everything here is pure so the rule is unit-tested.
 */
import { billEarlierPayments } from './selectors';
import type { AppData, Bill, Payment, Settings } from './types';

export interface CloudHotel {
  hotelName: string;
  address: string;
  phone: string;
}

/** One row of the `bills` table. Column names match supabase/migrations. */
export interface CloudBillRow {
  bill_no: string;
  seq: number;
  kind: Bill['kind'];
  status: Bill['status'];
  /** Hotel local time, `YYYY-MM-DDTHH:mm`, exactly as on the printed bill. */
  issued_at: string;
  issued_date: string;
  guest_name: string;
  room_number: string;
  total_paise: number;
  paid_now_paise: number;
  advance_paise: number;
  balance_paise: number;
  payment_mode: string;
  /** The frozen bill with `phone` blanked. */
  bill: Bill;
  hotel: CloudHotel;
  /** The advances behind `advance_paise`, without notes, so the viewer can itemise them. */
  advances: Payment[];
}

export function toCloudRow(data: AppData, bill: Bill): CloudBillRow {
  const settings: Settings = data.settings;
  const advances = billEarlierPayments(data, bill).map((p) => ({ ...p, note: '' }));
  return {
    bill_no: bill.number,
    seq: bill.seq,
    kind: bill.kind,
    status: bill.status,
    issued_at: bill.issuedAt,
    issued_date: bill.issuedAt.slice(0, 10),
    guest_name: bill.guestName,
    room_number: bill.roomNumber,
    total_paise: bill.totalPaise,
    paid_now_paise: bill.paidNowPaise,
    advance_paise: bill.advancePaise,
    balance_paise: bill.balancePaise,
    payment_mode: bill.paymentMode,
    bill: { ...bill, phone: '' },
    hotel: { hotelName: settings.hotelName, address: settings.address, phone: settings.phone },
    advances,
  };
}

/**
 * A short, stable fingerprint of a row (cyrb53). When it changes (bill cancelled, hotel address
 * edited) the row is uploaded again; when it does not, nothing is sent.
 */
export function fingerprint(row: CloudBillRow): string {
  const text = JSON.stringify(row);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export interface PendingRow {
  row: CloudBillRow;
  fp: string;
}

/** Bills whose online copy is missing or out of date, oldest first. */
export function rowsToSync(data: AppData, synced: Readonly<Record<string, string>>): PendingRow[] {
  return [...data.bills]
    .sort((a, b) => a.seq - b.seq)
    .map((bill) => {
      const row = toCloudRow(data, bill);
      return { row, fp: fingerprint(row) };
    })
    .filter(({ row, fp }) => synced[row.bill_no] !== fp);
}

/** Turn a row read back from Supabase into what BillSheet needs. */
export function fromCloudRow(row: CloudBillRow): {
  bill: Bill;
  settings: Settings;
  earlier: Payment[];
} {
  return {
    bill: row.bill,
    settings: {
      hotelName: row.hotel.hotelName,
      address: row.hotel.address,
      phone: row.hotel.phone,
      taxEnabled: row.bill.taxPaise !== 0,
      taxRateBp: row.bill.taxRateBp,
      taxLabel: row.bill.taxLabel,
      roundToRupee: row.bill.roundOffPaise !== 0,
      billPrefix: '',
      setupDone: true,
    },
    earlier: row.advances,
  };
}

export type CloudSyncState = 'off' | 'syncing' | 'synced' | 'waiting' | 'error';

export interface CloudStatus {
  state: CloudSyncState;
  /** Project URL and sign-in email when connected; empty when off. */
  url: string;
  email: string;
  /** Bills not yet copied online. */
  pending: number;
  /** When the last copy finished (hotel local time), or ''. */
  lastSyncedAt: string;
  message: string;
}

export interface CloudConnectInput {
  url: string;
  publishableKey: string;
  email: string;
  password: string;
}

/** Normalise and check what the owner typed in Settings. Returns an error sentence or ''. */
export function checkConnectInput(input: CloudConnectInput): {
  value: CloudConnectInput;
  error: string;
} {
  const value: CloudConnectInput = {
    url: input.url.trim().replace(/\/+$/, ''),
    publishableKey: input.publishableKey.trim(),
    email: input.email.trim(),
    password: input.password,
  };
  let error = '';
  const hosted = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value.url);
  // Supabase's own local development server (supabase start) runs on plain http.
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(value.url);
  if (!hosted && !local) error = 'The project URL should look like https://abcd1234.supabase.co';
  else if (value.publishableKey.length < 20) error = 'Paste the publishable (or anon) key.';
  else if (!/^[^\s@]+@[^\s@]+$/.test(value.email)) error = 'Enter the sign-in email.';
  else if (value.password.length === 0) error = 'Enter the password.';
  return { value, error };
}

/** The columns the web viewer lists (everything except the heavy JSON). */
export const LIST_COLUMNS =
  'bill_no,seq,kind,status,issued_at,issued_date,guest_name,room_number,total_paise,paid_now_paise,advance_paise,balance_paise,payment_mode,synced_at';

export type CloudListRow = Omit<CloudBillRow, 'bill' | 'hotel' | 'advances'> & {
  synced_at: string;
};

/**
 * Search text made safe for a PostgREST `or=(…ilike…)` filter: characters that are part of the
 * filter syntax are dropped rather than escaped, which is fine for names, rooms and bill numbers.
 */
export function cleanSearch(q: string): string {
  return q
    .replace(/[,()*%\\:"'.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export interface CloudDaySummary {
  issued: number;
  cancelled: number;
  billedPaise: number;
  /** Money taken at checkout or at the restaurant counter, by mode. Advances are not on bills. */
  paidByMode: Record<string, number>;
  paidPaise: number;
}

export function cloudDaySummary(rows: readonly CloudListRow[]): CloudDaySummary {
  const s: CloudDaySummary = {
    issued: 0,
    cancelled: 0,
    billedPaise: 0,
    paidByMode: {},
    paidPaise: 0,
  };
  for (const r of rows) {
    if (r.status === 'cancelled') {
      s.cancelled++;
      continue;
    }
    s.issued++;
    s.billedPaise += r.total_paise;
    if (r.paid_now_paise !== 0) {
      const mode = r.payment_mode || 'cash';
      s.paidByMode[mode] = (s.paidByMode[mode] ?? 0) + r.paid_now_paise;
      s.paidPaise += r.paid_now_paise;
    }
  }
  return s;
}
