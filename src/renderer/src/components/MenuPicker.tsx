import { Trash2 } from 'lucide-react';
import { lineAmount } from '@shared/billing';
import type { MenuItem } from '@shared/types';
import { inr, Stepper } from './ui';

export interface CartLine {
  itemId: string;
  itemName: string;
  ratePaise: number;
  qty: number;
}

export function cartTotal(cart: readonly CartLine[]): number {
  return cart.reduce((s, l) => s + lineAmount(l.qty, l.ratePaise), 0);
}

export function addToCart(cart: CartLine[], item: MenuItem): CartLine[] {
  const found = cart.find((l) => l.itemId === item.id);
  if (found)
    return cart.map((l) => (l.itemId === item.id ? { ...l, qty: Math.min(999, l.qty + 1) } : l));
  return [...cart, { itemId: item.id, itemName: item.name, ratePaise: item.pricePaise, qty: 1 }];
}

/** Big menu buttons: one press adds one. */
export function MenuGrid({
  menu,
  cart,
  onAdd,
}: {
  menu: MenuItem[];
  cart: CartLine[];
  onAdd: (item: MenuItem) => void;
}) {
  const items = menu.filter((m) => m.active).sort((a, b) => a.sort - b.sort);
  if (items.length === 0) {
    return <p className="empty">No menu items yet. Add them in Settings.</p>;
  }
  return (
    <div className="menu-grid">
      {items.map((m) => {
        const qty = cart.find((l) => l.itemId === m.id)?.qty ?? 0;
        return (
          <button
            type="button"
            key={m.id}
            className={`menu-item${qty ? ' in-cart' : ''}`}
            onClick={() => onAdd(m)}
            aria-label={`${m.name}, ${inr(m.pricePaise)}${qty ? `, ${qty} added` : ''}. Add one`}
          >
            <b>{m.name}</b>
            <span>{inr(m.pricePaise)}</span>
            {qty > 0 && (
              <span className="qty-badge" aria-hidden="true">
                {qty}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function CartList({
  cart,
  onChange,
}: {
  cart: CartLine[];
  onChange: (cart: CartLine[]) => void;
}) {
  if (cart.length === 0) {
    return <p className="muted">Tap an item to add it. Tap again for more.</p>;
  }
  const setQty = (itemId: string, qty: number) =>
    onChange(
      qty <= 0
        ? cart.filter((l) => l.itemId !== itemId)
        : cart.map((l) => (l.itemId === itemId ? { ...l, qty } : l)),
    );
  return (
    <div className="cart">
      {cart.map((l) => (
        <div className="cart-line" key={l.itemId}>
          <div>
            <div className="name">{l.itemName}</div>
            <div className="muted small num">{inr(l.ratePaise)} each</div>
          </div>
          <div className="row">
            <Stepper
              value={l.qty}
              onChange={(q) => setQty(l.itemId, q)}
              label={l.itemName}
              min={1}
            />
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setQty(l.itemId, 0)}
              aria-label={`Remove ${l.itemName}`}
            >
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="amt">{inr(lineAmount(l.qty, l.ratePaise))}</div>
        </div>
      ))}
      <div className="cart-total">
        <span>Total</span>
        <span className="num">{inr(cartTotal(cart))}</span>
      </div>
    </div>
  );
}
