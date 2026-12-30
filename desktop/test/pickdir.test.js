const test = require('node:test');
const assert = require('node:assert');
const { e2ePickDir, pickResult } = require('../pickdir');

test('e2ePickDir: 未设走真弹框，CANCEL 取消，其它当选中路径', () => {
  assert.strictEqual(e2ePickDir(undefined), null);
  assert.strictEqual(e2ePickDir(null), null);
  assert.deepStrictEqual(e2ePickDir('CANCEL'), { canceled: true });
  assert.deepStrictEqual(e2ePickDir('/tmp/ws-demo'), { canceled: false, path: '/tmp/ws-demo' });
});

test('pickResult: 取消/空路径 → canceled，选中 → path', () => {
  assert.deepStrictEqual(pickResult({ canceled: true, filePaths: [] }), { canceled: true });
  assert.deepStrictEqual(pickResult({ canceled: false, filePaths: [] }), { canceled: true });
  assert.deepStrictEqual(pickResult({ canceled: false, filePaths: ['/tmp/ws-demo'] }), {
    canceled: false,
    path: '/tmp/ws-demo',
  });
  assert.deepStrictEqual(pickResult(undefined), { canceled: true });
});
