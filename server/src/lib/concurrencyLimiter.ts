interface ConcurrencyWaiter {
  signal: AbortSignal | undefined;
  resolve: (release: (() => void) | null) => void;
  onAbort: () => void;
}

/** Fixed-capacity admission control with immediate and cancellable FIFO acquisition. */
export class ImmediateConcurrencyLimiter {
  private active = 0;
  private readonly waiters: ConcurrencyWaiter[] = [];
  readonly limit: number;

  constructor(limit: number) {
    this.limit = Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 1));
  }

  get activeCount(): number {
    return this.active;
  }

  tryAcquire(): (() => void) | null {
    if (this.active >= this.limit) return null;
    this.active += 1;
    return this.createRelease();
  }

  /** Wait for capacity in FIFO order; aborting removes the waiter without consuming a slot. */
  acquire(signal?: AbortSignal): Promise<(() => void) | null> {
    if (signal?.aborted) return Promise.resolve(null);
    const immediate = this.tryAcquire();
    if (immediate) return Promise.resolve(immediate);

    return new Promise((resolve) => {
      const waiter: ConcurrencyWaiter = {
        signal,
        resolve,
        onAbort: () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          resolve(null);
        },
      };
      this.waiters.push(waiter);
      signal?.addEventListener('abort', waiter.onAbort, { once: true });
      if (signal?.aborted) waiter.onAbort();
    });
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
      this.dispatch();
    };
  }

  private dispatch(): void {
    while (this.active < this.limit && this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.signal?.removeEventListener('abort', waiter.onAbort);
      if (waiter.signal?.aborted) {
        waiter.resolve(null);
        continue;
      }
      this.active += 1;
      waiter.resolve(this.createRelease());
    }
  }
}
