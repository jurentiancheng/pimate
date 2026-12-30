const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { exportDiagnostics } = require('../diagnostics');

test('diagnostics bundle has only meta/health/logs and no secrets', () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-diag-'));
  fs.mkdirSync(path.join(userData, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'logs', 'main.log'), 'session_env_preview ok\n');
  fs.writeFileSync(path.join(userData, 'logs', 'sidecar.log'), 'MURRE_READY {"port":1}\n');
  fs.writeFileSync(path.join(userData, 'logs', 'sidecar.log.1'), 'older\n');
  // 这些必须一个都不进包（10 §6 负例）
  fs.writeFileSync(path.join(userData, 'model_providers.json'), '{"id":"x","apiKey":"sk-secret-123"}');
  fs.writeFileSync(path.join(userData, 'mcp.json'), '{"apiKey":"sk-secret-123"}');

  const out = exportDiagnostics({
    userData,
    meta: { appVersion: '0.1.0', backendVersion: '1.0.0', workspace: 'default' },
    health: { status: 'ok', model: { provider: 'mock' } },
  });

  assert.strictEqual(path.basename(out).startsWith('murre-diag-'), true);
  assert.match(path.basename(out), /^murre-diag-\d{8}-\d{6}\.tar\.gz$/);
  const members = execFileSync('/usr/bin/tar', ['-tzf', out], { encoding: 'utf8' }).trim().split('\n').sort();
  assert.deepStrictEqual(members, [
    'health.json',
    'logs/',
    'logs/main.log',
    'logs/sidecar.log',
    'logs/sidecar.log.1',
    'meta.json',
  ]);
  const body = execFileSync('/usr/bin/tar', ['-xzOf', out], { encoding: 'utf8' });
  assert.strictEqual((body.match(/sk-secret/g) ?? []).length, 0);
  assert.strictEqual(body.includes('model_providers'), false);
  // staging 目录已清掉，只剩 tar 包
  assert.deepStrictEqual(fs.readdirSync(path.join(userData, 'diagnostics')).filter((n) => n.startsWith('.stage')), []);
});
