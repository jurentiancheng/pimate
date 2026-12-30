/**
 * 文档名校验用例（docs/design/04_ui_ux_design.md §2.3）：`node --experimental-strip-types --test src/format.test.ts`。
 * 这条规则同时守着「存为文档」与「新建文档」两个入口，写错就是路径穿越。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { docFileName, redactProviderError } from './format.ts';

test('redactProviderError：Key 与 Bearer 一律打码', () => {
  assert.equal(redactProviderError('bad key sk-abcdef123456 for host'), 'bad key sk-*** for host');
  assert.equal(redactProviderError('Bearer abcdefghijklmnop denied'), 'Bearer *** denied');
  assert.equal(redactProviderError('x'.repeat(200)).length, 120);
});

test('docFileName：自动补 .md、保留中文、去空白', () => {
  assert.equal(docFileName('新文档'), '新文档.md');
  assert.equal(docFileName('  报销制度.md  '), '报销制度.md');
  assert.equal(docFileName('a-b_c.1'), 'a-b_c.1.md');
});

test('docFileName：拒绝穿越、隐藏文件、超长与非法字符', () => {
  assert.equal(docFileName(''), null);
  assert.equal(docFileName('   '), null);
  assert.equal(docFileName('../etc/passwd'), null);
  assert.equal(docFileName('a/b.md'), null);
  assert.equal(docFileName('a\\b.md'), null);
  assert.equal(docFileName('.hidden'), null);
  assert.equal(docFileName('a..b'), null);
  assert.equal(docFileName('a b.md'), null);
  assert.equal(docFileName('x'.repeat(80)), null); // 补 .md 后 83 字符
  assert.equal(docFileName(`${'x'.repeat(76)}.md`), `${'x'.repeat(76)}.md`);
});
