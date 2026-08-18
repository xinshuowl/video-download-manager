import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { validateYtdlpProxy } from '../config';
import { AppError } from '../lib/errors';
import { forgetPrivatePathSecurity, securePrivateDirectory } from '../lib/privatePath';
import { getYtdlpAuthConfig, getYtdlpProxy } from '../services/platformAuthService';
import { findInstalledDouyinChromiumBrowser } from '../services/douyinQrLoginService';
import {
  exportYtdlpBrowserCookies,
  type ExportedYtdlpBrowserCookies,
  type YtdlpAuthConfig,
} from './ytdlpAuth';
import {
  canonicalizeDouyinVideoUrl,
  extractCanonicalDouyinVideoId,
} from './douyinShortUrl';

const PROFILE_PREFIX = 'vdm-douyin-extract-';
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const MAX_COOKIE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_COOKIES = 256;
const MAX_FORMATS = 128;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const VIDEO_ID_PATTERN = /^\d{10,24}$/u;
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const NATIVE_QUALITIES = [2160, 1440, 1080, 720, 540] as const;

export const DOUYIN_WEB_INFO_CACHE_TTL_MS = 30_000;
export const DOUYIN_WEB_INFO_CACHE_MAX_ENTRIES = 32;
export const DOUYIN_WEB_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
export const DOUYIN_TRUSTED_MEDIA_CDN_SUFFIXES = [
  'douyinvod.com',
  'zjcdn.com',
  'bytecdn.cn',
  'bytecdn.com',
  'ibytedtos.com',
  'pstatp.com',
] as const;

export type DouyinNativeQuality = (typeof NATIVE_QUALITIES)[number];
export type DouyinVideoCodec = 'h264' | 'h265';

export interface DouyinWebFormat {
  /** Stable identifier which never contains a signed URL or Cookie value. */
  formatId: string;
  quality: DouyinNativeQuality;
  url: string;
  ext: 'mp4';
  width: number;
  height: number;
  vcodec: DouyinVideoCodec;
  acodec: 'aac';
  filesize: number | null;
  filesizeApprox: number | null;
  tbr: number | null;
  fps: number | null;
}

export interface DouyinWebInfo {
  id: string;
  title: string;
  thumbnail: string;
  author: string;
  durationSeconds: number | null;
  description: string | null;
  webpageUrl: string;
  formats: DouyinWebFormat[];
}

export type DouyinWebExtractorFailureReason =
  | 'invalid_url'
  | 'invalid_cookie_file'
  | 'invalid_response'
  | 'timeout'
  | 'aborted'
  | 'network_error'
  | 'cleanup_failed';

const FAILURE_MESSAGES: Record<DouyinWebExtractorFailureReason, string> = {
  invalid_url: '抖音视频链接无效',
  invalid_cookie_file: '抖音 Cookie 无法用于网页解析',
  invalid_response: '抖音网页未返回有效视频资源',
  timeout: '抖音网页解析超时',
  aborted: '抖音网页解析已取消',
  network_error: '抖音网页解析网络异常',
  cleanup_failed: '抖音网页解析资源清理失败',
};

/** Error messages deliberately contain no upstream URL, token, Cookie, or local path. */
export class DouyinWebExtractorError extends Error {
  readonly reason: DouyinWebExtractorFailureReason;

  constructor(reason: DouyinWebExtractorFailureReason) {
    super(FAILURE_MESSAGES[reason]);
    this.name = 'DouyinWebExtractorError';
    this.reason = reason;
  }
}

export interface DouyinContextCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
}

export interface DouyinWebResponseLike {
  url(): string;
  status(): number;
  body(): Promise<Buffer>;
}

export interface DouyinWebPageLike {
  on(event: 'response', listener: (response: DouyinWebResponseLike) => void): void;
  off(event: 'response', listener: (response: DouyinWebResponseLike) => void): void;
  setExtraHTTPHeaders(headers: Record<string, string>): Promise<void>;
  goto(url: string, options: { waitUntil: 'commit'; timeout: number }): Promise<unknown>;
  title?(): Promise<string>;
}

export interface DouyinWebBrowserContextLike {
  addCookies(cookies: DouyinContextCookie[]): Promise<void>;
  pages(): DouyinWebPageLike[];
  newPage(): Promise<DouyinWebPageLike>;
  close(): Promise<void>;
}

export interface DouyinBrowserLaunchSettings {
  executablePath: string;
  profileDirectory: string;
  proxy: string;
  timeoutMs: number;
}

export interface DouyinWebExtractorDependencies {
  getAuthConfig(): YtdlpAuthConfig;
  getProxy(): string;
  findBrowserExecutable(): string | null;
  readCookieFile(filePath: string): Promise<Buffer>;
  createProfileDirectory(): string;
  removeProfileDirectory(profileDirectory: string): Promise<void>;
  launchContext(settings: DouyinBrowserLaunchSettings): Promise<DouyinWebBrowserContextLike>;
  exportBrowserCookies: typeof exportYtdlpBrowserCookies;
  nowSeconds(): number;
}

export interface ExtractDouyinWebInfoOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  dependencies?: Partial<DouyinWebExtractorDependencies>;
  /** Explicitly opt injected test/adapter dependencies into the shared cache. */
  sharedCache?: boolean;
}

export interface DouyinWebFormatSelection {
  quality: 'best' | DouyinNativeQuality;
  /** When set, an exact native frame-rate match is required. */
  fps?: number | null;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstRecord(...values: unknown[]): UnknownRecord | null {
  for (const value of values) {
    if (isRecord(value)) return value;
  }
  return null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const normalized = value.trim();
    if (normalized && normalized.length <= 8_192 && !CONTROL_CHARACTER_PATTERN.test(normalized)) {
      return normalized;
    }
  }
  return null;
}

function positiveNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const parsed = typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(?:\.\d+)?$/u.test(value)
        ? Number(value)
        : Number.NaN;
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= Number.MAX_SAFE_INTEGER) return parsed;
  }
  return null;
}

function positiveInteger(...values: unknown[]): number | null {
  const value = positiveNumber(...values);
  return value === null ? null : Math.trunc(value);
}

function booleanFlag(...values: unknown[]): boolean {
  return values.some((value) => value === true || value === 1 || value === '1');
}

function isFirstPartyCookieDomain(domain: string): boolean {
  const normalized = domain.replace(/^\./u, '').toLowerCase();
  return normalized === 'douyin.com' || normalized.endsWith('.douyin.com') ||
    normalized === 'iesdouyin.com' || normalized.endsWith('.iesdouyin.com');
}

/** Parse only first-party Douyin records from a bounded Netscape Cookie jar. */
export function parseDouyinNetscapeCookies(
  input: Buffer | string,
  nowSeconds = Math.floor(Date.now() / 1000),
): DouyinContextCookie[] {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  if (buffer.length === 0 || buffer.length > MAX_COOKIE_FILE_BYTES || buffer.includes(0)) {
    throw new DouyinWebExtractorError('invalid_cookie_file');
  }

  const lines = buffer.toString('utf8').split(/\r?\n/u);
  const cookies: DouyinContextCookie[] = [];
  const identities = new Set<string>();
  for (const originalLine of lines) {
    if (!originalLine || (originalLine.startsWith('#') && !originalLine.startsWith('#HttpOnly_'))) continue;
    const httpOnly = originalLine.startsWith('#HttpOnly_');
    const line = httpOnly ? originalLine.slice('#HttpOnly_'.length) : originalLine;
    const fields = line.split('\t');
    if (fields.length !== 7) continue;
    const [rawDomain, includeSubdomains, cookiePath, secureText, expiresText, name, value] = fields;
    if (!rawDomain || !isFirstPartyCookieDomain(rawDomain)) continue;
    if (!COOKIE_NAME_PATTERN.test(name) || !value || value.length > 16_384 || CONTROL_CHARACTER_PATTERN.test(value)) continue;
    if (!cookiePath.startsWith('/') || CONTROL_CHARACTER_PATTERN.test(cookiePath)) continue;
    if (includeSubdomains !== 'TRUE' && includeSubdomains !== 'FALSE') continue;
    if (secureText !== 'TRUE' && secureText !== 'FALSE') continue;
    if (!/^\d+$/u.test(expiresText)) continue;
    const parsedExpires = Number(expiresText);
    if (!Number.isSafeInteger(parsedExpires)) continue;
    if (parsedExpires > 0 && parsedExpires <= nowSeconds) continue;
    const domain = rawDomain.toLowerCase();
    const identity = `${domain}\n${cookiePath}\n${name}`;
    if (identities.has(identity)) continue;
    identities.add(identity);
    cookies.push({
      name,
      value,
      domain,
      path: cookiePath,
      expires: parsedExpires > 0 ? parsedExpires : -1,
      httpOnly,
      secure: secureText === 'TRUE',
    });
    if (cookies.length > MAX_COOKIES) throw new DouyinWebExtractorError('invalid_cookie_file');
  }
  if (cookies.length === 0) throw new DouyinWebExtractorError('invalid_cookie_file');
  return cookies;
}

function parseSafeHttpsUrl(value: unknown, maxLength = 16_384): URL | null {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maxLength ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) return null;
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.hash
    ) return null;
    return parsed;
  } catch {
    return null;
  }
}

