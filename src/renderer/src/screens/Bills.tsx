import { useDeferredValue, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { formatDate, formatStamp } from '@shared/dates';
import { daySummary, searchBills } from '@shared/selectors';
import { PAYMENT_MODE_LABEL, PAYMENT_MODES } from '@shared/types';
import { useApp } from '../lib/app';
import { inr } from '../components/ui';

const PAGE = 100;

export function Bills() {
  const { data, today, go } = useApp();
  const [query, setQuery] = useState('');
  const [date, setDate] = useState('');
  const [summaryDate, setSummaryDate] = useState(today);
  const [limit, setLimit] = useState(PAGE);
  const q = useDeferredValue(query);

  const results = useMemo(() => searchBills(data.bills, q, date), [data.bills, q, date]);
  const summary = useMemo(() => daySummary(data, summaryDate || today), [data, summaryDate, today]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Bills</h1>
          <p className="status-line">
            {data.bills.length} bill{data.bills.length === 1 ? '' : 's'} so far
          </p>
        </div>
      </div>

      <section className="panel" aria-labelledby="day-h">
        <div className="section-title">
          <h2 id="day-h">Day summary</h2>
          <label className="row">
            <span className="sr-only">Summary date</span>
            <input
              type="date"
              value={summaryDate}
              max={today}
              onChange={(e) => setSummaryDate(e.target.value)}
            />
          </label>
        </div>
        <p className="muted">
          Money collected on {formatDate(summary.date)}, including advances. Refunds are subtracted.
        </p>
        <div className="summary-grid">
          {PAYMENT_MODES.map((m) => (
            <div className="stat" key={m}>
              <span>{PAYMENT_MODE_LABEL[m]}</span>
              <b className="num">{inr(summary.byMode[m])}</b>
            </div>
          ))}
          <div className="stat total">
            <span>Total collected</span>
            <b className="num">{inr(summary.totalPaise)}</b>
          </div>
        </div>
        <p className="muted small">
          {summary.billsIssued} bill{summary.billsIssued === 1 ? '' : 's'} issued worth{' '}
          {inr(summary.billedPaise)}
          {summary.billsCancelled > 0 && ` · ${summary.billsCancelled} cancelled`}
        </p>
      </section>

      <section className="panel" aria-labelledby="find-h">
        <h2 id="find-h">Find a bill</h2>
        <div className="row wrap search-row">
          <label className="search">
            <Search size={20} aria-hidden="true" />
            <span className="sr-only">Search by bill number, name, phone or room</span>
            <input
              type="search"
              placeholder="Bill number, name, phone or room"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
              }}
            />
          </label>
          <label className="row">
            <span>Date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {(query || date) && (
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => {
                setQuery('');
                setDate('');
              }}
            >
              Clear
            </button>
          )}
        </div>

        {data.bills.length === 0 ? (
          <div className="empty">
            <h3>No bills yet</h3>
            <p>Bills appear here when a guest checks out or a restaurant bill is issued.</p>
          </div>
        ) : results.length === 0 ? (
          <div className="empty">
            <h3>No bill matches</h3>
            <p>Try part of the name, the last digits of the phone, or clear the date.</p>
          </div>
        ) : (
          <>
            <p className="muted small" aria-live="polite">
              {results.length} found
            </p>
            <div className="table-wrap">
              <table className="list clickable">
                <thead>
                  <tr>
                    <th>Bill</th>
                    <th>Date</th>
                    <th>Guest</th>
                    <th>Room</th>
                    <th className="r">Total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {results.slice(0, limit).map((b) => (
                    <tr key={b.id}>
                      <td>
                        <button
                          type="button"
                          className="link"
                          onClick={() => go({ name: 'bill', number: b.number })}
                        >
                          {b.number}
                        </button>
                      </td>
                      <td>{formatStamp(b.issuedAt)}</td>
                      <td>
                        {b.guestName || <span className="muted">Walk-in</span>}
                        {b.phone && <div className="muted small">{b.phone}</div>}
                      </td>
                      <td>
                        {b.kind === 'room' ? (
                          b.roomNumber
                        ) : (
                          <span className="muted">Restaurant</span>
                        )}
                      </td>
                      <td className="r num">{inr(b.totalPaise)}</td>
                      <td>
                        {b.status === 'cancelled' ? (
                          <span className="tag danger">Cancelled</span>
                        ) : (
                          <span className="tag ok">Issued</span>
                        )}
                        {b.balancePaise > 0 && b.status === 'issued' && (
                          <span className="tag due">Due {inr(b.balancePaise)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {results.length > limit && (
              <button type="button" className="btn block" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({results.length - limit} more)
              </button>
            )}
          </>
        )}
      </section>
    </>
  );
}
