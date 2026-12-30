const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, shell } = require('electron');
const {
  workspaceEnv,
  resolveSidecar,
  isValidWorkspaceId,
  listWorkspaces,
  startSidecar,
  stopSidecar,
} = require('./sidecar');
const { createLogger } = require('./logfile');
const { exportDiagnostics } = require('./diagnostics');
const { e2ePickDir, pickResult } = require('./pickdir');

const REPO_ROOT = path.resolve(__dirname, '..');
/** 打包态前端在 Contents/Resources/web（= frontend/dist），开发态读仓库产物（10 §1） */
const DIST_DIR = () => (app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(REPO_ROOT, 'frontend', 'dist'));
const DEV_URL = process.env.MURRE_DEV_URL || '';

let child = null;
let win = null;
let apiBase = '';
let wsId = (process.env.MURRE_WORKSPACE || 'default').trim().toLowerCase();
let quitting = false;
let attempts = 0;
let restarting = false;
let restartTimer = null;
let stableTimer = null;
let menuKey = '';

// 崩溃恢复退避（10 §4）：最多 2 次重启
const RESTART_DELAYS = [1000, 3000];

const mainLog = createLogger(path.join(app.getPath('userData'), 'logs'), 'main.log');
const sidecarLog = createLogger(path.join(app.getPath('userData'), 'logs'), 'sidecar.log');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function registerAppProtocol() {
  const root = DIST_DIR();
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root + path.sep)) return new Response('forbidden', { status: 403 });
    const send = (p) =>
      new Response(fs.readFileSync(p), { headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    try {
      return send(file);
    } catch {
      // SPA 路由（/projects、/chat/…）刷新时没有对应文件：无扩展名一律回 index.html
      if (!path.extname(file)) {
        try {
          return send(path.join(root, 'index.html'));
        } catch {
          /* fallthrough */
        }
      }
      return new Response('not found', { status: 404 });
    }
  });
}

/** 渲染层副作用统一走这里（窗口可能已销毁） */
function sendState(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('murre:sidecar-state', payload);
}

/** 起 sidecar 并等握手；成功设置 apiBase。 */
async function bootSidecar() {
  const { id, env } = workspaceEnv(app.getPath('userData'), wsId, process.env);
  wsId = id;
  const spec = resolveSidecar(REPO_ROOT, process.env, {
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  });
  // 打包态 pi 不在 PATH 上，必须显式告诉后端（10 §2）
  if (app.isPackaged) env.PI_BIN = path.join(process.resourcesPath, 'bin', 'pi-cli');
  mainLog('info', `workspace=${id} sidecar=${spec.cmd} ${spec.args.join(' ')}`);
  const started = startSidecar({
    ...spec,
    env,
    // 打包态首次执行未签名二进制要过 Gatekeeper 扫描，实测冷启动可到 ~11s，留足 45s
    timeoutMs: 45000,
    onLog: (line) => sidecarLog('info', line),
  });
  const proc = started.child;
  proc.intentional = false;
  child = proc;
  proc.on('exit', (code, signal) => {
    sidecarLog('info', `exited code=${code} signal=${signal}`);
    mainLog('info', `sidecar exited code=${code} signal=${signal}`);
    if (child === proc) child = null;
    // 主动退出 / 切工作区 / 清空数据 / 首次启动失败都不算崩溃
    if (proc.intentional || quitting) return;
    handleSidecarCrash();
  });
  const port = await started.ready;
  mainLog('info', `MURRE_READY port=${port}`);
  apiBase = `http://127.0.0.1:${port}`;
  return port;
}

/** 停掉当前 sidecar，并标记为主动停止（不计入崩溃次数） */
async function stopCurrent(timeoutMs = 10000) {
  const proc = child;
  child = null;
  if (!proc) return;
  proc.intentional = true;
  await stopSidecar(proc, timeoutMs);
}

function clearTimers() {
  clearTimeout(restartTimer);
  clearTimeout(stableTimer);
  restartTimer = null;
  stableTimer = null;
}

/** sidecar 非主动退出 → 退避重启 ≤2 次 → 仍失败则 failed（10 §4） */
function handleSidecarCrash() {
  if (restarting) return; // boot 期间再挂：由 scheduleRestart 的 catch 续算次数
  scheduleRestart();
}

