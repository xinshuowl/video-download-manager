import { useEffect, useRef } from 'react';

/** 周期性调用回调（组件卸载或依赖变化时自动清理）。 */
export function usePolling(callback: () => void | Promise<void>, intervalMs: number, active = true): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  });

  useEffect(() => {
    if (!active || intervalMs <= 0) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    const tick = async () => {
      if (stopped) return;
      try {
        await saved.current();
      } catch {
        /* 轮询错误静默忽略，避免打扰用户 */
      }
      if (!stopped) timer = setTimeout(tick, intervalMs);
    };

    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [intervalMs, active]);
}
