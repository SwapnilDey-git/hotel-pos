/**
 * Maps AppData to and from the Excel workbook. Columns are found by their header text, so the
 * owner can widen, re-order or colour columns in Excel without breaking anything.
 * Money is written as rupees (2 decimals) so the sheet reads naturally; it is read back into
 * integer paise with Math.round(value × 100).
 */
import ExcelJS from 'exceljs';
import { isISODate } from '@shared/dates';
import { paiseToRupeesNumber, rupeesNumberToPaise } from '@shared/money';
import { DEFAULT_SETTINGS } from '@shared/seed';
import type {
  AppData,
  Bill,
  BillLine,
  Discount,
  MenuItem,
  OrderLine,
  Payment,
  PaymentKind,
  PaymentMode,
  Room,
  RoomType,
  Settings,
  Stay,
  StayStatus,
} from '@shared/types';
import { PAYMENT_MODES, ROOM_TYPES } from '@shared/types';

export class WorkbookError extends Error {}

type Cell = string | number | boolean | null;

interface Column<T> {
  header: string;
  width: number;
  money?: boolean;
  /** Without this column the sheet cannot be read safely. */
  required?: boolean;
  get: (row: T) => Cell;
}

interface SheetSpec<T> {
  name: string;
  columns: Column<T>[];
  parse: (r: RowReader) => T;
}

/** Reads one sheet row by header name, with helpful errors that name the sheet, row and column. */
class RowReader {
  constructor(
    private readonly sheet: string,
    private readonly rowNo: number,
    private readonly values: Map<string, unknown>,
  ) {}

  private fail(col: string, what: string): never {
    throw new WorkbookError(`${this.sheet} sheet, row ${this.rowNo}, column "${col}": ${what}`);
  }

  text(col: string): string {
    const v = this.values.get(col);
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'object') {
      const o = v as { text?: unknown; richText?: { text: string }[]; result?: unknown };
      if (Array.isArray(o.richText))
        return o.richText
          .map((t) => t.text)
          .join('')
          .trim();
      if (typeof o.text === 'string') return o.text.trim();
      if (o.result !== undefined && o.result !== null)
        return String(o.result as string | number).trim();
      return '';
    }
    return String(v as string | number | boolean).trim();
  }

  number(col: string, fallback?: number): number {
    const raw = this.values.get(col);
    const v =
      typeof raw === 'object' && raw !== null && 'result' in raw
        ? (raw as { result: unknown }).result
        : raw;
    if (v === null || v === undefined || v === '') {
      if (fallback !== undefined) return fallback;
      this.fail(col, 'is empty');
    }
    const n = typeof v === 'number' ? v : Number(String(v as string).replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(n)) this.fail(col, `"${String(v as string)}" is not a number`);
    return n;
  }

  int(col: string, fallback?: number): number {
    const n = this.number(col, fallback);
    if (!Number.isInteger(n)) this.fail(col, 'must be a whole number');
    return n;
  }

  intOrNull(col: string): number | null {
    return this.text(col) === '' ? null : this.int(col);
  }

  money(col: string, fallback?: number): number {
    return rupeesNumberToPaise(this.number(col, fallback));
  }

  bool(col: string, fallback = false): boolean {
    const t = this.text(col).toLowerCase();
    if (t === '') return fallback;
    if (['yes', 'y', 'true', '1'].includes(t)) return true;
    if (['no', 'n', 'false', '0'].includes(t)) return false;
    this.fail(col, `write Yes or No (found "${t}")`);
  }

  date(col: string, allowEmpty = false): string {
    const t = this.text(col);
    if (t === '' && allowEmpty) return '';
    if (!isISODate(t)) this.fail(col, `"${t}" is not a date like 2026-12-04`);
    return t;
  }

  oneOf<T extends string>(col: string, options: readonly T[], fallback?: T): T {
    const t = this.text(col);
    if (t === '' && fallback !== undefined) return fallback;
    const match = options.find((o) => o.toLowerCase() === t.toLowerCase());
    if (!match) this.fail(col, `"${t}" should be one of: ${options.join(', ')}`);
    return match;
  }
}

