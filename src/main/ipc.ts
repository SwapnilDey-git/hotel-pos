import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import type { DispatchResult } from '@shared/api';
import type { CloudConnectInput } from '@shared/cloud';
import { localDate } from '@shared/dates';
import type { Op } from '@shared/ops';
import type { CloudSync } from './cloud/sync';
import type { Store } from './store/repository';

interface Deps {
  store: Store;
  cloud: CloudSync;
  getWindow: () => BrowserWindow | null;
  samplePdfPath: string;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function registerIpc({ store, cloud, getWindow, samplePdfPath }: Deps): void {
  ipcMain.handle('data:load', () => store.snapshot());

  ipcMain.handle('data:dispatch', async (_e, op: Op): Promise<DispatchResult> => {
    try {
      const snapshot = await store.dispatch(op);
      cloud.kick();
      return { ok: true, snapshot };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

  ipcMain.handle('save:retry', (_e, force: boolean) => store.retry(Boolean(force)));
  ipcMain.handle('data:reload', async () => {
    const snapshot = await store.reload();
    cloud.kick();
    return snapshot;
  });

  ipcMain.handle('cloud:status', () => cloud.status());
  ipcMain.handle('cloud:connect', (_e, input: CloudConnectInput) => cloud.connect(input));
  ipcMain.handle('cloud:disconnect', () => cloud.disconnect());
  ipcMain.handle('cloud:syncNow', () => cloud.syncNow());

  ipcMain.handle('bill:print', async () => {
    const win = getWindow();
    if (!win) return { ok: false, error: 'No window' };
    return new Promise<{ ok: boolean; error?: string }>((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (success, reason) => {
        // Pressing Cancel in the print dialog is not an error.
        resolve(success || reason === 'cancelled' ? { ok: true } : { ok: false, error: reason });
      });
    });
  });

  ipcMain.handle('bill:pdf', async (_e, suggestedName: string) => {
    const win = getWindow();
    if (!win) return { ok: false, error: 'No window' };
    const safeName = suggestedName.replace(/[^\w.-]+/g, '-');
    const result = await dialog.showSaveDialog(win, {
      title: 'Save bill as PDF',
      defaultPath: path.join(app.getPath('documents'), safeName),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false };
    try {
      const pdf = await win.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
      });
      await writeFile(result.filePath, pdf);
      return { ok: true, path: result.filePath };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

  ipcMain.handle('data:openFolder', async () => {
    await shell.openPath(store.dir);
  });

  ipcMain.handle('data:backupNow', async () => {
    const win = getWindow();
    if (!win) return { ok: false, error: 'No window' };
    const result = await dialog.showSaveDialog(win, {
      title: 'Save a copy of the data (for example to a USB drive)',
      defaultPath: path.join(
        app.getPath('documents'),
        `kinley-data-copy-${localDate(new Date())}.xlsx`,
      ),
      filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false };
    try {
      await store.exportCopy(result.filePath);
      return { ok: true, path: result.filePath };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });

  // Sample-bill mode: the renderer says when the bill is on screen, we write the PDF and quit.
  ipcMain.on('sample:ready', () => {
    const win = getWindow();
    if (!samplePdfPath || !win) return;
    void win.webContents
      .printToPDF({ printBackground: true, preferCSSPageSize: true })
      .then((pdf) => writeFile(samplePdfPath, pdf))
      .then(() => app.quit())
      .catch((e: unknown) => {
        console.error(e);
        app.exit(1);
      });
  });
}
