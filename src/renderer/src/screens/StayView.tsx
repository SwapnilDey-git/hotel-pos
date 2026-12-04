import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  LogIn,
  LogOut,
  Pencil,
  Trash2,
  UtensilsCrossed,
  Wallet,
  XCircle,
} from 'lucide-react';
import { formatDate, formatStamp } from '@shared/dates';
import { lineAmount, runningSummary } from '@shared/billing';
import { paiseToInput } from '@shared/money';
import { PAYMENT_MODE_LABEL, type PaymentMode, type Stay } from '@shared/types';
import { isWeb, stamp, useApp } from '../lib/app';
import { makePayment, phoneError, readMoney } from '../lib/forms';
import { Dialog, Field, FormError, inr, ModeChooser, MoneyInput, Stepper } from '../components/ui';
import { AddFood } from './AddFood';

const STATUS_LABEL: Record<Stay['status'], string> = {
  booked: 'Booking',
  'in-house': 'In room',
  correcting: 'Bill being corrected',
  'checked-out': 'Checked out',
  cancelled: 'Booking cancelled',
};

function EditDetails({ stay, onClose }: { stay: Stay; onClose: () => void }) {
  const { run, notify } = useApp();
  const [name, setName] = useState(stay.guestName);
  const [phone, setPhone] = useState(stay.phone);
  const [idProof, setIdProof] = useState(stay.idProof);
  const [guests, setGuests] = useState(stay.guests);
  const [checkOut, setCheckOut] = useState(stay.expectedCheckOut);
  const [error, setError] = useState('');

  const save = async () => {
    if (!name.trim()) return setError('Enter the guest name');
    const pe = phoneError(phone);
    if (pe) return setError(pe);
    const err = await run({
      type: 'stay.update',
      at: stamp(),
      id: stay.id,
      patch: {
        guestName: name.trim(),
        phone: phone.trim(),
        idProof: idProof.trim(),
        guests,
        expectedCheckOut: checkOut,
      },
    });
    if (err) return setError(err);
    notify('Details saved');
    onClose();
  };

  return (
    <Dialog title="Edit guest details" onClose={onClose}>
      <div className="stack">
        <Field label="Guest name">
          {(p) => (
            <input {...p} value={name} onChange={(e) => setName(e.target.value)} data-autofocus />
          )}
        </Field>
        <Field label="Phone">
          {(p) => (
            <input {...p} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          )}
        </Field>
        {!isWeb() && (
          <Field label="ID proof (optional)">
            {(p) => <input {...p} value={idProof} onChange={(e) => setIdProof(e.target.value)} />}
          </Field>
        )}
        <div className="field">
          <span className="label">Number of guests</span>
          <Stepper value={guests} onChange={setGuests} label="guests" min={1} max={20} />
        </div>
        <Field label="Expected check-out">
          {(p) => (
            <input
              {...p}
              type="date"
              min={stay.checkIn}
              value={checkOut}
              onChange={(e) => setCheckOut(e.target.value)}
            />
          )}
        </Field>
        <FormError message={error} />
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void save()}>
            Save
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function TakeAdvance({ stay, onClose }: { stay: Stay; onClose: () => void }) {
  const { run, notify, today } = useApp();
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const save = async () => {
    const m = readMoney(amount, { required: true, label: 'Amount' });
    if (m.error) return setError(m.error);
    if (m.paise === 0) return setError('Amount must be more than zero');
    const at = stamp();
    const err = await run({
      type: 'payment.add',
      at,
      payment: makePayment({
        stayId: stay.id,
        kind: 'advance',
        date: today,
        amountPaise: m.paise,
        mode,
        note,
        at,
      }),
    });
    if (err) return setError(err);
    notify(`Advance of ${inr(m.paise)} recorded`);
    onClose();
  };

  return (
    <Dialog title={`Take advance · ${stay.guestName}`} onClose={onClose}>
      <div className="stack">
        <Field label="Amount" error={error}>
          {(p) => <MoneyInput {...p} value={amount} onChange={setAmount} autoFocus />}
        </Field>
        <ModeChooser value={mode} onChange={setMode} />
        <Field label="Note (optional)">
          {(p) => <input {...p} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void save()}>
            Record advance
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function CancelBooking({ stay, held, onClose }: { stay: Stay; held: number; onClose: () => void }) {
  const { run, notify, today, go } = useApp();
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState(held > 0 ? paiseToInput(held) : '');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [error, setError] = useState('');

  const save = async () => {
    if (!reason.trim()) return setError('Write a short reason');
    const r = readMoney(refund, { label: 'Refund' });
    if (r.error) return setError(r.error);
    if (r.paise > held) return setError(`Refund cannot be more than the advance (${inr(held)})`);
    const at = stamp();
    const err = await run({
      type: 'stay.cancelBooking',
      at,
      id: stay.id,
      reason: reason.trim(),
      refund:
        r.paise > 0
          ? makePayment({
              stayId: stay.id,
              kind: 'refund',
              date: today,
              amountPaise: -r.paise,
              mode,
              note: 'Booking cancelled',
              at,
            })
          : null,
    });
    if (err) return setError(err);
    notify(`Booking for ${stay.guestName} cancelled`);
    go({ name: 'rooms' });
  };

  return (
    <Dialog title="Cancel this booking?" onClose={onClose}>
      <div className="stack">
        <p>
          The booking stays in the records as cancelled. Advance received:{' '}
          <b className="num">{inr(held)}</b>.
        </p>
        <Field label="Reason">
          {(p) => (
            <input
              {...p}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-autofocus
            />
          )}
        </Field>
        {held > 0 && (
          <>
            <Field label="Refund to guest" hint="Leave 0 if the advance is kept.">
              {(p) => <MoneyInput {...p} value={refund} onChange={setRefund} />}
            </Field>
            <ModeChooser value={mode} onChange={setMode} legend="Refund paid by" />
          </>
        )}
        <FormError message={error} />
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>
            Keep booking
          </button>
          <button type="button" className="btn danger" onClick={() => void save()}>
            Cancel booking
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function StayView({ id }: { id: string }) {
  const { data, today, go, run, notify } = useApp();
  const [dialog, setDialog] = useState<'' | 'edit' | 'advance' | 'cancel' | 'food'>('');
  const [error, setError] = useState('');
  const stay = data.stays.find((s) => s.id === id);

  const lines = useMemo(
    () => data.orders.filter((o) => o.stayId === id && !o.voided),
    [data.orders, id],
  );
  const payments = useMemo(() => data.payments.filter((p) => p.stayId === id), [data.payments, id]);

  if (!stay) {
    return (
      <div className="empty">
        <h3>Stay not found</h3>
        <button type="button" className="btn" onClick={() => go({ name: 'rooms' })}>
          Back to rooms
        </button>
      </div>
    );
  }

  const open = stay.status === 'in-house' || stay.status === 'correcting';
  const summary = runningSummary(stay, lines, payments, today);
  const roomBusy = data.stays.some(
    (s) => s.id !== stay.id && s.status === 'in-house' && s.roomNumber === stay.roomNumber,
  );

  const removeLine = async (lineId: string, name: string) => {
    const err = await run({ type: 'order.void', at: stamp(), lineId });
    if (err) setError(err);
    else notify(`${name} removed`);
  };

  const arrive = async () => {
    const err = await run({ type: 'stay.arrive', at: stamp(), id: stay.id, date: today });
    if (err) setError(err);
    else notify(`${stay.guestName} checked in to room ${stay.roomNumber}`);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <button type="button" className="btn ghost sm back" onClick={() => go({ name: 'rooms' })}>
            <ArrowLeft size={18} aria-hidden="true" /> Rooms
          </button>
          <h1>
            Room {stay.roomNumber} · {stay.guestName}
          </h1>
          <p className="status-line">
            <span className={`tag ${stay.status === 'correcting' ? 'due' : ''}`}>
              {STATUS_LABEL[stay.status]}
            </span>{' '}
            {stay.roomType} · {formatDate(stay.checkIn)} → {formatDate(stay.expectedCheckOut)} ·{' '}
            {stay.guests} guest{stay.guests > 1 ? 's' : ''}
          </p>
        </div>
        <div className="actions">
          {open && (
            <>
              <button type="button" className="btn" onClick={() => setDialog('food')}>
                <UtensilsCrossed size={20} aria-hidden="true" /> Add food
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => go({ name: 'checkout', id: stay.id })}
              >
                <LogOut size={20} aria-hidden="true" />{' '}
                {stay.status === 'correcting' ? 'Issue corrected bill' : 'Check out'}
              </button>
            </>
          )}
          {stay.status === 'booked' && (
            <button
              type="button"
              className="btn primary"
              disabled={roomBusy}
              onClick={() => void arrive()}
            >
              <LogIn size={20} aria-hidden="true" /> Guest arrived
            </button>
          )}
          {stay.billNo && (
            <button
              type="button"
              className="btn"
              onClick={() => go({ name: 'bill', number: stay.billNo })}
            >
              View bill {stay.billNo}
            </button>
          )}
        </div>
      </div>

      {roomBusy && stay.status === 'booked' && (
        <p className="callout" role="note">
          Room {stay.roomNumber} is still occupied. Check that guest out before marking this guest
          as arrived.
        </p>
      )}
      <FormError message={error} />

      <div className="split">
        <div className="stack">
          <section className="panel" aria-labelledby="food-h">
            <div className="section-title">
              <h2 id="food-h">Food &amp; drinks</h2>
              <span className="muted num">{inr(summary.foodTotalPaise)}</span>
            </div>
            {lines.length === 0 ? (
              <p className="muted">Nothing ordered yet.</p>
            ) : (
              <table className="list">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Item</th>
                    <th className="r">Qty</th>
                    <th className="r">Amount</th>
                    {open && (
                      <th className="r">
                        <span className="sr-only">Remove</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {lines
                    .slice()
                    .sort(
                      (a, b) => a.date.localeCompare(b.date) || a.addedAt.localeCompare(b.addedAt),
                    )
                    .map((l) => (
                      <tr key={l.id}>
                        <td>{formatDate(l.date)}</td>
                        <td>{l.itemName}</td>
                        <td className="r">{l.qty}</td>
                        <td className="r num">{inr(lineAmount(l.qty, l.ratePaise))}</td>
                        {open && (
                          <td className="r">
                            <button
                              type="button"
                              className="btn ghost sm"
                              aria-label={`Remove ${l.qty} ${l.itemName}`}
                              onClick={() => void removeLine(l.id, l.itemName)}
                            >
                              <Trash2 size={18} aria-hidden="true" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="panel" aria-labelledby="pay-h">
            <div className="section-title">
              <h2 id="pay-h">Payments</h2>
              {(open || stay.status === 'booked') && (
                <button type="button" className="btn sm" onClick={() => setDialog('advance')}>
                  <Wallet size={18} aria-hidden="true" /> Take advance
                </button>
              )}
            </div>
            {payments.length === 0 ? (
              <p className="muted">No advance taken.</p>
            ) : (
              <table className="list">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Type</th>
                    <th>Mode</th>
                    <th className="r">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} className={p.voided ? 'voided' : undefined}>
                      <td>{formatStamp(p.recordedAt)}</td>
                      <td>
                        {p.kind === 'advance'
                          ? 'Advance'
                          : p.kind === 'refund'
                            ? 'Refund'
                            : 'Payment'}
                        {p.note && <div className="muted small">{p.note}</div>}
                      </td>
                      <td>{PAYMENT_MODE_LABEL[p.mode]}</td>
                      <td className="r num">{inr(p.amountPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <aside className="panel summary-panel" aria-labelledby="run-h">
          <h2 id="run-h">{open ? 'Running bill' : 'Summary'}</h2>
          <dl className="kv">
            <dt>
              Room ({summary.nightsSoFar} night{summary.nightsSoFar > 1 ? 's' : ''} ×{' '}
              {inr(stay.ratePaise)})
            </dt>
            <dd className="num">{inr(summary.roomChargesPaise)}</dd>
            <dt>Food &amp; drinks</dt>
            <dd className="num">{inr(summary.foodTotalPaise)}</dd>
            <dt>Running total</dt>
            <dd className="num">
              <b>{inr(summary.runningTotalPaise)}</b>
            </dd>
            <dt>Paid so far</dt>
            <dd className="num">{inr(summary.advancePaise)}</dd>
          </dl>
          <div className={`stat-big ${summary.balancePaise > 0 ? 'due' : 'ok'}`}>
            <span>{summary.balancePaise < 0 ? 'In credit' : 'Balance'}</span>
            <b className="num">{inr(Math.abs(summary.balancePaise))}</b>
          </div>
          <dl className="kv small">
            <dt>Phone</dt>
            <dd>{stay.phone || '—'}</dd>
            {stay.idProof && (
              <>
                <dt>ID proof</dt>
                <dd>{stay.idProof}</dd>
              </>
            )}
            {stay.notes && (
              <>
                <dt>Notes</dt>
                <dd>{stay.notes}</dd>
              </>
            )}
          </dl>
          {(open || stay.status === 'booked') && (
            <button type="button" className="btn block" onClick={() => setDialog('edit')}>
              <Pencil size={18} aria-hidden="true" /> Edit details
            </button>
          )}
          {stay.status === 'booked' && (
            <button
              type="button"
              className="btn ghost danger-text block"
              onClick={() => setDialog('cancel')}
            >
              <XCircle size={18} aria-hidden="true" /> Cancel booking
            </button>
          )}
        </aside>
      </div>

      {dialog === 'edit' && <EditDetails stay={stay} onClose={() => setDialog('')} />}
      {dialog === 'advance' && <TakeAdvance stay={stay} onClose={() => setDialog('')} />}
      {dialog === 'cancel' && (
        <CancelBooking stay={stay} held={summary.advancePaise} onClose={() => setDialog('')} />
      )}
      {dialog === 'food' && <AddFood stay={stay} onClose={() => setDialog('')} />}
    </>
  );
}
