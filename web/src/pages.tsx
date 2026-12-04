import {
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ArrowLeft, Download, LogOut, Printer, RefreshCw, Search } from 'lucide-react';
import { cloudDaySummary, fromCloudRow, type CloudBillRow, type CloudListRow } from '@shared/cloud';
import { formatDate, formatStamp, localDate } from '@shared/dates';
import { formatINR } from '@shared/money';
import { PAYMENT_MODE_LABEL, PAYMENT_MODES, type PaymentMode } from '@shared/types';
import { BillSheet } from '../../src/renderer/src/components/BillSheet';
import { fetchBill, fetchBills, fetchLastCopy } from './data';
import { downloadBillPdf } from './pdf';
import { supabase } from './supabase';

const PAGE = 100;
const inr = (p: number) => formatINR(p, { symbol: true, decimals: false });
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function modeLabel(mode: string): string {
  return (PAYMENT_MODES as readonly string[]).includes(mode)
    ? PAYMENT_MODE_LABEL[mode as PaymentMode]
    : mode || 'Cash';
}

/** "5 Dec 2026, 1:05 pm" in hotel time (IST), whatever the viewer's own time zone. */
function istTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function todayIST(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + (330 + now.getTimezoneOffset()) * 60_000);
  return localDate(ist);
}

export function Shell({
  email,
  onSignOut,
  children,
}: {
  email: string;
  onSignOut: () => void;
  children: ReactNode;
}) {
  return (
    <div className="shell">
      <a className="skip-link no-print" href="#main">
        Skip to content
      </a>
      <header className="topbar no-print">
        <a className="brand" href="#/">
          <b>Kinley Homestay</b>
          <span>Bills online</span>
        </a>
        <div className="row web-user">
          <span className="muted small">{email}</span>
          <button type="button" className="btn ghost sm" onClick={onSignOut}>
            <LogOut size={18} aria-hidden="true" /> Sign out
          </button>
        </div>
      </header>
      <main className="main" id="main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (err)
      setError(
        /invalid/i.test(err.message) ? 'Wrong email or password.' : errText(new Error(err.message)),
      );
  };

  return (
    <div className="login">
      <form className="panel" onSubmit={(e) => void submit(e)} aria-labelledby="login-h">
        <p className="eyebrow">Kinley Homestay</p>
        <h1 id="login-h">Bills online</h1>
        <p className="muted">Sign in to see bills from the front desk.</p>
        <div className="field">
          <label htmlFor="em">Email</label>
          <input
            id="em"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input
            id="pw"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}

function LastCopy({ refreshKey }: { refreshKey: number }) {
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchLastCopy()
      .then((v) => live && setAt(v))
      .catch(() => live && setAt(null));
    return () => {
      live = false;
    };
  }, [refreshKey]);
  if (at === null) return null;
  if (at === '') return <>No bills have been copied from the hotel yet.</>;
  const stale = Date.now() - new Date(at).getTime() > 24 * 3600_000;
  return (
    <>
      Last bill copied from the hotel {istTime(at)}
      {stale && (
        <>
          {' '}
          <span className="tag due">over a day ago</span>
        </>
      )}
    </>
  );
}

