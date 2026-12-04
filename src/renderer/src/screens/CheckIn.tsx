import { useMemo, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { addDays, daysBetween, formatDate } from '@shared/dates';
import { newId } from '@shared/ids';
import { paiseToInput } from '@shared/money';
import type { PaymentMode, Stay } from '@shared/types';
import { isWeb, stamp, useApp } from '../lib/app';
import { makePayment, phoneError, readMoney } from '../lib/forms';
import { Field, FormError, inr, ModeChooser, MoneyInput, Stepper } from '../components/ui';

export function CheckIn({ room: presetRoom }: { room?: string }) {
  const { data, today, go, run, notify } = useApp();

  const occupied = useMemo(
    () => new Set(data.stays.filter((s) => s.status === 'in-house').map((s) => s.roomNumber)),
    [data.stays],
  );
  const rooms = useMemo(
    () =>
      data.rooms
        .filter((r) => r.active)
        .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
    [data.rooms],
  );
  const firstFree = rooms.find((r) => !occupied.has(r.number));

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [idProof, setIdProof] = useState('');
  const [guests, setGuests] = useState(2);
  const [roomNumber, setRoomNumber] = useState(presetRoom ?? firstFree?.number ?? '');
  const [checkIn, setCheckIn] = useState(today);
  const [checkOut, setCheckOut] = useState(addDays(today, 1));
  const room = data.rooms.find((r) => r.number === roomNumber);
  const [rate, setRate] = useState(room ? paiseToInput(room.ratePaise) : '');
  const [advance, setAdvance] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const isBooking = checkIn > today;
  const nights = Math.max(1, daysBetween(checkIn, checkOut));
  const rateRead = readMoney(rate, { label: 'Rate' });

  const chooseRoom = (num: string) => {
    setRoomNumber(num);
    const r = data.rooms.find((x) => x.number === num);
    if (r) setRate(paiseToInput(r.ratePaise));
  };

  const changeCheckIn = (value: string) => {
    setCheckIn(value);
    if (value && checkOut <= value) setCheckOut(addDays(value, 1));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Enter the guest name';
    const pe = phoneError(phone);
    if (!phone.trim()) next.phone = 'Enter a phone number';
    else if (pe) next.phone = pe;
    if (!roomNumber) next.room = 'Choose a room';
    else if (!isBooking && occupied.has(roomNumber)) next.room = `Room ${roomNumber} is occupied`;
    if (!checkIn) next.checkIn = 'Choose the check-in date';
    if (!checkOut || checkOut < checkIn) next.checkOut = 'Check-out must be on or after check-in';
    const r = readMoney(rate, { required: true, label: 'Rate' });
    if (r.error) next.rate = r.error;
    const adv = readMoney(advance, { label: 'Advance' });
    if (adv.error) next.advance = adv.error;
    if (isBooking && adv.paise === 0 && !adv.error)
      next.advance = 'A future booking needs an advance';
    setErrors(next);
    if (Object.keys(next).length > 0 || !room) {
      setFormError('Please fix the highlighted fields.');
      return;
    }
    setFormError('');
    setBusy(true);
    const at = stamp();
    const stay: Stay = {
      id: newId('S'),
      status: isBooking ? 'booked' : 'in-house',
      guestName: name.trim(),
      phone: phone.trim(),
      idProof: idProof.trim(),
      guests,
      roomNumber,
      roomType: room.type,
      ratePaise: r.paise,
      checkIn,
      expectedCheckOut: checkOut,
      checkOut: '',
      nightsOverride: null,
      billNo: '',
      notes: '',
      createdAt: at,
    };
    const err = await run({
      type: 'stay.create',
      at,
      stay,
      advance:
        adv.paise > 0
          ? makePayment({
              stayId: stay.id,
              kind: 'advance',
              date: today,
              amountPaise: adv.paise,
              mode,
              note,
              at,
            })
          : null,
    });
    setBusy(false);
    if (err) {
      setFormError(err);
      return;
    }
    notify(
      isBooking
        ? `Booking saved for ${stay.guestName}`
        : `${stay.guestName} checked in to room ${roomNumber}`,
    );
    go({ name: 'rooms' });
  };

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <div className="page-head">
        <div>
          <button type="button" className="btn ghost sm back" onClick={() => go({ name: 'rooms' })}>
            <ArrowLeft size={18} aria-hidden="true" /> Rooms
          </button>
          <h1>{isBooking ? 'New booking' : 'Check in guest'}</h1>
        </div>
      </div>

      <div className="split">
        <div className="stack">
          <section className="panel" aria-labelledby="g-h">
            <h2 id="g-h">Guest</h2>
            <div className="form-grid">
              <Field label="Guest name" error={errors.name}>
                {(p) => (
                  <input
                    {...p}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="off"
                    autoFocus
                  />
                )}
              </Field>
              <Field label="Phone" error={errors.phone}>
                {(p) => (
                  <input
                    {...p}
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    autoComplete="off"
                  />
                )}
              </Field>
              {/* ID numbers are kept only on the hotel PC, never online. */}
              {!isWeb() && (
                <Field label="ID proof (optional)" hint="Aadhaar, passport or licence number">
                  {(p) => (
                    <input
                      {...p}
                      value={idProof}
                      onChange={(e) => setIdProof(e.target.value)}
                      autoComplete="off"
                    />
                  )}
                </Field>
              )}
              <div className="field">
                <span className="label">Number of guests</span>
                <Stepper value={guests} onChange={setGuests} label="guests" min={1} max={20} />
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="r-h">
            <h2 id="r-h">Room and dates</h2>
            <div className="form-grid">
              <Field label="Room" error={errors.room}>
                {(p) => (
                  <select {...p} value={roomNumber} onChange={(e) => chooseRoom(e.target.value)}>
                    <option value="">Choose a room</option>
                    {rooms.map((r) => (
                      <option
                        key={r.number}
                        value={r.number}
                        disabled={!isBooking && occupied.has(r.number)}
                      >
                        {r.number} · {r.type}
                        {occupied.has(r.number) ? ' (occupied)' : ''}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label="Rate per night"
                error={errors.rate}
                hint="Fixed for this stay, even if prices change later."
              >
                {(p) => <MoneyInput {...p} value={rate} onChange={setRate} />}
              </Field>
              <Field
                label="Check-in date"
                error={errors.checkIn}
                hint={isBooking ? 'In the future: this will be saved as a booking.' : undefined}
              >
                {(p) => (
                  <input
                    {...p}
                    type="date"
                    value={checkIn}
                    onChange={(e) => changeCheckIn(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Expected check-out" error={errors.checkOut}>
                {(p) => (
                  <input
                    {...p}
                    type="date"
                    value={checkOut}
                    min={checkIn}
                    onChange={(e) => setCheckOut(e.target.value)}
                  />
                )}
              </Field>
            </div>
          </section>

          <section className="panel" aria-labelledby="a-h">
            <h2 id="a-h">Advance {isBooking ? '' : '(optional)'}</h2>
            <div className="form-grid">
              <Field label="Advance amount" error={errors.advance}>
                {(p) => <MoneyInput {...p} value={advance} onChange={setAdvance} placeholder="0" />}
              </Field>
              <Field label="Note (optional)" hint="e.g. UPI reference">
                {(p) => (
                  <input
                    {...p}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    autoComplete="off"
                  />
                )}
              </Field>
            </div>
            <ModeChooser value={mode} onChange={setMode} />
          </section>
        </div>

        <aside className="panel summary-panel" aria-labelledby="s-h">
          <h2 id="s-h">Summary</h2>
          <dl className="kv">
            <dt>Room</dt>
            <dd>{room ? `${room.number} · ${room.type}` : '—'}</dd>
            <dt>Dates</dt>
            <dd>
              {checkIn ? formatDate(checkIn) : '—'} → {checkOut ? formatDate(checkOut) : '—'}
            </dd>
            <dt>Nights (expected)</dt>
            <dd>{nights}</dd>
            <dt>Room charges (expected)</dt>
            <dd className="num">{rateRead.error ? '—' : inr(rateRead.paise * nights)}</dd>
            <dt>Advance</dt>
            <dd className="num">{inr(readMoney(advance).paise)}</dd>
          </dl>
          <FormError message={formError} />
          <button type="submit" className="btn primary block" disabled={busy}>
            {busy ? 'Saving…' : isBooking ? 'Save booking' : 'Check in'}
          </button>
          <button type="button" className="btn ghost block" onClick={() => go({ name: 'rooms' })}>
            Cancel
          </button>
        </aside>
      </div>
    </form>
  );
}
