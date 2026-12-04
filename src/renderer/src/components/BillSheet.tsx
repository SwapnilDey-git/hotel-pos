import { Fragment } from 'react';
import { formatDate, formatStamp } from '@shared/dates';
import { formatINR } from '@shared/money';
import { PAYMENT_MODE_LABEL, type Bill, type Payment, type Settings } from '@shared/types';

const money = (p: number) => formatINR(p, { symbol: true, decimals: true });

function percent(bp: number): string {
  return `${(bp / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
}

/** The A4 bill exactly as it prints. Used for preview, issue, reprint and the sample PDF. */
export function BillSheet({
  bill,
  settings,
  duplicate = false,
  preview = false,
  earlier = [],
}: {
  bill: Bill;
  settings: Settings;
  duplicate?: boolean;
  preview?: boolean;
  /** Advances behind bill.advancePaise (from billEarlierPayments); listed one per line when given. */
  earlier?: readonly Payment[];
}) {
  const isRoom = bill.kind === 'room';
  const cancelled = bill.status === 'cancelled';
  const mark = cancelled ? 'CANCELLED' : duplicate ? 'DUPLICATE' : preview ? 'PREVIEW' : '';
  const balance = bill.balancePaise;

  return (
    <article className="bill" aria-label={`Bill ${bill.number}`}>
      {mark && (
        <div className={`bill-mark${cancelled ? ' cancelled' : ''}`} aria-hidden="true">
          {mark}
        </div>
      )}
      <header className="bill-head">
        <div className="bill-hotel">
          <h1>{settings.hotelName}</h1>
          <p>{settings.address}</p>
          <p>Phone: {settings.phone}</p>
        </div>
        <div className="bill-no">
          <div className="kind">{isRoom ? 'Room bill' : 'Restaurant bill'}</div>
          <div className="number">{preview ? 'Preview' : bill.number}</div>
          <div>{formatStamp(bill.issuedAt)}</div>
          {duplicate && !cancelled && <div className="kind">Duplicate copy</div>}
        </div>
      </header>

      {cancelled && (
        <p className="bill-banner">
          Cancelled {bill.cancelledAt ? formatStamp(bill.cancelledAt) : ''}
          {bill.cancelReason ? ` — ${bill.cancelReason}` : ''}
          {bill.replacedByBillNo ? `. Replaced by ${bill.replacedByBillNo}.` : ''}
        </p>
      )}

      {(isRoom || bill.guestName || bill.phone) && (
        <dl className="bill-guest">
          <div>
            <dt>Guest</dt>
            <dd>{bill.guestName || '—'}</dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd>{bill.phone || '—'}</dd>
          </div>
          {isRoom && (
            <>
              <div>
                <dt>Room</dt>
                <dd>
                  {bill.roomNumber} · {bill.roomType}
                </dd>
              </div>
              <div>
                <dt>Guests</dt>
                <dd>{bill.guests}</dd>
              </div>
              <div>
                <dt>Check-in</dt>
                <dd>{bill.checkIn ? formatDate(bill.checkIn) : '—'}</dd>
              </div>
              <div>
                <dt>Check-out</dt>
                <dd>{bill.checkOut ? formatDate(bill.checkOut) : '—'}</dd>
              </div>
              <div>
                <dt>Nights</dt>
                <dd>{bill.nights}</dd>
              </div>
            </>
          )}
        </dl>
      )}

      {isRoom && (
        <>
          <h2>Room charges</h2>
          <table>
            <thead>
              <tr>
                <th>Description</th>
                <th className="r">Nights</th>
                <th className="r">Rate</th>
                <th className="r">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  Room {bill.roomNumber} ({bill.roomType})
                </td>
                <td className="r">{bill.nights}</td>
                <td className="r">{money(bill.ratePaise)}</td>
                <td className="r">{money(bill.roomChargesPaise)}</td>
              </tr>
            </tbody>
          </table>
        </>
      )}

      {bill.lines.length > 0 && (
        <>
          <h2>Food &amp; drinks</h2>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Item</th>
                <th className="r">Qty</th>
                <th className="r">Rate</th>
                <th className="r">Amount</th>
              </tr>
            </thead>
            <tbody>
              {bill.lines.map((l, i) => (
                <tr key={i}>
                  <td>{formatDate(l.date)}</td>
                  <td>{l.itemName}</td>
                  <td className="r">{l.qty}</td>
                  <td className="r">{money(l.ratePaise)}</td>
                  <td className="r">{money(l.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className="bill-totals">
        <dl>
          {isRoom && (
            <>
              <dt>Room charges</dt>
              <dd>{money(bill.roomChargesPaise)}</dd>
              <dt>Food &amp; drinks</dt>
              <dd>{money(bill.foodTotalPaise)}</dd>
            </>
          )}
          <dt>Subtotal</dt>
          <dd>{money(bill.subtotalPaise)}</dd>
          {bill.discountPaise > 0 && (
            <>
              <dt>
                Discount{bill.discount?.kind === 'percent' ? ` (${percent(bill.discount.bp)})` : ''}
              </dt>
              <dd>− {money(bill.discountPaise)}</dd>
            </>
          )}
          {bill.taxPaise !== 0 && (
            <>
              <dt>
                {bill.taxLabel} ({percent(bill.taxRateBp)})
              </dt>
              <dd>{money(bill.taxPaise)}</dd>
            </>
          )}
          {bill.roundOffPaise !== 0 && (
            <>
              <dt>Round off</dt>
              <dd>{money(bill.roundOffPaise)}</dd>
            </>
          )}
          <dt className="total">Total</dt>
          <dd className="total">{money(bill.totalPaise)}</dd>
          {bill.advancePaise !== 0 &&
            (earlier.length > 0 ? (
              earlier.map((p) => (
                <Fragment key={p.id}>
                  <dt>
                    {p.amountPaise < 0 ? 'Refunded' : p.kind === 'advance' ? 'Advance' : 'Paid'}{' '}
                    {formatDate(p.date)} ({PAYMENT_MODE_LABEL[p.mode]})
                  </dt>
                  <dd>
                    {p.amountPaise < 0 ? '+' : '−'} {money(Math.abs(p.amountPaise))}
                  </dd>
                </Fragment>
              ))
            ) : (
              <>
                <dt>{isRoom ? 'Advance paid' : 'Paid earlier'}</dt>
                <dd>− {money(bill.advancePaise)}</dd>
              </>
            ))}
          {bill.paidNowPaise !== 0 && (
            <>
              <dt>
                Paid now{bill.paymentMode ? ` (${PAYMENT_MODE_LABEL[bill.paymentMode]})` : ''}
              </dt>
              <dd>− {money(bill.paidNowPaise)}</dd>
            </>
          )}
          <dt className="balance">{balance < 0 ? 'Refund due to guest' : 'Balance due'}</dt>
          <dd className="balance">{money(Math.abs(balance))}</dd>
        </dl>
      </div>

      {bill.replacesBillNo && (
        <p className="bill-note">This bill replaces cancelled bill {bill.replacesBillNo}.</p>
      )}

      <footer className="bill-foot">
        <b>Thank you{isRoom ? ' for staying with us' : ''}!</b>
        <span>
          {settings.hotelName} · {settings.phone}
        </span>
      </footer>
    </article>
  );
}
