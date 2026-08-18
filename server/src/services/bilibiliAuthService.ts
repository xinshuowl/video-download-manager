import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { config } from '../config';
import type { YtdlpAuthConfig } from '../downloader/ytdlpAuth';
import { getSetting, setSetting } from '../lib/db';
import { AppError } from '../lib/errors';
import { assertKnownKeys, isPlainRecord } from '../lib/validation';
import { bilibiliCookieTextToNetscape } from '../lib/cookieText';
import { forgetPrivatePathSecurity, securePrivateDirectory, securePrivateFile } from '../lib/privatePath';
import type { BilibiliAuthStatus, Platform } from '../types';

const SETTING_KEY = 'bilibili.auth';
const MAX_COOKIE_FILE_BYTES = 5 * 1024 * 1024;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const NETSCAPE_HEADER_PATTERN = /^#\s*Netscape HTTP Cookie File\b/iu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface StoredAuthConfig {
  mode: 'none' | 'file' | 'text' | 'browser';
  browser?: string;
}

const secretsDir = path.join(path.dirname(config.databasePath), 'secrets');
const managedCookieFile = path.join(secretsDir, 'bilibili.cookies.txt');
let authRevision = 0;

export function getBilibiliAuthRevision(): number {
  return authRevision;
}

function markAuthChanged(): void {
  authRevision += 1;
}

function invalidCookieFile(): never {
  throw new AppError('INVALID_COOKIE_FILE', 400);
}

function invalidBrowserSpec(): never {
  throw new AppError('INVALID_BROWSER_SPEC', 400);
}

function invalidCookieText(): never {
  throw new AppError('INVALID_COOKIE_TEXT', 400);
}

function writeFailed(): never {
  throw new AppError('WRITE_FAILED', 500);
}

function normalizeBrowser(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const browser = value.trim();
  if (!browser || browser.length > 256 || CONTROL_CHARACTER_PATTERN.test(browser)) return null;
  return browser;
}

function readStoredConfig(): StoredAuthConfig {
  const raw = getSetting(SETTING_KEY);
  if (!raw) return { mode: 'none' };
  try {
    const value = JSON.parse(raw) as unknown;
    if (!isPlainRecord(value)) return { mode: 'none' };
    if (value.mode === 'file' || value.mode === 'text') return { mode: value.mode };
    if (value.mode === 'browser') {
      const browser = normalizeBrowser(value.browser);
      return browser ? { mode: 'browser', browser } : { mode: 'none' };
    }
  } catch {
    // Corrupted settings are treated as unconfigured and never exposed.
  }
  return { mode: 'none' };
}

function environmentMode(): 'file' | 'browser' | null {
  if (config.ytdlpCookiesFile) return 'file';
  if (config.ytdlpCookiesFromBrowser) return 'browser';
  return null;
}

export function assertBilibiliAuthWebManaged(): void {
  if (environmentMode()) throw new AppError('CONFIG_LOCKED', 409);
}

function managedCookieIsUsable(): boolean {
  const directory = lstatIfPresent(secretsDir);
  if (!directory || directory.isSymbolicLink() || !directory.isDirectory()) return false;
  try {
    securePrivateDirectory(secretsDir);
    const stat = fs.lstatSync(managedCookieFile);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
    securePrivateFile(managedCookieFile);
    fs.accessSync(managedCookieFile, fs.constants.R_OK);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') writeFailed();
    return false;
  }
}

export function sanitizeBilibiliNetscapeCookieFile(value: unknown): Buffer {
  if (!Buffer.isBuffer(value) || value.length === 0 || value.length > MAX_COOKIE_FILE_BYTES) {
    invalidCookieFile();
  }
  if (value.includes(0)) invalidCookieFile();

  let content: string;
  try {
    content = UTF8_DECODER.decode(value);
  } catch {
    invalidCookieFile();
  }

  const lines = content.replace(/^\uFEFF/u, '').split('\n');
  const firstLine = (lines[0] ?? '').replace(/\r$/u, '').trim();
  if (!NETSCAPE_HEADER_PATTERN.test(firstLine)) invalidCookieFile();

  let recordCount = 0;
  const bilibiliRecords: string[] = [];
  for (const rawLine of lines.slice(1)) {
    const line = rawLine.replace(/\r$/u, '');
    if (!line.trim() || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue;

    const fields = line.split('\t');
    if (fields.length !== 7) invalidCookieFile();
    const [domain, includeSubdomains, cookiePath, secure, expires, name] = fields;
    if (
      !domain ||
      !cookiePath ||
      !name ||
      !/^(?:TRUE|FALSE)$/u.test(includeSubdomains) ||
      !/^(?:TRUE|FALSE)$/u.test(secure) ||
      !/^\d+$/u.test(expires)
    ) {
      invalidCookieFile();
    }
    recordCount += 1;
    const cookieDomain = domain
      .replace(/^#HttpOnly_/u, '')
      .replace(/^\./u, '')
      .toLowerCase();
    if (cookieDomain === 'bilibili.com' || cookieDomain.endsWith('.bilibili.com')) {
      bilibiliRecords.push(line);
    }
  }
  if (recordCount === 0 || bilibiliRecords.length === 0) invalidCookieFile();
  return Buffer.from(['# Netscape HTTP Cookie File', ...bilibiliRecords, ''].join('\n'), 'utf8');
}

function lstatIfPresent(filePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    writeFailed();
  }
}

function ensureSecretsDirectory(): void {
  const existing = lstatIfPresent(secretsDir);
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) writeFailed();
    try {
      securePrivateDirectory(secretsDir);
    } catch {
      writeFailed();
    }
    return;
  }
  try {
    fs.mkdirSync(secretsDir, { mode: 0o700 });
    securePrivateDirectory(secretsDir);
  } catch {
    writeFailed();
  }
}

