/**
 * Money is always an integer number of paise (1 rupee = 100 paise).
 * Arithmetic never touches fractional rupees; conversion happens only at the edges
 * (user input, the workbook, and display).
 */
export type Paise = number;

export class MoneyError extends Error {}

export function assertPaise(value: number, label = 'Amount'): Paise {
  if (!Number.isSafeInteger(value))
    throw new MoneyError(`${label} must be a whole number of paise`);
  return value;
}

/** Parse what a person typed ("150", "1,250.5", "₹ 99.90") into paise. Throws on junk. */
export function parseRupees(input: string): Paise {
  const cleaned = input.replace(/[₹,\s]/g, '');
  if (cleaned === '') throw new MoneyError('Enter an amount');
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match) throw new MoneyError(`"${input}" is not a valid amount`);
  const [, sign, whole = '0', frac = ''] = match;
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  const value = sign === '-' ? -paise : paise;
  return assertPaise(value);
}

/**
 * Convert a rupee number read from the workbook into paise.
 * Excel stores doubles; rounding to the nearest paise recovers the exact value that was written.
 */
export function rupeesNumberToPaise(value: number): Paise {
  if (!Number.isFinite(value)) throw new MoneyError('Amount is not a number');
  return Math.round(value * 100);
}

/** For writing to the workbook only: a rupee value the owner can read in Excel. */
export function paiseToRupeesNumber(paise: Paise): number {
  return paise / 100;
}

/** Round half away from zero to the nearest multiple of `step` paise. */
export function roundToStep(paise: Paise, step: number): Paise {
  const sign = paise < 0 ? -1 : 1;
  const abs = Math.abs(paise);
  return sign * Math.floor((abs + step / 2) / step) * step;
}

/** `paise × basisPoints / 10000`, rounded half-up to the nearest paise (bp: 1% = 100). */
export function percentOf(paise: Paise, basisPoints: number): Paise {
  assertPaise(paise);
  if (!Number.isInteger(basisPoints)) throw new MoneyError('Percent must have at most 2 decimals');
  const product = paise * basisPoints;
  const sign = product < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(product) + 5000) / 10000);
}

/** Parse "12.5" (percent) into basis points (1250). */
export function parsePercent(input: string): number {
  const cleaned = input.replace(/[%\s]/g, '');
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match) throw new MoneyError(`"${input}" is not a valid percent`);
  const [, whole = '0', frac = ''] = match;
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** Indian digit grouping: 1234567 → "12,34,567". */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/** "₹1,23,456.50". `symbol: false` drops the ₹. */
export function formatINR(
  paise: Paise,
  opts: { symbol?: boolean; decimals?: boolean } = {},
): string {
  const { symbol = true, decimals = true } = opts;
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100).toString();
  const frac = (abs % 100).toString().padStart(2, '0');
  const body = groupIndian(whole) + (decimals ? `.${frac}` : '');
  return `${negative ? '−' : ''}${symbol ? '₹' : ''}${body}`;
}

/** Value to pre-fill an input with: "150" or "150.50". */
export function paiseToInput(paise: Paise): string {
  const whole = Math.trunc(paise / 100);
  const frac = Math.abs(paise % 100);
  return frac === 0 ? `${whole}` : `${whole}.${frac.toString().padStart(2, '0')}`;
}