function hostnameMatchesSuffix(hostname: string, suffix: string): boolean {
  return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

function hasNonemptyQueryValue(url: URL, key: string): boolean {
  const values = url.searchParams.getAll(key);
  return values.length === 1 && Boolean(values[0]);
}

/** Accept only the official signed playback endpoint, never arbitrary douyin.com URLs. */
export function isOfficialDouyinPlayUrl(value: unknown): value is string {
  const url = parseSafeHttpsUrl(value);
  if (!url || url.hostname.toLowerCase() !== 'www.douyin.com') return false;
  if (url.pathname !== '/aweme/v1/play/' && url.pathname !== '/aweme/v1/playwm/') return false;
  const hasMediaIdentity = hasNonemptyQueryValue(url, 'video_id') || hasNonemptyQueryValue(url, 'file_id');
  const hasSignature = ['file_id', 'sign', 'biz_sign'].some((key) => hasNonemptyQueryValue(url, key));
  return hasMediaIdentity && hasSignature;
}

export function isTrustedDouyinMediaUrl(value: unknown): value is string {
  if (isOfficialDouyinPlayUrl(value)) return true;
  const url = parseSafeHttpsUrl(value);
  if (!url) return false;
  const hostname = url.hostname.toLowerCase();
  return DOUYIN_TRUSTED_MEDIA_CDN_SUFFIXES.some((suffix) => hostnameMatchesSuffix(hostname, suffix));
}

/** Validate the response before reading any body captured from the page. */
export function isExpectedDouyinDetailResponseUrl(value: unknown, expectedVideoId: string): value is string {
  if (!VIDEO_ID_PATTERN.test(expectedVideoId)) return false;
  const url = parseSafeHttpsUrl(value, 8_192);
  if (!url || url.hostname.toLowerCase() !== 'www.douyin.com') return false;
  if (url.pathname !== '/aweme/v1/web/aweme/detail/') return false;
  const ids = url.searchParams.getAll('aweme_id');
  return ids.length === 1 && ids[0] === expectedVideoId;
}

function addressUrlList(address: UnknownRecord): string[] {
  const candidate = address.url_list ?? address.urlList ?? address.UrlList;
  if (!Array.isArray(candidate)) return [];
  const seen = new Set<string>();
  const values: string[] = [];
  for (const value of candidate) {
    if (!isTrustedDouyinMediaUrl(value) || seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  return values;
}

function selectPlaybackUrl(address: UnknownRecord): string | null {
  const values = addressUrlList(address);
  return values.find(isOfficialDouyinPlayUrl) ?? values[0] ?? null;
}

function nativeQualityFromText(value: unknown): DouyinNativeQuality | null {
  if (typeof value !== 'string' || value.length > 512 || CONTROL_CHARACTER_PATTERN.test(value)) return null;
  const normalized = value.toLowerCase();
  if (/(?:^|[_\-.])(?:4k|uhd)(?:[_\-.]|$)/u.test(normalized)) return 2160;
  if (/(?:^|[_\-.])2k(?:[_\-.]|$)/u.test(normalized)) return 1440;
  for (const quality of NATIVE_QUALITIES) {
    const pattern = new RegExp(`(?:^|[_\\-.])${quality}p?(?:[_\\-.]|$)`, 'u');
    if (pattern.test(normalized)) return quality;
  }
  if (/(?:^|[_\-.])576p?(?:[_\-.]|$)/u.test(normalized)) return 540;
  return null;
}

function nativeQualityFromDimensions(width: number | null, height: number | null): DouyinNativeQuality | null {
  if (width === null || height === null) return null;
  const shortEdge = Math.min(width, height);
  if (shortEdge === 576) return 540;
  return NATIVE_QUALITIES.find((quality) => shortEdge === quality) ?? null;
}

function codecForVariant(variant: UnknownRecord, address: UnknownRecord): DouyinVideoCodec | null {
  const text = [
    variant.codec_type,
    variant.codecType,
    variant.gear_name,
    variant.gearName,
    address.url_key,
    address.urlKey,
    address.UrlKey,
  ].filter((value): value is string => typeof value === 'string').join(' ').toLowerCase();
  if (/bytevc2|h266|\bvvc\b/u.test(text)) return null;
  if (booleanFlag(variant.is_bytevc1, variant.isBytevc1, variant.is_h265, variant.isH265) ||
      /bytevc1|h265|hevc/u.test(text)) return 'h265';
  return 'h264';
}

interface VariantCandidate {
  variant: UnknownRecord;
  address: UnknownRecord;
  label: string;
}

function collectVariantCandidates(video: UnknownRecord): VariantCandidate[] {
  const candidates: VariantCandidate[] = [];
  const bitRates = video.bit_rate ?? video.bitRate ?? video.bitrate_info ?? video.bitrateInfo;
  if (Array.isArray(bitRates)) {
    for (const value of bitRates) {
      if (!isRecord(value)) continue;
      const address = firstRecord(value.play_addr, value.playAddr, value.PlayAddr);
      if (address) candidates.push({
        variant: value,
        address,
        label: firstString(value.gear_name, value.gearName, value.quality_type, value.qualityType) ?? '',
      });
    }
  }

  const directAddresses: Array<[string, unknown]> = [
    ['play_addr', video.play_addr],
    ['play_addr_h264', video.play_addr_h264],
    ['play_addr_bytevc1', video.play_addr_bytevc1],
    ['playAddr', video.playAddr],
  ];
  for (const [label, value] of directAddresses) {
    if (isRecord(value)) candidates.push({ variant: video, address: value, label });
  }
  return candidates.slice(0, MAX_FORMATS);
}

function extractThumbnail(video: UnknownRecord): string {
  const cover = firstRecord(video.cover, video.dynamic_cover, video.dynamicCover, video.origin_cover, video.originCover);
  if (!cover) return '';
  const values = cover.url_list ?? cover.urlList ?? cover.UrlList;
  if (!Array.isArray(values)) return '';
  const imageSuffixes = ['douyinpic.com', 'douyincdn.com', 'byteimg.com', 'pstatp.com'];
  for (const value of values) {
    const parsed = parseSafeHttpsUrl(value);
    if (parsed && imageSuffixes.some((suffix) => hostnameMatchesSuffix(parsed.hostname.toLowerCase(), suffix))) {
      return value;
    }
  }
  return '';
}

function durationSeconds(video: UnknownRecord): number | null {
  const milliseconds = positiveNumber(video.duration);
  if (milliseconds === null) return null;
  return Math.round(milliseconds) / 1000;
}

/**
 * Convert the untrusted web detail payload into the downloader's private format list.
 * No quality is synthesized: a format is emitted only for a real, trusted play address.
 */
export function parseDouyinAwemeDetailPayload(payload: unknown, expectedVideoId: string): DouyinWebInfo {
  if (!VIDEO_ID_PATTERN.test(expectedVideoId) || !isRecord(payload)) {
    throw new DouyinWebExtractorError('invalid_response');
  }
  const detail = firstRecord(payload.aweme_detail, payload.awemeDetail);
  const returnedId = detail ? firstString(detail.aweme_id, detail.awemeId, detail.id) : null;
  if (!detail || returnedId !== expectedVideoId) throw new DouyinWebExtractorError('invalid_response');
  const video = firstRecord(detail.video);
  if (!video) throw new DouyinWebExtractorError('invalid_response');

  const formats: DouyinWebFormat[] = [];
  const formatIds = new Set<string>();
  for (const candidate of collectVariantCandidates(video)) {
    const url = selectPlaybackUrl(candidate.address);
    if (!url) continue;
    const width = positiveInteger(candidate.address.width, candidate.address.Width, candidate.variant.width, video.width);
    const height = positiveInteger(candidate.address.height, candidate.address.Height, candidate.variant.height, video.height);
    if (width === null || height === null || width > 16_384 || height > 16_384) continue;
    const urlKey = firstString(candidate.address.url_key, candidate.address.urlKey, candidate.address.UrlKey) ?? '';
    const quality = nativeQualityFromText(candidate.label) ??
      nativeQualityFromText(urlKey) ??
      nativeQualityFromText(new URL(url).searchParams.get('ratio')) ??
      nativeQualityFromDimensions(width, height);
    if (quality === null) continue;
    const vcodec = codecForVariant(candidate.variant, candidate.address);
    if (vcodec === null) continue;
    const filesize = positiveInteger(
      candidate.address.data_size,
      candidate.address.dataSize,
      candidate.address.DataSize,
      candidate.variant.data_size,
    );
    const bitsPerSecond = positiveNumber(candidate.variant.bit_rate, candidate.variant.bitRate, candidate.variant.bitrate);
    const fps = positiveNumber(candidate.variant.FPS, candidate.variant.fps, candidate.address.FPS, candidate.address.fps);
    // url_key describes the encoded rendition and contains no signed query token.
    // Never derive an API-visible ID from the short-lived signed playback URL.
    const stableDescriptor = urlKey || [quality, vcodec, width, height, bitsPerSecond ?? 0, fps ?? 0, filesize ?? 0].join('|');
    const stableSuffix = createHash('sha256').update(stableDescriptor).digest('hex').slice(0, 12);
    const formatId = `douyin-web-${quality}-${vcodec}-${stableSuffix}`;
    if (formatIds.has(formatId)) continue;
    formatIds.add(formatId);
    formats.push({
      formatId,
      quality,
      url,
      ext: 'mp4',
      width,
      height,
      vcodec,
      acodec: 'aac',
      filesize,
      filesizeApprox: filesize,
      tbr: bitsPerSecond === null ? null : bitsPerSecond / 1000,
      fps: fps !== null && fps <= 240 ? fps : null,
    });
  }
  if (formats.length === 0) throw new DouyinWebExtractorError('invalid_response');
  formats.sort((left, right) =>
    right.quality - left.quality ||
    Number(right.vcodec === 'h265') - Number(left.vcodec === 'h265') ||
    (right.tbr ?? 0) - (left.tbr ?? 0));

  const author = firstRecord(detail.author, detail.author_info, detail.authorInfo);
  const description = firstString(detail.desc, detail.description);
  const title = description?.slice(0, 300) ?? `抖音视频 ${expectedVideoId}`;
  return {
    id: expectedVideoId,
    title,
    thumbnail: extractThumbnail(video),
    author: firstString(author?.nickname, author?.unique_id, author?.uniqueId) ?? '未知作者',
    durationSeconds: durationSeconds(video),
    description: description?.slice(0, 2_000) ?? null,
    webpageUrl: `https://www.douyin.com/video/${expectedVideoId}`,
    formats,
  };
}

/** Select a real native variant without silently falling back to another quality or FPS. */
export function selectBestDouyinWebFormat(
  formats: readonly DouyinWebFormat[],
  selection: DouyinWebFormatSelection,
): DouyinWebFormat | null {
  if (selection.quality !== 'best' && !NATIVE_QUALITIES.includes(selection.quality)) return null;
  const requestedFps = selection.fps === null || selection.fps === undefined
    ? null
    : Number.isFinite(selection.fps) && selection.fps > 0 && selection.fps <= 240
      ? selection.fps
      : Number.NaN;
  if (Number.isNaN(requestedFps)) return null;
  const candidates = formats.filter((format) =>
    NATIVE_QUALITIES.includes(format.quality) &&
    isTrustedDouyinMediaUrl(format.url) &&
    (selection.quality === 'best' || format.quality === selection.quality) &&
    (requestedFps === null || format.fps === requestedFps));
  candidates.sort((left, right) => {
    const qualityDifference = right.quality - left.quality || (right.fps ?? 0) - (left.fps ?? 0);
    if (qualityDifference !== 0) return qualityDifference;

    const leftTbr = positiveNumber(left.tbr);
    const rightTbr = positiveNumber(right.tbr);
    const leftSize = positiveNumber(left.filesize, left.filesizeApprox);
    const rightSize = positiveNumber(right.filesize, right.filesizeApprox);
    if (leftTbr !== null && rightTbr !== null && leftTbr !== rightTbr) return rightTbr - leftTbr;
    if (leftSize !== null && rightSize !== null && leftSize !== rightSize) return rightSize - leftSize;
    return (
      (rightTbr ?? 0) - (leftTbr ?? 0) ||
      (rightSize ?? 0) - (leftSize ?? 0) ||
      Number(right.vcodec === 'h265') - Number(left.vcodec === 'h265')
    );
  });
  return candidates[0] ?? null;
}

function createProfileDirectory(): string {
  const profileDirectory = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  try {
    securePrivateDirectory(profileDirectory);
    return profileDirectory;
  } catch (error) {
    try {
      fs.rmSync(profileDirectory, { recursive: true, force: true });
    } finally {
      forgetPrivatePathSecurity(profileDirectory);
    }
    throw error;
  }
}

async function removeProfileDirectory(profileDirectory: string): Promise<void> {
  const resolved = path.resolve(profileDirectory);
  if (
    path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
    !path.basename(resolved).startsWith(PROFILE_PREFIX)
  ) throw new DouyinWebExtractorError('cleanup_failed');
  await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  forgetPrivatePathSecurity(resolved);
}

export interface DouyinChromiumProxySettings {
  args: string[];
  proxy?: { server: string };
}

export function buildDouyinChromiumProxySettings(proxyValue: string): DouyinChromiumProxySettings {
  const proxy = validateYtdlpProxy(proxyValue);
  if (!proxy) return { args: [] };
  const parsed = new URL(proxy);
  const server = parsed.protocol === 'socks5h:'
    ? `socks5://${parsed.host}`
    : `${parsed.protocol}//${parsed.host}`;
  if (parsed.protocol === 'socks4:') {
    return { args: [`--proxy-server=${server}`] };
  }
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(parsed.protocol)) {
    throw new AppError('BROWSER_PROXY_NOT_SUPPORTED', 409);
  }
  return { args: [], proxy: { server } };
}

async function launchContext(settings: DouyinBrowserLaunchSettings): Promise<DouyinWebBrowserContextLike> {
  const proxySettings = buildDouyinChromiumProxySettings(settings.proxy);
  const context = await chromium.launchPersistentContext(settings.profileDirectory, {
    executablePath: settings.executablePath,
    headless: true,
    chromiumSandbox: true,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    userAgent: DOUYIN_WEB_USER_AGENT,
    viewport: { width: 1365, height: 768 },
    serviceWorkers: 'allow',
    args: ['--disable-blink-features=AutomationControlled', ...proxySettings.args],
    timeout: settings.timeoutMs,
    ...(proxySettings.proxy ? { proxy: proxySettings.proxy } : {}),
  });
  return context as unknown as DouyinWebBrowserContextLike;
}

const productionDependencies: DouyinWebExtractorDependencies = {
  getAuthConfig: () => getYtdlpAuthConfig('douyin'),
  getProxy: () => getYtdlpProxy('douyin'),
  findBrowserExecutable: findInstalledDouyinChromiumBrowser,
  readCookieFile: (filePath) => fs.promises.readFile(filePath),
  createProfileDirectory,
  removeProfileDirectory,
  launchContext,
  exportBrowserCookies: exportYtdlpBrowserCookies,
  nowSeconds: () => Math.floor(Date.now() / 1000),
};

function normalizeTimeoutMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_TIMEOUT_MS;
  return Math.max(1, Math.min(120_000, Math.trunc(value)));
}

async function readConfiguredCookies(
  auth: YtdlpAuthConfig,
  dependencies: DouyinWebExtractorDependencies,
): Promise<DouyinContextCookie[]> {
  if (!auth.ytdlpCookiesFile || auth.ytdlpCookiesFromBrowser) {
    throw new DouyinWebExtractorError('invalid_cookie_file');
  }
  let contents: Buffer;
  try {
    contents = await dependencies.readCookieFile(auth.ytdlpCookiesFile);
  } catch {
    throw new DouyinWebExtractorError('invalid_cookie_file');
  }
  return parseDouyinNetscapeCookies(contents, dependencies.nowSeconds());
}

async function captureDetailPayload(
  page: DouyinWebPageLike,
  canonicalUrl: string,
  expectedVideoId: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let sawInvalidMatchingResponse = false;
    let challengeRetryTimer: NodeJS.Timeout | null = null;
    const finish = (error: DouyinWebExtractorError | null, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (challengeRetryTimer) clearTimeout(challengeRetryTimer);
      signal?.removeEventListener('abort', onAbort);
      page.off('response', onResponse);
      if (error) reject(error);
      else resolve(value);
    };
    const onAbort = () => finish(new DouyinWebExtractorError('aborted'));
    const onResponse = (response: DouyinWebResponseLike) => {
      if (!isExpectedDouyinDetailResponseUrl(response.url(), expectedVideoId)) return;
      if (response.status() !== 200) {
        sawInvalidMatchingResponse = true;
        return;
      }
      void response.body().then((body) => {
        if (settled) return;
        if (body.length === 0 || body.length > MAX_RESPONSE_BYTES || body.includes(0)) {
          sawInvalidMatchingResponse = true;
          return;
        }
        try {
          const payload: unknown = JSON.parse(body.toString('utf8'));
          // Parse now so a malformed first response cannot win over a later valid one.
          parseDouyinAwemeDetailPayload(payload, expectedVideoId);
          finish(null, payload);
        } catch {
          sawInvalidMatchingResponse = true;
        }
      }, () => {
        sawInvalidMatchingResponse = true;
      });
    };
    const timer = setTimeout(
      () => finish(new DouyinWebExtractorError(sawInvalidMatchingResponse ? 'invalid_response' : 'timeout')),
      timeoutMs,
    );
    page.on('response', onResponse);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    challengeRetryTimer = setTimeout(() => {
      if (settled || !page.title) return;
      void page.title().then((title) => {
        if (settled || !title.includes('验证码')) return;
        void page.goto(canonicalUrl, { waitUntil: 'commit', timeout: timeoutMs }).catch(() => undefined);
      }, () => undefined);
    }, Math.min(8_000, Math.max(2_000, Math.trunc(timeoutMs / 3))));
    void page.goto(canonicalUrl, { waitUntil: 'commit', timeout: timeoutMs }).catch(() => {
      // A committed page can continue loading the signed detail request even when
      // later navigation work fails. The bounded response timer remains authoritative.
    });
  });
}

