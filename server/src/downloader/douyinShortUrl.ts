import { request, type APIRequestContext, type APIResponse } from 'playwright-core';
import { validateYtdlpProxy } from '../config';

const DOUYIN_VIDEO_ID_PATTERN = /^\d{10,24}$/u;
const DOUYIN_VIDEO_PATH_PATTERN = /^\/video\/(\d{10,24})\/?$/u;
const DOUYIN_LEGACY_VIDEO_PATH_PATTERN = /^\/share\/video\/(\d{10,24})\/?$/u;
const DOUYIN_SHORT_PATH_PATTERN = /^\/([A-Za-z0-9_-]{4,32})\/?$/u;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export const DOUYIN_SHORT_URL_MAX_HOPS = 3;
export const DOUYIN_SHORT_URL_DEFAULT_TIMEOUT_MS = 10_000;

export type DouyinShortUrlFailureReason =
  | 'invalid_url'
  | 'invalid_proxy'
  | 'unsafe_redirect'
  | 'unexpected_response'
  | 'redirect_loop'
  | 'too_many_redirects'
  | 'network_error'
  | 'aborted'
  | 'cleanup_failed';

const FAILURE_MESSAGES: Record<DouyinShortUrlFailureReason, string> = {
  invalid_url: '抖音链接格式无效',
  invalid_proxy: '抖音短链接代理配置无效',
  unsafe_redirect: '抖音短链接未指向受支持的视频',
  unexpected_response: '抖音短链接返回了无法识别的响应',
  redirect_loop: '抖音短链接发生循环跳转',
  too_many_redirects: '抖音短链接跳转次数过多',
  network_error: '抖音短链接解析失败',
  aborted: '抖音短链接解析已取消',
  cleanup_failed: '抖音短链接解析资源清理失败',
};

export class DouyinShortUrlError extends Error {
  readonly reason: DouyinShortUrlFailureReason;

  constructor(reason: DouyinShortUrlFailureReason, options?: ErrorOptions) {
    super(FAILURE_MESSAGES[reason], options);
    this.name = 'DouyinShortUrlError';
    this.reason = reason;
  }
}

export interface DouyinShortUrlResponse {
  status: number;
  location: string | null;
}

