import path from 'node:path';
import fs from 'node:fs';
import { isIP } from 'node:net';
import dotenv from 'dotenv';
import { normalizeDownloadFormat, normalizeResolution } from './lib/validation';

/** 项目根目录（server/src 或 server/dist 的上级的上级）。 */
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const envFileOverride = process.env.VDM_ENV_FILE?.trim();
if (
  envFileOverride &&
  (envFileOverride.length > 4096 ||
    /[\u0000-\u001f\u007f-\u009f]/u.test(envFileOverride) ||
    !path.isAbsolute(envFileOverride))
) {
  throw new Error('VDM_ENV_FILE must be an absolute path without control characters');
}
export const ENV_FILE_PATH = envFileOverride
  ? path.normalize(envFileOverride)
  : path.join(PROJECT_ROOT, '.env');

dotenv.config({ path: ENV_FILE_PATH });

function readBoundedInt(
  variableName: string,
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = value?.trim();
  if (!raw) return fallback;
  if (!/^\d+$/u.test(raw)) {
    throw new Error(`${variableName} must be an integer between ${minimum} and ${maximum}`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${variableName} must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function readString(value: string | undefined, fallback: string): string {
  const v = value?.trim();
  return v ? v : fallback;
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    return pkg.version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

export type DownloaderMode = 'auto' | 'ytdlp' | 'simulator';

export interface Config {
  port: number;
  host: string;
  apiToken: string;
  corsOrigins: string[];
  databasePath: string;
  downloadDir: string;
  allowedDownloadRoots: string[];
  fileManagerEnabled: boolean;
  logLevel: string;
  downloaderMode: DownloaderMode;
  ytdlpPath: string;
  /** 通过 Python 模块方式运行 yt-dlp 时使用的解释器路径。 */
  ytdlpPython: string;
  /** yt-dlp 模块所在目录（配合 ytdlpPython 使用，写入 PYTHONPATH）。 */
  ytdlpPythonPath: string;
  /** Netscape 格式 Cookie 文件的绝对路径；空字符串表示未配置。 */
  ytdlpCookiesFile: string;
  /** 传给 yt-dlp --cookies-from-browser 的浏览器规格；空字符串表示未配置。 */
  ytdlpCookiesFromBrowser: string;
  /** 抖音专属 Netscape Cookie 文件；空字符串表示继承全局认证配置。 */
  douyinCookiesFile: string;
  /** 抖音专属浏览器 Cookie 规格；空字符串表示继承全局认证配置。 */
  douyinCookiesFromBrowser: string;
  /** 传给 yt-dlp --proxy 的代理地址；空字符串表示直连。 */
  ytdlpProxy: string;
  /** 抖音代理覆盖：null 继承全局代理，空字符串直连，其他值为已校验的代理 URL。 */
  douyinProxyOverride: string | null;
  ffmpegPath: string;
  maxConcurrent: number;
  maxParseConcurrent: number;
  maxSpeedBytesPerSec: number;
  requestTimeoutSec: number;
  autoRetry: number;
  defaultQuality: string;
  defaultFormat: string;
  allowedPlatforms: string[];
  version: string;
}

function resolvePath(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(PROJECT_ROOT, p);
}

function readList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function validateCorsOrigins(value: string | undefined): string[] {
  const origins = readList(value);
  if (origins.length === 0) {
    return ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173'];
  }
  for (const origin of origins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error('CORS_ORIGINS must contain only canonical HTTP(S) origins');
    }
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      parsed.origin !== origin
    ) {
      throw new Error('CORS_ORIGINS must contain only canonical HTTP(S) origins');
    }
  }
  return Array.from(new Set(origins));
}

function readBoolean(value: string | undefined, fallback: boolean): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return fallback;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  throw new Error('boolean environment values must be true/false, 1/0, or yes/no');
}

function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized === '::1' ||
    (isIP(normalized) === 4 && normalized.split('.')[0] === '127')
  );
}

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const YTDLP_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:']);
const LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error']);
const SUPPORTED_PLATFORM_IDS = new Set([
  'youtube',
  'bilibili',
  'vimeo',
  'x',
  'tiktok',
  'douyin',
  'instagram',
]);
export const MIN_REMOTE_API_TOKEN_LENGTH = 32;
const MAX_API_TOKEN_LENGTH = 1024;
const EXAMPLE_API_TOKENS = new Set([
  'api-token',
  'change-me',
  'changeme',
  'password',
  'replace-me',
  'replace-with-a-long-random-secret',
  'secret',
  'token',
  'your-api-token',
  'your-token',
  '请替换为足够长的随机令牌',
]);

