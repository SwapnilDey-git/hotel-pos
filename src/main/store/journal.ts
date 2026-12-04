/**
 * A write-ahead journal of changes not yet saved to the workbook. Each line is one Op as JSON.
 * It is appended (and fsynced) before the change is shown as done, and cleared only after the
 * workbook has been written successfully. If the app closes while Excel holds the file, the
 * changes are replayed from here on the next start.
 */
import type { Op } from '@shared/ops';
import { isCode, type Fs } from './fsx';

export async function appendJournal(fs: Fs, file: string, op: Op): Promise<void> {
  await fs.appendLineSync(file, JSON.stringify(op));
}

export async function readJournal(fs: Fs, file: string): Promise<Op[]> {
  let text: string;
  try {
    text = await fs.readText(file);
  } catch (e) {
    if (isCode(e, 'ENOENT')) return [];
    throw e;
  }
  const ops: Op[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as Op;
      if (typeof parsed === 'object' && parsed !== null && typeof parsed.type === 'string')
        ops.push(parsed);
    } catch {
      // A half-written last line (power cut during append) is ignored; that change never showed as saved.
    }
  }
  return ops;
}

export async function clearJournal(fs: Fs, file: string): Promise<void> {
  await fs.writeFileSync(file, '');
}
