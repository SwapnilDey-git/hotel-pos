import { daysBetween, type ISODate } from './dates';
import { assertPaise, percentOf, roundToStep, type Paise } from './money';
import type { BillLine, Discount, OrderLine, Payment, Settings, Stay } from './types';

export class BillingError extends Error {}

/**
 * Nights = calendar nights between check-in and check-out dates, minimum 1.
 * An override (set by staff at checkout) wins, and may be 0 for a day-use room.
 */
export function computeNights(
  checkIn: ISODate,
  checkOut: ISODate,
  override?: number | null,
): number {
  if (override !== undefined && override !== null) {
    if (!Number.isInteger(override) || override < 0 || override > 365) {
      throw new BillingError('Nights must be a whole number between 0 and 365');
    }
    return override;
  }
  const diff = daysBetween(checkIn, checkOut);
  if (diff < 0) throw new BillingError('Check-out date is before check-in date');
  return Math.max(1, diff);
}

export function lineAmount(qty: number, ratePaise: Paise): Paise {
  if (!Number.isInteger(qty) || qty < 1) throw new BillingError('Quantity must be at least 1');
  return assertPaise(qty * ratePaise);
}

export function toBillLines(lines: readonly OrderLine[]): BillLine[] {
  return lines
    .filter((l) => !l.voided)
    .slice()
    .sort((a, b) => (a.addedAt === b.addedAt ? 0 : a.addedAt < b.addedAt ? -1 : 1))
    .map((l) => ({
      date: l.date,
      itemName: l.itemName,
      qty: l.qty,
      ratePaise: l.ratePaise,
      amountPaise: lineAmount(l.qty, l.ratePaise),
    }));
}

export function discountAmount(subtotal: Paise, discount: Discount | null): Paise {
  if (!discount) return 0;
  let value: Paise;
  if (discount.kind === 'amount') {
    value = assertPaise(discount.valuePaise, 'Discount');
  } else {
    if (!Number.isInteger(discount.bp) || discount.bp < 0 || discount.bp > 10000) {
      throw new BillingError('Discount percent must be between 0 and 100');
    }
    value = percentOf(subtotal, discount.bp);
  }
  if (value < 0) throw new BillingError('Discount cannot be negative');
  if (value > subtotal) throw new BillingError('Discount cannot be more than the subtotal');
  return value;
}

export interface TotalsInput {
  nights: number;
  ratePaise: Paise;
  lines: readonly BillLine[];
  discount: Discount | null;
  settings: Pick<Settings, 'taxEnabled' | 'taxRateBp' | 'roundToRupee'>;
  /** Advances and earlier payments already received. */
  paidBeforePaise: Paise;
  paidNowPaise: Paise;
}

export interface Totals {
  roomChargesPaise: Paise;
  foodTotalPaise: Paise;
  subtotalPaise: Paise;
  discountPaise: Paise;
  taxPaise: Paise;
  roundOffPaise: Paise;
  totalPaise: Paise;
  paidBeforePaise: Paise;
  paidNowPaise: Paise;
  /** Positive: guest still owes. Negative: refund due to guest. */
  balancePaise: Paise;
}

export function computeTotals(input: TotalsInput): Totals {
  const roomChargesPaise = assertPaise(input.nights * input.ratePaise, 'Room charges');
  const foodTotalPaise = input.lines.reduce((sum, l) => sum + l.amountPaise, 0);
  const subtotalPaise = roomChargesPaise + foodTotalPaise;
  const discountPaise = discountAmount(subtotalPaise, input.discount);
  const taxable = subtotalPaise - discountPaise;
  const taxPaise = input.settings.taxEnabled ? percentOf(taxable, input.settings.taxRateBp) : 0;
  const beforeRound = taxable + taxPaise;
  const totalPaise = input.settings.roundToRupee ? roundToStep(beforeRound, 100) : beforeRound;
  const roundOffPaise = totalPaise - beforeRound;
  const balancePaise = totalPaise - input.paidBeforePaise - input.paidNowPaise;
  return {
    roomChargesPaise,
    foodTotalPaise,
    subtotalPaise,
    discountPaise,
    taxPaise,
    roundOffPaise,
    totalPaise,
    paidBeforePaise: input.paidBeforePaise,
    paidNowPaise: input.paidNowPaise,
    balancePaise,
  };
}

export function sumPayments(payments: readonly Payment[]): Paise {
  return payments.filter((p) => !p.voided).reduce((sum, p) => sum + p.amountPaise, 0);
}

export interface RunningSummary {
  nightsSoFar: number;
  roomChargesPaise: Paise;
  foodTotalPaise: Paise;
  runningTotalPaise: Paise;
  advancePaise: Paise;
  balancePaise: Paise;
}

/** What the dashboard shows for a room that is still occupied, as of `today`. */
export function runningSummary(
  stay: Stay,
  lines: readonly OrderLine[],
  payments: readonly Payment[],
  today: ISODate,
): RunningSummary {
  const until = today < stay.checkIn ? stay.checkIn : today;
  const nightsSoFar = Math.max(1, daysBetween(stay.checkIn, until));
  const roomChargesPaise = nightsSoFar * stay.ratePaise;
  const foodTotalPaise = toBillLines(lines).reduce((s, l) => s + l.amountPaise, 0);
  const runningTotalPaise = roomChargesPaise + foodTotalPaise;
  const advancePaise = sumPayments(payments);
  return {
    nightsSoFar,
    roomChargesPaise,
    foodTotalPaise,
    runningTotalPaise,
    advancePaise,
    balancePaise: runningTotalPaise - advancePaise,
  };
}
