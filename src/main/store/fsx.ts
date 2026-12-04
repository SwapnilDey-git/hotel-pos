/**
 * The small slice of the file system the store needs. Injected so tests can simulate a workbook
 * that Excel is holding open (rename fails with EBUSY/EPERM on Windows).
 */
import { promises as fsp } from 'node:fs';

export interface Fs {
  readFile(path: string): Promise<Buffer>;
  readText(path: string): Promise<string>;
  /** Write and fsync, so the bytes are on disk before we rename. */
  writeFileSync(path: string, data: Buffer | string): Promise<void>;
  appendLineSync(path: string, line: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  mkdir(path: string): Promise<void>;
  mtimeMs(path: string): Promise<number | null>;
  exists(path: string): Promise<boolean>;
}

async function writeAndSync(path: string, data: Buffer | string, flag: 'w' | 'a'): Promise<void> {
  const handle = await fsp.open(path, flag);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export const nodeFs: Fs = {
  readFile: (p) => fsp.readFile(p),
  readText: (p) => fsp.readFile(p, 'utf8'),
  writeFileSync: (p, d) => writeAndSync(p, d, 'w'),
  appendLineSync: (p, line) => writeAndSync(p, `${line}\n`, 'a'),
  rename: (a, b) => fsp.rename(a, b),
  copyFile: (a, b) => fsp.copyFile(a, b),
  unlink: (p) => fsp.unlink(p),
  readdir: (p) => fsp.readdir(p),
  mkdir: async (p) => {
    await fsp.mkdir(p, { recursive: true });
  },
  mtimeMs: async (p) => {
    try {
      return (await fsp.stat(p)).mtimeMs;
    } catch (e) {
      if (isCode(e, 'ENOENT')) return null;
      throw e;
    }
  },
  exists: async (p) => {
    try {
      await fsp.access(p);
      return true;
    } catch {
      return false;
    }
  },
};

export function isCode(e: unknown, ...codes: string[]): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    'code' in e &&
    codes.includes(String((e as { code: unknown }).code))
  );
}

/** Errors that mean "another program (Excel) has the file open". */
export function isLockError(e: unknown): boolean {
  return isCode(e, 'EBUSY', 'EPERM', 'EACCES');
}