export function validateApiToken(host: string, value: string | undefined): string {
  const raw = value ?? '';
  const token = raw.trim();
  if (isLoopbackHost(host)) return token;
  if (!token) throw new Error('API_TOKEN is required when HOST is not a loopback address');
  if (raw !== token || CONTROL_CHARACTER_PATTERN.test(raw)) {
    throw new Error('API_TOKEN must not contain control characters or surrounding whitespace');
  }
  if (token.length < MIN_REMOTE_API_TOKEN_LENGTH || token.length > MAX_API_TOKEN_LENGTH) {
    throw new Error(
      `API_TOKEN must be between ${MIN_REMOTE_API_TOKEN_LENGTH} and ${MAX_API_TOKEN_LENGTH} characters when HOST is not a loopback address`,
    );
  }
  if (EXAMPLE_API_TOKENS.has(token.toLowerCase())) {
    throw new Error('API_TOKEN must not use a documented example value');
  }
  return token;
}

export function validateHost(value: string | undefined): string {
  const candidate = readString(value, '127.0.0.1').replace(/^\[|\]$/g, '').toLowerCase();
  if (
    candidate.length > 253 ||
    CONTROL_CHARACTER_PATTERN.test(candidate) ||
    candidate.includes(' ') ||
    (/^[\d.]+$/u.test(candidate) && isIP(candidate) === 0)
  ) {
    throw new Error('HOST must be a valid IP address or DNS hostname');
  }
  if (isIP(candidate) > 0 || candidate === 'localhost') return candidate;
  const labels = candidate.split('.');
  if (
    labels.some(
      (label) =>
        !label ||
        label.length > 63 ||
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label),
    )
  ) {
    throw new Error('HOST must be a valid IP address or DNS hostname');
  }
  return candidate;
}

function readLogLevel(value: string | undefined): string {
  const level = readString(value, 'info').toLowerCase();
  if (!LOG_LEVELS.has(level)) throw new Error('LOG_LEVEL must be one of: debug, info, warn, error');
  return level;
}

function readAllowedPlatforms(value: string | undefined): string[] {
  const platforms = readString(
    value,
    'youtube,bilibili,vimeo,x,tiktok,douyin,instagram',
  )
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (platforms.some((platform) => !SUPPORTED_PLATFORM_IDS.has(platform))) {
    throw new Error('ALLOWED_PLATFORMS contains an unsupported platform');
  }
  return Array.from(new Set(platforms));
}

function readDefaultSelection(): { defaultQuality: string; defaultFormat: string } {
  const defaultQuality = normalizeResolution(readString(process.env.DEFAULT_QUALITY, 'best'));
  const defaultFormat = normalizeDownloadFormat(readString(process.env.DEFAULT_FORMAT, 'mp4'));
  if (!defaultQuality) throw new Error('DEFAULT_QUALITY is invalid');
  if (!defaultFormat) throw new Error('DEFAULT_FORMAT is invalid');
  const audioQuality = defaultQuality === 'audio only';
  const audioFormat = defaultFormat === 'm4a' || defaultFormat === 'mp3';
  if (audioQuality !== audioFormat) {
    throw new Error('DEFAULT_QUALITY and DEFAULT_FORMAT must both select audio or both select video');
  }
  return { defaultQuality, defaultFormat };
}

export function validateYtdlpProxy(value: string | undefined, variableName = 'YTDLP_PROXY'): string {
  const proxy = value?.trim() ?? '';
  if (!proxy) return '';
  if (proxy.length > 2048 || CONTROL_CHARACTER_PATTERN.test(proxy)) {
    throw new Error(`${variableName} must be at most 2048 characters without control characters`);
  }

  let parsed: URL;
  try {
    parsed = new URL(proxy);
  } catch {
    throw new Error(`${variableName} must be a valid proxy URL`);
  }
  if (
    !YTDLP_PROXY_PROTOCOLS.has(parsed.protocol) ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname !== '' && parsed.pathname !== '/') ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      `${variableName} must use http, https, socks4, socks4a, socks5, or socks5h without credentials, paths, queries, or fragments`,
    );
  }
  return proxy;
}

/** Parse an optional Douyin proxy override while preserving inherit/direct as distinct states. */
export function validateDouyinProxyOverride(value: string | undefined): string | null {
  const override = value?.trim() ?? '';
  if (!override) return null;
  if (override.toLowerCase() === 'direct') return '';
  return validateYtdlpProxy(override, 'DOUYIN_PROXY');
}

interface CookieAuthSource {
  cookiesFile: string;
  cookiesFromBrowser: string;
}

