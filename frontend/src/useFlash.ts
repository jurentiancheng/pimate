/**
 * 操作结果即时反馈（issue #27）：一次性成功提示的自动消失钩子。
 * `useEffect` + `setTimeout` 实现，组件卸载 / 下一次提示时清旧定时器，避免内存泄漏。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export interface FlashState {
  /** 提示文案（成功操作结果，如「已归档」「已重命名」） */
  text: string;
  /** 自增序号：同一文案连续触发两次也要重新计时/重渲染 */
  seq: number;
}

export interface Flash {
  flash: FlashState | null;
  show: (text: string) => void;
  dismiss: () => void;
}

export function useFlash(autoHideMs: number): Flash {
  const [flash, setFlash] = useState<FlashState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const show = useCallback(
    (text: string) => {
      clearTimer();
      setFlash((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }));
      timerRef.current = setTimeout(() => setFlash(null), autoHideMs);
    },
    [autoHideMs],
  );

  const dismiss = useCallback(() => {
    clearTimer();
    setFlash(null);
  }, []);

  // 卸载时清定时器（autoHideMs 变化时同样先清再走下一次 show）
  useEffect(() => clearTimer, []);

  return { flash, show, dismiss };
}