function DaySummary({ date, refreshKey }: { date: string; refreshKey: number }) {
  const [rows, setRows] = useState<CloudListRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setRows(null);
    setError('');
    fetchBills({ date, query: '', limit: 500 })
      .then((r) => live && setRows(r.rows))
      .catch((e: unknown) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [date, refreshKey]);

  if (error) return <p className="form-error">{error}</p>;
  if (!rows) return <p className="muted">Loading…</p>;
  const s = cloudDaySummary(rows);
  return (
    <>
      <div className="summary-grid">
        <div className="stat">
          <span>Bills issued</span>
          <b className="num">{s.issued}</b>
        </div>
        <div className="stat">
          <span>Billed</span>
          <b className="num">{inr(s.billedPaise)}</b>
        </div>
        {PAYMENT_MODES.filter((m) => s.paidByMode[m]).map((m) => (
          <div className="stat" key={m}>
            <span>Paid at checkout · {PAYMENT_MODE_LABEL[m]}</span>
            <b className="num">{inr(s.paidByMode[m] ?? 0)}</b>
          </div>
        ))}
        <div className="stat total">
          <span>Paid at checkout</span>
          <b className="num">{inr(s.paidPaise)}</b>
        </div>
      </div>
      <p className="muted small">
        {s.cancelled > 0 &&
          `${s.cancelled} cancelled bill${s.cancelled === 1 ? '' : 's'} left out. `}
        Advances are paid before the bill, so they are not counted here; the Bills screen on the
        hotel PC shows the full day&rsquo;s collections.
      </p>
    </>
  );
}

