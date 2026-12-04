/**
 * The store: the one place data is read and written.
 *
 * dispatch(op):
 *   1. apply the op to the in-memory state (this validates it; bad input never reaches disk)
 *   2. append it to the journal (fsync)            ← from here on the change survives a crash
 *   3. save: if the workbook changed on disk since we last saw it (edited in Excel), re-read it
 *      and replay our pending ops on top; take the daily backup; write temp + rename.
 *   4. on success clear the journal; if the file is locked keep everything pending and report it.
 */
import path from 'node:path';
import { localDate, localStamp } from '@shared/dates';
import { applyOp, replay, type Op } from '@shared/ops';
import { seedData } from '@shared/seed';
import type { AppData } from '@shared/types';
import type { SaveState, Snapshot } from '@shared/api';
import { writeAtomic } from './atomic';
import { dailyBackup } from './backup';
import { isLockError, type Fs } from './fsx';
import { appendJournal, clearJournal, readJournal } from './journal';
import { bufferToData, workbookToBuffer } from './workbook';

export const WORKBOOK_NAME = 'kinley-data.xlsx';
export const LOCKED_MESSAGE =
  'Your changes are safe but not yet saved to the Excel file. Close kinley-data.xlsx in Excel, then press Retry.';

export interface StoreOptions {
  dir: string;
  fs: Fs;
  now?: () => Date;
  onSaveState?: (s: SaveState) => void;
}

export class Store {
  readonly dir: string;
  readonly workbookPath: string;
  readonly journalPath: string;
  readonly backupDir: string;
  private readonly fs: Fs;
  private readonly now: () => Date;
  private readonly onSaveState: (s: SaveState) => void;

  /** What the workbook on disk holds (as of lastMtime). */
  private base: AppData = seedData();
  private pending: Op[] = [];
  private data: AppData = this.base;
  private lastMtime: number | null = null;
  private save: SaveState = {
    status: 'saved',
    pending: 0,
    message: '',
    dropped: [],
    lastSavedAt: '',
  };
  private loadError = '';
  private chain: Promise<void> = Promise.resolve();

  constructor(opts: StoreOptions) {
    this.dir = opts.dir;
    this.fs = opts.fs;
    this.now = opts.now ?? (() => new Date());
    this.onSaveState = opts.onSaveState ?? (() => undefined);
    this.workbookPath = path.join(opts.dir, WORKBOOK_NAME);
    this.journalPath = path.join(opts.dir, 'pending-changes.journal');
    this.backupDir = path.join(opts.dir, 'backups');
  }

  /** Load the workbook (creating it on first run) and replay any unsaved journal. */
  async open(): Promise<Snapshot> {
    await this.fs.mkdir(this.dir);
    this.loadError = '';
    if (await this.fs.exists(this.workbookPath)) {
      try {
        await this.readBase();
      } catch (e) {
        this.loadError = errorMessage(e);
        this.base = seedData();
      }
    } else {
      this.base = seedData();
      this.lastMtime = null;
    }
    const journal = await readJournal(this.fs, this.journalPath);
    const { data, rejected } = replay(this.base, journal);
    this.data = data;
    this.pending = journal.filter((op) => !rejected.some((r) => r.op === op));
    this.save.dropped = rejected.map((r) => `${describeOp(r.op)}: ${r.reason}`);
    if (!this.loadError) {
      const firstRun = this.lastMtime === null;
      if (firstRun || this.pending.length > 0) await this.flush(false);
    } else {
      this.setSave({
        status: 'error',
        message: `The data file could not be read: ${this.loadError}`,
      });
    }
    return this.snapshot();
  }

  snapshot(): Snapshot {
    return {
      data: this.data,
      save: { ...this.save, pending: this.pending.length },
      dataDir: this.dir,
      workbookPath: this.workbookPath,
      loadError: this.loadError,
    };
  }

  /** Validate and apply an op. Throws DomainError (shown to the user) if it is not allowed. */
  async dispatch(op: Op): Promise<Snapshot> {
    if (this.loadError)
      throw new Error(
        'The data file could not be read, so changes are switched off until it is fixed.',
      );
    const next = applyOp(this.data, op);
    await appendJournal(this.fs, this.journalPath, op);
    this.data = next;
    this.pending.push(op);
    await this.flush(false);
    return this.snapshot();
  }