const yesNo = (b: boolean): string => (b ? 'Yes' : 'No');
const money = (p: number): number => paiseToRupeesNumber(p);

const MODE_LABELS: Record<PaymentMode, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank: 'Bank transfer',
};
function modeFromText(r: RowReader, col: string): PaymentMode {
  const t = r.text(col).toLowerCase();
  const found = PAYMENT_MODES.find((m) => m === t || MODE_LABELS[m].toLowerCase() === t);
  if (!found)
    throw new WorkbookError(
      `Payment mode "${t}" in column "${col}" is not one of Cash, UPI, Card, Bank transfer`,
    );
  return found;
}
function optionalMode(r: RowReader, col: string): PaymentMode | '' {
  return r.text(col) === '' ? '' : modeFromText(r, col);
}

const STAY_STATUSES: readonly StayStatus[] = [
  'booked',
  'in-house',
  'correcting',
  'checked-out',
  'cancelled',
];
const PAYMENT_KINDS: readonly PaymentKind[] = ['advance', 'settlement', 'walk-in', 'refund'];

const ROOMS: SheetSpec<Room> = {
  name: 'Rooms',
  columns: [
    { header: 'Room No', width: 10, required: true, get: (r) => r.number },
    { header: 'Type', width: 18, get: (r) => r.type },
    { header: 'Rate per night (₹)', width: 18, money: true, get: (r) => money(r.ratePaise) },
    { header: 'Active', width: 9, get: (r) => yesNo(r.active) },
  ],
  parse: (r) => ({
    number: r.text('Room No'),
    type: r.oneOf<RoomType>('Type', ROOM_TYPES),
    ratePaise: r.money('Rate per night (₹)', 0),
    active: r.bool('Active', true),
  }),
};

const MENU: SheetSpec<MenuItem> = {
  name: 'Menu',
  columns: [
    { header: 'Item ID', width: 9, required: true, get: (m) => m.id },
    { header: 'Name', width: 24, get: (m) => m.name },
    { header: 'Price (₹)', width: 11, money: true, get: (m) => money(m.pricePaise) },
    { header: 'Active', width: 9, get: (m) => yesNo(m.active) },
    { header: 'Sort', width: 7, get: (m) => m.sort },
  ],
  parse: (r) => ({
    id: r.text('Item ID'),
    name: r.text('Name'),
    pricePaise: r.money('Price (₹)', 0),
    active: r.bool('Active', true),
    sort: r.int('Sort', 0),
  }),
};

const GUESTS: SheetSpec<Stay> = {
  name: 'Guests',
  columns: [
    { header: 'Stay ID', width: 14, required: true, get: (s) => s.id },
    { header: 'Status', width: 12, get: (s) => s.status },
    { header: 'Guest Name', width: 22, get: (s) => s.guestName },
    { header: 'Phone', width: 15, get: (s) => s.phone },
    { header: 'ID Proof', width: 16, get: (s) => s.idProof },
    { header: 'Guests', width: 8, get: (s) => s.guests },
    { header: 'Room No', width: 9, get: (s) => s.roomNumber },
    { header: 'Room Type', width: 16, get: (s) => s.roomType },
    { header: 'Rate/Night (₹)', width: 13, money: true, get: (s) => money(s.ratePaise) },
    { header: 'Check-in', width: 12, get: (s) => s.checkIn },
    { header: 'Expected Check-out', width: 12, get: (s) => s.expectedCheckOut },
    { header: 'Actual Check-out', width: 12, get: (s) => s.checkOut },
    { header: 'Nights Override', width: 9, get: (s) => s.nightsOverride },
    { header: 'Bill No', width: 10, get: (s) => s.billNo },
    { header: 'Notes', width: 30, get: (s) => s.notes },
    { header: 'Created At', width: 17, get: (s) => s.createdAt },
  ],
  parse: (r) => ({
    id: r.text('Stay ID'),
    status: r.oneOf<StayStatus>('Status', STAY_STATUSES),
    guestName: r.text('Guest Name'),
    phone: r.text('Phone'),
    idProof: r.text('ID Proof'),
    guests: r.int('Guests', 1),
    roomNumber: r.text('Room No'),
    roomType: r.oneOf<RoomType>('Room Type', ROOM_TYPES),
    ratePaise: r.money('Rate/Night (₹)', 0),
    checkIn: r.date('Check-in'),
    expectedCheckOut: r.date('Expected Check-out'),
    checkOut: r.date('Actual Check-out', true),
    nightsOverride: r.intOrNull('Nights Override'),
    billNo: r.text('Bill No'),
    notes: r.text('Notes'),
    createdAt: r.text('Created At'),
  }),
};

