const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol } = require('electron');
const { workspaceEnv, resolveSidecar, startSidecar, stopSidecar } = require('./sidecar');

const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'frontend', 'dist');
const DEV_URL = process.env.MURRE_DEV_URL || '';
const log = (msg) => console.log(`[murre] ${msg}`);

let child = null;
let win = null;
let apiBase = '';
let wsId = (process.env.MURRE_WORKSPACE || 'default').trim().toLowerCase();
let quitting = false;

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
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    const file = path.normalize(path.join(DIST_DIR, rel));
    if (!file.startsWith(DIST_DIR + path.sep)) return new Response('forbidden', { status: 403 });
    try {
      const body = fs.readFileSync(file);
      return new Response(body, { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}

async function bootSidecar() {
  const { id, env } = workspaceEnv(app.getPath('userData'), wsId, process.env);
  wsId = id;
  const spec = resolveSidecar(REPO_ROOT, process.env);
  log(`workspace=${id} sidecar=${spec.cmd} ${spec.args.join(' ')}`);
  try {
    const started = startSidecar({
      ...spec,
      env,
      timeoutMs: 10000,
      onLog: (line) => log(`[sidecar] ${line}`),
    });
    child = started.child;
    child.on('exit', (code, signal) => {
      log(`sidecar exited code=${code} signal=${signal}`);
      if (child && !quitting) child = null;
    });
    const port = await started.ready;
    log(`MURRE_READY port=${port}`);
    apiBase = `http://127.0.0.1:${port}`;
  } catch (err) {
    await stopSidecar(child);
    dialog.showErrorBox('Murre 启动失败', `${err.message}\n\nsidecar: ${spec.cmd} ${spec.args.join(' ')}`);
    throw err;
  }
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [`--murre-api-base=${apiBase}`],
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  const url = DEV_URL || 'app://bundle/index.html';
  log(`loading ${url}`);
  await win.loadURL(url);
  const injected = await win.webContents.executeJavaScript('window.murre && window.murre.apiBase');
  log(`renderer apiBase=${injected}`);
}

async function restartSidecar(nextWs) {
  if (nextWs) wsId = String(nextWs);
  quitting = false;
  const old = child;
  child = null;
  await stopSidecar(old);
  await bootSidecar();
  const oldWin = win;
  await createWindow();
  if (oldWin && !oldWin.isDestroyed()) oldWin.close();
  return { apiBase, workspace: wsId };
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
    registerAppProtocol();
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      {
        label: '工作区',
        submenu: [
          {
            label: '重启 sidecar（当前工作区）',
            click: () => { restartSidecar().catch((e) => log(`restart failed: ${e.message}`)); },
          },
        ],
      },
    ]));
    ipcMain.handle('murre:switch-workspace', async (_event, id) => {
      try {
        return await restartSidecar(id);
      } catch (err) {
        return { error: err.message, apiBase, workspace: wsId };
      }
    });
    await bootSidecar();
    if (!DEV_URL && !fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
      dialog.showErrorBox('Murre 启动失败', `前端构建产物不存在：${DIST_DIR}\n请先执行 npm --prefix frontend run build`);
      app.exit(1);
      return;
    }
    await createWindow();
  }).catch((err) => {
    log(`fatal: ${err.message}`);
    app.exit(1);
  });

  app.on('window-all-closed', () => app.quit());

  app.on('will-quit', (event) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    event.preventDefault();
    quitting = true;
    const proc = child;
    child = null;
    stopSidecar(proc, 5000).then(() => app.quit());
  });
}