function scheduleRestart() {
  if (attempts >= RESTART_DELAYS.length) {
    mainLog('error', `sidecar failed after ${RESTART_DELAYS.length} restarts`);
    sendState({ state: 'failed', attempts: RESTART_DELAYS.length });
    return;
  }
  attempts += 1;
  restarting = true;
  mainLog('warn', `sidecar restart attempt=${attempts}`);
  sendState({ state: 'restarting', attempt: attempts });
  clearTimeout(restartTimer);
  restartTimer = setTimeout(async () => {
    try {
      const port = await bootSidecar();
      await rebuildWindow();
      sendState({ state: 'ready', port });
      // 稳定 60s 才把次数清零，避免「起-崩-起」无限循环
      clearTimeout(stableTimer);
      stableTimer = setTimeout(() => {
        attempts = 0;
      }, 60000);
    } catch (err) {
      mainLog('error', `sidecar restart ${attempts} failed: ${err.message}`);
      restarting = false;
      scheduleRestart();
      return;
    }
    restarting = false;
  }, RESTART_DELAYS[attempts - 1]);
}

async function createWindow() {
  const browserWin = new BrowserWindow({
    width: 1280,
    height: 840,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [
        `--murre-api-base=${apiBase}`,
        `--murre-workspace=${wsId}`,
        `--murre-app-version=${app.getVersion()}`,
      ],
    },
  });
  win = browserWin;
  browserWin.once('ready-to-show', () => browserWin.show());
  // 重建窗口时旧窗口的 closed 事件不能把 win 置空（否则后续 IPC/事件全丢）
  browserWin.on('closed', () => {
    if (win === browserWin) win = null;
  });
  browserWin.on('focus', () => refreshMenu());
  const url = DEV_URL || 'app://bundle/';
  mainLog('info', `loading ${url}`);
  await browserWin.loadURL(url);
  const injected = await browserWin.webContents.executeJavaScript('window.murre && window.murre.apiBase');
  mainLog('info', `renderer apiBase=${injected}`);
}

async function rebuildWindow() {
  const old = win;
  await createWindow();
  if (old && !old.isDestroyed()) old.close();
}

async function restartSidecar(nextWs) {
  if (nextWs) wsId = String(nextWs);
  quitting = false;
  attempts = 0;
  restarting = false;
  clearTimers();
  await stopCurrent();
  await bootSidecar();
  await rebuildWindow();
  refreshMenu();
  return { apiBase, workspace: wsId };
}

/** 菜单里的工作区列表每次都重读目录，只在变化时重建菜单（10 §7） */
function refreshMenu() {
  let ids = [];
  try {
    ids = listWorkspaces(app.getPath('userData'));
  } catch {
    ids = [];
  }
  const key = `${wsId}|${ids.join(',')}`;
  if (key === menuKey) return;
  menuKey = key;
  buildMenu(ids.includes(wsId) ? ids : [wsId, ...ids]);
}

function buildMenu(ids) {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      {
        label: '工作区',
        submenu: [
          ...ids.map((id) => ({
            label: id,
            type: 'radio',
            checked: id === wsId,
            click: () => {
              if (id === wsId) return;
              restartSidecar(id).catch((e) => {
                mainLog('error', `switch workspace failed: ${e.message}`);
                dialog.showErrorBox('切换工作区失败', e.message);
              });
            },
          })),
          { type: 'separator' },
          {
            label: '新建工作区…',
            click: () => {
              void createWorkspaceFromMenu();
            },
          },
        ],
      },
      {
        label: '工具',
        submenu: [
          { label: '导出诊断包…', click: () => void runExportDiagnostics() },
          { label: '清空当前工作区数据…', click: () => void runClearWorkspace() },
        ],
      },
      {
        role: 'help',
        submenu: [{ label: '关于 Murre', click: () => app.showAboutPanel() }],
      },
    ]),
  );
}

const WS_ID_ERROR = '标识不合法：只允许小写字母、数字、-、_、.，首位不能是符号，最长 64 位';

