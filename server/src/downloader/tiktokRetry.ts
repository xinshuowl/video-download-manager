import type { Platform } from '../types';
import { AppError } from '../lib/errors';

const TIKTOK_TRANSIENT_DIAGNOSTIC =
  /unable to extract universal data for rehydration|unexpected response from webpage request|unable to (?:extract challenge data|solve js challenge)|(?:web application firewall|\bwaf\b)|got http error 403 when using impersonate target|openssl_internal:[^\r\n]*invalid library|(?:curl:\s*\(35\)|tls connect error|ssl connect error)[^\r\n]*(?:openssl_internal|invalid library|handshake)|did not get any data blocks|the downloaded file is empty/iu;

const TIKTOK_DEFINITIVE_DIAGNOSTIC =
  /too many requests|http error 429|rate limit|http error (?:401|404)|\b(?:401 unauthorized|404 not found)\b|sign in|log ?in|logged[- ]?in|authentication required|private (?:video|post|account)|cookies? required|fresh cookies|not available in your country|geo(?:graphical)?[- ]restrict|blocked in your country|region[- ]locked|your ip address is blocked|video not available, status code (?:10204|10216|10222)|has been removed|deleted by/iu;

const TIKTOK_RETRY_IMPERSONATE_TARGETS = ['chrome', 'safari'] as const;

export interface YtdlpProcessAttempt {
  /** Zero-based process attempt. */
  attempt: number;
  impersonateTarget?: string;
}

export interface YtdlpProcessRetryOptions<T> {
  platform: Platform;
  retryCount: number;
  run: (attempt: YtdlpProcessAttempt) => Promise<T>;
  interrupted?: () => boolean;
  onRetry?: (error: unknown, nextAttempt: YtdlpProcessAttempt, delayMs: number) => void;
  delay?: (delayMs: number) => Promise<void>;
}

export function ytdlpErrorDiagnostics(err: unknown): string {
  if (err instanceof AppError) {
    if (typeof err.details === 'string') return err.details;
    if (err.details instanceof Error) return err.details.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export function isRetryableTikTokProcessError(platform: Platform, diagnostics: string): boolean {
  if (platform !== 'tiktok' || TIKTOK_DEFINITIVE_DIAGNOSTIC.test(diagnostics)) return false;
  return TIKTOK_TRANSIENT_DIAGNOSTIC.test(diagnostics);
}

export function tiktokProcessAttempt(attempt: number): YtdlpProcessAttempt {
  const normalizedAttempt = Math.max(0, Math.trunc(attempt));
  if (normalizedAttempt === 0) return { attempt: 0 };
  return {
    attempt: normalizedAttempt,
    impersonateTarget:
      TIKTOK_RETRY_IMPERSONATE_TARGETS[
        (normalizedAttempt - 1) % TIKTOK_RETRY_IMPERSONATE_TARGETS.length
      ],
  };
}

export function tiktokProcessRetryDelayMs(nextAttempt: number): number {
  return Math.min(2_000, 250 * 2 ** Math.max(0, Math.trunc(nextAttempt) - 1));
}

const defaultDelay = (delayMs: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, delayMs);
  });

/** Retry only transient TikTok process failures; every other platform runs exactly once. */
export async function runYtdlpProcessWithRetries<T>(
  options: YtdlpProcessRetryOptions<T>,
): Promise<T> {
  const retryCount = Math.max(0, Math.trunc(options.retryCount));
  let currentAttempt = tiktokProcessAttempt(0);

  for (;;) {
    try {
      return await options.run(currentAttempt);
    } catch (err) {
      if (
        options.interrupted?.() ||
        currentAttempt.attempt >= retryCount ||
        !isRetryableTikTokProcessError(options.platform, ytdlpErrorDiagnostics(err))
      ) {
        throw err;
      }

      const nextAttempt = tiktokProcessAttempt(currentAttempt.attempt + 1);
      const delayMs = tiktokProcessRetryDelayMs(nextAttempt.attempt);
      options.onRetry?.(err, nextAttempt, delayMs);
      await (options.delay ?? defaultDelay)(delayMs);
      if (options.interrupted?.()) throw err;
      currentAttempt = nextAttempt;
    }
  }
}
