/**
 * 文档名校验用例（docs/design/04_ui_ux_design.md §2.3）：`node --experimental-strip-types --test src/format.test.ts`。
 * 这条规则同时守着「存为文档」与「新建文档」两个入口，写错就是路径穿越。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  docExportFileName,
  docFileName,
  exportFileName,
  filterTreeNodes,
  highlightSegments,
  operationErrorText,
  redactProviderError,
  sessionMarkdown,
} from './format.ts';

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

test('exportFileName：会话标题清理非法字符 + .md（issue #13 验收 1）', () => {
  assert.equal(exportFileName('北京天气'), '北京天气.md');
  assert.equal(exportFileName('a/b:c*d?e"f<g>h|i'), 'a-b-c-d-e-f-g-h-i.md');
  assert.equal(exportFileName('  报销  制度  '), '报销-制度.md');
  assert.equal(exportFileName('...'), '会话.md'); // 清理后为空 → 兜底
  assert.equal(exportFileName(''), '会话.md');
  assert.equal(exportFileName('x'.repeat(100)), `${'x'.repeat(80)}.md`); // 上限 80
  assert.ok(!/[\\/:*?"<>|]/.test(exportFileName('a\\b/c:d.md')), '结果不含非法字符');
});

test('docExportFileName：文档名 .md 后缀不重复追加（issue #42 验收 2）', () => {
  assert.equal(docExportFileName('方案.md'), '方案.md');
  assert.equal(docExportFileName('方案'), '方案.md');
  assert.equal(docExportFileName('  方案.md  '), '方案.md');
  assert.equal(docExportFileName('A.MD'), 'A.MD'); // 大小写不敏感判后缀，原样保留
  assert.equal(docExportFileName(''), '文档.md'); // 空名兜底
  assert.equal(docExportFileName('a-b_c.1.md'), 'a-b_c.1.md');
});

test('sessionMarkdown：按时间顺序、角色标记清晰（issue #13 验收 2）', () => {
  const md = sessionMarkdown(
    '测试会话',
    [
      { role: 'user', content: '你好', at: '2026-12-31T10:00:00' },
      { role: 'assistant', content: '你好，有什么可以帮你？', at: '2026-12-31T10:00:05' },
    ],
    { exportedAt: '2026-12-31 12:00:00', sessionId: 's_1' },
  );
  assert.match(md, /^# 测试会话/);
  assert.match(md, /导出时间：2026-12-31 12:00:00/);
  assert.match(md, /会话 ID：s_1/);
  const userIdx = md.indexOf('## 用户');
  const piIdx = md.indexOf('## Pi');
  assert.ok(userIdx > 0 && piIdx > userIdx, 'user 在前、assistant 在后');
  assert.match(md, /你好，有什么可以帮你？/);
});

test('sessionMarkdown：空会话导出可用且不报错（issue #13 验收 2）', () => {
  const md = sessionMarkdown('空会话', [], { exportedAt: '2026-12-31 12:00:00' });
  assert.match(md, /^# 空会话/);
  assert.match(md, /本会话暂无消息/);
});

test('sessionMarkdown：内容自带代码围栏不破坏导出格式', () => {
  const md = sessionMarkdown('围栏', [
    { role: 'user', content: '看这段：\n```python\nprint(1)\n```', at: '2026-12-31T10:00:00' },
  ]);
  // 外层围栏应比内容更长（```` 包 ```），且内容原样保留
  assert.match(md, /````markdown/);
  assert.match(md, /```python\nprint\(1\)\n```/);
  assert.match(md, /````\s*$/m);
});

test('operationErrorText：带错误码的失败文案（issue #27 验收 1）', () => {
  const apiErr = Object.assign(new Error('会话不存在：s_1'), { code: 'SESSION_NOT_FOUND' });
  assert.equal(operationErrorText('删除会话', apiErr), '删除会话失败：会话不存在：s_1（SESSION_NOT_FOUND）');
});

test('operationErrorText：code 缺失时不拼空括号', () => {
  assert.equal(operationErrorText('删除', new Error('network down')), '删除失败：network down');
  assert.equal(operationErrorText('删除', new TypeError('Failed to fetch')), '删除失败：Failed to fetch');
});

test('highlightSegments：空查询 / 空文本 → 单个未命中片段（issue #36 验收 2）', () => {
  assert.deepEqual(highlightSegments('报销制度', ''), [{ text: '报销制度', hit: false }]);
  assert.deepEqual(highlightSegments('报销制度', '   '), [{ text: '报销制度', hit: false }]);
  assert.deepEqual(highlightSegments('', '报销'), [{ text: '', hit: false }]);
  assert.deepEqual(highlightSegments('', ''), [{ text: '', hit: false }]);
});

test('highlightSegments：无命中 → 单个未命中片段', () => {
  assert.deepEqual(highlightSegments('报销制度', '工资'), [{ text: '报销制度', hit: false }]);
});

test('highlightSegments：单命中（含首尾）', () => {
  assert.deepEqual(highlightSegments('报销制度', '报销'), [
    { text: '报销', hit: true },
    { text: '制度', hit: false },
  ]);
  assert.deepEqual(highlightSegments('报销', '报销'), [{ text: '报销', hit: true }]);
  assert.deepEqual(highlightSegments('a报销', '报销'), [
    { text: 'a', hit: false },
    { text: '报销', hit: true },
  ]);
});

test('highlightSegments：多命中', () => {
  assert.deepEqual(highlightSegments('报销制度和报销流程', '报销'), [
    { text: '报销', hit: true },
    { text: '制度和', hit: false },
    { text: '报销', hit: true },
    { text: '流程', hit: false },
  ]);
});

test('highlightSegments：大小写不敏感', () => {
  assert.deepEqual(highlightSegments('Hello World', 'hello'), [
    { text: 'Hello', hit: true },
    { text: ' World', hit: false },
  ]);
  assert.deepEqual(highlightSegments('MiXeD case', 'mixed'), [
    { text: 'MiXeD', hit: true },
    { text: ' case', hit: false },
  ]);
});

test('highlightSegments：查询含正则特殊字符按字面量处理（issue #36 风险）', () => {
  // `.` 不当任意字符用：`a.b` 只命中字面 a.b，不命中 axb
  assert.deepEqual(highlightSegments('a.b aXb', 'a.b'), [
    { text: 'a.b', hit: true },
    { text: ' aXb', hit: false },
  ]);
  // `*`、`(`、`)`、`+`、`?` 等同样按字面量
  assert.deepEqual(highlightSegments('价格 1*2 (含税)', '1*2'), [
    { text: '价格 ', hit: false },
    { text: '1*2', hit: true },
    { text: ' (含税)', hit: false },
  ]);
  // `$` 与 `^` 字面量
  assert.deepEqual(highlightSegments('总额 $100 ^开头', '$1'), [
    { text: '总额 ', hit: false },
    { text: '$1', hit: true },
    { text: '00 ^开头', hit: false },
  ]);
});

test('highlightSegments：查询词首尾空白先 trim（与搜索过滤行为一致）', () => {
  assert.deepEqual(highlightSegments('报销制度', '  报销  '), [
    { text: '报销', hit: true },
    { text: '制度', hit: false },
  ]);
});

/* ------------------------- 文件树过滤（issue #49） ------------------------- */

