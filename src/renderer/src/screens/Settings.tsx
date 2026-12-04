import { useState } from 'react';
import { Archive, FolderOpen, LogOut, Plus, RefreshCw } from 'lucide-react';
import { paiseToInput } from '@shared/money';
import { nextMenuId } from '@shared/seed';
import { ROOM_TYPES, type MenuItem, type Room, type RoomType } from '@shared/types';
import { isWeb, stamp, useApp } from '../lib/app';
import { readMoney } from '../lib/forms';
import { Field, FormError, MoneyInput } from '../components/ui';
import { CloudSection } from './CloudSection';

function HotelDetails() {
  const { data, run, notify } = useApp();
  const s = data.settings;
  const [name, setName] = useState(s.hotelName);
  const [address, setAddress] = useState(s.address);
  const [phone, setPhone] = useState(s.phone);
  const [prefix, setPrefix] = useState(s.billPrefix);
  const [roundTo, setRoundTo] = useState(s.roundToRupee);
  const [taxOn, setTaxOn] = useState(s.taxEnabled);
  const [taxLabel, setTaxLabel] = useState(s.taxLabel);
  const [taxRate, setTaxRate] = useState((s.taxRateBp / 100).toString());
  const [error, setError] = useState('');

  const save = async () => {
    const rate = Number(taxRate);
    if (taxOn && (!Number.isFinite(rate) || rate < 0 || rate > 50))
      return setError('Tax rate must be between 0 and 50');
    const err = await run({
      type: 'settings.update',
      at: stamp(),
      patch: {
        hotelName: name.trim(),
        address: address.trim(),
        phone: phone.trim(),
        billPrefix: prefix.trim().toUpperCase(),
        roundToRupee: roundTo,
        taxEnabled: taxOn,
        taxLabel: taxLabel.trim() || 'GST',
        taxRateBp: Math.round((Number.isFinite(rate) ? rate : 0) * 100),
      },
    });
    if (err) return setError(err);
    setError('');
    notify('Settings saved');
  };

  return (
    <section className="panel" aria-labelledby="h-h">
      <h2 id="h-h">Bill header</h2>
      <p className="muted">Printed at the top of every bill.</p>
      <div className="form-grid">
        <Field label="Hotel name">
          {(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Phone">
          {(p) => <input {...p} value={phone} onChange={(e) => setPhone(e.target.value)} />}
        </Field>
      </div>
      <Field label="Address">
        {(p) => (
          <textarea {...p} rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
        )}
      </Field>
      <div className="form-grid">
        <Field
          label="Bill number prefix"
          hint={`Bills are numbered ${prefix.trim().toUpperCase() || 'KH'}-0001, -0002…`}
        >
          {(p) => (
            <input
              {...p}
              value={prefix}
              maxLength={6}
              onChange={(e) => setPrefix(e.target.value)}
            />
          )}
        </Field>
        <div className="field">
          <span className="label">Rounding</span>
          <label className="check">
            <input
              type="checkbox"
              checked={roundTo}
              onChange={(e) => setRoundTo(e.target.checked)}
            />
            Round bill totals to the nearest rupee
          </label>
        </div>
      </div>
      <details className="advanced">
        <summary>Tax (off — no GST for now)</summary>
        <label className="check">
          <input type="checkbox" checked={taxOn} onChange={(e) => setTaxOn(e.target.checked)} />
          Charge tax on bills
        </label>
        {taxOn && (
          <div className="form-grid">
            <Field label="Tax name">
              {(p) => (
                <input {...p} value={taxLabel} onChange={(e) => setTaxLabel(e.target.value)} />
              )}
            </Field>
            <Field label="Rate (%)" hint="Charged on the total after discount.">
              {(p) => (
                <input
                  {...p}
                  inputMode="decimal"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                />
              )}
            </Field>
          </div>
        )}
      </details>
      <FormError message={error} />
      <div className="row end">
        <button type="button" className="btn primary" onClick={() => void save()}>
          Save bill header
        </button>
      </div>
    </section>
  );
}

function RoomRow({ room, busy }: { room: Room; busy: boolean }) {
  const { run, notify } = useApp();
  const [rate, setRate] = useState(paiseToInput(room.ratePaise));
  const [type, setType] = useState<RoomType>(room.type);
  const [error, setError] = useState('');
  const r = readMoney(rate, { required: true, label: 'Rate' });
  const dirty = (!r.error && r.paise !== room.ratePaise) || type !== room.type;

  const save = async (patch: Partial<Omit<Room, 'number'>>, message: string) => {
    const err = await run({ type: 'room.update', at: stamp(), number: room.number, patch });
    if (err) return setError(err);
    setError('');
    notify(message);
  };

  return (
    <tr className={room.active ? undefined : 'inactive'}>
      <th scope="row">{room.number}</th>
      <td>
        <select
          aria-label={`Type of room ${room.number}`}
          value={type}
          onChange={(e) => setType(e.target.value as RoomType)}
        >
          {ROOM_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </td>
      <td>
        <MoneyInput
          id={`rate-${room.number}`}
          aria-invalid={Boolean(r.error) || undefined}
          value={rate}
          onChange={setRate}
        />
        {(error || r.error) && <span className="err">{error || r.error}</span>}
      </td>
      <td className="r nowrap">
        {dirty && (
          <button
            type="button"
            className="btn primary sm"
            onClick={() => void save({ ratePaise: r.paise, type }, `Room ${room.number} saved`)}
          >
            Save
          </button>
        )}{' '}
        <button
          type="button"
          className="btn ghost sm"
          disabled={busy && room.active}
          title={busy && room.active ? 'A guest is in this room' : undefined}
          onClick={() =>
            void save(
              { active: !room.active },
              room.active ? `Room ${room.number} switched off` : `Room ${room.number} back in use`,
            )
          }
        >
          {room.active ? 'Switch off' : 'Switch on'}
        </button>
      </td>
    </tr>
  );
}

function Rooms() {
  const { data, run, notify } = useApp();
  const [number, setNumber] = useState('');
  const [type, setType] = useState<RoomType>('View room');
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  const busy = new Set(data.stays.filter((s) => s.status === 'in-house').map((s) => s.roomNumber));
  const rooms = data.rooms
    .slice()
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const counts = ROOM_TYPES.map(
    (t) => [t, data.rooms.filter((r) => r.active && r.type === t).length] as const,
  );

  const add = async () => {
    const r = readMoney(rate, { required: true, label: 'Rate' });
    if (!number.trim()) return setError('Enter a room number');
    if (r.error) return setError(r.error);
    const err = await run({
      type: 'room.add',
      at: stamp(),
      room: { number: number.trim(), type, ratePaise: r.paise, active: true },
    });
    if (err) return setError(err);
    setError('');
    notify(`Room ${number.trim()} added`);
    setNumber('');
    setRate('');
  };

  return (
    <section className="panel" aria-labelledby="rm-h">
      <h2 id="rm-h">Rooms and rates</h2>
      <p className="muted">
        {counts.map(([t, n]) => `${n} ${t}${n === 1 ? '' : 's'}`).join(' · ')}. A new rate applies
        to new check-ins only; guests already in keep the rate they checked in at.
      </p>
      <div className="table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th>Room</th>
              <th>Type</th>
              <th>Rate per night</th>
              <th className="r">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rooms.map((r) => (
              <RoomRow
                key={`${r.number}-${r.ratePaise}-${r.type}`}
                room={r}
                busy={busy.has(r.number)}
              />
            ))}
          </tbody>
        </table>
      </div>
      <h3>Add a room</h3>
      <div className="form-grid add-row">
        <Field label="Room number">
          {(p) => <input {...p} value={number} onChange={(e) => setNumber(e.target.value)} />}
        </Field>
        <Field label="Type">
          {(p) => (
            <select {...p} value={type} onChange={(e) => setType(e.target.value as RoomType)}>
              {ROOM_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Rate per night">
          {(p) => <MoneyInput {...p} value={rate} onChange={setRate} />}
        </Field>
        <div className="field">
          <span className="label" aria-hidden="true">
            &nbsp;
          </span>
          <button type="button" className="btn" onClick={() => void add()}>
            <Plus size={20} aria-hidden="true" /> Add room
          </button>
        </div>
      </div>
      <FormError message={error} />
    </section>
  );
}

function MenuRow({ item }: { item: MenuItem }) {
  const { run, notify } = useApp();
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(paiseToInput(item.pricePaise));
  const [error, setError] = useState('');
  const p = readMoney(price, { required: true, label: 'Price' });
  const dirty = name.trim() !== item.name || (!p.error && p.paise !== item.pricePaise);

  const save = async (patch: Partial<Omit<MenuItem, 'id'>>, message: string) => {
    const err = await run({ type: 'menu.update', at: stamp(), id: item.id, patch });
    if (err) return setError(err);
    setError('');
    notify(message);
  };

  return (
    <tr className={item.active ? undefined : 'inactive'}>
      <td>
        <input
          aria-label={`Name of ${item.name}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </td>
      <td>
        <MoneyInput
          id={`price-${item.id}`}
          aria-invalid={Boolean(p.error) || undefined}
          value={price}
          onChange={setPrice}
        />
        {(error || p.error) && <span className="err">{error || p.error}</span>}
      </td>
      <td className="r nowrap">
        {dirty && (
          <button
            type="button"
            className="btn primary sm"
            onClick={() =>
              void save({ name: name.trim(), pricePaise: p.paise }, `${name.trim()} saved`)
            }
          >
            Save
          </button>
        )}{' '}
        <button
          type="button"
          className="btn ghost sm"
          onClick={() =>
            void save(
              { active: !item.active },
              item.active ? `${item.name} hidden from the menu` : `${item.name} back on the menu`,
            )
          }
        >
          {item.active ? 'Hide' : 'Show'}
        </button>
      </td>
    </tr>
  );
}

function MenuSettings() {
  const { data, run, notify } = useApp();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState('');
  const items = data.menu
    .slice()
    .sort((a, b) => Number(b.active) - Number(a.active) || a.sort - b.sort);

  const add = async () => {
    const p = readMoney(price, { required: true, label: 'Price' });
    if (!name.trim()) return setError('Enter the item name');
    if (p.error) return setError(p.error);
    const sort = data.menu.reduce((m, i) => Math.max(m, i.sort), 0) + 10;
    const err = await run({
      type: 'menu.add',
      at: stamp(),
      item: {
        id: nextMenuId(data.menu),
        name: name.trim(),
        pricePaise: p.paise,
        active: true,
        sort,
      },
    });
    if (err) return setError(err);
    setError('');
    notify(`${name.trim()} added to the menu`);
    setName('');
    setPrice('');
  };

  return (
    <section className="panel" aria-labelledby="mn-h">
      <h2 id="mn-h">Menu and prices</h2>
      <p className="muted">
        Items are never deleted, so old bills stay correct. Hide an item to take it off the menu. A
        price change applies to new orders only.
      </p>
      <div className="table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th>Item</th>
              <th>Price</th>
              <th className="r">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((m) => (
              <MenuRow key={`${m.id}-${m.name}-${m.pricePaise}`} item={m} />
            ))}
          </tbody>
        </table>
      </div>
      <h3>Add an item</h3>
      <div className="form-grid add-row">
        <Field label="Item name">
          {(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Price">
          {(p) => <MoneyInput {...p} value={price} onChange={setPrice} />}
        </Field>
        <div className="field">
          <span className="label" aria-hidden="true">
            &nbsp;
          </span>
          <button type="button" className="btn" onClick={() => void add()}>
            <Plus size={20} aria-hidden="true" /> Add item
          </button>
        </div>
      </div>
      <FormError message={error} />
    </section>
  );
}

/** Website only: who is signed in. The data itself lives online, shared with the hotel PC. */
function AccountSection() {
  const account = window.kinley.account;
  return (
    <section className="panel" aria-labelledby="ac-h">
      <h2 id="ac-h">Your account</h2>
      <p>
        Signed in as <b>{account?.email ?? 'unknown'}</b>. Everything here is shared with the hotel
        PC: bills made on either side show up on both.
      </p>
      <p className="muted">
        Bills made on the website are numbered with a W (for example KHW-0001), so they never clash
        with the PC's numbers. Guest ID numbers are kept only on the hotel PC.
      </p>
      <div className="row wrap">
        <button type="button" className="btn" onClick={() => void account?.signOut()}>
          <LogOut size={20} aria-hidden="true" /> Sign out
        </button>
      </div>
    </section>
  );
}

function DataSection() {
  const { snap, setSnap, notify } = useApp();
  const [error, setError] = useState('');

  const backup = async () => {
    const r = await window.kinley.backupNow();
    if (r.ok && r.path) notify('Backup copy saved');
    else if (!r.ok) setError(r.error ?? 'Could not save the backup');
  };

  const reload = async () => {
    try {
      setSnap(await window.kinley.reload());
      notify('Reloaded from the workbook');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reload');
    }
  };

  return (
    <section className="panel" aria-labelledby="dt-h">
      <h2 id="dt-h">Your data</h2>
      <p>
        Everything is saved in one Excel file:
        <br />
        <code className="path">{snap.workbookPath}</code>
      </p>
      <p className="muted">
        A dated backup is made automatically on the first save of each day and kept for 60 days, in
        the <b>backups</b> folder next to it. For an extra copy, save one to a USB stick or Google
        Drive folder.
      </p>
      <div className="row wrap">
        <button type="button" className="btn" onClick={() => void window.kinley.openDataFolder()}>
          <FolderOpen size={20} aria-hidden="true" /> Open data folder
        </button>
        <button type="button" className="btn" onClick={() => void backup()}>
          <Archive size={20} aria-hidden="true" /> Save a backup copy…
        </button>
        <button type="button" className="btn ghost" onClick={() => void reload()}>
          <RefreshCw size={20} aria-hidden="true" /> Reload after editing in Excel
        </button>
      </div>
      <FormError message={error} />
    </section>
  );
}

export function SettingsScreen() {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="status-line">
            {isWeb()
              ? 'Prices, rooms and the bill header. Changes reach the hotel PC too.'
              : 'Prices, rooms, bill header, your data and sharing with the website.'}
          </p>
        </div>
      </div>
      <div className="stack">
        <Rooms />
        <MenuSettings />
        <HotelDetails />
        {isWeb() ? (
          <AccountSection />
        ) : (
          <>
            <DataSection />
            <CloudSection />
          </>
        )}
      </div>
    </>
  );
}
