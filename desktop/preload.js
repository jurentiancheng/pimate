const { contextBridge, ipcRenderer } = require('electron');

const argOf = (name) => {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : '';
};

// 渲染层可见面：docs/specs/10_desktop_packaging.md §11
contextBridge.exposeInMainWorld('murre', {
  apiBase: argOf('murre-api-base'),
  workspace: argOf('murre-workspace') || undefined,
  versions: {
    app: argOf('murre-app-version') || undefined,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  switchWorkspace: (id) => ipcRenderer.invoke('murre:switch-workspace', id),
  listWorkspaces: () => ipcRenderer.invoke('murre:list-workspaces'),
  createWorkspace: (id) => ipcRenderer.invoke('murre:create-workspace', id),
  restartSidecar: () => ipcRenderer.invoke('murre:restart-sidecar'),
  clearWorkspace: () => ipcRenderer.invoke('murre:clear-workspace'),
  exportDiagnostics: () => ipcRenderer.invoke('murre:export-diagnostics'),
  // 迭代 11（docs/specs/11_app_sidebar.md §1）：选本地项目目录（只读型 IPC）
  pickDirectory: () => ipcRenderer.invoke('murre:pick-directory'),
  onSidecarState: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('murre:sidecar-state', handler);
    return () => ipcRenderer.off('murre:sidecar-state', handler);
  },
});