test('filterTreeNodes：空过滤（含纯空白）原样返回，不过滤（issue #49 验收 1）', () => {
  const nodes = [{ name: 'a.md', path: 'a.md', kind: 'file' as const }];
  assert.equal(filterTreeNodes(nodes, ''), nodes);
  assert.equal(filterTreeNodes(nodes, '   '), nodes);
});

test('filterTreeNodes：单命中 / 无命中（名称/路径子串、大小写不敏感）', () => {
  const nodes = [
    { name: 'a.md', path: 'docs/a.md', kind: 'file' as const },
    { name: 'b.txt', path: 'src/b.txt', kind: 'file' as const },
  ];
  assert.deepEqual(filterTreeNodes(nodes, 'a.md'), [{ name: 'a.md', path: 'docs/a.md', kind: 'file' }]);
  // 大小写不敏感，且按完整路径匹配（docs/ 前缀也参与命中）
  assert.deepEqual(filterTreeNodes(nodes, 'DOCS/A'), [{ name: 'a.md', path: 'docs/a.md', kind: 'file' }]);
  assert.deepEqual(filterTreeNodes(nodes, '工资'), []); // 无命中
});

test('filterTreeNodes：目录因命中后代而保留，无命中后代的目录隐藏（issue #49 验收 1）', () => {
  const nodes = [
    {
      name: 'docs',
      path: 'docs',
      kind: 'dir' as const,
      children: [
        { name: 'a.md', path: 'docs/a.md', kind: 'file' as const },
        {
          name: 'sub',
          path: 'docs/sub',
          kind: 'dir' as const,
          children: [{ name: 'deep.md', path: 'docs/sub/deep.md', kind: 'file' as const }],
        },
      ],
    },
    {
      name: 'src',
      path: 'src',
      kind: 'dir' as const,
      children: [{ name: 'main.py', path: 'src/main.py', kind: 'file' as const }],
    },
    { name: 'empty', path: 'empty', kind: 'dir' as const, children: [] },
  ];
  // 命中深层文件：只保留祖先链 docs > sub > deep.md，src / empty 隐藏
  const hit = filterTreeNodes(nodes, 'deep');
  assert.equal(hit.length, 1);
  assert.equal(hit[0]?.name, 'docs');
  assert.equal(hit[0]?.children?.length, 1);
  assert.equal(hit[0]?.children?.[0]?.name, 'sub');
  assert.equal(hit[0]?.children?.[0]?.children?.[0]?.name, 'deep.md');
  // 命中目录直接子文件：保留该目录与命中文件
  const hit2 = filterTreeNodes(nodes, 'main.py');
  assert.equal(hit2.length, 1);
  assert.equal(hit2[0]?.name, 'src');
  assert.deepEqual(hit2[0]?.children?.map((c) => c.name), ['main.py']);
  // 空目录（无后代）过滤时必隐藏
  assert.equal(filterTreeNodes(nodes, 'e').some((n) => n.name === 'empty'), false);
  // 过滤不修改原树（目录节点是新对象、原结构不变）
  assert.equal(nodes.length, 3);
  assert.equal(nodes[0]?.children?.length, 2);
});

