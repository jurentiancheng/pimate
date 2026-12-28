const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseReadyLine, workspaceEnv, resolveSidecar, startSidecar, stopSidecar } = require('../sidecar');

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