function sanitizeFailure(error: unknown, signal: AbortSignal | undefined): AppError {
  if (error instanceof AppError) return error;
  if (signal?.aborted || (error instanceof DouyinWebExtractorError && error.reason === 'aborted')) {
    return new AppError('DOWNLOAD_FAILED', 499);
  }
  if (error instanceof DouyinWebExtractorError) {
    switch (error.reason) {
      case 'invalid_url':
        return new AppError('INVALID_URL', 400);
      case 'invalid_cookie_file':
        return new AppError('DOUYIN_COOKIE_REQUIRED', 401);
      case 'timeout':
        return new AppError('DOWNLOAD_TIMEOUT', 504);
      case 'invalid_response':
        return new AppError('VIDEO_UNAVAILABLE', 403);
      case 'cleanup_failed':
        return new AppError('INTERNAL_ERROR', 500);
      default:
        return new AppError('NETWORK_ERROR', 502);
    }
  }
  return new AppError('NETWORK_ERROR', 502);
}

async function extractDouyinWebInfoUncached(
  canonicalUrl: string,
  expectedVideoId: string,
  options: ExtractDouyinWebInfoOptions = {},
): Promise<DouyinWebInfo> {
  const dependencies: DouyinWebExtractorDependencies = {
    ...productionDependencies,
    ...options.dependencies,
  };
  const timeoutMs = normalizeTimeoutMs(options.timeoutMs);
  let profileDirectory: string | null = null;
  let context: DouyinWebBrowserContextLike | null = null;
  let exportedBrowserCookies: ExportedYtdlpBrowserCookies | null = null;
  let result: DouyinWebInfo | null = null;
  let failure: AppError | null = null;
  const throwIfAborted = () => {
    if (options.signal?.aborted) throw new DouyinWebExtractorError('aborted');
  };

  try {
    throwIfAborted();
    const auth = dependencies.getAuthConfig();
    const executablePath = dependencies.findBrowserExecutable();
    if (!executablePath) throw new AppError('BROWSER_EXECUTABLE_NOT_FOUND', 503);
    profileDirectory = dependencies.createProfileDirectory();
    throwIfAborted();
    let fileAuth = auth;
    if (auth.ytdlpCookiesFromBrowser) {
      exportedBrowserCookies = await dependencies.exportBrowserCookies(profileDirectory, auth, {
        timeoutMs,
        signal: options.signal,
      });
      fileAuth = {
        ytdlpCookiesFile: exportedBrowserCookies.cookieFile,
        ytdlpCookiesFromBrowser: '',
      };
    }
    const cookies = await readConfiguredCookies(fileAuth, dependencies);
    throwIfAborted();
    context = await dependencies.launchContext({
      executablePath,
      profileDirectory,
      proxy: dependencies.getProxy(),
      timeoutMs,
    });
    throwIfAborted();
    await context.addCookies(cookies);
    throwIfAborted();
    const page = context.pages()[0] ?? await context.newPage();
    throwIfAborted();
    await page.setExtraHTTPHeaders({
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: 'https://www.douyin.com/',
    });
    const payload = await captureDetailPayload(
      page,
      canonicalUrl,
      expectedVideoId,
      timeoutMs,
      options.signal,
    );
    result = parseDouyinAwemeDetailPayload(payload, expectedVideoId);
  } catch (error) {
    failure = sanitizeFailure(error, options.signal);
  }

  if (context) {
    try {
      await context.close();
    } catch {
      if (!failure) failure = sanitizeFailure(new DouyinWebExtractorError('cleanup_failed'), options.signal);
    }
  }
  if (exportedBrowserCookies) {
    try {
      exportedBrowserCookies.cleanup();
    } catch {
      if (!failure) failure = sanitizeFailure(new DouyinWebExtractorError('cleanup_failed'), options.signal);
    }
  }
  if (profileDirectory) {
    try {
      await dependencies.removeProfileDirectory(profileDirectory);
    } catch {
      if (!failure) failure = sanitizeFailure(new DouyinWebExtractorError('cleanup_failed'), options.signal);
    }
  }

  if (failure) throw failure;
  if (!result) throw new AppError('VIDEO_UNAVAILABLE', 403);
  return result;
}