const ORDERS: SheetSpec<OrderLine> = {
  name: 'Orders',
  columns: [
    { header: 'Line ID', width: 14, required: true, get: (o) => o.id },
    { header: 'Stay ID', width: 14, get: (o) => o.stayId },
    { header: 'Bill No', width: 10, get: (o) => o.billNo },
    { header: 'Date', width: 12, get: (o) => o.date },
    { header: 'Item ID', width: 9, get: (o) => o.itemId },
    { header: 'Item', width: 22, get: (o) => o.itemName },
    { header: 'Qty', width: 6, get: (o) => o.qty },
    { header: 'Rate (₹)', width: 10, money: true, get: (o) => money(o.ratePaise) },
    { header: 'Amount (₹)', width: 11, money: true, get: (o) => money(o.qty * o.ratePaise) },
    { header: 'Added At', width: 17, get: (o) => o.addedAt },
    { header: 'Removed', width: 9, get: (o) => yesNo(o.voided) },
  ],
  parse: (r) => ({
    id: r.text('Line ID'),
    stayId: r.text('Stay ID'),
    billNo: r.text('Bill No'),
    date: r.date('Date'),
    itemId: r.text('Item ID'),
    itemName: r.text('Item'),
    qty: r.int('Qty'),
    ratePaise: r.money('Rate (₹)'),
    addedAt: r.text('Added At'),
    voided: r.bool('Removed'),
  }),
};

const PAYMENTS: SheetSpec<Payment> = {
  name: 'Payments',
  columns: [
    { header: 'Payment ID', width: 14, required: true, get: (p) => p.id },
    { header: 'Stay ID', width: 14, get: (p) => p.stayId },
    { header: 'Bill No', width: 10, get: (p) => p.billNo },
    { header: 'Kind', width: 11, get: (p) => p.kind },
    { header: 'Date', width: 12, get: (p) => p.date },
    { header: 'Amount (₹)', width: 12, money: true, get: (p) => money(p.amountPaise) },
    { header: 'Mode', width: 14, get: (p) => MODE_LABELS[p.mode] },
    { header: 'Note', width: 26, get: (p) => p.note },
    { header: 'Recorded At', width: 17, get: (p) => p.recordedAt },
    { header: 'Void', width: 7, get: (p) => yesNo(p.voided) },
  ],
  parse: (r) => ({
    id: r.text('Payment ID'),
    stayId: r.text('Stay ID'),
    billNo: r.text('Bill No'),
    kind: r.oneOf<PaymentKind>('Kind', PAYMENT_KINDS),
    date: r.date('Date'),
    amountPaise: r.money('Amount (₹)'),
    mode: modeFromText(r, 'Mode'),
    note: r.text('Note'),
    recordedAt: r.text('Recorded At'),
    voided: r.bool('Void'),
  }),
};

function discountText(d: Discount | null): string {
  if (!d) return '';
  return d.kind === 'percent' ? `${d.bp / 100}%` : `₹${d.valuePaise / 100}`;
}

/** The frozen part of a bill (its lines and discount rule) lives in one column as JSON. */
interface BillSnapshot {
  lines: BillLine[];
  discount: Discount | null;
  roomType: string;
  guests: number;
  ratePaise: number;
  taxLabel: string;
  taxRateBp: number;
}

