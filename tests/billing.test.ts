import { describe, expect, it } from 'vitest';
import {
  computeNights,
  computeTotals,
  discountAmount,
  lineAmount,
  runningSummary,
  sumPayments,
  toBillLines,
} from '@shared/billing';
import { line, payment, stay } from './fixtures';

const noTax = { taxEnabled: false, taxRateBp: 0, roundToRupee: true };

describe('nights', () => {
  it('counts calendar nights between dates', () => {
    expect(computeNights('2026-12-01', '2026-12-04')).toBe(3);
    expect(computeNights('2026-12-31', '2027-01-01')).toBe(1);
  });
  it('charges at least one night for a same-day checkout', () => {
    expect(computeNights('2026-12-04', '2026-12-04')).toBe(1);
  });
  it('lets staff override, including 0 for day use', () => {
    expect(computeNights('2026-12-01', '2026-12-04', 2)).toBe(2);
    expect(computeNights('2026-12-04', '2026-12-04', 0)).toBe(0);
    expect(computeNights('2026-12-01', '2026-12-04', null)).toBe(3);
  });
  it('rejects bad input', () => {
    expect(() => computeNights('2026-12-04', '2026-12-01')).toThrow('before check-in');
    expect(() => computeNights('2026-12-01', '2026-12-04', -1)).toThrow();
    expect(() => computeNights('2026-12-01', '2026-12-04', 1.5)).toThrow();
  });
});

describe('discount', () => {
  it('takes a rupee amount', () => {
    expect(discountAmount(100000, { kind: 'amount', valuePaise: 50000 })).toBe(50000);
  });
  it('takes a percent, rounded half-up to the paise', () => {
    expect(discountAmount(100000, { kind: 'percent', bp: 1000 })).toBe(10000);
    expect(discountAmount(33333, { kind: 'percent', bp: 1500 })).toBe(5000); // 4999.95 → 5000
    expect(discountAmount(1, { kind: 'percent', bp: 5000 })).toBe(1); // 0.5 → 1
  });
  it('is zero when absent', () => {
    expect(discountAmount(100000, null)).toBe(0);
  });
  it('cannot exceed the subtotal or be negative', () => {
    expect(() => discountAmount(1000, { kind: 'amount', valuePaise: 1001 })).toThrow(
      'more than the subtotal',
    );
    expect(() => discountAmount(1000, { kind: 'amount', valuePaise: -1 })).toThrow('negative');
    expect(() => discountAmount(1000, { kind: 'percent', bp: 10001 })).toThrow();
    expect(() => discountAmount(1000, { kind: 'amount', valuePaise: 1.5 })).toThrow();
  });
});