interface CachedDouyinWebInfo {
  value: DouyinWebInfo;
  expiresAtMs: number;
  revision: number;
  evictionTimer: NodeJS.Timeout;
}

interface InflightDouyinWebInfo {
  canonicalUrl: string;
  promise: Promise<DouyinWebInfo>;
  revision: number;
  controller: AbortController;
  subscribers: number;
  settled: boolean;
}

const infoCache = new Map<string, CachedDouyinWebInfo>();
const inflightExtractions = new Map<string, InflightDouyinWebInfo>();
const activeExtractions = new Set<InflightDouyinWebInfo>();
const cacheRevisions = new Map<string, number>();
let shutdownRequested = false;
let shutdownPromise: Promise<void> | null = null;

function cloneDouyinWebInfo(value: DouyinWebInfo): DouyinWebInfo {
  return {
    ...value,
    formats: value.formats.map((format) => ({ ...format })),
  };
}

function maybeDeleteCacheRevision(canonicalUrl: string): void {
  if (infoCache.has(canonicalUrl) || inflightExtractions.has(canonicalUrl)) return;
  for (const extraction of activeExtractions) {
    if (extraction.canonicalUrl === canonicalUrl) return;
  }
  cacheRevisions.delete(canonicalUrl);
}

function deleteCachedInfo(canonicalUrl: string, expected?: CachedDouyinWebInfo): boolean {
  const cached = infoCache.get(canonicalUrl);
  if (!cached || (expected && cached !== expected)) return false;
  clearTimeout(cached.evictionTimer);
  infoCache.delete(canonicalUrl);
  maybeDeleteCacheRevision(canonicalUrl);
  return true;
}