function readCookieAuthSource(fileVariable: string, browserVariable: string): CookieAuthSource {
  const cookiesFileValue = process.env[fileVariable]?.trim() ?? '';
  const cookiesFromBrowser = process.env[browserVariable]?.trim() ?? '';

  if (cookiesFileValue && cookiesFromBrowser) {
    throw new Error(`${fileVariable} and ${browserVariable} are mutually exclusive`);
  }
  if (cookiesFromBrowser.length > 256 || CONTROL_CHARACTER_PATTERN.test(cookiesFromBrowser)) {
    throw new Error(`${browserVariable} must be at most 256 characters without control characters`);
  }

  let cookiesFile = '';
  if (cookiesFileValue) {
    cookiesFile = resolvePath(cookiesFileValue);
    try {
      if (!fs.statSync(cookiesFile).isFile()) throw new Error('not a regular file');
      fs.accessSync(cookiesFile, fs.constants.R_OK);
    } catch {
      throw new Error(`${fileVariable} must point to a readable regular file`);
    }
  }

  return { cookiesFile, cookiesFromBrowser };
}

function readYtdlpAuthConfig(): Pick<
  Config,
  'ytdlpCookiesFile' | 'ytdlpCookiesFromBrowser' | 'douyinCookiesFile' | 'douyinCookiesFromBrowser'
> {
  const globalAuth = readCookieAuthSource('YTDLP_COOKIES_FILE', 'YTDLP_COOKIES_FROM_BROWSER');
  const douyinAuth = readCookieAuthSource('DOUYIN_COOKIES_FILE', 'DOUYIN_COOKIES_FROM_BROWSER');
  return {
    ytdlpCookiesFile: globalAuth.cookiesFile,
    ytdlpCookiesFromBrowser: globalAuth.cookiesFromBrowser,
    douyinCookiesFile: douyinAuth.cookiesFile,
    douyinCookiesFromBrowser: douyinAuth.cookiesFromBrowser,
  };
}

export function loadConfig(): Config {
  const rawMode = readString(process.env.DOWNLOADER_MODE, 'ytdlp');
  if (rawMode !== 'auto' && rawMode !== 'ytdlp' && rawMode !== 'simulator') {
    throw new Error('DOWNLOADER_MODE must be one of: auto, ytdlp, simulator');
  }
  const mode: DownloaderMode = rawMode;
  const host = validateHost(process.env.HOST);
  const apiToken = validateApiToken(host, process.env.API_TOKEN);

  const downloadDir = resolvePath(readString(process.env.DOWNLOAD_DIR, './downloads'));
  const extraDownloadRoots = readList(process.env.ALLOWED_DOWNLOAD_ROOTS).map(resolvePath);
  const allowedDownloadRoots = Array.from(new Set([downloadDir, ...extraDownloadRoots]));
  const corsOrigins = validateCorsOrigins(process.env.CORS_ORIGINS);
  const graphicalSessionAvailable =
    process.platform === 'win32' ||
    process.platform === 'darwin' ||
    Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  const ytdlpAuth = readYtdlpAuthConfig();
  const defaultSelection = readDefaultSelection();

  return {
    port: readBoundedInt('PORT', process.env.PORT, 4000, 1, 65_535),
    host,
    apiToken,
    corsOrigins,
    databasePath: resolvePath(readString(process.env.DATABASE_PATH, './data/vdm.db')),
    downloadDir,
    allowedDownloadRoots,
    fileManagerEnabled: readBoolean(process.env.ENABLE_FILE_MANAGER, graphicalSessionAvailable),
    logLevel: readLogLevel(process.env.LOG_LEVEL),
    downloaderMode: mode,
    ytdlpPath: resolvePath(
      readString(process.env.YTDLP_PATH, process.platform === 'win32' ? './bin/yt-dlp.exe' : './bin/yt-dlp'),
    ),
    ytdlpPython: readString(process.env.YTDLP_PYTHON, ''),
    ytdlpPythonPath: process.env.YTDLP_PYTHONPATH?.trim()
      ? resolvePath(process.env.YTDLP_PYTHONPATH.trim())
      : '',
    ...ytdlpAuth,
    ytdlpProxy: validateYtdlpProxy(process.env.YTDLP_PROXY),
    douyinProxyOverride: validateDouyinProxyOverride(process.env.DOUYIN_PROXY),
    ffmpegPath: readString(process.env.FFMPEG_PATH, 'ffmpeg'),
    maxConcurrent: readBoundedInt('MAX_CONCURRENT', process.env.MAX_CONCURRENT, 3, 1, 10),
    maxParseConcurrent: readBoundedInt(
      'MAX_PARSE_CONCURRENT',
      process.env.MAX_PARSE_CONCURRENT,
      3,
      1,
      10,
    ),
    maxSpeedBytesPerSec: readBoundedInt(
      'MAX_SPEED',
      process.env.MAX_SPEED,
      0,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    requestTimeoutSec: readBoundedInt('REQUEST_TIMEOUT', process.env.REQUEST_TIMEOUT, 30, 5, 600),
    autoRetry: readBoundedInt('AUTO_RETRY', process.env.AUTO_RETRY, 2, 0, 10),
    ...defaultSelection,
    allowedPlatforms: readAllowedPlatforms(process.env.ALLOWED_PLATFORMS),
    version: readVersion(),
  };
}

export const config = loadConfig();