function parseSnapshot(text: string, billNo: string): BillSnapshot {
  try {
    const raw = JSON.parse(text) as Partial<BillSnapshot>;
    return {
      lines: Array.isArray(raw.lines) ? raw.lines : [],
      discount: raw.discount ?? null,
      roomType: raw.roomType ?? '',
      guests: raw.guests ?? 0,
      ratePaise: raw.ratePaise ?? 0,
      taxLabel: raw.taxLabel ?? '',
      taxRateBp: raw.taxRateBp ?? 0,
    };
  } catch {
    throw new WorkbookError(
      `Bills sheet: the details of bill ${billNo} are damaged (column "Bill Details")`,
    );
  }
}

const BILLS: SheetSpec<Bill> = {
  name: 'Bills',
  columns: [
    { header: 'Bill No', width: 10, required: true, get: (b) => b.number },
    { header: 'Type', width: 9, get: (b) => b.kind },
    { header: 'Status', width: 10, get: (b) => b.status },
    { header: 'Issued At', width: 17, get: (b) => b.issuedAt },
    { header: 'Stay ID', width: 14, get: (b) => b.stayId },
    { header: 'Guest', width: 22, get: (b) => b.guestName },
    { header: 'Phone', width: 15, get: (b) => b.phone },
    { header: 'Room', width: 7, get: (b) => b.roomNumber },
    { header: 'Check-in', width: 12, get: (b) => b.checkIn },
    { header: 'Check-out', width: 12, get: (b) => b.checkOut },
    { header: 'Nights', width: 7, get: (b) => b.nights },
    { header: 'Room Charges (₹)', width: 13, money: true, get: (b) => money(b.roomChargesPaise) },
    { header: 'Food (₹)', width: 11, money: true, get: (b) => money(b.foodTotalPaise) },
    { header: 'Subtotal (₹)', width: 12, money: true, get: (b) => money(b.subtotalPaise) },
    { header: 'Discount', width: 9, get: (b) => discountText(b.discount) },
    { header: 'Discount (₹)', width: 11, money: true, get: (b) => money(b.discountPaise) },
    { header: 'Tax (₹)', width: 9, money: true, get: (b) => money(b.taxPaise) },
    { header: 'Round Off (₹)', width: 10, money: true, get: (b) => money(b.roundOffPaise) },
    { header: 'Total (₹)', width: 12, money: true, get: (b) => money(b.totalPaise) },
    { header: 'Advance Paid (₹)', width: 12, money: true, get: (b) => money(b.advancePaise) },
    { header: 'Paid Now (₹)', width: 12, money: true, get: (b) => money(b.paidNowPaise) },
    {
      header: 'Payment Mode',
      width: 13,
      get: (b) => (b.paymentMode ? MODE_LABELS[b.paymentMode] : ''),
    },
    { header: 'Balance (₹)', width: 12, money: true, get: (b) => money(b.balancePaise) },
    { header: 'Cancelled At', width: 17, get: (b) => b.cancelledAt },
    { header: 'Cancel Reason', width: 24, get: (b) => b.cancelReason },
    { header: 'Replaces', width: 10, get: (b) => b.replacesBillNo },
    { header: 'Replaced By', width: 10, get: (b) => b.replacedByBillNo },
    {
      header: 'Bill Details (do not edit)',
      width: 40,
      required: true,
      get: (b) =>
        JSON.stringify({
          lines: b.lines,
          discount: b.discount,
          roomType: b.roomType,
          guests: b.guests,
          ratePaise: b.ratePaise,
          taxLabel: b.taxLabel,
          taxRateBp: b.taxRateBp,
        } satisfies BillSnapshot),
    },
  ],
  parse: (r) => {
    const number = r.text('Bill No');
    const seq = Number(/(\d+)$/.exec(number)?.[1] ?? NaN);
    if (!Number.isInteger(seq))
      throw new WorkbookError(`Bills sheet: "${number}" is not a valid bill number`);
    const snap = parseSnapshot(r.text('Bill Details (do not edit)'), number);
    return {
      id: number,
      number,
      seq,
      kind: r.oneOf<Bill['kind']>('Type', ['room', 'walk-in']),
      status: r.oneOf<Bill['status']>('Status', ['issued', 'cancelled']),
      issuedAt: r.text('Issued At'),
      stayId: r.text('Stay ID'),
      guestName: r.text('Guest'),
      phone: r.text('Phone'),
      roomNumber: r.text('Room'),
      roomType: snap.roomType,
      guests: snap.guests,
      checkIn: r.date('Check-in', true),
      checkOut: r.date('Check-out', true),
      nights: r.int('Nights', 0),
      ratePaise: snap.ratePaise,
      roomChargesPaise: r.money('Room Charges (₹)', 0),
      lines: snap.lines,
      foodTotalPaise: r.money('Food (₹)', 0),
      subtotalPaise: r.money('Subtotal (₹)', 0),
      discount: snap.discount,
      discountPaise: r.money('Discount (₹)', 0),
      taxLabel: snap.taxLabel,
      taxRateBp: snap.taxRateBp,
      taxPaise: r.money('Tax (₹)', 0),
      roundOffPaise: r.money('Round Off (₹)', 0),
      totalPaise: r.money('Total (₹)', 0),
      advancePaise: r.money('Advance Paid (₹)', 0),
      paidNowPaise: r.money('Paid Now (₹)', 0),
      paymentMode: optionalMode(r, 'Payment Mode'),
      balancePaise: r.money('Balance (₹)', 0),
      cancelledAt: r.text('Cancelled At'),
      cancelReason: r.text('Cancel Reason'),
      replacesBillNo: r.text('Replaces'),
      replacedByBillNo: r.text('Replaced By'),
    };
  },
};

