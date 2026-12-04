import { useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { computeNights } from '@shared/billing';
import { formatDate } from '@shared/dates';
import { newId } from '@shared/ids';
import { paiseToInput } from '@shared/money';
import type { Op } from '@shared/ops';
import type { PaymentMode } from '@shared/types';
import { stamp, useApp } from '../lib/app';
import { makePayment, readDiscount, readMoney, type DiscountKind } from '../lib/forms';
import { previewBill } from '../lib/preview';
import { billEarlierPayments } from '@shared/selectors';
import { BillSheet } from '../components/BillSheet';
import { Field, FormError, inr, ModeChooser, MoneyInput, Segmented } from '../components/ui';

export function Checkout({ id }: { id: string }) {
  const { data, today, go, run, notify } = useApp();
  const stay = data.stays.find((s) => s.id === id);
  const billId = useRef(newId('B')).current;

  const [checkOut, setCheckOut] = useState(() =>
    stay && today < stay.checkIn ? stay.checkIn : today,
  );
  const [overrideOn, setOverrideOn] = useState(false);
  const [nightsText, setNightsText] = useState('');
  const [discKind, setDiscKind] = useState<DiscountKind>('amount');
  const [discText, setDiscText] = useState('');
  const [paidText, setPaidText] = useState<string | null>(null);
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const calendarNights = useMemo(() => {
    if (!stay) return 1;
    try {
      return computeNights(stay.checkIn, checkOut);
    } catch {
      return 1;
    }
  }, [stay, checkOut]);

  const nightsOverride = overrideOn && nightsText.trim() !== '' ? Number(nightsText) : null;
  const disc = readDiscount(discKind, discText);

  // First pass without a payment, to learn the balance to collect.
  const base = stay
    ? previewBill(data, {
        type: 'checkout',
        at: stamp(),
        stayId: stay.id,
        billId,
        checkOut,
        nightsOverride,
        discount: disc.discount,
        payment: null,
      })
    : null;

  const due = base?.bill ? Math.max(0, base.bill.balancePaise) : 0;
  const paidInput = paidText ?? (due > 0 ? paiseToInput(due) : '');
  const paid = readMoney(paidInput, { label: 'Amount received' });

  const buildOp = (): Op | null => {
    if (!stay) return null;
    const at = stamp();
    return {
      type: 'checkout',
      at,
      stayId: stay.id,
      billId,
      checkOut,
      nightsOverride,
      discount: disc.discount,
      payment:
        paid.paise > 0
          ? makePayment({
              stayId: stay.id,
              kind: 'settlement',
              date: today,
              amountPaise: paid.paise,
              mode,
              note,
              at,
            })
          : null,
    };
  };

  const fullOp = buildOp();
  const preview = fullOp && !disc.error && !paid.error ? previewBill(data, fullOp) : null;
  const over =
    !paid.error && paid.paise > due
      ? `Amount received is more than the ${inr(due)} due. Enter the amount due and give change separately.`
      : '';
  const problem = disc.error || paid.error || over || base?.error || preview?.error || '';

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

  const issue = async () => {
    if (busy || problem) return;
    const op = buildOp();
    if (!op) return;
    setBusy(true);
    const err = await run(op);
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    notify(`Bill issued. Room ${stay.roomNumber} is free.`);
    const issued = preview?.bill?.number;
    if (issued) go({ name: 'bill', number: issued, fresh: true });
    else go({ name: 'bills' });
  };

  const bill = preview?.bill ?? base?.bill ?? null;
  const balanceAfter = preview?.bill?.balancePaise ?? 0;

  return (
    <>
      <div className="page-head">
        <div>
          <button
            type="button"
            className="btn ghost sm back"
            onClick={() => go({ name: 'stay', id: stay.id })}
          >
            <ArrowLeft size={18} aria-hidden="true" /> Room {stay.roomNumber}
          </button>
          <h1>
            {stay.status === 'correcting' ? 'Corrected bill' : 'Check out'} · {stay.guestName}
          </h1>
          <p className="status-line">
            Room {stay.roomNumber} · {stay.roomType} · checked in {formatDate(stay.checkIn)}
            {stay.status === 'correcting' && ` · replaces cancelled bill ${stay.billNo}`}
          </p>
        </div>
      </div>

      <div className="split checkout">
        <div className="stack">
          <section className="panel" aria-labelledby="n-h">
            <h2 id="n-h">Nights</h2>
            <div className="form-grid">
              <Field label="Check-out date">
                {(p) => (
                  <input
                    {...p}
                    type="date"
                    value={checkOut}
                    min={stay.checkIn}
                    onChange={(e) => setCheckOut(e.target.value)}
                  />
                )}
              </Field>
              <div className="field">
                <span className="label">Nights charged</span>
                <p className="big-number">
                  {nightsOverride ?? calendarNights}
                  <span className="muted small"> × {inr(stay.ratePaise)}</span>
                </p>
              </div>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={overrideOn}
                onChange={(e) => setOverrideOn(e.target.checked)}
              />
              Change the number of nights
            </label>
            {overrideOn && (
              <div style={{ maxWidth: 220 }}>
                <Field
                  label="Nights to charge"
                  hint={`Calendar nights: ${calendarNights}. Use 0 for day use.`}
                >
                  {(p) => (
                    <input
                      {...p}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={365}
                      value={nightsText}
                      onChange={(e) => setNightsText(e.target.value)}
                      autoFocus
                    />
                  )}
                </Field>
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="d-h">
            <h2 id="d-h">Discount (optional)</h2>
            <div className="row wrap">
              <Segmented
                label="Discount type"
                value={discKind}
                onChange={setDiscKind}
                options={[
                  { value: 'amount', label: '₹ Amount' },
                  { value: 'percent', label: '% Percent' },
                ]}
              />
              <div style={{ flex: '1 1 160px', maxWidth: 220 }}>
                <Field
                  label={discKind === 'amount' ? 'Discount in ₹' : 'Discount in %'}
                  error={disc.error}
                >
                  {(p) =>
                    discKind === 'amount' ? (
                      <MoneyInput {...p} value={discText} onChange={setDiscText} placeholder="0" />
                    ) : (
                      <input
                        {...p}
                        inputMode="decimal"
                        value={discText}
                        onChange={(e) => setDiscText(e.target.value)}
                        placeholder="0"
                      />
                    )
                  }
                </Field>
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="p-h">
            <h2 id="p-h">Payment</h2>
            <dl className="kv">
              <dt>Total</dt>
              <dd className="num">{inr(base?.bill?.totalPaise ?? 0)}</dd>
              <dt>Advance paid</dt>
              <dd className="num">− {inr(base?.bill?.advancePaise ?? 0)}</dd>
            </dl>
            <div className={`stat-big ${(base?.bill?.balancePaise ?? 0) > 0 ? 'due' : 'ok'}`}>
              <span>
                {(base?.bill?.balancePaise ?? 0) < 0 ? 'Refund due to guest' : 'To collect'}
              </span>
              <b className="num">{inr(Math.abs(base?.bill?.balancePaise ?? 0))}</b>
            </div>
            <div className="form-grid">
              <Field
                label="Amount received now"
                error={paid.error || over}
                hint={due === 0 ? 'Nothing to collect.' : undefined}
              >
                {(p) => <MoneyInput {...p} value={paidInput} onChange={(v) => setPaidText(v)} />}
              </Field>
              <Field label="Note (optional)">
                {(p) => <input {...p} value={note} onChange={(e) => setNote(e.target.value)} />}
              </Field>
            </div>
            {paid.paise > 0 && <ModeChooser value={mode} onChange={setMode} />}
            {preview?.bill && balanceAfter !== 0 && (
              <p className={`callout ${balanceAfter > 0 ? '' : 'ok'}`} role="status">
                {balanceAfter > 0
                  ? `${inr(balanceAfter)} will still be due on the bill.`
                  : `Refund ${inr(-balanceAfter)} to the guest. The bill will show it.`}
              </p>
            )}
          </section>

          <FormError message={error || problem} />
          <div className="row end">
            <button
              type="button"
              className="btn ghost"
              onClick={() => go({ name: 'stay', id: stay.id })}
            >
              Back
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy || Boolean(problem)}
              onClick={() => void issue()}
            >
              {busy ? 'Issuing…' : 'Issue bill and free the room'}
            </button>
          </div>
        </div>

        <div className="preview-col" aria-label="Bill preview">
          <p className="muted small">Preview — exactly what will print</p>
          <div className="bill-scale">
            {bill && (
              <BillSheet
                bill={bill}
                settings={data.settings}
                earlier={billEarlierPayments(data, bill)}
                preview
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
}
