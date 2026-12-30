const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  parseReadyLine,
  workspaceEnv,
  resolveSidecar,
  isValidWorkspaceId,
  listWorkspaces,
  startSidecar,
  stopSidecar,
} = require('../sidecar');

test('parseReadyLine', () => {
  assert.strictEqual(parseReadyLine('MURRE_READY {"port":43210}'), 43210);
  assert.strictEqual(parseReadyLine('info: starting'), null);
  assert.strictEqual(parseReadyLine('MURRE_READY {"port":"x"}'), null);
});

test('workspaceEnv maps db + runtime under userData', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-ws-'));
  const { id, env } = workspaceEnv(tmp, 'Default', { AUTH_MODE: '' });
  assert.strictEqual(id, 'default');
  assert.strictEqual(env.MURRE_DB, path.join(tmp, 'workspaces', 'default', 'db', 'app.db'));
  assert.strictEqual(env.PI_RUNTIME_DIR, path.join(tmp, 'workspaces', 'default', 'runtime'));
  assert.strictEqual(env.AUTH_MODE, 'local');
  assert.ok(fs.existsSync(path.dirname(env.MURRE_DB)));
  assert.throws(() => workspaceEnv(tmp, '../etc'));
});

test('resolveSidecar prefers MURRE_SIDECAR, falls back to app.server', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-bin-'));
  const exe = path.join(tmp, 'fake');
  fs.writeFileSync(exe, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.strictEqual(resolveSidecar(tmp, { MURRE_SIDECAR: exe }).cmd, exe);
  const fb = resolveSidecar(tmp, {});
  assert.strictEqual(fb.cmd, 'python3');
  assert.deepStrictEqual(fb.args, ['-m', 'app.server', '--port', '0']);
  assert.strictEqual(fb.cwd, path.join(tmp, 'backend'));
});

test('resolveSidecar packaged prefers resourcesPath/bin and refuses repo fallback', () => {
  const resources = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-res-'));
  const bin = path.join(resources, 'bin');
  fs.mkdirSync(bin);
  const exe = path.join(bin, 'murre-server');
  fs.writeFileSync(exe, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // 仓库里有 dist/murre-server 也不该在打包态被选中
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-repo-'));
  fs.writeFileSync(path.join(repo, 'dist-murre-server'), '');
  fs.mkdirSync(path.join(repo, 'dist'));
  fs.writeFileSync(path.join(repo, 'dist', 'murre-server'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

  const spec = resolveSidecar(repo, {}, { packaged: true, resourcesPath: resources });
  assert.strictEqual(spec.cmd, exe);
  assert.throws(
    () => resolveSidecar(repo, {}, { packaged: true, resourcesPath: path.join(resources, 'nowhere') }),
    /找不到 sidecar/,
  );
  // 开发态仍认仓库 dist/
  assert.strictEqual(resolveSidecar(repo, {}).cmd, path.join(repo, 'dist', 'murre-server'));
});

test('isValidWorkspaceId + listWorkspaces', () => {
  assert.strictEqual(isValidWorkspaceId('default'), true);
  assert.strictEqual(isValidWorkspaceId('demo-2.x'), true);
  assert.strictEqual(isValidWorkspaceId('../x'), false);
  assert.strictEqual(isValidWorkspaceId('Demo'), false);
  assert.strictEqual(isValidWorkspaceId(''), false);

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-wslist-'));
  fs.mkdirSync(path.join(userData, 'workspaces', 'work'), { recursive: true });
  fs.mkdirSync(path.join(userData, 'workspaces', 'default'), { recursive: true });
  fs.mkdirSync(path.join(userData, 'workspaces', 'Bad Id'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'workspaces', 'stray.txt'), '');
  assert.deepStrictEqual(listWorkspaces(userData), ['default', 'work']);
  assert.deepStrictEqual(listWorkspaces(path.join(userData, 'missing')), []);
});

test('handshake + SIGTERM stop on real child', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-stub-'));
  const stub = path.join(tmp, 'stub.js');
  fs.writeFileSync(stub, 'console.log("boot"); console.log("MURRE_READY {\\"port\\":49999}"); setInterval(() => {}, 1000);');
  const { child, ready } = startSidecar({ cmd: process.execPath, args: [stub], cwd: tmp, env: process.env, timeoutMs: 5000 });
  assert.strictEqual(await ready, 49999);
  const t0 = Date.now();
  await stopSidecar(child, 2000);
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(child.exitCode !== null || child.signalCode !== null);
});

test('handshake timeout rejects', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-stub-'));
  const stub = path.join(tmp, 'stub.js');
  fs.writeFileSync(stub, 'setInterval(() => {}, 1000);');
  const { child, ready } = startSidecar({ cmd: process.execPath, args: [stub], cwd: tmp, env: process.env, timeoutMs: 300 });
  await assert.rejects(ready, /MURRE_READY/);
  child.kill('SIGKILL');
});
