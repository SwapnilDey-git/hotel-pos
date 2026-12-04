import { describe, expect, it } from 'vitest';
import { applyOp, DomainError, formatBillNo, replay, type Op } from '@shared/ops';
import {
  billEarlierPayments,
  daySummary,
  missingPrices,
  openStays,
  roomTiles,
  searchBills,
} from '@shared/selectors';
import { nextMenuId, seedData } from '@shared/seed';
import { newId } from '@shared/ids';
import { id, line, payment, pricedData, run, stay } from './fixtures';

const at = '2026-12-04 11:00';

function checkedIn() {
  const s = stay();
  const adv = payment(s.id, 100000, { mode: 'upi' });
  const data = run(pricedData(), { type: 'stay.create', at, stay: s, advance: adv });
  return { data, s };
}

describe('check-in', () => {
  it('creates a stay with its advance', () => {
    const { data, s } = checkedIn();
    expect(data.stays).toHaveLength(1);
    expect(data.payments[0]?.stayId).toBe(s.id);
  });

  it('refuses a room that is already occupied', () => {
    const { data } = checkedIn();
    expect(() => applyOp(data, { type: 'stay.create', at, stay: stay(), advance: null })).toThrow(
      'occupied',
    );
  });

  it('allows a booking for an occupied room, then arrival once it is free', () => {
    const { data, s } = checkedIn();
    const booking = stay({
      status: 'booked',
      checkIn: '2026-12-10',
      expectedCheckOut: '2026-12-12',
    });
    let d = applyOp(data, {
      type: 'stay.create',
      at,
      stay: booking,
      advance: payment(booking.id, 50000),
    });
    expect(() =>
      applyOp(d, { type: 'stay.arrive', at, id: booking.id, date: '2026-12-10' }),
    ).toThrow('occupied');
    d = applyOp(d, {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: null,
      payment: null,
    });
    d = applyOp(d, { type: 'stay.arrive', at, id: booking.id, date: '2026-12-10' });
    expect(d.stays.find((x) => x.id === booking.id)?.status).toBe('in-house');
  });

  it('validates the form', () => {
    const d = pricedData();
    expect(() =>
      applyOp(d, { type: 'stay.create', at, stay: stay({ guestName: ' ' }), advance: null }),
    ).toThrow('guest name');
    expect(() =>
      applyOp(d, { type: 'stay.create', at, stay: stay({ guests: 0 }), advance: null }),
    ).toThrow();
    expect(() =>
      applyOp(d, {
        type: 'stay.create',
        at,
        stay: stay({ expectedCheckOut: '2026-11-01' }),
        advance: null,
      }),
    ).toThrow('before check-in');
    expect(() =>
      applyOp(d, { type: 'stay.create', at, stay: stay({ roomNumber: '999' }), advance: null }),
    ).toThrow('does not exist');
    const s = stay();
    expect(() =>
      applyOp(d, { type: 'stay.create', at, stay: s, advance: payment(s.id, 0) }),
    ).toThrow('more than zero');
    expect(() =>
      applyOp(d, { type: 'stay.create', at, stay: s, advance: payment('other', 100) }),
    ).toThrow('does not match');
  });

  it('keeps the rate captured at check-in when room prices change later', () => {
    const { data, s } = checkedIn();
    const d = applyOp(data, {
      type: 'room.update',
      at,
      number: '101',
      patch: { ratePaise: 999900 },
    });
    expect(d.stays.find((x) => x.id === s.id)?.ratePaise).toBe(200000);
  });
});