/** Settings are stored as readable Key | Value rows. */
const SETTING_KEYS: { key: keyof Settings; label: string; note: string }[] = [
  { key: 'hotelName', label: 'Hotel name', note: 'Printed at the top of every bill' },
  { key: 'address', label: 'Address', note: 'Printed under the hotel name' },
  { key: 'phone', label: 'Phone', note: 'Printed under the address' },
  {
    key: 'billPrefix',
    label: 'Bill number prefix',
    note: 'Bills are numbered KH-0001, KH-0002, …',
  },
  { key: 'roundToRupee', label: 'Round bill to nearest rupee', note: 'Yes or No' },
  { key: 'taxEnabled', label: 'Charge tax (GST)', note: 'Yes or No. Off for now.' },
  { key: 'taxLabel', label: 'Tax name', note: 'For example GST' },
  { key: 'taxRateBp', label: 'Tax rate (%)', note: 'For example 12' },
  { key: 'setupDone', label: 'First-run setup done', note: 'Yes after prices were set' },
];

function writeSettings(ws: ExcelJS.Worksheet, s: Settings): void {
  ws.columns = [
    { header: 'Key', key: 'k', width: 28 },
    { header: 'Value', key: 'v', width: 70 },
    { header: 'Notes', key: 'n', width: 42 },
  ];
  for (const { key, label, note } of SETTING_KEYS) {
    const v = s[key];
    const value = key === 'taxRateBp' ? (v as number) / 100 : typeof v === 'boolean' ? yesNo(v) : v;
    ws.addRow({ k: label, v: value, n: note });
  }
}

function readSettings(ws: ExcelJS.Worksheet | undefined): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  if (!ws) throw new WorkbookError('The Settings sheet is missing');
  const byLabel = new Map(SETTING_KEYS.map((k) => [k.label.toLowerCase(), k.key]));
  ws.eachRow((row, rowNo) => {
    if (rowNo === 1) return;
    const values = new Map<string, unknown>([
      ['Key', row.getCell(1).value],
      ['Value', row.getCell(2).value],
    ]);
    const r = new RowReader('Settings', rowNo, values);
    const key = byLabel.get(r.text('Key').toLowerCase());
    if (!key) return;
    switch (key) {
      case 'roundToRupee':
      case 'taxEnabled':
      case 'setupDone':
        settings[key] = r.bool('Value', DEFAULT_SETTINGS[key]);
        break;
      case 'taxRateBp':
        settings.taxRateBp = Math.round(r.number('Value', 0) * 100);
        break;
      default:
        settings[key] = r.text('Value');
    }
  });
  return settings;
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFECE9E1' },
};