test('filterTreeNodes：`.` 开头条目仍隐藏（issue #49 验收 1，与 buildTree 规则一致）', () => {
  const nodes = [
    {
      name: '.git',
      path: '.git',
      kind: 'dir' as const,
      children: [{ name: 'config', path: '.git/config', kind: 'file' as const }],
    },
    { name: '.hidden', path: '.hidden', kind: 'file' as const },
    {
      name: 'docs',
      path: 'docs',
      kind: 'dir' as const,
      children: [{ name: '.secret.md', path: 'docs/.secret.md', kind: 'file' as const }],
    },
  ];
  assert.deepEqual(filterTreeNodes(nodes, 'config'), []); // .git/config 被 . 规则隐藏
  assert.deepEqual(filterTreeNodes(nodes, 'hidden'), []);
  assert.deepEqual(filterTreeNodes(nodes, 'secret'), []); // docs/.secret.md 被隐藏
  // 中间目录仅在含非 . 的命中后代时保留
  const nodes2 = [
    {
      name: 'docs',
      path: 'docs',
      kind: 'dir' as const,
      children: [
        { name: '.secret.md', path: 'docs/.secret.md', kind: 'file' as const },
        { name: 'plan.md', path: 'docs/plan.md', kind: 'file' as const },
      ],
    },
  ];
  const hit = filterTreeNodes(nodes2, 'plan');
  assert.equal(hit.length, 1);
  assert.deepEqual(hit[0]?.children?.map((c) => c.name), ['plan.md']);
});

test('filterTreeNodes：查询词首尾空白先 trim（与搜索过滤行为一致）', () => {
  const nodes = [{ name: 'a.md', path: 'docs/a.md', kind: 'file' as const }];
  assert.equal(filterTreeNodes(nodes, '  a  ').length, 1);
});
