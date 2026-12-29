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

/** 优先 MURRE_SIDECAR → backend/.venv/bin/murre-server → dist/murre-server → python3 -m app.server 兜底。 */
function resolveSidecar(repoRoot, env = process.env) {
  if (env.MURRE_SIDECAR) {
    if (!isExecutable(env.MURRE_SIDECAR)) throw new Error(`MURRE_SIDECAR 不可执行：${env.MURRE_SIDECAR}`);
    return { cmd: env.MURRE_SIDECAR, args: [], cwd: repoRoot };
  }
  for (const rel of ['backend/.venv/bin/murre-server', 'dist/murre-server']) {
    const p = path.join(repoRoot, rel);
    if (isExecutable(p)) return { cmd: p, args: [], cwd: repoRoot };
  }
  return {
    cmd: 'python3',
    args: ['-m', 'app.server', '--port', '0'],
    cwd: path.join(repoRoot, 'backend'),
  };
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

module.exports = { parseReadyLine, workspaceEnv, resolveSidecar, startSidecar, stopSidecar };
