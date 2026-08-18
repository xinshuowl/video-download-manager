import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { config } from '../config';
import type { YtdlpAuthConfig } from '../downloader/ytdlpAuth';
import { getSetting, setSetting } from '../lib/db';
import { AppError } from '../lib/errors';
import { forgetPrivatePathSecurity, securePrivateDirectory, securePrivateFile } from '../lib/privatePath';
import { isPlainRecord } from '../lib/validation';
import type { DouyinAuthStatus } from '../types';

const SETTING_KEY = 'douyin.auth';
const MAX_COOKIE_FILE_BYTES = 5 * 1024 * 1024;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const NETSCAPE_HEADER_PATTERN = /^#\s*Netscape HTTP Cookie File\b/iu;
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
// yt-dlp's Douyin extractor forwards `sid_tt` to the API and media hosts.
// Keep the account session cookies accepted by older web flows as well.
// Guest/device cookies such as s_v_web_id do not prove account login.
const DOUYIN_AUTH_COOKIE_NAMES = new Set([
  'sessionid',
  'sessionid_ss',
  'sid_tt',
  'sid_guard',
  'uid_tt',
  'uid_tt_ss',
]);

interface StoredAuthConfig {
  mode: 'none' | 'file' | 'login';
}

const secretsDir = path.join(path.dirname(config.databasePath), 'secrets');
const managedCookieFile = path.join(secretsDir, 'douyin.cookies.txt');
let authRevision = 0;

export function getDouyinAuthRevision(): number {
  return authRevision;
}

function markAuthChanged(): void {
  authRevision += 1;
}

function invalidCookieFile(): never {
  throw new AppError('INVALID_DOUYIN_COOKIE_FILE', 400);
}

function writeFailed(): never {
  throw new AppError('WRITE_FAILED', 500);
}

function isDouyinDomain(domain: string): boolean {
  const normalized = domain.replace(/^\./u, '').toLowerCase();
  if (
    normalized.length === 0 ||
    normalized.length > 253 ||
    normalized.split('.').some((label) => !DOMAIN_LABEL_PATTERN.test(label))
  ) {
    return false;
  }
  return (
    normalized === 'douyin.com' ||
    normalized.endsWith('.douyin.com') ||
    normalized === 'iesdouyin.com' ||
    normalized.endsWith('.iesdouyin.com')
  );
}

function readStoredConfig(): StoredAuthConfig {
  const raw = getSetting(SETTING_KEY);
  if (!raw) return { mode: 'none' };
  try {
    const value = JSON.parse(raw) as unknown;
    if (isPlainRecord(value) && (value.mode === 'file' || value.mode === 'login')) {
      return { mode: value.mode };
    }
  } catch {
    // Corrupted settings are treated as unconfigured and never exposed.
  }
  return { mode: 'none' };
}

function environmentMode(): 'file' | 'browser' | null {
  if (config.douyinCookiesFile) return 'file';
  if (config.douyinCookiesFromBrowser) return 'browser';
  if (config.ytdlpCookiesFile) return 'file';
  if (config.ytdlpCookiesFromBrowser) return 'browser';
  return null;
}

/** Environment-managed auth always wins over the web-managed QR session. */
export function assertDouyinAuthWebManaged(): void {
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

  const records: string[] = [];
  let hasAuthCookie = false;
  for (const rawLine of lines.slice(1)) {
    const line = rawLine.replace(/\r$/u, '');
    if (!line.trim() || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue;
    const fields = line.split('\t');
    if (fields.length !== 7) continue;
    const [rawDomain, includeSubdomains, cookiePath, secure, expires, name, cookieValue] = fields;
    if (
      !rawDomain ||
      !cookiePath.startsWith('/') ||
      !COOKIE_NAME_PATTERN.test(name) ||
      cookieValue === undefined ||
      !/^(?:TRUE|FALSE)$/u.test(includeSubdomains) ||
      !/^(?:TRUE|FALSE)$/u.test(secure) ||
      !/^\d+$/u.test(expires) ||
      fields.some((field) => CONTROL_CHARACTER_PATTERN.test(field))
    ) {
      continue;
    }
    const domain = rawDomain.replace(/^#HttpOnly_/u, '');
    if (
      !isDouyinDomain(domain) ||
      (includeSubdomains === 'TRUE') !== domain.startsWith('.')
    ) {
      continue;
    }
    records.push(fields.join('\t'));
    if (DOUYIN_AUTH_COOKIE_NAMES.has(name) && cookieValue.length > 0) hasAuthCookie = true;
  }

  if (records.length === 0 || !hasAuthCookie) invalidCookieFile();
  return Buffer.from(`# Netscape HTTP Cookie File\n${records.join('\n')}\n`, 'utf8');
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
  const temporaryFile = path.join(secretsDir, `.douyin.cookies.${randomBytes(12).toString('hex')}.tmp`);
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

export function getDouyinAuthStatus(): DouyinAuthStatus {
  const envMode = environmentMode();
  if (envMode) return { mode: envMode, configured: true, managedBy: 'environment', browser: null };
  const stored = readStoredConfig();
  if (stored.mode === 'file' || stored.mode === 'login') {
    return { mode: stored.mode === 'login' ? 'login' : 'file', configured: managedCookieIsUsable(), managedBy: 'web', browser: null };
  }
  return { mode: 'none', configured: false, managedBy: 'web', browser: null };
}

/** Resolve only the web-managed Douyin source; environment auth is handled first by the platform resolver. */
export function getDouyinWebYtdlpAuthConfig(): YtdlpAuthConfig {
  const stored = readStoredConfig();
  if ((stored.mode === 'file' || stored.mode === 'login') && managedCookieIsUsable()) {
    return { ytdlpCookiesFile: managedCookieFile, ytdlpCookiesFromBrowser: '' };
  }
  return { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' };
}

/** Commit cookies captured by the app-owned QR window without overwriting newer changes. */
function setManagedCookieFile(
  value: Buffer,
  mode: 'file' | 'login',
  expectedRevision?: number,
): DouyinAuthStatus {
  assertDouyinAuthWebManaged();
  const valid = validateNetscapeCookieFile(value);
  if (expectedRevision !== undefined && expectedRevision !== authRevision) {
    throw new AppError('INVALID_STATE', 409);
  }
  writeManagedCookie(valid);
  try {
    setSetting(SETTING_KEY, JSON.stringify({ mode } satisfies StoredAuthConfig));
  } catch {
    removeManagedCookie();
    writeFailed();
  }
  markAuthChanged();
  return { mode, configured: true, managedBy: 'web', browser: null };
}

export function setDouyinLoginCookieFile(value: Buffer, expectedRevision: number): DouyinAuthStatus {
  return setManagedCookieFile(value, 'login', expectedRevision);
}

export function setDouyinCookieFile(value: Buffer): DouyinAuthStatus {
  return setManagedCookieFile(value, 'file');
}

export function clearDouyinAuth(): DouyinAuthStatus {
  assertDouyinAuthWebManaged();
  removeManagedCookie();
  setSetting(SETTING_KEY, JSON.stringify({ mode: 'none' } satisfies StoredAuthConfig));
  markAuthChanged();
  return getDouyinAuthStatus();
}
