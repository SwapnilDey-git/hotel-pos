import { memo, useMemo, useState } from 'react';
import { BedDouble, CalendarClock, LogIn, LogOut, Receipt, UtensilsCrossed } from 'lucide-react';
import { formatDate } from '@shared/dates';
import {
  daySummary,
  missingPrices,
  openStays,
  roomTiles,
  type OpenStayView,
  type RoomTile,
} from '@shared/selectors';
import type { Stay } from '@shared/types';
import { stamp, useApp } from '../lib/app';
import { inr } from '../components/ui';
import { AddFood } from './AddFood';

const OccupiedTile = memo(function OccupiedTile({
  view,
  onOpen,
  onFood,
  onCheckout,
}: {
  view: OpenStayView;
  onOpen: (id: string) => void;
  onFood: (stay: Stay) => void;
  onCheckout: (id: string) => void;
}) {
  const { stay, summary } = view;
  return (
    <article className="tile" aria-label={`Room ${stay.roomNumber}, ${stay.guestName}`}>
      <button type="button" className="tile-body" onClick={() => onOpen(stay.id)}>
        <div className="tile-room">
          <b>{stay.roomNumber}</b>
          <span>
            {stay.roomType} · Night {summary.nightsSoFar}
          </span>
        </div>
        <div className="tile-guest">{stay.guestName}</div>
        <dl className="tile-money">
          <dt>Running total</dt>
          <dd>{inr(summary.runningTotalPaise)}</dd>
          <dt>Advance paid</dt>
          <dd>{inr(summary.advancePaise)}</dd>
          <dt className="balance">{summary.balancePaise < 0 ? 'In credit' : 'Balance'}</dt>
          <dd className={`balance ${summary.balancePaise > 0 ? 'due' : 'ok'}`}>
            {inr(Math.abs(summary.balancePaise))}
          </dd>
        </dl>
      </button>
      <div className="tile-actions">
        <button type="button" className="btn" onClick={() => onFood(stay)}>
          <UtensilsCrossed size={20} aria-hidden="true" /> Add food
        </button>
        <button type="button" className="btn" onClick={() => onCheckout(stay.id)}>
          <LogOut size={20} aria-hidden="true" /> Check out
        </button>
      </div>
    </article>
  );
});

function FreeTile({ tile, onCheckIn }: { tile: RoomTile; onCheckIn: (room: string) => void }) {
  return (
    <article className="tile free" aria-label={`Room ${tile.room.number}, free`}>
      <div className="tile-body">
        <div className="tile-room">
          <b>{tile.room.number}</b>
          <span>{tile.room.type}</span>
        </div>
        <div className="tile-guest muted">Free</div>
        <p className="muted small num">{inr(tile.room.ratePaise)} per night</p>
      </div>
      <div className="tile-actions">
        <button type="button" className="btn" onClick={() => onCheckIn(tile.room.number)}>
          <LogIn size={20} aria-hidden="true" /> Check in
        </button>
      </div>
    </article>
  );
}

