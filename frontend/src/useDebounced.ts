import { useEffect, useState } from 'react';

/**
 * 防抖值：输入停止 wait 毫秒后才更新返回值（侧栏会话搜索用，issue #15）。
 * 立即返回当前值，避免受控输入卡顿。
 */
export function useDebounced<T>(value: T, wait: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), wait);
    return () => window.clearTimeout(timer);
  }, [value, wait]);
  return debounced;
}