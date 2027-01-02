/**
 * 代码块文本提取用例（issue #40）：`node --experimental-strip-types --test src/codeBlock.test.ts`。
 * 守住「复制内容 = 代码块原始文本（不含围栏与语言标注行）」这条验收——
 * react-markdown 的 code children 可能是字符串、数组或混合，压平错了复制结果就会带多余内容。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { codeBlockText } from './codeBlock.ts';

test('codeBlockText：字符串直接返回', () => {
  assert.equal(codeBlockText('hello'), 'hello');
  assert.equal(codeBlockText('const a = 1;'), 'const a = 1;');
});

test('codeBlockText：空值返回空字符串', () => {
  assert.equal(codeBlockText(null), '');
  assert.equal(codeBlockText(undefined), '');
});

test('codeBlockText：数组递归压平（流式/换行拆分场景）', () => {
  assert.equal(codeBlockText(['a', 'b', 'c']), 'abc');
  assert.equal(codeBlockText(['co', ['de', 'e'], 'b']), 'codeeb');
  assert.equal(codeBlockText([]), '');
});

test('codeBlockText：特殊字符原样保留（引号/反斜杠/中文，issue #40 验收 2）', () => {
  assert.equal(codeBlockText('const s = "a\\b"; // 中文注释'), 'const s = "a\\b"; // 中文注释');
});

test('codeBlockText：数字与布尔按字符串化（防御性）', () => {
  assert.equal(codeBlockText(42), '42');
  assert.equal(codeBlockText(true), 'true');
});