function cacheInfo(canonicalUrl: string, value: DouyinWebInfo, revision: number): void {
  deleteCachedInfo(canonicalUrl);
  while (infoCache.size >= DOUYIN_WEB_INFO_CACHE_MAX_ENTRIES) {
    const oldestUrl = infoCache.keys().next().value as string | undefined;
    if (!oldestUrl) break;
    deleteCachedInfo(oldestUrl);
  }
  const entry = {
    value: cloneDouyinWebInfo(value),
    expiresAtMs: Date.now() + DOUYIN_WEB_INFO_CACHE_TTL_MS,
    revision,
    evictionTimer: null as unknown as NodeJS.Timeout,
  } satisfies CachedDouyinWebInfo;
  entry.evictionTimer = setTimeout(() => {
    deleteCachedInfo(canonicalUrl, entry);
  }, DOUYIN_WEB_INFO_CACHE_TTL_MS);
  entry.evictionTimer.unref();
  infoCache.set(canonicalUrl, entry);
}

function completeSharedExtraction(entry: InflightDouyinWebInfo): void {
  entry.settled = true;
  activeExtractions.delete(entry);
  if (inflightExtractions.get(entry.canonicalUrl) === entry) {
    inflightExtractions.delete(entry.canonicalUrl);
  }
  maybeDeleteCacheRevision(entry.canonicalUrl);
}

