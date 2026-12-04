import { useState } from 'react';
import { paiseToInput } from '@shared/money';
import type { Op } from '@shared/ops';
import { ROOM_TYPES, type RoomType } from '@shared/types';
import { stamp, useApp } from '../lib/app';
import { readMoney } from '../lib/forms';
import { Field, FormError, MoneyInput } from '../components/ui';

/** First run: the owner sets a rate per room type and every menu price, in one screen. */
export function Setup() {
  const { data, runAll, notify } = useApp();
  const active = data.menu.filter((m) => m.active).sort((a, b) => a.sort - b.sort);
  const firstRate = (t: RoomType) => data.rooms.find((r) => r.type === t)?.ratePaise ?? 0;

  const [rates, setRates] = useState<Record<RoomType, string>>(
    () =>
      Object.fromEntries(
        ROOM_TYPES.map((t) => [t, firstRate(t) ? paiseToInput(firstRate(t)) : '']),
      ) as Record<RoomType, string>,
  );
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(active.map((m) => [m.id, m.pricePaise ? paiseToInput(m.pricePaise) : ''])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (skip: boolean) => {
    const at = stamp();
    const ops: Op[] = [];
    const next: Record<string, string> = {};
    if (!skip) {
      for (const t of ROOM_TYPES) {
        if (!data.rooms.some((r) => r.type === t)) continue;
        const r = readMoney(rates[t], { required: true, label: 'Rate' });
        if (r.error) next[t] = r.error;
        else
          for (const room of data.rooms.filter((x) => x.type === t))
            ops.push({
              type: 'room.update',
              at,
              number: room.number,
              patch: { ratePaise: r.paise },
            });
      }
      for (const m of active) {
        const p = readMoney(prices[m.id] ?? '', { required: true, label: 'Price' });
        if (p.error) next[m.id] = p.error;
        else if (p.paise !== m.pricePaise)
          ops.push({ type: 'menu.update', at, id: m.id, patch: { pricePaise: p.paise } });
      }
      setErrors(next);
      if (Object.keys(next).length > 0) {
        setFormError('Some prices are missing. Fill them in, or choose "Do this later".');
        return;
      }
    }
    ops.push({ type: 'settings.update', at, patch: { setupDone: true } });
    setBusy(true);
    const err = await runAll(ops);
    setBusy(false);
    if (err) return setFormError(err);
    notify(skip ? 'You can set prices any time in Settings' : 'Prices saved. You’re ready to go.');
  };

  return (
    <div className="setup">
      <header>
        <p className="eyebrow">Welcome to</p>
        <h1>{data.settings.hotelName} Billing</h1>
        <p className="lead">
          Set your room rates and menu prices once. You can change them any time in Settings.
        </p>
      </header>

      <section className="panel" aria-labelledby="sr-h">
        <h2 id="sr-h">Room rate per night</h2>
        <div className="form-grid three">
          {ROOM_TYPES.map((t) => {
            const n = data.rooms.filter((r) => r.type === t && r.active).length;
            return (
              <Field key={t} label={t} hint={`${n} room${n === 1 ? '' : 's'}`} error={errors[t]}>
                {(p) => (
                  <MoneyInput
                    {...p}
                    value={rates[t]}
                    onChange={(v) => setRates((s) => ({ ...s, [t]: v }))}
                  />
                )}
              </Field>
            );
          })}
        </div>
      </section>

      <section className="panel" aria-labelledby="sm-h">
        <h2 id="sm-h">Menu prices</h2>
        <div className="form-grid three">
          {active.map((m) => (
            <Field key={m.id} label={m.name} error={errors[m.id]}>
              {(p) => (
                <MoneyInput
                  {...p}
                  value={prices[m.id] ?? ''}
                  onChange={(v) => setPrices((s) => ({ ...s, [m.id]: v }))}
                />
              )}
            </Field>
          ))}
        </div>
      </section>

      <FormError message={formError} />
      <div className="row end">
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void save(true)}>
          Do this later
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => void save(false)}
        >
          {busy ? 'Saving…' : 'Save and start'}
        </button>
      </div>
    </div>
  );
}
