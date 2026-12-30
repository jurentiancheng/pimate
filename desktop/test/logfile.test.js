const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { rotateIfNeeded, createLogger } = require('../logfile');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'murre-log-')), 'main.log');

test('rotateIfNeeded leaves small files alone', () => {
  const file = tmpFile();
  fs.writeFileSync(file, 'x'.repeat(100));
  assert.strictEqual(rotateIfNeeded(file, { maxBytes: 1000, keep: 3 }), false);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['main.log']);
});

test('rotateIfNeeded shifts .log → .log.1 → .log.2 and keeps at most 3 files', () => {
  const file = tmpFile();
  fs.writeFileSync(file, 'new');
  fs.writeFileSync(`${file}.1`, 'middle');
  fs.writeFileSync(`${file}.2`, 'old');
  assert.strictEqual(rotateIfNeeded(file, { maxBytes: 1, keep: 3 }), true);
  // .log 被移走、最旧的 .2 被删、新的 .log 由调用方新建
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)).sort(), ['main.log.1', 'main.log.2']);
  assert.strictEqual(fs.readFileSync(`${file}.1`, 'utf8'), 'new');
  assert.strictEqual(fs.readFileSync(`${file}.2`, 'utf8'), 'middle');
});

test('createLogger writes ISO lines and rotates past maxBytes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'murre-log-'));
  const log = createLogger(dir, 'sidecar.log', { maxBytes: 40, keep: 3 });
  for (let i = 0; i < 5; i += 1) log('info', `line-${i}-${'x'.repeat(20)}`);
  const files = fs.readdirSync(dir).sort();
  assert.ok(files.includes('sidecar.log'));
  assert.ok(files.length <= 3, `轮转后文件数 ${files.length} > 3`);
  assert.match(fs.readFileSync(path.join(dir, 'sidecar.log'), 'utf8'), /^\d{4}-\d{2}-\d{2}T.* info /);
});
