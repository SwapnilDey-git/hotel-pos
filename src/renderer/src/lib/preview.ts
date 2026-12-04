import { applyOp, DomainError, type Op } from '@shared/ops';
import type { AppData, Bill } from '@shared/types';

/**
 * Run an op on a copy of the data and return the bill it would issue.
 * Uses the exact same code path as the real save, so the preview can never disagree with the bill.
 */
export function previewBill(data: AppData, op: Op): { bill: Bill | null; error: string } {
  try {
    const next = applyOp(data, op);
    const bill = next.bills.find((b) => b.id === ('billId' in op ? op.billId : ''));
    return { bill: bill ?? null, error: bill ? '' : 'Could not prepare the bill' };
  } catch (e) {
    return {
      bill: null,
      error:
        e instanceof DomainError
          ? e.message
          : e instanceof Error
            ? e.message
            : 'Could not prepare the bill',
    };
  }
}
