import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, Menu, safeStorage, session } from 'electron';
import { CloudSync } from './cloud/sync';
import { registerIpc } from './ipc';
import { buildSampleData } from './sample';
import { nodeFs } from './store/fsx';
import { Store } from './store/repository';

/** Set when run by `npm run sample-bill`: render one bill to this PDF path and quit. */
const SAMPLE_PDF = process.env.KINLEY_SAMPLE_PDF ?? '';
const DEV_URL = process.env.ELECTRON_RENDERER_URL ?? '';

function dataDir(): string {
  if (SAMPLE_PDF) return mkdtempSync(path.join(tmpdir(), 'kinley-sample-'));
  return process.env.KINLEY_DATA_DIR ?? path.join(app.getPath('documents'), 'KinleyBilling');
}

/**
 * The window is fully offline: it may load only the bundled app files (and the dev server).
 * The one exception to "nothing leaves the machine" is the optional sharing with the website,
 * which the main process does (CloudSync) only after the owner connects it in Settings.
 */
function lockDownNetwork(): void {
  const allowed = (url: string): boolean =>
    url.startsWith('file:') ||
    url.startsWith('devtools:') ||
    url.startsWith('data:') ||
    url.startsWith('blob:') ||
    (DEV_URL !== '' && (url.startsWith(DEV_URL) || url.startsWith(DEV_URL.replace('http', 'ws'))));
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !allowed(details.url) });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => {
      if (!allowed(url)) event.preventDefault();
    });
  });
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 380,
    minHeight: 560,
    show: false,
    backgroundColor: '#F4F2ED',
    title: 'Kinley Homestay Billing',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => {
    if (!SAMPLE_PDF) {
      win.maximize();
      win.show();
    }
  });
  const hash = SAMPLE_PDF ? 'sample' : '';
  if (DEV_URL) void win.loadURL(`${DEV_URL}#${hash}`);
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash });
  return win;
}

async function main(): Promise<void> {
  if (!SAMPLE_PDF && !app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  await app.whenReady();
  Menu.setApplicationMenu(null);
  lockDownNetwork();

  let win: BrowserWindow | null = null;
  const store = new Store({
    dir: dataDir(),
    fs: nodeFs,
    onSaveState: (s) => win?.webContents.send('save:state', s),
  });

  const cloud = new CloudSync({
    dir: store.dir,
    fs: nodeFs,
    fetch: (url, init) => fetch(url, init),
    secrets: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
      decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed, 'base64')),
    },
    store: {
      exclusive: (fn) => store.exclusive(fn),
      adopt: async (rebuild) => {
        const snapshot = await store.adopt(rebuild);
        win?.webContents.send('data:changed', snapshot);
      },
      report: (notes) => store.report(notes),
      backupTo: (name) => store.backupTo(name),
    },
    onStatus: (s) => win?.webContents.send('cloud:status', s),
  });
  await store.open();
  if (SAMPLE_PDF) {
    for (const op of buildSampleData()) await store.dispatch(op);
  } else {
    await cloud.open();
    store.share = cloud;
    cloud.start();
  }

  win = createWindow();
  registerIpc({ store, cloud, getWindow: () => win, samplePdfPath: SAMPLE_PDF });

  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => {
    cloud.stop();
    app.quit();
  });
}

void main();
