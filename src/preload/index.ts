import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { KinleyApi, SaveState, Snapshot } from '../shared/api';
import type { CloudStatus } from '../shared/cloud';

const api: KinleyApi = {
  platform: 'desktop',
  load: () => ipcRenderer.invoke('data:load'),
  onData: (cb) => {
    const listener = (_e: IpcRendererEvent, s: Snapshot): void => cb(s);
    ipcRenderer.on('data:changed', listener);
    return () => ipcRenderer.removeListener('data:changed', listener);
  },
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
  cloudStatus: () => ipcRenderer.invoke('cloud:status'),
  cloudConnect: (input) => ipcRenderer.invoke('cloud:connect', input),
  cloudDisconnect: () => ipcRenderer.invoke('cloud:disconnect'),
  cloudSyncNow: () => ipcRenderer.invoke('cloud:syncNow'),
  onCloudStatus: (cb) => {
    const listener = (_e: IpcRendererEvent, s: CloudStatus): void => cb(s);
    ipcRenderer.on('cloud:status', listener);
    return () => ipcRenderer.removeListener('cloud:status', listener);
  },
};

contextBridge.exposeInMainWorld('kinley', api);