  /** Try saving again. `force` ignores an Excel owner-lock file that may be left over from a crash. */
  async retry(force: boolean): Promise<Snapshot> {
    const seen = this.save.dropped;
    await this.flush(force);
    // Dropped changes already shown to the person are cleared once everything is saved;
    // any found during this retry stay listed.
    if (this.save.status === 'saved' && seen.length > 0) {
      this.setSave({ dropped: this.save.dropped.filter((d) => !seen.includes(d)) });
    }
    return this.snapshot();
  }

  /** Re-read the workbook (e.g. after the owner edited prices in Excel). */
  async reload(): Promise<Snapshot> {
    return this.open();
  }

  /** Copy the workbook to a destination of the user's choice (USB stick). */
  async exportCopy(dest: string): Promise<void> {
    await this.flush(false);
    await this.fs.copyFile(this.workbookPath, dest);
  }

  private flush(force: boolean): Promise<void> {
    const run = this.chain.then(() => this.doFlush(force));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async doFlush(force: boolean): Promise<void> {
    if (this.loadError) return;
    if (this.pending.length === 0 && this.lastMtime !== null) {
      this.setSave({ status: 'saved', message: '' });
      return;
    }
    this.setSave({ status: 'saving', message: '' });
    try {
      if (!force && (await this.excelHasItOpen())) {
        this.setSave({ status: 'locked', message: LOCKED_MESSAGE });
        return;
      }
      const mtime = await this.fs.mtimeMs(this.workbookPath);
      if (mtime !== null && mtime !== this.lastMtime) {
        // Someone saved the workbook outside the app. Their version is the new base.
        await this.readBase();
        const { data, rejected } = replay(this.base, this.pending);
        this.data = data;
        if (rejected.length > 0) {
          this.pending = this.pending.filter((op) => !rejected.some((r) => r.op === op));
          this.save.dropped = [
            ...this.save.dropped,
            ...rejected.map((r) => `${describeOp(r.op)}: ${r.reason}`),
          ];
        }
      }
      await dailyBackup(this.fs, this.workbookPath, this.backupDir, localDate(this.now()));
      const buffer = await workbookToBuffer(this.data);
      await writeAtomic(this.fs, this.workbookPath, buffer);
      this.lastMtime = await this.fs.mtimeMs(this.workbookPath);
      this.base = this.data;
      this.pending = [];
      await clearJournal(this.fs, this.journalPath);
      this.setSave({ status: 'saved', message: '', lastSavedAt: localStamp(this.now()) });
    } catch (e) {
      if (isLockError(e)) {
        this.setSave({ status: 'locked', message: LOCKED_MESSAGE });
      } else {
        this.setSave({ status: 'error', message: `Could not save: ${errorMessage(e)}` });
      }
    }
  }

  private async readBase(): Promise<void> {
    const mtime = await this.fs.mtimeMs(this.workbookPath);
    const buffer = await this.fs.readFile(this.workbookPath);
    this.base = await bufferToData(buffer);
    this.lastMtime = mtime;
  }

  /** Excel writes "~$name.xlsx" and LibreOffice ".~lock.name.xlsx#" next to a file it has open. */
  private async excelHasItOpen(): Promise<boolean> {
    const excel = path.join(this.dir, `~$${WORKBOOK_NAME}`);
    const libre = path.join(this.dir, `.~lock.${WORKBOOK_NAME}#`);
    return (await this.fs.exists(excel)) || (await this.fs.exists(libre));
  }

  private setSave(patch: Partial<SaveState>): void {
    this.save = { ...this.save, ...patch, pending: this.pending.length };
    this.onSaveState({ ...this.save });
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function describeOp(op: Op): string {
  switch (op.type) {
    case 'order.add':
      return `Food added (${op.lines.map((l) => `${l.qty} × ${l.itemName}`).join(', ')})`;
    case 'payment.add':
      return `Advance of ₹${op.payment.amountPaise / 100}`;
    case 'stay.create':
      return `Check-in of ${op.stay.guestName}`;
    case 'checkout':
      return 'Check-out';
    case 'walkin.issue':
      return 'Walk-in bill';
    case 'bill.cancel':
      return `Cancelling bill ${op.billNo}`;
    default:
      return 'A change';
  }
}

/** Default timestamp for ops created in the main process (tests, scripts). */
export function stampNow(): string {
  return localStamp(new Date());
}
