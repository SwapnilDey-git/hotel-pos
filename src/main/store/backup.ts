import path from 'node:path';
import { daysBetween, isISODate, type ISODate } from '@shared/dates';
import type { Fs } from './fsx';

export const BACKUP_KEEP_DAYS = 60;
const NAME_RE = /^kinley-data-(\d{4}-\d{2}-\d{2})\.xlsx$/;

export function backupName(date: ISODate): string {
  return `kinley-data-${date}.xlsx`;
}

/**
 * Before the first save of a day, copy the workbook as it was to backups/kinley-data-<date>.xlsx.
 * Returns the backup path if one was made.
 */
export async function dailyBackup(
  fs: Fs,
  workbookPath: string,
  backupDir: string,
  today: ISODate,
): Promise<string | null> {
  if (!(await fs.exists(workbookPath))) return null;
  await fs.mkdir(backupDir);
  const target = path.join(backupDir, backupName(today));
  if (await fs.exists(target)) return null;
  const tmp = `${target}.tmp`;
  await fs.copyFile(workbookPath, tmp);
  await fs.rename(tmp, target);
  await pruneBackups(fs, backupDir, today);
  return target;
}

/** Delete dated backups older than 60 days. Files that don't match the naming pattern are left alone. */
export async function pruneBackups(
  fs: Fs,
  backupDir: string,
  today: ISODate,
  keepDays = BACKUP_KEEP_DAYS,
): Promise<string[]> {
  const removed: string[] = [];
  for (const name of await fs.readdir(backupDir)) {
    const date = NAME_RE.exec(name)?.[1];
    if (!date || !isISODate(date)) continue;
    if (daysBetween(date, today) >= keepDays) {
      await fs.unlink(path.join(backupDir, name));
      removed.push(name);
    }
  }
  return removed;
}
