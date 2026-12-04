import { useState } from 'react';
import { newId } from '@shared/ids';
import type { Stay } from '@shared/types';
import { stamp, useApp } from '../lib/app';
import { addToCart, CartList, cartTotal, MenuGrid, type CartLine } from '../components/MenuPicker';
import { Drawer, Field, FormError, inr } from '../components/ui';

/** Side panel: Add food → tap items → Add to room. Three clicks from the dashboard. */
export function AddFood({ stay, onClose }: { stay: Stay; onClose: () => void }) {
  const { data, today, run, notify } = useApp();
  const [cart, setCart] = useState<CartLine[]>([]);
  const [date, setDate] = useState(today);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (cart.length === 0 || busy) return;
    setBusy(true);
    const at = stamp();
    const err = await run({
      type: 'order.add',
      at,
      lines: cart.map((l) => ({
        id: newId('L'),
        stayId: stay.id,
        billNo: '',
        date,
        itemId: l.itemId,
        itemName: l.itemName,
        qty: l.qty,
        ratePaise: l.ratePaise,
        addedAt: at,
        voided: false,
      })),
    });
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    const count = cart.reduce((s, l) => s + l.qty, 0);
    notify(`${count} item${count === 1 ? '' : 's'} added to room ${stay.roomNumber}`);
    onClose();
  };

  return (
    <Drawer
      title={`Add food · Room ${stay.roomNumber} · ${stay.guestName}`}
      onClose={onClose}
      footer={
        <>
          <span className="spacer muted">
            {cart.length > 0 ? (
              <>
                Total <b className="num">{inr(cartTotal(cart))}</b>
              </>
            ) : (
              'Nothing added yet'
            )}
          </span>
          <button
            type="button"
            className="btn primary"
            disabled={cart.length === 0 || busy}
            onClick={() => void submit()}
          >
            {busy ? 'Adding…' : `Add to room ${stay.roomNumber}`}
          </button>
        </>
      }
    >
      <div className="stack">
        <MenuGrid menu={data.menu} cart={cart} onAdd={(m) => setCart((c) => addToCart(c, m))} />
        <div className="panel">
          <h3>Order</h3>
          <div style={{ marginTop: 'var(--s3)' }}>
            <CartList cart={cart} onChange={setCart} />
          </div>
        </div>
        <div style={{ maxWidth: 260 }}>
          <Field label="Date" hint="Change only if this was for an earlier day.">
            {(p) => (
              <input
                type="date"
                value={date}
                max={today}
                min={stay.checkIn}
                onChange={(e) => setDate(e.target.value)}
                {...p}
              />
            )}
          </Field>
        </div>
        <FormError message={error} />
      </div>
    </Drawer>
  );
}