function writeSheet<T>(wb: ExcelJS.Workbook, spec: SheetSpec<T>, rows: readonly T[]): void {
  const ws = wb.addWorksheet(spec.name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = spec.columns.map((c, i) => ({
    header: c.header,
    key: `c${i}`,
    width: c.width,
    style: c.money ? { numFmt: '#,##0.00' } : {},
  }));
  for (const row of rows) {
    ws.addRow(Object.fromEntries(spec.columns.map((c, i) => [`c${i}`, c.get(row)])));
  }
  styleHeader(ws);
}

function styleHeader(ws: ExcelJS.Worksheet): void {
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = HEADER_FILL;
  });
}

function readSheet<T>(wb: ExcelJS.Workbook, spec: SheetSpec<T>): T[] {
  const ws = wb.getWorksheet(spec.name);
  // Never treat a missing sheet as empty: the next save would write it back empty and lose data.
  if (!ws) throw new WorkbookError(`The ${spec.name} sheet is missing`);
  const headerRow = ws.getRow(1);
  const colByHeader = new Map<string, number>();
  headerRow.eachCell((cell, colNo) => {
    const text = typeof cell.value === 'string' ? cell.value.trim() : String(cell.text).trim();
    if (text) colByHeader.set(text, colNo);
  });
  for (const c of spec.columns) {
    if (c.required && !colByHeader.has(c.header)) {
      throw new WorkbookError(`${spec.name} sheet is missing the "${c.header}" column`);
    }
  }
  const out: T[] = [];
  ws.eachRow((row, rowNo) => {
    if (rowNo === 1) return;
    const values = new Map<string, unknown>();
    let empty = true;
    for (const [header, colNo] of colByHeader) {
      const v = row.getCell(colNo).value;
      if (v !== null && v !== undefined && v !== '') empty = false;
      values.set(header, v);
    }
    if (empty) return;
    out.push(spec.parse(new RowReader(spec.name, rowNo, values)));
  });
  return out;
}

export function buildWorkbook(data: AppData): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Kinley Homestay Billing';
  writeSettings(wb.addWorksheet('Settings'), data.settings);
  styleHeader(wb.getWorksheet('Settings') as ExcelJS.Worksheet);
  writeSheet(wb, ROOMS, data.rooms);
  writeSheet(
    wb,
    MENU,
    data.menu.slice().sort((a, b) => a.sort - b.sort),
  );
  writeSheet(wb, GUESTS, data.stays);
  writeSheet(wb, ORDERS, data.orders);
  writeSheet(wb, PAYMENTS, data.payments);
  writeSheet(
    wb,
    BILLS,
    data.bills.slice().sort((a, b) => a.seq - b.seq),
  );
  return wb;
}

export async function workbookToBuffer(data: AppData): Promise<Buffer> {
  const arrayBuffer = await buildWorkbook(data).xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function bufferToData(buffer: Buffer): Promise<AppData> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch (e) {
    throw new WorkbookError(
      `The data file could not be opened as an Excel workbook (${(e as Error).message})`,
    );
  }
  const data: AppData = {
    settings: readSettings(wb.getWorksheet('Settings')),
    rooms: readSheet(wb, ROOMS),
    menu: readSheet(wb, MENU),
    stays: readSheet(wb, GUESTS),
    orders: readSheet(wb, ORDERS),
    payments: readSheet(wb, PAYMENTS),
    bills: readSheet(wb, BILLS),
  };
  checkUnique(
    'Rooms',
    'Room No',
    data.rooms.map((r) => r.number),
  );
  checkUnique(
    'Menu',
    'Item ID',
    data.menu.map((m) => m.id),
  );
  checkUnique(
    'Guests',
    'Stay ID',
    data.stays.map((s) => s.id),
  );
  checkUnique(
    'Bills',
    'Bill No',
    data.bills.map((b) => b.number),
  );
  return data;
}

function checkUnique(sheet: string, col: string, values: string[]): void {
  const seen = new Set<string>();
  for (const v of values) {
    if (!v) throw new WorkbookError(`${sheet} sheet has a row with an empty "${col}"`);
    if (seen.has(v)) throw new WorkbookError(`${sheet} sheet has "${v}" twice in column "${col}"`);
    seen.add(v);
  }
}
