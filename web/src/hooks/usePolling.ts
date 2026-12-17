import { useEffect, useRef } from 'react';
import { startPolling } from '../lib/polling';

/** 周期性调用回调（组件卸载或依赖变化时自动清理）。 */
export function usePolling(callback: () => void | Promise<void>, intervalMs: number, active = true, refreshKey?: string | number): void {
  const saved = useRef(callback);
  const interval = useRef(intervalMs);
  const enabled = active && intervalMs > 0;
  useEffect(() => {
    saved.current = callback;
    interval.current = intervalMs;
  });

  useEffect(() => {
    if (!enabled) return;
    return startPolling(() => saved.current(), () => interval.current, {
      isVisible: () => !document.hidden,
      subscribe: (listener) => {
        document.addEventListener('visibilitychange', listener);
        return () => document.removeEventListener('visibilitychange', listener);
      },
      schedule: (tick, delay) => {
        const timer = setTimeout(tick, delay);
        return () => clearTimeout(timer);
      },
    });
  }, [enabled, refreshKey]);
}