/** 原生输入框：子窗口提交后跳 murre-prompt:<value>，主进程拦下取值（没装 Electron 的 prompt API） */
function promptWorkspaceId() {
  return new Promise((resolve) => {
    const pw = new BrowserWindow({
      width: 420,
      height: 190,
      resizable: false,
      minimizable: false,
      title: '新建工作区',
      parent: win ?? undefined,
      modal: Boolean(win),
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
      if (!pw.isDestroyed()) pw.close();
    };
    pw.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('murre-prompt:')) return;
      event.preventDefault();
      finish(decodeURIComponent(url.slice('murre-prompt:'.length)) || null);
    });
    pw.on('closed', () => finish(null));
    void pw.loadFile(path.join(__dirname, 'prompt.html'));
  });
}

async function createWorkspace(id) {
  if (!isValidWorkspaceId(id)) return { error: WS_ID_ERROR };
  fs.mkdirSync(path.join(app.getPath('userData'), 'workspaces', id), { recursive: true });
  try {
    const res = await restartSidecar(id);
    return { ...res };
  } catch (err) {
    return { error: err.message };
  }
}

async function createWorkspaceFromMenu() {
  let value = await promptWorkspaceId();
  if (value === null) return;
  while (!isValidWorkspaceId(value.trim().toLowerCase())) {
    dialog.showErrorBox('新建工作区失败', WS_ID_ERROR);
    value = await promptWorkspaceId();
    if (value === null) return;
  }
  const res = await createWorkspace(value.trim().toLowerCase());
  if (res.error) dialog.showErrorBox('新建工作区失败', res.error);
}

const CLEAR_DETAIL = [
  '将删除：',
  ' · 会话与消息',
  ' · 项目、文档、文件',
  ' · 技能与 MCP 配置',
  ' · 模型供应商与 API Key',
  ' · pi 会话上下文与日志',
  '不删日志与诊断包，也不影响其他工作区。',
].join('\n');

// 无人值守端到端（I23/I25）：原生确认框没法点，用 env 注入返回值按顺序消费
const E2E_DIALOG_REPLIES = (process.env.MURRE_E2E_DIALOG_REPLIES || '')
  .split(',')
  .filter(Boolean)
  .map(Number);

async function askDialog(opts) {
  if (E2E_DIALOG_REPLIES.length) return { response: E2E_DIALOG_REPLIES.shift(), checkboxChecked: false };
  return win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
}