describe('totals', () => {
  const s = stay();
  const lines = toBillLines([line(s.id, 'Tea', 4, 2000), line(s.id, 'Veg thali', 2, 15000)]);

  it('adds room charges and food', () => {
    const t = computeTotals({
      nights: 3,
      ratePaise: 200000,
      lines,
      discount: null,
      settings: noTax,
      paidBeforePaise: 0,
      paidNowPaise: 0,
    });
    expect(t.roomChargesPaise).toBe(600000);
    expect(t.foodTotalPaise).toBe(38000);
    expect(t.subtotalPaise).toBe(638000);
    expect(t.totalPaise).toBe(638000);
    expect(t.balancePaise).toBe(638000);
  });

  it('deducts advances and the final payment', () => {
    const t = computeTotals({
      nights: 3,
      ratePaise: 200000,
      lines,
      discount: null,
      settings: noTax,
      paidBeforePaise: 300000,
      paidNowPaise: 338000,
    });
    expect(t.balancePaise).toBe(0);
  });

  it('shows a refund due as a negative balance', () => {
    const t = computeTotals({
      nights: 1,
      ratePaise: 200000,
      lines: [],
      discount: null,
      settings: noTax,
      paidBeforePaise: 500000,
      paidNowPaise: 0,
    });
    expect(t.balancePaise).toBe(-300000);
  });

  it('applies the discount before rounding to the rupee', () => {
    const t = computeTotals({
      nights: 1,
      ratePaise: 199999,
      lines: [],
      discount: { kind: 'percent', bp: 1000 },
      settings: noTax,
      paidBeforePaise: 0,
      paidNowPaise: 0,
    });
    expect(t.discountPaise).toBe(20000); // 19999.9 → 20000
    expect(t.totalPaise).toBe(180000); // 179999 → 180000
    expect(t.roundOffPaise).toBe(1);
  });

  it('rounds down too, and can be switched off', () => {
    const lines2 = toBillLines([line(s.id, 'Odd', 1, 10049)]);
    const on = computeTotals({
      nights: 0,
      ratePaise: 0,
      lines: lines2,
      discount: null,
      settings: noTax,
      paidBeforePaise: 0,
      paidNowPaise: 0,
    });
    expect(on.totalPaise).toBe(10000);
    expect(on.roundOffPaise).toBe(-49);
    const off = computeTotals({
      nights: 0,
      ratePaise: 0,
      lines: lines2,
      discount: null,
      settings: { ...noTax, roundToRupee: false },
      paidBeforePaise: 0,
      paidNowPaise: 0,
    });
    expect(off.totalPaise).toBe(10049);
    expect(off.roundOffPaise).toBe(0);
  });

  it('charges tax only when enabled, on the discounted amount', () => {
    const settings = { taxEnabled: true, taxRateBp: 1200, roundToRupee: false };
    const t = computeTotals({
      nights: 1,
      ratePaise: 100000,
      lines: [],
      discount: { kind: 'amount', valuePaise: 10000 },
      settings,
      paidBeforePaise: 0,
      paidNowPaise: 0,
    });
    expect(t.taxPaise).toBe(10800);
    expect(t.totalPaise).toBe(100800);
    const off = computeTotals({
      nights: 1,
      ratePaise: 100000,
      lines: [],
      discount: null,
      settings: noTax,
      paidBeforePaise: 0,
      paidNowPaise: 0,
    });
    expect(off.taxPaise).toBe(0);
  });
});

describe('lines and payments', () => {
  it('drops removed lines and sorts by time added', () => {
    const s = stay();
    const a = line(s.id, 'Tea', 1, 2000, { addedAt: '2026-12-02 09:00' });
    const b = line(s.id, 'Coffee', 1, 3000, { addedAt: '2026-12-01 09:00' });
    const c = line(s.id, 'Gone', 1, 3000, { voided: true });
    expect(toBillLines([a, b, c]).map((l) => l.itemName)).toEqual(['Coffee', 'Tea']);
  });
  it('rejects zero quantities', () => {
    expect(() => lineAmount(0, 100)).toThrow();
    expect(lineAmount(3, 2050)).toBe(6150);
  });
  it('ignores void payments and nets refunds', () => {
    expect(
      sumPayments([
        payment('s', 1000),
        payment('s', 500, { voided: true }),
        payment('s', -200, { kind: 'refund' }),
      ]),
    ).toBe(800);
  });
});

describe('running summary for the dashboard', () => {
  it('counts nights so far and the balance', () => {
    const s = stay({ checkIn: '2026-12-01' });
    const r = runningSummary(
      s,
      [line(s.id, 'Tea', 2, 2000)],
      [payment(s.id, 100000)],
      '2026-12-04',
    );
    expect(r.nightsSoFar).toBe(3);
    expect(r.runningTotalPaise).toBe(604000);
    expect(r.advancePaise).toBe(100000);
    expect(r.balancePaise).toBe(504000);
  });
  it('shows night 1 on the day of arrival and for future bookings', () => {
    const s = stay({ checkIn: '2026-12-04' });
    expect(runningSummary(s, [], [], '2026-12-04').nightsSoFar).toBe(1);
    expect(runningSummary(s, [], [], '2026-12-01').nightsSoFar).toBe(1);
  });
});