export interface DouyinShortUrlHeadOptions {
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface DouyinShortUrlTransport {
  head(url: string, options: DouyinShortUrlHeadOptions): Promise<DouyinShortUrlResponse>;
  close(): Promise<void>;
}

export interface DouyinShortUrlTransportSettings {
  proxy: string;
  timeoutMs: number;
}

export type DouyinShortUrlTransportFactory = (
  settings: DouyinShortUrlTransportSettings,
) => Promise<DouyinShortUrlTransport>;

export interface ResolveDouyinShortUrlOptions {
  proxy?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** The resolver takes ownership and closes an injected transport. */
  transport?: DouyinShortUrlTransport;
  transportFactory?: DouyinShortUrlTransportFactory;
}

interface APIRequestContextLike {
  head: APIRequestContext['head'];
  dispose: APIRequestContext['dispose'];
}

function parseHttpsUrl(input: string): URL | null {
  if (!input || input.length > 2048 || CONTROL_CHARACTER_PATTERN.test(input)) return null;
  try {
    const parsed = new URL(input);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.port
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Convert an official long, modal, or legacy share URL without making a request. */
export function canonicalizeDouyinVideoUrl(input: string): string | null {
  const url = parseHttpsUrl(input);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const modalIds = url.searchParams.getAll('modal_id');
  if (modalIds.length > 1) return null;
  const modalId = modalIds[0];

  if (host === 'douyin.com' || host === 'www.douyin.com') {
    const pathId = DOUYIN_VIDEO_PATH_PATTERN.exec(url.pathname)?.[1];
    if (pathId) {
      if (modalId !== undefined && modalId !== pathId) return null;
      return `https://www.douyin.com/video/${pathId}`;
    }
    if (modalId !== undefined && DOUYIN_VIDEO_ID_PATTERN.test(modalId)) {
      return `https://www.douyin.com/video/${modalId}`;
    }
    return null;
  }

  if (host === 'iesdouyin.com' || host === 'www.iesdouyin.com') {
    if (modalId !== undefined) return null;
    const pathId = DOUYIN_LEGACY_VIDEO_PATH_PATTERN.exec(url.pathname)?.[1];
    return pathId ? `https://www.douyin.com/video/${pathId}` : null;
  }
  return null;
}

/** Alias used by callers validating an untrusted redirect Location. */
export const canonicalizeDouyinRedirectTarget = canonicalizeDouyinVideoUrl;

export function extractCanonicalDouyinVideoId(input: string): string | null {
  const canonicalUrl = canonicalizeDouyinVideoUrl(input);
  if (!canonicalUrl) return null;
  return DOUYIN_VIDEO_PATH_PATTERN.exec(new URL(canonicalUrl).pathname)?.[1] ?? null;
}

/** Return a query-free canonical short URL, or null for every other URL. */
export function canonicalizeDouyinShortUrl(input: string): string | null {
  const url = parseHttpsUrl(input);
  if (!url || url.hostname.toLowerCase() !== 'v.douyin.com') return null;
  const shortCode = DOUYIN_SHORT_PATH_PATTERN.exec(url.pathname)?.[1];
  return shortCode ? `https://v.douyin.com/${shortCode}/` : null;
}

export function isDouyinShortUrl(input: string): boolean {
  return canonicalizeDouyinShortUrl(input) !== null;
}

export function buildDouyinShortUrlRequestContextOptions(proxy: string, timeoutMs: number) {
  return {
    maxRedirects: 0,
    timeout: timeoutMs,
    ignoreHTTPSErrors: false,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ...(proxy ? { proxy: { server: proxy } } : {}),
  };
}

/** Playwright transport that never follows a redirect and never reads a response body. */
export class PlaywrightDouyinShortUrlTransport implements DouyinShortUrlTransport {
  private closed = false;

  constructor(private readonly context: APIRequestContextLike) {}

  async head(url: string, options: DouyinShortUrlHeadOptions): Promise<DouyinShortUrlResponse> {
    if (this.closed) throw new Error('Douyin short URL transport is closed');
    if (options.signal?.aborted) throw new DouyinShortUrlError('aborted');

    let response: APIResponse | null = null;
    let abortListener: (() => void) | null = null;
    const requestOperation = this.context.head(url, {
      failOnStatusCode: false,
      maxRedirects: 0,
      timeout: options.timeoutMs,
    });
    const operation = options.signal
      ? Promise.race([
          requestOperation,
          new Promise<never>((_resolve, reject) => {
            abortListener = () => {
              void this.close();
              reject(new DouyinShortUrlError('aborted'));
            };
            options.signal?.addEventListener('abort', abortListener, { once: true });
          }),
        ])
      : requestOperation;

    try {
      response = await operation;
      return {
        status: response.status(),
        location: response.headers().location ?? null,
      };
    } finally {
      if (abortListener) options.signal?.removeEventListener('abort', abortListener);
      if (response) await response.dispose().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.context.dispose({ reason: 'Douyin short URL resolution finished' });
  }
}

export const createPlaywrightDouyinShortUrlTransport: DouyinShortUrlTransportFactory = async (
  settings,
) => {
  const context = await request.newContext(
    buildDouyinShortUrlRequestContextOptions(settings.proxy, settings.timeoutMs),
  );
  return new PlaywrightDouyinShortUrlTransport(context);
};

function safeRedirectUrl(location: string, currentUrl: string): URL | null {
  if (
    !location ||
    location.length > 2048 ||
    CONTROL_CHARACTER_PATTERN.test(location)
  ) {
    return null;
  }
  try {
    return new URL(location.trim(), currentUrl);
  } catch {
    return null;
  }
}

function normalizeTimeoutMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DOUYIN_SHORT_URL_DEFAULT_TIMEOUT_MS;
  return Math.max(1, Math.min(30_000, Math.trunc(value)));
}

async function resolveWithTransport(
  initialUrl: string,
  transport: DouyinShortUrlTransport,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<string> {
  const visited = new Set<string>();
  let currentUrl = initialUrl;
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop < DOUYIN_SHORT_URL_MAX_HOPS; hop += 1) {
    if (signal?.aborted) throw new DouyinShortUrlError('aborted');
    if (visited.has(currentUrl)) throw new DouyinShortUrlError('redirect_loop');
    visited.add(currentUrl);

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new DouyinShortUrlError('network_error');

    let response: DouyinShortUrlResponse;
    try {
      response = await transport.head(currentUrl, { timeoutMs: remainingMs, signal });
    } catch (error) {
      if (error instanceof DouyinShortUrlError) throw error;
      throw new DouyinShortUrlError(signal?.aborted ? 'aborted' : 'network_error', {
        cause: error,
      });
    }

    if (!REDIRECT_STATUSES.has(response.status) || !response.location) {
      throw new DouyinShortUrlError('unexpected_response');
    }
    const redirectUrl = safeRedirectUrl(response.location, currentUrl);
    if (!redirectUrl) throw new DouyinShortUrlError('unsafe_redirect');

    const canonicalVideoUrl = canonicalizeDouyinVideoUrl(redirectUrl.toString());
    if (canonicalVideoUrl) return canonicalVideoUrl;

    const nextShortUrl = canonicalizeDouyinShortUrl(redirectUrl.toString());
    if (!nextShortUrl) throw new DouyinShortUrlError('unsafe_redirect');
    if (visited.has(nextShortUrl)) throw new DouyinShortUrlError('redirect_loop');
    currentUrl = nextShortUrl;
  }

  throw new DouyinShortUrlError('too_many_redirects');
}

/**
 * Resolve a Douyin short URL while inspecting every redirect before the next request.
 * Official long/modal/legacy URLs are canonicalized locally without creating a transport.
 */
export async function resolveDouyinShortUrl(
  input: string,
  options: ResolveDouyinShortUrlOptions = {},
): Promise<string> {
  const localVideoUrl = canonicalizeDouyinVideoUrl(input);
  if (localVideoUrl) return localVideoUrl;

  const initialUrl = canonicalizeDouyinShortUrl(input);
  if (!initialUrl) throw new DouyinShortUrlError('invalid_url');
  if (options.signal?.aborted) throw new DouyinShortUrlError('aborted');

  let proxy: string;
  try {
    proxy = validateYtdlpProxy(options.proxy);
  } catch {
    throw new DouyinShortUrlError('invalid_proxy');
  }
  const timeoutMs = normalizeTimeoutMs(options.timeoutMs);
  let transport: DouyinShortUrlTransport;
  if (options.transport) {
    transport = options.transport;
  } else {
    const factory = options.transportFactory ?? createPlaywrightDouyinShortUrlTransport;
    try {
      transport = await factory({ proxy, timeoutMs });
    } catch (error) {
      throw new DouyinShortUrlError('network_error', { cause: error });
    }
  }

  let result: string | undefined;
  let failure: unknown;
  try {
    result = await resolveWithTransport(initialUrl, transport, timeoutMs, options.signal);
  } catch (error) {
    failure = error;
  }

  try {
    await transport.close();
  } catch (error) {
    if (!failure) failure = new DouyinShortUrlError('cleanup_failed', { cause: error });
  }

  if (failure) throw failure;
  return result!;
}