describe('a full stay: food, advances, checkout', () => {
  it('produces the right bill and frees the room', () => {
    const { data, s } = checkedIn();
    const d = run(
      data,
      {
        type: 'order.add',
        at,
        lines: [line(s.id, 'Tea', 4, 2000), line(s.id, 'Veg thali', 2, 15000)],
      },
      { type: 'payment.add', at, payment: payment(s.id, 200000, { mode: 'cash' }) },
      {
        type: 'checkout',
        at,
        stayId: s.id,
        billId: id('B'),
        checkOut: '2026-12-04',
        nightsOverride: null,
        discount: { kind: 'amount', valuePaise: 8000 },
        payment: payment(s.id, 330000, { kind: 'settlement', mode: 'card', date: '2026-12-04' }),
      },
    );
    const bill = d.bills[0];
    expect(bill?.number).toBe('KH-0001');
    expect(bill?.nights).toBe(3);
    expect(bill?.roomChargesPaise).toBe(600000);
    expect(bill?.foodTotalPaise).toBe(38000);
    expect(bill?.discountPaise).toBe(8000);
    expect(bill?.totalPaise).toBe(630000);
    expect(bill?.advancePaise).toBe(300000);
    expect(bill?.paidNowPaise).toBe(330000);
    expect(bill?.balancePaise).toBe(0);
    expect(bill?.paymentMode).toBe('card');
    expect(d.stays[0]?.status).toBe('checked-out');
    expect(
      roomTiles(d, openStays(d, '2026-12-04')).find((t) => t.room.number === '101')?.occupant,
    ).toBeNull();
    // Settlement is tied to the bill number.
    expect(d.payments.find((p) => p.kind === 'settlement')?.billNo).toBe('KH-0001');
    // Each advance can be listed on the bill; together they match "Advance paid" exactly.
    const earlier = bill ? billEarlierPayments(d, bill) : [];
    expect(earlier.map((p) => p.amountPaise).sort()).toEqual([100000, 200000]);
    expect(earlier.every((p) => p.kind === 'advance')).toBe(true);
  });

  it('does not itemise advances that no longer add up to the bill', () => {
    const { data, s } = checkedIn();
    const d = applyOp(data, {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: null,
      payment: null,
    });
    const bill = d.bills[0];
    if (!bill) throw new Error('no bill');
    const tampered = { ...d, payments: [...d.payments, payment(s.id, 5000)] };
    expect(billEarlierPayments(tampered, bill)).toEqual([]);
    expect(billEarlierPayments(d, { ...bill, advancePaise: 0 })).toEqual([]);
  });

  it('removes a food line before checkout, not after', () => {
    const { data, s } = checkedIn();
    const l = line(s.id, 'Tea', 1, 2000);
    let d = run(
      data,
      { type: 'order.add', at, lines: [l] },
      { type: 'order.void', at, lineId: l.id },
    );
    expect(d.orders[0]?.voided).toBe(true);
    d = applyOp(d, {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-02',
      nightsOverride: null,
      discount: null,
      payment: null,
    });
    expect(d.bills[0]?.lines).toHaveLength(0);
    expect(() => applyOp(d, { type: 'order.void', at, lineId: l.id })).toThrow('already billed');
    expect(() =>
      applyOp(d, { type: 'order.add', at, lines: [line(s.id, 'Tea', 1, 2000)] }),
    ).toThrow('not checked in');
  });

  it('rejects bad food lines', () => {
    const { data, s } = checkedIn();
    expect(() => applyOp(data, { type: 'order.add', at, lines: [] })).toThrow('at least one');
    expect(() =>
      applyOp(data, { type: 'order.add', at, lines: [line(s.id, 'Tea', 0, 2000)] }),
    ).toThrow('1–999');
  });

  it('uses the nights override', () => {
    const { data, s } = checkedIn();
    const d = applyOp(data, {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: 2,
      discount: null,
      payment: null,
    });
    expect(d.bills[0]?.roomChargesPaise).toBe(400000);
    expect(() =>
      applyOp(data, {
        type: 'checkout',
        at,
        stayId: s.id,
        billId: id('B'),
        checkOut: '2026-11-01',
        nightsOverride: null,
        discount: null,
        payment: null,
      }),
    ).toThrow('before check-in');
    expect(() =>
      applyOp(data, {
        type: 'checkout',
        at,
        stayId: s.id,
        billId: id('B'),
        checkOut: '2026-12-04',
        nightsOverride: null,
        discount: { kind: 'amount', valuePaise: 99999999 },
        payment: null,
      }),
    ).toThrow('more than the subtotal');
  });
});

