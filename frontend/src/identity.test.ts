/**
 * 身份入口纯函数用例（docs/specs/05_security_and_identity.md §8）：`node --experimental-strip-types --test src/identity.test.ts`。
 * 不引浏览器/jsdom：`captureUidFromUrl` 的 storage 与 replaceUrl 都是注入的。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  captureUidFromUrl,
  currentUid,
  normalizeUid,
  uidHeaders,
  uidRejection,
  UID_KEY,
} from './identity.ts';

class MemoryStorage implements Storage {
  private data = new Map<string, string>();

  get length(): number {
    return this.data.size;
  }

  clear(): void {
    this.data.clear();
  }

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

/** 跑一次 capture，返回写入后的地址栏（replaceState 收到的值）。 */
function capture(search: string, storage: Storage, pathname = '/chat') {
  let replaced = '';
  const result = captureUidFromUrl(search, storage, (url) => { replaced = url; }, pathname, '#frag');
  return { ...result, replaced };
}

test('normalizeUid：strip + lower + 正则（与后端同口径）', () => {
  assert.equal(normalizeUid('Alice'), 'alice');
  assert.equal(normalizeUid('%20Alice%20'), null); // 解码是 URLSearchParams 的事，纯函数不认 %20
  assert.equal(normalizeUid('  Alice  '), 'alice');
  assert.equal(normalizeUid('a_b.c@d-e'), 'a_b.c@d-e');
  for (const bad of ['../etc', 'a/b', '', '   ', 'x'.repeat(65), '.hidden', '张三']) {
    assert.equal(normalizeUid(bad), null, `${bad} 应被拒`);
  }
});

test('U2/U9：地址栏 uid 写 storage、去参数；再带另一个 uid 覆盖', () => {
  const storage = new MemoryStorage();
  const first = capture('?uid=alice&x=1', storage);
  assert.equal(first.uid, 'alice');
  assert.equal(storage.getItem(UID_KEY), 'alice');
  assert.equal(first.replaced, '/chat?x=1#frag', 'uid 必须从地址栏消失，其它参数保留');
  assert.equal(uidRejection(), null);

  // 刷新/导航（不带 uid）沿用 storage
  const again = capture('', storage);
  assert.equal(again.uid, 'alice');
  assert.equal(again.replaced, '', '没带 uid 不调用 replaceUrl');

  // 再打开 ?uid=bob = 切身份
  const second = capture('?uid=bob', storage);
  assert.equal(second.uid, 'bob');
  assert.equal(storage.getItem(UID_KEY), 'bob');

  // 大小写归一化后与 alice 同一身份
  capture('?uid=Alice', storage);
  assert.equal(storage.getItem(UID_KEY), 'alice');
});

test('U2：%20Alice%20 归一化为 alice（URLSearchParams 解码）', () => {
  const storage = new MemoryStorage();
  const got = capture('?uid=%20Alice%20', storage);
  assert.equal(got.uid, 'alice');
  assert.equal(storage.getItem(UID_KEY), 'alice');
});

test('U3：非法 uid 不写 storage（并清掉已有值）、记下原始值、不发身份', () => {
  const storage = new MemoryStorage();
  storage.setItem(UID_KEY, 'alice');
  for (const bad of ['../etc', 'a/b', '', 'x'.repeat(65), '张三']) {
    storage.setItem(UID_KEY, 'alice');
    const got = capture(`?uid=${encodeURIComponent(bad)}`, storage);
    assert.equal(got.uid, null, `${bad} 不应被接受`);
    assert.equal(got.rejected, bad);
    assert.equal(storage.getItem(UID_KEY), null, `${bad} 应清掉已有值`);
    assert.equal(uidRejection(), bad);
    assert.deepEqual(uidHeaders(storage), {}, '不发带身份的请求');
  }
});

test('uidHeaders：有 uid 才加 X-User-Id', () => {
  const storage = new MemoryStorage();
  assert.deepEqual(uidHeaders(storage), {});
  storage.setItem(UID_KEY, 'alice');
  assert.deepEqual(uidHeaders(storage), { 'X-User-Id': 'alice' });
  assert.equal(currentUid(storage), 'alice');
  // storage 里的脏值（手改 sessionStorage）也不发
  storage.setItem(UID_KEY, '../etc');
  assert.deepEqual(uidHeaders(storage), {});
});