export function BillsPage() {
  const today = todayIST();
  const [date, setDate] = useState(today);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [refreshKey, setRefreshKey] = useState(0);
  const q = useDeferredValue(query);
  const [result, setResult] = useState<{ rows: CloudListRow[]; count: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setError('');
    const t = setTimeout(() => {
      fetchBills({ date, query: q, limit })
        .then((r) => live && setResult(r))
        .catch((e: unknown) => live && setError(errText(e)));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [date, q, limit, refreshKey]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Bills</h1>
          <p className="status-line">
            <LastCopy refreshKey={refreshKey} />
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => setRefreshKey((k) => k + 1)}>
            <RefreshCw size={20} aria-hidden="true" /> Refresh
          </button>
        </div>
      </div>

      {date && (
        <section className="panel" aria-labelledby="day-h">
          <div className="section-title">
            <h2 id="day-h">{date === today ? 'Today' : formatDate(date)}</h2>
          </div>
          <DaySummary date={date} refreshKey={refreshKey} />
        </section>
      )}

      <section className="panel" aria-labelledby="find-h">
        <h2 id="find-h">Find a bill</h2>
        <div className="row wrap search-row">
          <label className="search">
            <Search size={20} aria-hidden="true" />
            <span className="sr-only">Search by bill number, name or room</span>
            <input
              type="search"
              placeholder="Bill number, name or room"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
              }}
            />
          </label>
          <div className="field">
            <label htmlFor="bill-date">Date</label>
            <input
              id="bill-date"
              type="date"
              value={date}
              max={today}
              onChange={(e) => {
                setDate(e.target.value);
                setLimit(PAGE);
              }}
            />
          </div>
          {date ? (
            <button type="button" className="btn ghost sm" onClick={() => setDate('')}>
              All dates
            </button>
          ) : (
            <button type="button" className="btn ghost sm" onClick={() => setDate(today)}>
              Today
            </button>
          )}
        </div>

        {error ? (
          <div className="empty" role="alert">
            <h3>Could not load bills</h3>
            <p>{error}</p>
            <button type="button" className="btn" onClick={() => setRefreshKey((k) => k + 1)}>
              Try again
            </button>
          </div>
        ) : !result ? (
          <p className="muted" role="status">
            Loading bills…
          </p>
        ) : result.rows.length === 0 ? (
          <div className="empty">
            <h3>{q || date ? 'No bill matches' : 'No bills yet'}</h3>
            <p>
              {q || date
                ? 'Try part of the name or the bill number, or choose "All dates".'
                : 'Bills appear here a minute or two after they are issued at the hotel, when the hotel PC is online.'}
            </p>
          </div>
        ) : (
          <>
            <p className="muted small" aria-live="polite">
              {result.count} found
            </p>
            <div className="table-wrap">
              <table className="list">
                <thead>
                  <tr>
                    <th>Bill</th>
                    <th>Date</th>
                    <th>Guest</th>
                    <th>Room</th>
                    <th className="r">Total</th>
                    <th>Paid by</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((b) => (
                    <tr key={b.bill_no}>
                      <td>
                        <a className="link" href={`#/bill/${encodeURIComponent(b.bill_no)}`}>
                          {b.bill_no}
                        </a>
                      </td>
                      <td>{formatStamp(b.issued_at)}</td>
                      <td>{b.guest_name || <span className="muted">Walk-in</span>}</td>
                      <td>
                        {b.kind === 'room' ? (
                          b.room_number
                        ) : (
                          <span className="muted">Restaurant</span>
                        )}
                      </td>
                      <td className="r num">{inr(b.total_paise)}</td>
                      <td>{b.paid_now_paise !== 0 ? modeLabel(b.payment_mode) : '—'}</td>
                      <td>
                        {b.status === 'cancelled' ? (
                          <span className="tag danger">Cancelled</span>
                        ) : (
                          <span className="tag ok">Issued</span>
                        )}
                        {b.balance_paise > 0 && b.status === 'issued' && (
                          <span className="tag due">Due {inr(b.balance_paise)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {result.count > result.rows.length && (
              <button type="button" className="btn block" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({result.count - result.rows.length} more)
              </button>
            )}
          </>
        )}
      </section>
    </>
  );
}

export function BillPage({ billNo }: { billNo: string }) {
  const [row, setRow] = useState<CloudBillRow | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [pdfState, setPdfState] = useState<'idle' | 'making' | string>('idle');
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    fetchBill(billNo)
      .then((r) => live && setRow(r))
      .catch((e: unknown) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [billNo]);

  const back = (
    <a className="btn ghost sm back" href="#/">
      <ArrowLeft size={20} aria-hidden="true" /> Bills
    </a>
  );

  if (error)
    return (
      <div className="page-head">
        <div>
          {back}
          <h1>Could not load {billNo}</h1>
          <p className="form-error">{error}</p>
        </div>
      </div>
    );
  if (row === undefined)
    return (
      <p className="muted" role="status">
        Loading {billNo}…
      </p>
    );
  if (row === null)
    return (
      <div className="page-head">
        <div>
          {back}
          <h1>{billNo} is not online</h1>
          <p className="status-line">It may not have been copied from the hotel yet.</p>
        </div>
      </div>
    );

  const { bill, settings, earlier } = fromCloudRow(row);
  const download = async () => {
    const sheet = sheetRef.current?.querySelector<HTMLElement>('.bill');
    if (!sheet) return;
    setPdfState('making');
    try {
      await downloadBillPdf(sheet, `${bill.number}.pdf`);
      setPdfState('idle');
    } catch (e) {
      setPdfState(`The PDF could not be made: ${errText(e)}. Use Print instead.`);
    }
  };
  return (
    <>
      <div className="page-head no-print">
        <div>
          {back}
          <h1>
            {bill.number}
            {bill.status === 'cancelled' && <span className="tag danger">Cancelled</span>}
          </h1>
          <p className="status-line">
            {bill.guestName || 'Walk-in'} · {formatStamp(bill.issuedAt)} · total{' '}
            {inr(bill.totalPaise)}
          </p>
        </div>
        <div className="bill-actions">
          <button
            type="button"
            className="btn primary"
            disabled={pdfState === 'making'}
            onClick={() => void download()}
          >
            <Download size={20} aria-hidden="true" />{' '}
            {pdfState === 'making' ? 'Making PDF…' : 'Download PDF'}
          </button>
          <button type="button" className="btn" onClick={() => window.print()}>
            <Printer size={20} aria-hidden="true" /> Print
          </button>
        </div>
      </div>
      {pdfState !== 'idle' && pdfState !== 'making' && (
        <p className="form-error no-print" role="alert">
          {pdfState}
        </p>
      )}
      <p className="muted small no-print">
        The guest&rsquo;s phone number is kept only on the hotel PC, so it shows as &ldquo;—&rdquo;
        here.
      </p>
      <div className="bill-stage" ref={sheetRef}>
        <BillSheet bill={bill} settings={settings} earlier={earlier} />
      </div>
    </>
  );
}