describe('bills are never edited: cancel and re-issue', () => {
  it('cancelling a room bill reopens the stay and the new bill replaces it', () => {
    const { data, s } = checkedIn();
    let d = applyOp(data, {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: null,
      payment: payment(s.id, 500000, { kind: 'settlement' }),
    });
    const first = structuredClone(d.bills[0]);
    expect(() => applyOp(d, { type: 'bill.cancel', at, billNo: 'KH-0001', reason: '' })).toThrow(
      'reason',
    );
    d = applyOp(d, { type: 'bill.cancel', at, billNo: 'KH-0001', reason: 'Wrong nights' });
    expect(d.stays[0]?.status).toBe('correcting');
    expect(() =>
      applyOp(d, { type: 'bill.cancel', at, billNo: 'KH-0001', reason: 'again' }),
    ).toThrow('already cancelled');
    d = applyOp(d, {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: 2,
      discount: null,
      payment: null,
    });
    const [old, fresh] = d.bills;
    expect(old?.status).toBe('cancelled');
    expect(old?.replacedByBillNo).toBe('KH-0002');
    // Everything else about the old bill is unchanged.
    expect({
      ...old,
      status: first?.status,
      cancelledAt: '',
      cancelReason: '',
      replacedByBillNo: '',
    }).toEqual(first);
    expect(fresh?.replacesBillNo).toBe('KH-0001');
    // Earlier payments (advance + old settlement) are carried as "paid earlier": refund due.
    expect(fresh?.advancePaise).toBe(600000);
    expect(fresh?.balancePaise).toBe(400000 - 600000);
  });

  it('cancelling a walk-in bill voids its payment so day totals stay right', () => {
    const d0 = pricedData();
    const p = payment('', 30000, { kind: 'walk-in', date: '2026-12-04' });
    let d = applyOp(d0, {
      type: 'walkin.issue',
      at,
      billId: id('B'),
      guestName: '',
      phone: '',
      lines: [line('', 'Tea', 3, 2000, { date: '' }), line('', 'Veg thali', 1, 24000)],
      discount: null,
      payment: p,
      replacesBillNo: '',
    });
    expect(d.bills[0]?.kind).toBe('walk-in');
    expect(d.bills[0]?.totalPaise).toBe(30000);
    expect(d.orders.every((o) => o.billNo === 'KH-0001' && o.date)).toBe(true);
    expect(daySummary(d, '2026-12-04').byMode.cash).toBe(30000);
    d = applyOp(d, { type: 'bill.cancel', at, billNo: 'KH-0001', reason: 'Wrong item' });
    expect(daySummary(d, '2026-12-04').totalPaise).toBe(0);
    d = applyOp(d, {
      type: 'walkin.issue',
      at,
      billId: id('B'),
      guestName: 'Table 2',
      phone: '',
      lines: [line('', 'Tea', 3, 2000)],
      discount: null,
      payment: payment('', 6000, { kind: 'walk-in', date: '2026-12-04' }),
      replacesBillNo: 'KH-0001',
    });
    expect(d.bills[0]?.replacedByBillNo).toBe('KH-0002');
    expect(daySummary(d, '2026-12-04').totalPaise).toBe(6000);
    expect(() => applyOp(d, { type: 'order.void', at, lineId: d.orders[0]?.id ?? '' })).toThrow(
      'issued bill',
    );
  });

  it('refuses walk-in lines tied to a room and replacing a live bill', () => {
    const d0 = pricedData();
    expect(() =>
      applyOp(d0, {
        type: 'walkin.issue',
        at,
        billId: 'x',
        guestName: '',
        phone: '',
        lines: [line('S-1', 'Tea', 1, 100)],
        discount: null,
        payment: null,
        replacesBillNo: '',
      }),
    ).toThrow('cannot belong');
    expect(() =>
      applyOp(d0, {
        type: 'walkin.issue',
        at,
        billId: 'x',
        guestName: '',
        phone: '',
        lines: [line('', 'Tea', 1, 100)],
        discount: null,
        payment: null,
        replacesBillNo: 'KH-0009',
      }),
    ).toThrow('cancelled bill');
  });
});

describe('bookings', () => {
  it('cancels a booking with a refund no bigger than the advance', () => {
    const b = stay({ status: 'booked', checkIn: '2026-12-20', expectedCheckOut: '2026-12-22' });
    const d = applyOp(pricedData(), {
      type: 'stay.create',
      at,
      stay: b,
      advance: payment(b.id, 100000),
    });
    expect(() =>
      applyOp(d, {
        type: 'stay.cancelBooking',
        at,
        id: b.id,
        reason: 'Plans changed',
        refund: payment(b.id, -200000, { kind: 'refund' }),
      }),
    ).toThrow('more than the advance');
    const c = applyOp(d, {
      type: 'stay.cancelBooking',
      at,
      id: b.id,
      reason: 'Plans changed',
      refund: payment(b.id, -100000, { kind: 'refund' }),
    });
    expect(c.stays[0]?.status).toBe('cancelled');
    expect(c.stays[0]?.notes).toContain('Plans changed');
    expect(daySummary(c, '2026-12-01').totalPaise).toBe(0);
    expect(() => applyOp(c, { type: 'stay.arrive', at, id: b.id, date: '2026-12-20' })).toThrow(
      'Only a booking',
    );
  });

  it('edits a stay and moves rooms', () => {
    const { data, s } = checkedIn();
    const d = applyOp(data, {
      type: 'stay.update',
      at,
      id: s.id,
      patch: { roomNumber: '301', phone: '1' },
    });
    expect(d.stays[0]?.roomType).toBe('Deluxe room');
    expect(() => applyOp(data, { type: 'stay.update', at, id: 'nope', patch: {} })).toThrow(
      'no longer exists',
    );
  });
});

