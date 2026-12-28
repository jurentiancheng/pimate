const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find((a) => a.startsWith('--murre-api-base='));
const apiBase = arg ? arg.slice('--murre-api-base='.length) : '';

contextBridge.exposeInMainWorld('murre', {
  apiBase,
  switchWorkspace: (id) => ipcRenderer.invoke('murre:switch-workspace', id),
});
