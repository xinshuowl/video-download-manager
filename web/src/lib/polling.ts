export interface PollingEnvironment {
  isVisible: () => boolean;
  subscribe: (listener: () => void) => () => void;
  schedule: (callback: () => void, delay: number) => () => void;
}

export function startPolling(
  callback: () => void | Promise<void>,
  interval: () => number,
  environment: PollingEnvironment,
): () => void {
  let stopped = false;
  let running = false;
  let refreshRequested = false;
  let cancelTimer: (() => void) | undefined;

  const tick = async () => {
    if (stopped || !environment.isVisible() || interval() <= 0) return;
    if (running) {
      refreshRequested = true;
      return;
    }
    running = true;
    try {
      await callback();
    } catch {
    } finally {
      running = false;
      if (!stopped && environment.isVisible() && interval() > 0) {
        cancelTimer = environment.schedule(() => void tick(), refreshRequested ? 0 : interval());
      }
      refreshRequested = false;
    }
  };

  const unsubscribe = environment.subscribe(() => {
    cancelTimer?.();
    if (environment.isVisible()) void tick();
  });
  void tick();
  return () => {
    stopped = true;
    cancelTimer?.();
    unsubscribe();
  };
}