function startSharedExtraction(
  canonicalUrl: string,
  expectedVideoId: string,
  revision: number,
  options: ExtractDouyinWebInfoOptions,
): InflightDouyinWebInfo {
  const controller = new AbortController();
  cacheRevisions.set(canonicalUrl, revision);
  const promise = extractDouyinWebInfoUncached(canonicalUrl, expectedVideoId, {
    ...options,
    signal: controller.signal,
  }).then((value) => {
    if (
      !shutdownRequested &&
      !controller.signal.aborted &&
      (cacheRevisions.get(canonicalUrl) ?? 0) === revision
    ) {
      cacheInfo(canonicalUrl, value, revision);
    }
    return value;
  });
  const entry: InflightDouyinWebInfo = {
    canonicalUrl,
    promise,
    revision,
    controller,
    subscribers: 0,
    settled: false,
  };
  activeExtractions.add(entry);
  inflightExtractions.set(canonicalUrl, entry);
  promise.then(
    () => completeSharedExtraction(entry),
    () => completeSharedExtraction(entry),
  );
  return entry;
}

function waitForSharedExtraction(
  extraction: InflightDouyinWebInfo,
  signal: AbortSignal | undefined,
): Promise<DouyinWebInfo> {
  if (signal?.aborted) {
    if (extraction.subscribers === 0 && !extraction.settled) extraction.controller.abort();
    return Promise.reject(new AppError('DOWNLOAD_FAILED', 499));
  }
  extraction.subscribers += 1;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error: unknown, value?: DouyinWebInfo, cancelled = false) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      extraction.subscribers = Math.max(0, extraction.subscribers - 1);
      if (cancelled && extraction.subscribers === 0 && !extraction.settled) {
        extraction.controller.abort();
      }
      if (error) reject(error);
      else resolve(cloneDouyinWebInfo(value!));
    };
    const onAbort = () => finish(new AppError('DOWNLOAD_FAILED', 499), undefined, true);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    extraction.promise.then(
      (value) => finish(null, value),
      (error: unknown) => finish(error),
    );
  });
}