async function clearWorkspace() {
  const opts = {
    type: 'warning',
    message: `清空工作区 ${wsId}？`,
    detail: CLEAR_DETAIL,
    buttons: ['取消', '清空'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const { response } = await askDialog(opts);
  if (response !== 1) return { cleared: false };

  const wsDir = path.join(app.getPath('userData'), 'workspaces', wsId);
  try {
    await stopCurrent(15000);
    clearTimers();
    attempts = 0;
    restarting = false;
    fs.rmSync(wsDir, { recursive: true, force: true });
  } catch (err) {
    mainLog('error', `clear workspace failed: ${err.message}`);
    // 删失败也可能已经把 sidecar 停了：先拉回来，别把应用留在没后端的状态
    await bootSidecar().catch((e) => mainLog('error', `recover after clear failed: ${e.message}`));
    dialog.showErrorBox('清空失败', `清空失败：${err.message}`);
    return { error: err.message };
  }
  await bootSidecar();
  await rebuildWindow();
  refreshMenu();
  mainLog('info', `workspace ${wsId} cleared`);
  return { cleared: true, workspace: wsId };
}

async function runClearWorkspace() {
  const res = await clearWorkspace();
  if (res.error || !res.cleared) return res;
  // 清完必须把渲染层的 murre.* 标记一起清掉，否则首启引导不会再弹（I25 负例）
  if (win && !win.isDestroyed()) {
    await win.webContents
      .executeJavaScript(
        "Object.keys(localStorage).filter((k) => k.startsWith('murre.')).forEach((k) => localStorage.removeItem(k)); location.reload();",
      )
      .catch((e) => mainLog('error', `renderer reset after clear failed: ${e.message}`));
  }
  return res;
}

async function fetchHealth() {
  try {
    const res = await fetch(`${apiBase}/api/health`);
    return await res.json();
  } catch (err) {
    return { error: String(err && err.message ? err.message : err) };
  }
}

async function runExportDiagnostics() {
  const opts = {
    type: 'question',
    message: '导出诊断包？',
    detail: '将导出对话日志与脱敏后的环境信息；不含 API Key 与 MCP 配置。',
    buttons: ['取消', '导出'],
    defaultId: 1,
    cancelId: 0,
    noLink: true,
  };
  const { response } = await askDialog(opts);
  if (response !== 1) return { canceled: true };
  const health = await fetchHealth();
  const meta = {
    generatedAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    backendVersion: health?.version ?? null,
    piVersion: health?.pi?.version ?? null,
    platform: process.platform,
    arch: process.arch,
    osVersion: process.getSystemVersion ? process.getSystemVersion() : os.release(),
    workspace: wsId,
  };
  try {
    const out = exportDiagnostics({ userData: app.getPath('userData'), meta, health });
    mainLog('info', `diagnostics exported ${out}`);
    if (!process.env.MURRE_E2E) shell.showItemInFolder(out);
    return { path: out };
  } catch (err) {
    mainLog('error', `diagnostics failed: ${err.message}`);
    dialog.showErrorBox('导出诊断包失败', err.message);
    return { error: err.message };
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAboutPanelOptions({
      applicationName: 'Murre',
      applicationVersion: app.getVersion(),
      version: `Electron ${process.versions.electron}`,
      copyright: '本地个人智能体工作台',
    });
    registerAppProtocol();
    buildMenu([]);
    refreshMenu();

    ipcMain.handle('murre:switch-workspace', async (_event, id) => {
      try {
        return await restartSidecar(id);
      } catch (err) {
        return { error: err.message, apiBase, workspace: wsId };
      }
    });
    ipcMain.handle('murre:list-workspaces', () => ({
      current: wsId,
      items: listWorkspaces(app.getPath('userData')).map((id) => ({ id, current: id === wsId })),
    }));
    ipcMain.handle('murre:create-workspace', async (_event, id) => createWorkspace(String(id ?? '').trim().toLowerCase()));
    ipcMain.handle('murre:restart-sidecar', async () => {
      attempts = 0;
      restarting = false;
      clearTimers();
      try {
        return await restartSidecar();
      } catch (err) {
        return { error: err.message };
      }
    });
    ipcMain.handle('murre:clear-workspace', () => clearWorkspace());
    ipcMain.handle('murre:export-diagnostics', () => runExportDiagnostics());
    // 迭代 11（docs/specs/11_app_sidebar.md §1）：选本地项目目录；只读型，不落盘
    ipcMain.handle('murre:pick-directory', async () => {
      const injected = e2ePickDir(process.env.MURRE_E2E_PICK_DIR);
      if (injected) return injected;
      try {
        const opts = {
          title: '选择项目目录',
          buttonLabel: '选择此目录',
          properties: ['openDirectory', 'createDirectory'],
          defaultPath: os.homedir(),
        };
        const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
        return pickResult(r);
      } catch (err) {
        return { canceled: true, error: String(err && err.message ? err.message : err) };
      }
    });

    try {
      await bootSidecar();
    } catch (err) {
      quitting = true;
      mainLog('error', `fatal: ${err.message}`);
      sendState({ state: 'failed', attempts: 0 });
      dialog.showErrorBox('Murre 启动失败', err.message);
      app.exit(1);
      return;
    }
    refreshMenu();
    if (!DEV_URL && !fs.existsSync(path.join(DIST_DIR(), 'index.html'))) {
      dialog.showErrorBox('Murre 启动失败', `前端构建产物不存在：${DIST_DIR()}\n请先执行 npm --prefix frontend run build`);
      app.exit(1);
      return;
    }
    await createWindow();

    // 无人值守端到端驱动：MURRE_E2E=export,clear 按序跑菜单动作，结果写 main.log
    if (process.env.MURRE_E2E) {
      const results = [];
      for (const step of process.env.MURRE_E2E.split(',')) {
        if (step === 'export') results.push({ export: await runExportDiagnostics() });
        if (step === 'clear') results.push({ clear: await runClearWorkspace() });
      }
      mainLog('info', `e2e ${JSON.stringify(results)}`);
    }
  }).catch((err) => {
    mainLog('error', `fatal: ${err.message}`);
    app.exit(1);
  });

  app.on('window-all-closed', () => app.quit());

  app.on('will-quit', (event) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    event.preventDefault();
    quitting = true;
    clearTimers();
    stopCurrent(5000).then(() => app.quit());
  });
}
