import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { KinleyApi, SaveState } from '../shared/api';

const api: KinleyApi = {
  load: () => ipcRenderer.invoke('data:load'),
  dispatch: (op) => ipcRenderer.invoke('data:dispatch', op),
  retrySave: (force) => ipcRenderer.invoke('save:retry', force),
  reload: () => ipcRenderer.invoke('data:reload'),
  onSaveState: (cb) => {
    const listener = (_e: IpcRendererEvent, s: SaveState): void => cb(s);
    ipcRenderer.on('save:state', listener);
    return () => ipcRenderer.removeListener('save:state', listener);
  },
  print: () => ipcRenderer.invoke('bill:print'),
  savePdf: (name) => ipcRenderer.invoke('bill:pdf', name),
  openDataFolder: () => ipcRenderer.invoke('data:openFolder'),
  backupNow: () => ipcRenderer.invoke('data:backupNow'),
  sampleReady: () => ipcRenderer.send('sample:ready'),
};

contextBridge.exposeInMainWorld('kinley', api);
