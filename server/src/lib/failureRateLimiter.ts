export interface FailureRateLimiterOptions {
  maxFailures: number;
  windowMs: number;
  blockMs: number;
  maxKeys: number;
}

interface FailureBucket {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
}

export interface FailureRateLimitResult {
  limited: boolean;
  retryAfterSeconds: number;
}

/** Bounded, per-key limiter for failed authentication attempts. */
export class FailureRateLimiter {
  private readonly buckets = new Map<string, FailureBucket>();
  private readonly options: FailureRateLimiterOptions;

  constructor(options: FailureRateLimiterOptions) {
    this.options = {
      maxFailures: Math.max(1, Math.trunc(options.maxFailures)),
      windowMs: Math.max(1, Math.trunc(options.windowMs)),
      blockMs: Math.max(1, Math.trunc(options.blockMs)),
      maxKeys: Math.max(1, Math.trunc(options.maxKeys)),
    };
  }

  get keyCount(): number {
    return this.buckets.size;
  }

  clear(key: string): void {
    this.buckets.delete(key);
  }

  recordFailure(key: string, now = Date.now()): FailureRateLimitResult {
    this.pruneExpired(now);
    const existing = this.buckets.get(key);
    if (existing?.blockedUntil && existing.blockedUntil > now) {
      this.touch(key, existing);
      return {
        limited: true,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.blockedUntil - now) / 1000)),
      };
    }

    const bucket =
      !existing || now - existing.windowStartedAt >= this.options.windowMs
        ? { failures: 1, windowStartedAt: now, blockedUntil: 0 }
        : { ...existing, failures: existing.failures + 1, blockedUntil: 0 };

    if (bucket.failures >= this.options.maxFailures) {
      bucket.blockedUntil = now + this.options.blockMs;
    }
    this.insertBounded(key, bucket);
    return {
      limited: bucket.blockedUntil > now,
      retryAfterSeconds: bucket.blockedUntil > now
        ? Math.max(1, Math.ceil((bucket.blockedUntil - now) / 1000))
        : 0,
    };
  }

  private pruneExpired(now: number): void {
    for (const [key, bucket] of this.buckets) {
      const windowExpired = now - bucket.windowStartedAt >= this.options.windowMs;
      const blockExpired = bucket.blockedUntil === 0 || bucket.blockedUntil <= now;
      if (windowExpired && blockExpired) this.buckets.delete(key);
    }
  }

  private touch(key: string, bucket: FailureBucket): void {
    this.buckets.delete(key);
    this.buckets.set(key, bucket);
  }

  private insertBounded(key: string, bucket: FailureBucket): void {
    this.buckets.delete(key);
    while (this.buckets.size >= this.options.maxKeys) {
      const oldestKey = this.buckets.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
    this.buckets.set(key, bucket);
  }
}
