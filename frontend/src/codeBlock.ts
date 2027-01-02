/**
 * 代码块文本提取（issue #40）：react-markdown v10 覆写 `pre` 时，children 是单个 `code` 元素，
 * 其 children 为纯文本（语言标注在 `code` 的 className 上，不在文本里），
 * 但文本可能被拆成多个字符串/数组（流式拼接、GFM 换行等），这里统一压平成字符串。
 */
import type { ReactNode } from 'react';

/**
 * 从 `pre > code` 的 children 提取代码块原始文本（不含首尾围栏与语言标注行）。
 * - 字符串直接返回；数组递归压平；数字/布尔按字符串化（罕见但防御）。
 * - null/undefined 返回空字符串（复制空代码块不报错）。
 */
export function codeBlockText(children: ReactNode): string {
  if (children == null) return '';
  if (typeof children === 'string') return children;
  if (typeof children === 'number' || typeof children === 'boolean') return String(children);
  if (Array.isArray(children)) return children.map(codeBlockText).join('');
  return '';
}