describe('settings, rooms, menu', () => {
  it('adds, renames, re-prices and deactivates menu items without deleting', () => {
    let d = pricedData();
    const newItem = {
      id: nextMenuId(d.menu),
      name: 'Momo',
      pricePaise: 8000,
      active: true,
      sort: 130,
    };
    expect(newItem.id).toBe('M013');
    d = applyOp(d, { type: 'menu.add', at, item: newItem });
    expect(() =>
      applyOp(d, { type: 'menu.add', at, item: { ...newItem, id: 'M099', name: 'momo' } }),
    ).toThrow('already on the menu');
    d = applyOp(d, {
      type: 'menu.update',
      at,
      id: 'M013',
      patch: { name: 'Veg momo', active: false },
    });
    expect(d.menu.find((m) => m.id === 'M013')).toMatchObject({ name: 'Veg momo', active: false });
    expect(() =>
      applyOp(d, { type: 'menu.update', at, id: 'M013', patch: { name: 'Tea' } }),
    ).toThrow('already');
    expect(() =>
      applyOp(d, { type: 'menu.update', at, id: 'M013', patch: { pricePaise: -1 } }),
    ).toThrow();
  });

  it('adds rooms and refuses to switch off an occupied one', () => {
    const { data } = checkedIn();
    const d = applyOp(data, {
      type: 'room.add',
      at,
      room: { number: '401', type: 'Deluxe room', ratePaise: 400000, active: true },
    });
    expect(d.rooms).toHaveLength(7);
    expect(() =>
      applyOp(d, {
        type: 'room.add',
        at,
        room: { number: '401', type: 'Deluxe room', ratePaise: 1, active: true },
      }),
    ).toThrow('already exists');
    expect(() =>
      applyOp(d, { type: 'room.update', at, number: '101', patch: { active: false } }),
    ).toThrow('has a guest');
  });

  it('validates settings', () => {
    const d = seedData();
    expect(
      applyOp(d, { type: 'settings.update', at, patch: { taxEnabled: true, taxRateBp: 1200 } })
        .settings.taxEnabled,
    ).toBe(true);
    expect(() =>
      applyOp(d, { type: 'settings.update', at, patch: { billPrefix: 'kh' } }),
    ).toThrow();
    expect(() => applyOp(d, { type: 'settings.update', at, patch: { hotelName: '' } })).toThrow();
  });

  it('reports what still needs a price', () => {
    expect(missingPrices(seedData()).menuCount).toBe(12);
    expect(missingPrices(pricedData()).rooms).toHaveLength(0);
  });
});

describe('replay and search', () => {
  it('skips ops that no longer apply and reports them', () => {
    const s = stay();
    const ops: Op[] = [
      { type: 'stay.create', at, stay: s, advance: null },
      { type: 'stay.create', at, stay: stay(), advance: null }, // same room: rejected
    ];
    const { data, rejected } = replay(pricedData(), ops);
    expect(data.stays).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toContain('occupied');
  });

  it('finds bills by number, name, phone and date', () => {
    const { data, s } = checkedIn();
    const d = applyOp(data, {
      type: 'checkout',
      at,
      stayId: s.id,
      billId: id('B'),
      checkOut: '2026-12-04',
      nightsOverride: null,
      discount: null,
      payment: null,
    });
    expect(searchBills(d.bills, 'kh-0001', '')).toHaveLength(1);
    expect(searchBills(d.bills, 'pema', '')).toHaveLength(1);
    expect(searchBills(d.bills, '12345', '')).toHaveLength(1);
    expect(searchBills(d.bills, '101', '')).toHaveLength(1);
    expect(searchBills(d.bills, '', '2026-12-04')).toHaveLength(1);
    expect(searchBills(d.bills, '', '2026-12-05')).toHaveLength(0);
    expect(searchBills(d.bills, 'nobody', '')).toHaveLength(0);
  });

  it('formats bill numbers and ids', () => {
    expect(formatBillNo('KH', 7)).toBe('KH-0007');
    expect(formatBillNo('KH', 12345)).toBe('KH-12345');
    expect(newId('S')).toMatch(/^S-[0-9A-Z]{8}$/);
    expect(new DomainError('x')).toBeInstanceOf(Error);
  });
});
