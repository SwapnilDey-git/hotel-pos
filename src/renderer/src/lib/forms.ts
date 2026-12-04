import { MoneyError, parsePercent, parseRupees, type Paise } from '@shared/money';
import { newId } from '@shared/ids';
import type { Discount, Payment, PaymentKind, PaymentMode } from '@shared/types';

/** Parse an optional rupee field: blank means 0. Returns an error message instead of throwing. */
export function readMoney(
  input: string,
  { required = false, label = 'Amount' } = {},
): { paise: Paise; error: string } {
  if (!input.trim())
    return required
      ? { paise: 0, error: `Enter the ${label.toLowerCase()}` }
      : { paise: 0, error: '' };
  try {
    const paise = parseRupees(input);
    if (paise < 0) return { paise: 0, error: `${label} cannot be negative` };
    return { paise, error: '' };
  } catch (e) {
    return { paise: 0, error: e instanceof MoneyError ? e.message : `${label} is not valid` };
  }
}

export type DiscountKind = 'amount' | 'percent';

export function readDiscount(
  kind: DiscountKind,
  input: string,
): { discount: Discount | null; error: string } {
  if (!input.trim()) return { discount: null, error: '' };
  if (kind === 'amount') {
    const { paise, error } = readMoney(input, { label: 'Discount' });
    return { discount: paise > 0 ? { kind: 'amount', valuePaise: paise } : null, error };
  }
  try {
    const bp = parsePercent(input);
    if (bp > 10000) return { discount: null, error: 'Discount cannot be more than 100%' };
    return { discount: bp > 0 ? { kind: 'percent', bp } : null, error: '' };
  } catch (e) {
    return { discount: null, error: e instanceof MoneyError ? e.message : 'Percent is not valid' };
  }
}

export function makePayment(args: {
  stayId: string;
  billNo?: string;
  kind: PaymentKind;
  date: string;
  amountPaise: Paise;
  mode: PaymentMode;
  note: string;
  at: string;
}): Payment {
  return {
    id: newId('P'),
    stayId: args.stayId,
    billNo: args.billNo ?? '',
    kind: args.kind,
    date: args.date,
    amountPaise: args.amountPaise,
    mode: args.mode,
    note: args.note.trim(),
    recordedAt: args.at,
    voided: false,
  };
}

/** Ten digits, optional +91 / leading 0. Blank is fine (phone is optional for walk-ins). */
export function phoneError(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length < 10 || digits.length > 13) return 'Phone number looks too short or too long';
  return '';
}
