import { describe, expect, it } from 'vitest';
import {
  formatINR,
  paiseToInput,
  paiseToRupeesNumber,
  parsePercent,
  parseRupees,
  percentOf,
  roundToStep,
  rupeesNumberToPaise,
} from '@shared/money';
import {
  addDays,
  daysBetween,
  formatDate,
  formatStamp,
  isISODate,
  localDate,
  localStamp,
} from '@shared/dates';

describe('money', () => {
  it('parses what staff type into paise', () => {
    expect(parseRupees('150')).toBe(15000);
    expect(parseRupees('1,250.5')).toBe(125050);
    expect(parseRupees('₹ 99.90')).toBe(9990);
    expect(parseRupees('0.07')).toBe(7);
    expect(parseRupees('-20')).toBe(-2000);
  });

  it('rejects junk and more than 2 decimals', () => {
    expect(() => parseRupees('')).toThrow('Enter an amount');
    expect(() => parseRupees('abc')).toThrow();
    expect(() => parseRupees('1.234')).toThrow();
    expect(() => parseRupees('1e5')).toThrow();
  });

  it('formats with Indian grouping', () => {
    expect(formatINR(0)).toBe('₹0.00');
    expect(formatINR(123456789)).toBe('₹12,34,567.89');
    expect(formatINR(100000)).toBe('₹1,000.00');
    expect(formatINR(-5050)).toBe('−₹50.50');
    expect(formatINR(1234500, { symbol: false, decimals: false })).toBe('12,345');
  });

  it('round-trips rupees in the workbook without float drift', () => {
    for (const p of [1, 10, 99, 12345, 9999999, 33, 70, 110]) {
      expect(rupeesNumberToPaise(paiseToRupeesNumber(p))).toBe(p);
    }
    expect(rupeesNumberToPaise(0.1 + 0.2)).toBe(30);
    expect(() => rupeesNumberToPaise(Number.NaN)).toThrow();
  });

  it('rounds half away from zero', () => {
    expect(roundToStep(12350, 100)).toBe(12400);
    expect(roundToStep(12349, 100)).toBe(12300);
    expect(roundToStep(-12350, 100)).toBe(-12400);
    expect(percentOf(1005, 1000)).toBe(101); // 100.5 → 101
    expect(percentOf(1004, 1000)).toBe(100);
    expect(percentOf(-1005, 1000)).toBe(-101);
    expect(() => percentOf(100, 12.5)).toThrow();
  });

  it('parses percents to basis points', () => {
    expect(parsePercent('10')).toBe(1000);
    expect(parsePercent('12.5%')).toBe(1250);
    expect(() => parsePercent('ten')).toThrow();
  });

  it('pre-fills inputs', () => {
    expect(paiseToInput(15000)).toBe('150');
    expect(paiseToInput(15050)).toBe('150.50');
    expect(paiseToInput(5)).toBe('0.05');
  });
});

describe('dates', () => {
  it('validates real calendar dates', () => {
    expect(isISODate('2026-12-04')).toBe(true);
    expect(isISODate('2026-02-30')).toBe(false);
    expect(isISODate('04-12-2026')).toBe(false);
  });

  it('counts calendar days across months, years and DST-free', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2026-12-04', '2026-12-01')).toBe(-3);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(() => daysBetween('bad', '2026-01-01')).toThrow();
  });

  it('formats for people', () => {
    expect(formatDate('2026-12-04')).toBe('04 Dec 2026');
    expect(formatDate('nope')).toBe('nope');
    expect(formatStamp('2026-12-04 14:05')).toBe('04 Dec 2026, 2:05 pm');
    expect(formatStamp('2026-12-04 00:30')).toBe('04 Dec 2026, 12:30 am');
    expect(formatStamp('2026-12-04')).toBe('04 Dec 2026');
    const d = new Date(2026, 11, 4, 9, 7);
    expect(localDate(d)).toBe('2026-12-04');
    expect(localStamp(d)).toBe('2026-12-04 09:07');
  });
});
