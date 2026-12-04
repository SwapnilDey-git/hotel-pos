import { useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { newId } from '@shared/ids';
import { paiseToInput } from '@shared/money';
import type { Op } from '@shared/ops';
import type { PaymentMode } from '@shared/types';
import { stamp, useApp } from '../lib/app';
import { makePayment, phoneError, readDiscount, readMoney, type DiscountKind } from '../lib/forms';
import { previewBill } from '../lib/preview';
import { addToCart, CartList, MenuGrid, type CartLine } from '../components/MenuPicker';
import { Field, FormError, inr, ModeChooser, MoneyInput, Segmented } from '../components/ui';

/** Restaurant bill for someone not staying: pick items, take payment, print. */
export function WalkIn({ replaces }: { replaces?: string }) {
  const { data, today, go, run, notify } = useApp();
  const old = replaces ? data.bills.find((b) => b.number === replaces) : undefined;
  const billId = useRef(newId('B')).current;

  const [cart, setCart] = useState<CartLine[]>(() =>
    old
      ? old.lines.map((l, i) => ({
          itemId: `old-${i}`,
          itemName: l.itemName,
          ratePaise: l.ratePaise,
          qty: l.qty,
        }))
      : [],
  );
  const [name, setName] = useState(old?.guestName ?? '');
  const [phone, setPhone] = useState(old?.phone ?? '');
  const [discKind, setDiscKind] = useState<DiscountKind>('amount');
  const [discText, setDiscText] = useState('');
  const [paidText, setPaidText] = useState<string | null>(null);
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const disc = readDiscount(discKind, discText);

  const opFor = (paidPaise: number): Op => {
    const at = stamp();
    return {
      type: 'walkin.issue',
      at,
      billId,
      guestName: name.trim(),
      phone: phone.trim(),
      lines: cart.map((l) => ({
        id: newId('L'),
        stayId: '',
        billNo: '',
        date: today,
        itemId: l.itemId.startsWith('old-') ? '' : l.itemId,
        itemName: l.itemName,
        qty: l.qty,
        ratePaise: l.ratePaise,
        addedAt: at,
        voided: false,
      })),
      discount: disc.discount,
      payment:
        paidPaise > 0
          ? makePayment({
              stayId: '',
              kind: 'walk-in',
              date: today,
              amountPaise: paidPaise,
              mode,
              note: '',
              at,
            })
          : null,
      replacesBillNo: replaces ?? '',
    };
  };

  const base = cart.length > 0 && !disc.error ? previewBill(data, opFor(0)) : null;
  const total = base?.bill?.totalPaise ?? 0;
  const paidInput = paidText ?? (total > 0 ? paiseToInput(total) : '');
  const paid = readMoney(paidInput, { label: 'Amount received' });
  const pe = phoneError(phone);
  const over =
    !paid.error && base?.bill && paid.paise > total
      ? 'Amount received is more than the total. Enter the bill amount and give change separately.'
      : '';
  const problem = disc.error || paid.error || over || pe || base?.error || '';
  const balance = total - paid.paise;

  const issue = async () => {
    if (busy || problem || cart.length === 0) return;
    setBusy(true);
    const op = opFor(paid.paise);
    const preview = previewBill(data, op);
    const err = await run(op);
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    notify('Restaurant bill issued');
    if (preview.bill) go({ name: 'bill', number: preview.bill.number, fresh: true });
    else go({ name: 'bills' });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <button type="button" className="btn ghost sm back" onClick={() => go({ name: 'rooms' })}>
            <ArrowLeft size={18} aria-hidden="true" /> Rooms
          </button>
          <h1>Restaurant bill</h1>
          <p className="status-line">
            {replaces
              ? `Corrected bill for cancelled ${replaces}`
              : 'For guests who are not staying. Room guests: use Add food on their room.'}
          </p>
        </div>
      </div>

      <div className="split">
        <section className="panel" aria-labelledby="m-h">
          <h2 id="m-h">Menu</h2>
          <div style={{ marginTop: 'var(--s3)' }}>
            <MenuGrid menu={data.menu} cart={cart} onAdd={(m) => setCart((c) => addToCart(c, m))} />
          </div>
        </section>

        <aside className="panel summary-panel" aria-labelledby="o-h">
          <h2 id="o-h">Order</h2>
          <CartList cart={cart} onChange={setCart} />

          <div className="form-grid tight">
            <Field label="Name (optional)">
              {(p) => (
                <input
                  {...p}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="off"
                />
              )}
            </Field>
            <Field label="Phone (optional)" error={pe}>
              {(p) => (
                <input
                  {...p}
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  autoComplete="off"
                />
              )}
            </Field>
          </div>

          <div className="field">
            <span className="label">Discount (optional)</span>
            <div className="row wrap">
              <Segmented
                label="Discount type"
                value={discKind}
                onChange={setDiscKind}
                options={[
                  { value: 'amount', label: '₹' },
                  { value: 'percent', label: '%' },
                ]}
              />
              <input
                aria-label={discKind === 'amount' ? 'Discount in rupees' : 'Discount in percent'}
                inputMode="decimal"
                value={discText}
                onChange={(e) => setDiscText(e.target.value)}
                placeholder="0"
                style={{ flex: '1 1 100px', maxWidth: 160 }}
              />
            </div>
            {disc.error && <span className="err">{disc.error}</span>}
          </div>

          <dl className="kv">
            <dt>Subtotal</dt>
            <dd className="num">{inr(base?.bill?.subtotalPaise ?? 0)}</dd>
            {(base?.bill?.discountPaise ?? 0) > 0 && (
              <>
                <dt>Discount</dt>
                <dd className="num">− {inr(base?.bill?.discountPaise ?? 0)}</dd>
              </>
            )}
          </dl>
          <div className="stat-big due">
            <span>Total</span>
            <b className="num">{inr(total)}</b>
          </div>

          <Field
            label="Amount received"
            error={paid.error || over}
            hint={balance > 0 && !paid.error ? `${inr(balance)} will be left unpaid` : undefined}
          >
            {(p) => <MoneyInput {...p} value={paidInput} onChange={(v) => setPaidText(v)} />}
          </Field>
          {paid.paise > 0 && <ModeChooser value={mode} onChange={setMode} />}

          <FormError message={error || (cart.length > 0 ? problem : '')} />
          <button
            type="button"
            className="btn primary block"
            disabled={busy || cart.length === 0 || Boolean(problem)}
            onClick={() => void issue()}
          >
            {busy ? 'Issuing…' : 'Issue bill'}
          </button>
        </aside>
      </div>
    </>
  );
}