/**
 * Remove a cached signed URL after a direct request returns 403/410. An in-flight
 * extraction already awaited by another caller may finish, but cannot repopulate
 * the invalidated cache generation.
 */
export function invalidateDouyinWebInfo(inputUrl: string): boolean {
  const canonicalUrl = canonicalizeDouyinVideoUrl(inputUrl);
  if (!canonicalUrl) return false;
  const existed = deleteCachedInfo(canonicalUrl) || inflightExtractions.has(canonicalUrl);
  inflightExtractions.delete(canonicalUrl);
  cacheRevisions.set(canonicalUrl, (cacheRevisions.get(canonicalUrl) ?? 0) + 1);
  maybeDeleteCacheRevision(canonicalUrl);
  return existed;
}

/** Abort active Chromium extraction work and remove every signed URL from memory. */
export function shutdownDouyinWebExtractor(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shutdownRequested = true;
  for (const canonicalUrl of Array.from(infoCache.keys())) deleteCachedInfo(canonicalUrl);
  inflightExtractions.clear();
  const active = Array.from(activeExtractions);
  for (const extraction of active) extraction.controller.abort();
  shutdownPromise = Promise.allSettled(active.map((extraction) => extraction.promise)).then(() => {
    activeExtractions.clear();
    cacheRevisions.clear();
  });
  return shutdownPromise;
}

/**
 * Open an isolated installed-Chromium profile and capture signed detail JSON.
 * Production calls share one extraction per canonical URL for 30 seconds. A
 * caller's AbortSignal cancels only its own wait, never another shared caller.
 */
export async function extractDouyinWebInfo(
  inputUrl: string,
  options: ExtractDouyinWebInfoOptions = {},
): Promise<DouyinWebInfo> {
  const canonicalUrl = canonicalizeDouyinVideoUrl(inputUrl);
  const expectedVideoId = canonicalUrl ? extractCanonicalDouyinVideoId(canonicalUrl) : null;
  if (!canonicalUrl || !expectedVideoId) throw new AppError('INVALID_URL', 400);
  if (shutdownRequested) throw new AppError('DOWNLOAD_FAILED', 499);

  // Injected dependencies are isolated by default and never populate production state.
  if (options.dependencies && !options.sharedCache) {
    return extractDouyinWebInfoUncached(canonicalUrl, expectedVideoId, options);
  }
  if (options.signal?.aborted) throw new AppError('DOWNLOAD_FAILED', 499);

  const nowMs = Date.now();
  const revision = cacheRevisions.get(canonicalUrl) ?? 0;
  const cached = infoCache.get(canonicalUrl);
  if (cached && cached.revision === revision && cached.expiresAtMs > nowMs) {
    return cloneDouyinWebInfo(cached.value);
  }
  if (cached) deleteCachedInfo(canonicalUrl, cached);

  let inflight = inflightExtractions.get(canonicalUrl);
  if (!inflight || inflight.revision !== revision || inflight.controller.signal.aborted) {
    inflight = startSharedExtraction(canonicalUrl, expectedVideoId, revision, options);
  }
  return waitForSharedExtraction(inflight, options.signal);
}
