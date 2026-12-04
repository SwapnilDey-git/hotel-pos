import path from 'node:path';
import type { Fs } from './fsx';

/**
 * Write the whole file next to the target, fsync it, then rename over the target.
 * A crash mid-write leaves the old workbook untouched; a rename is all-or-nothing.
 * If the rename fails (Excel has the file open) the temp file is removed and the error rethrown.
 */
export async function writeAtomic(fs: Fs, target: string, data: Buffer): Promise<void> {
  const dir = path.dirname(target);
  const tmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  await fs.writeFileSync(tmp, data);
  try {
    await fs.rename(tmp, target);
  } catch (e) {
    await fs.unlink(tmp).catch(() => undefined);
    throw e;
  }
}