export function Rooms() {
  const { data, today, go, run, notify } = useApp();
  const [foodFor, setFoodFor] = useState<Stay | null>(null);
  const [arriveError, setArriveError] = useState('');

  const views = useMemo(() => openStays(data, today), [data, today]);
  const tiles = useMemo(() => roomTiles(data, views), [data, views]);
  const bookings = views
    .filter((v) => v.stay.status === 'booked')
    .sort((a, b) => a.stay.checkIn.localeCompare(b.stay.checkIn));
  const correcting = views.filter((v) => v.stay.status === 'correcting');
  const occupied = tiles.filter((t) => t.occupant);
  const free = tiles.filter((t) => !t.occupant);
  const collected = useMemo(() => daySummary(data, today).totalPaise, [data, today]);
  const missing = missingPrices(data);
  const arrivingToday = bookings.filter((b) => b.stay.checkIn <= today).length;

  const open = (id: string) => go({ name: 'stay', id });
  const checkout = (id: string) => go({ name: 'checkout', id });
  const checkIn = (room: string) => go({ name: 'checkin', room });

  const arrive = async (stay: Stay) => {
    const err = await run({ type: 'stay.arrive', at: stamp(), id: stay.id, date: today });
    if (err) setArriveError(err);
    else {
      setArriveError('');
      notify(`${stay.guestName} checked in to room ${stay.roomNumber}`);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Rooms</h1>
          <p className="status-line">
            <b>{occupied.length}</b> of {tiles.length} rooms occupied
            {arrivingToday > 0 && (
              <>
                {' · '}
                <b>{arrivingToday}</b> arriving
              </>
            )}
            {' · '}Collected today <b className="num">{inr(collected)}</b>
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => go({ name: 'walkin' })}>
            <Receipt size={20} aria-hidden="true" /> Restaurant bill
          </button>
          <button type="button" className="btn primary" onClick={() => go({ name: 'checkin' })}>
            <LogIn size={20} aria-hidden="true" /> Check in guest
          </button>
        </div>
      </div>

      {(missing.rooms.length > 0 || missing.menuCount > 0) && (
        <div className="callout" role="note">
          <p>
            <b>Prices are not set yet.</b>{' '}
            {missing.rooms.length > 0 &&
              `${missing.rooms.length} room${missing.rooms.length > 1 ? 's have' : ' has'} no rate. `}
            {missing.menuCount > 0 &&
              `${missing.menuCount} menu item${missing.menuCount > 1 ? 's have' : ' has'} no price.`}
          </p>
          <button type="button" className="btn" onClick={() => go({ name: 'settings' })}>
            Set prices
          </button>
        </div>
      )}

      {correcting.length > 0 && (
        <section aria-labelledby="corr-h">
          <div className="section-title">
            <h3 id="corr-h">Bills being corrected</h3>
            <span className="muted small">
              The old bill was cancelled. Issue the corrected bill.
            </span>
          </div>
          <div className="strip">
            {correcting.map(({ stay, summary }) => (
              <div className="strip-item" key={stay.id}>
                <div className="who">
                  <b>{stay.guestName}</b> · Room {stay.roomNumber}
                  <div className="muted small">
                    Cancelled bill {stay.billNo} · running total {inr(summary.runningTotalPaise)}
                  </div>
                </div>
                <button type="button" className="btn" onClick={() => open(stay.id)}>
                  Open
                </button>
                <button type="button" className="btn" onClick={() => checkout(stay.id)}>
                  Issue corrected bill
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {bookings.length > 0 && (
        <section aria-labelledby="book-h">
          <div className="section-title">
            <h3 id="book-h">Bookings</h3>
            <span className="muted small">Advance taken, guest not arrived yet</span>
          </div>
          <div className="strip">
            {bookings.map(({ stay, summary }) => {
              const due = stay.checkIn <= today;
              const roomBusy = occupied.some((t) => t.room.number === stay.roomNumber);
              return (
                <div className="strip-item" key={stay.id}>
                  <CalendarClock size={22} aria-hidden="true" className={due ? 'due' : 'muted'} />
                  <div className="who">
                    <b>{stay.guestName}</b> · Room {stay.roomNumber}
                    <div className="muted small">
                      {due ? <span className="tag due">Arriving</span> : null}{' '}
                      {formatDate(stay.checkIn)} → {formatDate(stay.expectedCheckOut)} · advance{' '}
                      {inr(summary.advancePaise)}
                    </div>
                  </div>
                  <button type="button" className="btn" onClick={() => open(stay.id)}>
                    Open
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={roomBusy}
                    title={roomBusy ? `Room ${stay.roomNumber} is still occupied` : undefined}
                    onClick={() => void arrive(stay)}
                  >
                    <LogIn size={20} aria-hidden="true" /> Guest arrived
                  </button>
                </div>
              );
            })}
          </div>
          {arriveError && (
            <p className="form-error" role="alert" style={{ marginTop: 'var(--s2)' }}>
              {arriveError}
            </p>
          )}
        </section>
      )}

      <section aria-labelledby="occ-h">
        <div className="section-title">
          <h3 id="occ-h">Occupied</h3>
          <span className="muted small">{occupied.length}</span>
        </div>
        {occupied.length === 0 ? (
          <div className="empty">
            <BedDouble size={36} aria-hidden="true" />
            <h3>No guests in yet</h3>
            <p>Check in a guest to start their bill.</p>
            <button type="button" className="btn primary" onClick={() => go({ name: 'checkin' })}>
              Check in guest
            </button>
          </div>
        ) : (
          <div className="tiles">
            {occupied.map((t) =>
              t.occupant ? (
                <OccupiedTile
                  key={t.room.number}
                  view={t.occupant}
                  onOpen={open}
                  onFood={setFoodFor}
                  onCheckout={checkout}
                />
              ) : null,
            )}
          </div>
        )}
      </section>

      {free.length > 0 && (
        <section aria-labelledby="free-h">
          <div className="section-title">
            <h3 id="free-h">Free</h3>
            <span className="muted small">{free.length}</span>
          </div>
          <div className="tiles">
            {free.map((t) => (
              <FreeTile key={t.room.number} tile={t} onCheckIn={checkIn} />
            ))}
          </div>
        </section>
      )}

      {foodFor && <AddFood stay={foodFor} onClose={() => setFoodFor(null)} />}
    </>
  );
}
