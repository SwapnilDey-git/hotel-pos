import { useState } from 'react';
import { ArrowLeft, Ban, FileDown, Printer } from 'lucide-react';
import { isWeb, stamp, useApp } from '../lib/app';
import { billEarlierPayments } from '@shared/selectors';
import { BillSheet } from '../components/BillSheet';
import { Dialog, Field, FormError } from '../components/ui';

function CancelBill({
  number,
  kind,
  onClose,
  onDone,
}: {
  number: string;
  kind: 'room' | 'walk-in';
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, notify } = useApp();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!reason.trim()) return setError('Write a short reason, e.g. "wrong number of nights"');
    setBusy(true);
    const err = await run({
      type: 'bill.cancel',
      at: stamp(),
      billNo: number,
      reason: reason.trim(),
    });
    setBusy(false);
    if (err) return setError(err);
    notify(`Bill ${number} cancelled`);
    onDone();
  };

  return (
    <Dialog title={`Cancel bill ${number}?`} onClose={onClose}>
      <div className="stack">
        <p>
          A bill is never edited. Cancelling keeps {number} in the records, marked CANCELLED, and
          you then issue a corrected bill.
        </p>
        <p className="muted">
          {kind === 'room'
            ? 'The stay opens again with its food and advances, so you can fix it and check out again.'
            : 'The payment on this bill is removed from the day’s collections. You can then issue a new restaurant bill.'}
        </p>
        <Field label="Reason for cancelling" error={error}>
          {(p) => (
            <input
              {...p}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-autofocus
            />
          )}
        </Field>
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>
            Keep bill
          </button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => void save()}>
            Cancel bill
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function BillView({ number, fresh = false }: { number: string; fresh?: boolean }) {
  const { data, go, notify } = useApp();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const bill = data.bills.find((b) => b.number === number);

  if (!bill) {
    return (
      <div className="empty">
        <h3>Bill {number} not found</h3>
        <button type="button" className="btn" onClick={() => go({ name: 'bills' })}>
          Back to bills
        </button>
      </div>
    );
  }

  // The first view right after issuing is the original; every later view is a duplicate.
  // The owner asked for no DUPLICATE mark on the website.
  const duplicate = !fresh && !isWeb();
  const isLatestForStay =
    bill.kind === 'room' &&
    data.stays.some((s) => s.id === bill.stayId && s.billNo === bill.number);
  const canCancel = bill.status === 'issued' && (bill.kind === 'walk-in' || isLatestForStay);

  const print = async () => {
    setError('');
    const r = await window.kinley.print();
    if (!r.ok) setError(r.error ?? 'Printing failed. Check the printer and try again.');
  };

  const pdf = async () => {
    setError('');
    const name = `${bill.number}${bill.guestName ? ` ${bill.guestName}` : ''}${duplicate ? ' (duplicate)' : ''}.pdf`;
    const r = await window.kinley.savePdf(name.replace(/[\\/:*?"<>|]/g, ''));
    if (r.ok && (r.path || isWeb())) notify(isWeb() ? 'PDF downloaded' : 'PDF saved');
    else if (!r.ok) setError(r.error ?? 'Could not save the PDF.');
  };

  const afterCancel = () => {
    setCancelling(false);
    if (bill.kind === 'room') go({ name: 'checkout', id: bill.stayId });
    else go({ name: 'walkin', replaces: bill.number });
  };

  return (
    <>
      <div className="page-head no-print">
        <div>
          <button
            type="button"
            className="btn ghost sm back"
            onClick={() => go({ name: fresh ? 'rooms' : 'bills' })}
          >
            <ArrowLeft size={18} aria-hidden="true" /> {fresh ? 'Rooms' : 'Bills'}
          </button>
          <h1>Bill {bill.number}</h1>
          <p className="status-line">
            {fresh
              ? 'Issued. Print it for the guest.'
              : bill.status === 'cancelled'
                ? 'This bill was cancelled.'
                : duplicate
                  ? 'Reprints are marked DUPLICATE.'
                  : 'Print it or download the PDF.'}
          </p>
        </div>
        <div className="actions">
          {canCancel && (
            <button
              type="button"
              className="btn ghost danger-text"
              onClick={() => setCancelling(true)}
            >
              <Ban size={20} aria-hidden="true" /> Cancel bill
            </button>
          )}
          {bill.status === 'cancelled' && bill.kind === 'walk-in' && !bill.replacedByBillNo && (
            <button
              type="button"
              className="btn"
              onClick={() => go({ name: 'walkin', replaces: bill.number })}
            >
              Issue corrected bill
            </button>
          )}
          {bill.replacedByBillNo && (
            <button
              type="button"
              className="btn"
              onClick={() => go({ name: 'bill', number: bill.replacedByBillNo })}
            >
              Open {bill.replacedByBillNo}
            </button>
          )}
          <button type="button" className="btn" onClick={() => void pdf()}>
            <FileDown size={20} aria-hidden="true" /> {isWeb() ? 'Download PDF' : 'Save PDF'}
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => void print()}
            autoFocus={fresh}
          >
            <Printer size={20} aria-hidden="true" /> Print
          </button>
        </div>
      </div>
      <div className="no-print">
        <FormError message={error} />
      </div>
      <div className="bill-stage">
        <BillSheet
          bill={bill}
          settings={data.settings}
          duplicate={duplicate}
          earlier={billEarlierPayments(data, bill)}
        />
      </div>
      {cancelling && (
        <CancelBill
          number={bill.number}
          kind={bill.kind}
          onClose={() => setCancelling(false)}
          onDone={afterCancel}
        />
      )}
    </>
  );
}