function assertSafeManagedTarget(): void {
  const existing = lstatIfPresent(managedCookieFile);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) writeFailed();
  if (existing) {
    try {
      securePrivateFile(managedCookieFile);
    } catch {
      writeFailed();
    }
  }
}

function removeManagedCookie(): void {
  const directory = lstatIfPresent(secretsDir);
  if (!directory) return;
  if (directory.isSymbolicLink() || !directory.isDirectory()) writeFailed();

  const target = lstatIfPresent(managedCookieFile);
  if (!target) return;
  if (target.isDirectory() && !target.isSymbolicLink()) writeFailed();
  try {
    fs.unlinkSync(managedCookieFile);
    forgetPrivatePathSecurity(managedCookieFile);
  } catch {
    writeFailed();
  }
}

function writeManagedCookie(value: Buffer): void {
  ensureSecretsDirectory();
  assertSafeManagedTarget();
  const temporaryFile = path.join(secretsDir, `.bilibili.cookies.${randomBytes(12).toString('hex')}.tmp`);
  let descriptor: number | null = null;
  let installed = false;
  try {
    descriptor = fs.openSync(temporaryFile, 'wx', 0o600);
    fs.writeFileSync(descriptor, value);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    assertSafeManagedTarget();
    forgetPrivatePathSecurity(managedCookieFile);
    fs.renameSync(temporaryFile, managedCookieFile);
    installed = true;
    securePrivateFile(managedCookieFile);
  } catch (err) {
    if (descriptor !== null) {
      try {
        fs.closeSync(descriptor);
      } catch {
        // Cleanup below remains best effort.
      }
    }
    try {
      fs.unlinkSync(installed ? managedCookieFile : temporaryFile);
      if (installed) forgetPrivatePathSecurity(managedCookieFile);
    } catch {
      // Do not expose filesystem details through the error response.
    }
    if (err instanceof AppError) throw err;
    writeFailed();
  }
}

export function getBilibiliAuthStatus(): BilibiliAuthStatus {
  const envMode = environmentMode();
  if (envMode) {
    return { mode: envMode, configured: true, managedBy: 'environment', browser: null };
  }

  const stored = readStoredConfig();
  if (stored.mode === 'browser') {
    return { mode: 'browser', configured: true, managedBy: 'web', browser: stored.browser ?? null };
  }
  if (stored.mode === 'file' || stored.mode === 'text') {
    return { mode: stored.mode, configured: managedCookieIsUsable(), managedBy: 'web', browser: null };
  }
  return { mode: 'none', configured: false, managedBy: 'web', browser: null };
}

/** Resolve only the web-managed Bilibili source; global environment auth is handled by the platform resolver. */
export function getBilibiliWebYtdlpAuthConfig(): YtdlpAuthConfig {
  const stored = readStoredConfig();
  if (stored.mode === 'browser' && stored.browser) {
    return { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: stored.browser };
  }
  if ((stored.mode === 'file' || stored.mode === 'text') && managedCookieIsUsable()) {
    return { ytdlpCookiesFile: managedCookieFile, ytdlpCookiesFromBrowser: '' };
  }
  return { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' };
}

/** Backward-compatible resolver retained for callers outside the application runtime. */
export function getBilibiliYtdlpAuthConfig(platform: Platform): YtdlpAuthConfig {
  if (config.ytdlpCookiesFile || config.ytdlpCookiesFromBrowser) {
    return {
      ytdlpCookiesFile: config.ytdlpCookiesFile,
      ytdlpCookiesFromBrowser: config.ytdlpCookiesFromBrowser,
    };
  }
  if (platform !== 'bilibili') {
    return { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' };
  }
  return getBilibiliWebYtdlpAuthConfig();
}

export function setBilibiliBrowserAuth(input: unknown): BilibiliAuthStatus {
  assertBilibiliAuthWebManaged();
  if (!isPlainRecord(input)) invalidBrowserSpec();
  assertKnownKeys(input, ['browser']);
  const browser = normalizeBrowser(input.browser);
  if (!browser) invalidBrowserSpec();

  removeManagedCookie();
  setSetting(SETTING_KEY, JSON.stringify({ mode: 'browser', browser } satisfies StoredAuthConfig));
  markAuthChanged();
  return getBilibiliAuthStatus();
}

export function setBilibiliCookieFile(input: unknown): BilibiliAuthStatus {
  assertBilibiliAuthWebManaged();
  const value = sanitizeBilibiliNetscapeCookieFile(input);
  return setManagedCookieAuth(value, 'file');
}

function setManagedCookieAuth(value: Buffer, mode: 'file' | 'text'): BilibiliAuthStatus {
  writeManagedCookie(value);
  try {
    setSetting(SETTING_KEY, JSON.stringify({ mode } satisfies StoredAuthConfig));
  } catch {
    removeManagedCookie();
    writeFailed();
  }
  markAuthChanged();
  return { mode, configured: true, managedBy: 'web', browser: null };
}

export function setBilibiliCookieText(input: unknown): BilibiliAuthStatus {
  assertBilibiliAuthWebManaged();
  if (
    !isPlainRecord(input) ||
    !Object.hasOwn(input, 'cookie') ||
    Object.keys(input).length !== 1
  ) {
    invalidCookieText();
  }
  return setManagedCookieAuth(bilibiliCookieTextToNetscape(input.cookie), 'text');
}

export function clearBilibiliAuth(): BilibiliAuthStatus {
  assertBilibiliAuthWebManaged();
  removeManagedCookie();
  setSetting(SETTING_KEY, JSON.stringify({ mode: 'none' } satisfies StoredAuthConfig));
  markAuthChanged();
  return getBilibiliAuthStatus();
}
