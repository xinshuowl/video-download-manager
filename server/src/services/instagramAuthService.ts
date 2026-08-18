import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { config } from '../config';
import type { YtdlpAuthConfig } from '../downloader/ytdlpAuth';
import { instagramCookieTextToNetscape } from '../lib/cookieText';
import { getSetting, setSetting } from '../lib/db';
import { AppError } from '../lib/errors';
import { forgetPrivatePathSecurity, securePrivateDirectory, securePrivateFile } from '../lib/privatePath';
import { assertKnownKeys, isPlainRecord } from '../lib/validation';
import type { InstagramAuthStatus } from '../types';

const SETTING_KEY = 'instagram.auth';
const MAX_COOKIE_FILE_BYTES = 5 * 1024 * 1024;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const NETSCAPE_HEADER_PATTERN = /^#\s*Netscape HTTP Cookie File\b/iu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface StoredAuthConfig {
  mode: 'none' | 'file' | 'text' | 'browser' | 'login';
  browser?: string;
}

const secretsDir = path.join(path.dirname(config.databasePath), 'secrets');
const managedCookieFile = path.join(secretsDir, 'instagram.cookies.txt');
let authRevision = 0;

export function getInstagramAuthRevision(): number {
  return authRevision;
}

function markAuthChanged(): void {
  authRevision += 1;
}

function invalidCookieFile(): never {
  throw new AppError('INVALID_INSTAGRAM_COOKIE_FILE', 400);
}

function invalidBrowserSpec(): never {
  throw new AppError('INVALID_BROWSER_SPEC', 400);
}

function invalidCookieText(): never {
  throw new AppError('INVALID_INSTAGRAM_COOKIE_TEXT', 400);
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
    if (value.mode === 'file' || value.mode === 'text' || value.mode === 'login') {
      return { mode: value.mode };
    }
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

export function assertInstagramAuthWebManaged(): void {
  if (environmentMode()) throw new AppError('CONFIG_LOCKED', 409);
}

function lstatIfPresent(filePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    writeFailed();
  }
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

function validateNetscapeCookieFile(value: unknown): Buffer {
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

  const instagramRecords: string[] = [];
  let hasSessionId = false;
  for (const rawLine of lines.slice(1)) {
    const line = rawLine.replace(/\r$/u, '');
    if (!line.trim() || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue;

    const fields = line.split('\t');
    if (fields.length !== 7) invalidCookieFile();
    const [domain, includeSubdomains, cookiePath, secure, expires, name, cookieValue] = fields;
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

    const cookieDomain = domain
      .replace(/^#HttpOnly_/u, '')
      .replace(/^\./u, '')
      .toLowerCase();
    if (cookieDomain !== 'instagram.com' && !cookieDomain.endsWith('.instagram.com')) continue;

    instagramRecords.push(fields.join('\t'));
    if (name === 'sessionid' && Boolean(cookieValue)) hasSessionId = true;
  }

  if (instagramRecords.length === 0 || !hasSessionId) invalidCookieFile();
  return Buffer.from(`# Netscape HTTP Cookie File\n${instagramRecords.join('\n')}\n`, 'utf8');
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
  const temporaryFile = path.join(secretsDir, `.instagram.cookies.${randomBytes(12).toString('hex')}.tmp`);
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

export function getInstagramAuthStatus(): InstagramAuthStatus {
  const envMode = environmentMode();
  if (envMode) {
    return { mode: envMode, configured: true, managedBy: 'environment', browser: null };
  }

  const stored = readStoredConfig();
  if (stored.mode === 'browser') {
    return { mode: 'browser', configured: true, managedBy: 'web', browser: stored.browser ?? null };
  }
  if (stored.mode === 'file' || stored.mode === 'text' || stored.mode === 'login') {
    return { mode: stored.mode, configured: managedCookieIsUsable(), managedBy: 'web', browser: null };
  }
  return { mode: 'none', configured: false, managedBy: 'web', browser: null };
}

/** Resolve only the web-managed Instagram source; global environment auth is handled by the platform resolver. */
export function getInstagramWebYtdlpAuthConfig(): YtdlpAuthConfig {
  const stored = readStoredConfig();
  if (stored.mode === 'browser' && stored.browser) {
    return { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: stored.browser };
  }
  if (
    (stored.mode === 'file' || stored.mode === 'text' || stored.mode === 'login') &&
    managedCookieIsUsable()
  ) {
    return { ytdlpCookiesFile: managedCookieFile, ytdlpCookiesFromBrowser: '' };
  }
  return { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' };
}

export function setInstagramBrowserAuth(input: unknown): InstagramAuthStatus {
  assertInstagramAuthWebManaged();
  if (!isPlainRecord(input)) invalidBrowserSpec();
  assertKnownKeys(input, ['browser']);
  const browser = normalizeBrowser(input.browser);
  if (!browser) invalidBrowserSpec();

  removeManagedCookie();
  setSetting(SETTING_KEY, JSON.stringify({ mode: 'browser', browser } satisfies StoredAuthConfig));
  markAuthChanged();
  return getInstagramAuthStatus();
}

export function setInstagramCookieFile(input: unknown): InstagramAuthStatus {
  assertInstagramAuthWebManaged();
  return setManagedCookieAuth(validateNetscapeCookieFile(input), 'file');
}

function setManagedCookieAuth(value: Buffer, mode: 'file' | 'text' | 'login'): InstagramAuthStatus {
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

/** Commit cookies captured by an app-owned login window without overwriting newer user changes. */
export function setInstagramLoginCookieFile(
  input: Buffer,
  expectedRevision: number,
): InstagramAuthStatus {
  assertInstagramAuthWebManaged();
  const value = validateNetscapeCookieFile(input);
  if (expectedRevision !== authRevision) throw new AppError('INVALID_STATE', 409);
  return setManagedCookieAuth(value, 'login');
}

export function setInstagramCookieText(input: unknown): InstagramAuthStatus {
  assertInstagramAuthWebManaged();
  if (
    !isPlainRecord(input) ||
    !Object.hasOwn(input, 'cookie') ||
    Object.keys(input).length !== 1
  ) {
    invalidCookieText();
  }
  return setManagedCookieAuth(instagramCookieTextToNetscape(input.cookie), 'text');
}

export function clearInstagramAuth(): InstagramAuthStatus {
  assertInstagramAuthWebManaged();
  removeManagedCookie();
  setSetting(SETTING_KEY, JSON.stringify({ mode: 'none' } satisfies StoredAuthConfig));
  markAuthChanged();
  return getInstagramAuthStatus();
}
