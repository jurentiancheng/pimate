// Sidecar 握手/路径/生命周期里与 Electron 无关的部分，便于 node --test 直接验证。
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const WS_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** stdout 一行 `MURRE_READY {"port":N}` → 端口号；其它行返回 null。 */
function parseReadyLine(line) {
  const m = /^MURRE_READY\s+(\{.*\})\s*$/.exec(line.trim());
  if (!m) return null;
  try {
    const port = Number(JSON.parse(m[1]).port);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch {
    return null;
  }
}

/** 工作区目录映射（docs/specs/02_architecture.md §5.2）：<userData>/workspaces/<ws>/{db/app.db,runtime}。 */
function workspaceEnv(userData, ws, baseEnv = process.env) {
  const id = (ws || 'default').trim().toLowerCase();
  if (!WS_ID.test(id)) throw new Error(`非法工作区 id：${ws}`);
  const dir = path.join(userData, 'workspaces', id);
  const dbDir = path.join(dir, 'db');
  const runtimeDir = path.join(dir, 'runtime');
  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(runtimeDir, { recursive: true });
  return {
    id,
    env: {
      ...baseEnv,
      MURRE_WORKSPACE: id,
      MURRE_DB: path.join(dbDir, 'app.db'),
      PI_RUNTIME_DIR: runtimeDir,
      AUTH_MODE: baseEnv.AUTH_MODE || 'local',
    },
  };
}

function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 打包态优先 resourcesPath/bin/murre-server；开发态先仓库两处；都没有就 python3 -m app.server 兜底。 */
function resolveSidecar(repoRoot, env = process.env, { packaged = false, resourcesPath = '' } = {}) {
  if (env.MURRE_SIDECAR) {
    if (!isExecutable(env.MURRE_SIDECAR)) throw new Error(`MURRE_SIDECAR 不可执行：${env.MURRE_SIDECAR}`);
    return { cmd: env.MURRE_SIDECAR, args: [], cwd: repoRoot };
  }
  if (packaged) {
    // 打包态只认 resourcesPath：打包产物里没有仓库结构，兜底 python3 只会 spawn 失败（I19 负例）
    const p = resourcesPath ? path.join(resourcesPath, 'bin', 'murre-server') : '';
    if (p && isExecutable(p)) return { cmd: p, args: [], cwd: repoRoot };
    throw new Error(`找不到 sidecar：${p || '<resourcesPath>/bin/murre-server'} 不可执行（打包产物缺 bin/）`);
  }
  for (const p of [path.join(repoRoot, 'backend/.venv/bin/murre-server'), path.join(repoRoot, 'dist/murre-server')]) {
    if (isExecutable(p)) return { cmd: p, args: [], cwd: repoRoot };
  }
  return {
    cmd: 'python3',
    args: ['-m', 'app.server', '--port', '0'],
    cwd: path.join(repoRoot, 'backend'),
  };
}

/** 工作区 id 合法（与 workspaceEnv 同一正则）：`^[a-z0-9][a-z0-9._-]{0,63}$`。 */
function isValidWorkspaceId(id) {
  return typeof id === 'string' && WS_ID.test(id);
}

/** 列出 <userData>/workspaces/* 下合法的工作区 id（不引 workspaces.json，W3-A）。 */
function listWorkspaces(userData) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(userData, 'workspaces'), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && isValidWorkspaceId(e.name))
    .map((e) => e.name)
    .sort();
}

/** spawn sidecar，stdin 保持打开（父进程死 → EOF → 后端自杀）；等 MURRE_READY，超时报错。 */
function startSidecar({ cmd, args, cwd, env, timeoutMs = 10000, onLog = () => {} }) {
  const child = spawn(cmd, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let settled = false;
  const ready = new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => fail(new Error(`sidecar ${timeoutMs / 1000}s 内未输出 MURRE_READY`)), timeoutMs);
    function cleanup() {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('exit', onExit);
      child.off('error', fail);
    }
    function fail(err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    }
    function onData(chunk) {
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        onLog(line);
        const port = parseReadyLine(line);
        if (port !== null && !settled) {
          settled = true;
          cleanup();
          resolve(port);
        }
      }
    }
    function onExit(code, signal) {
      fail(new Error(`sidecar 提前退出（code=${code} signal=${signal}）`));
    }
    child.stdout.on('data', onData);
    child.on('exit', onExit);
    child.on('error', fail);
  });
  child.stderr.on('data', (d) => onLog(d.toString().replace(/\n$/, '')));
  return { child, ready };
}

/** SIGTERM → timeoutMs → SIGKILL，等进程真正退出。 */
function stopSidecar(child, timeoutMs = 5000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const kill = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);
    child.once('exit', () => { clearTimeout(kill); resolve(); });
    try { child.kill('SIGTERM'); } catch { clearTimeout(kill); resolve(); }
  });
}

module.exports = {
  WS_ID,
  parseReadyLine,
  workspaceEnv,
  resolveSidecar,
  isValidWorkspaceId,
  listWorkspaces,
  startSidecar,
  stopSidecar,
};
