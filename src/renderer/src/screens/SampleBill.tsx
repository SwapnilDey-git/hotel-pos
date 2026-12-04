import { useEffect } from 'react';
import type { Snapshot } from '@shared/api';
import { billEarlierPayments } from '@shared/selectors';
import { BillSheet } from '../components/BillSheet';

/** Used only by `npm run sample-bill`: render the newest issued bill, then tell main to print it to PDF. */
export function SampleBill({ snap }: { snap: Snapshot }) {
  const bill = snap.data.bills.filter((b) => b.status === 'issued').at(-1);
  useEffect(() => {
    void document.fonts.ready.then(() => window.kinley.sampleReady());
  }, []);
  if (!bill) return <p>No bill in the sample data.</p>;
  return (
    <div className="bill-stage">
      <BillSheet
        bill={bill}
        settings={snap.data.settings}
        earlier={billEarlierPayments(snap.data, bill)}
      />
    </div>
  );
}
