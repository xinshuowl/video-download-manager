import fs from 'node:fs';
import path from 'node:path';
import { config, type Config } from '../config';
import { AppError, httpStatusForErrorCode, mapErrorToCode, type ErrorCode } from '../lib/errors';
import {
  forgetPrivatePathSecurity,
  securePrivateDirectory,
  securePrivateFile,
} from '../lib/privatePath';
import {
  readTail,
  resolveYtdlp,
  spawnToFiles,
  type FileSpawnHandle,
  type YtdlpLocation,
} from './ytdlp';

export type YtdlpAuthConfig = Pick<Config, 'ytdlpCookiesFile' | 'ytdlpCookiesFromBrowser'>;

export interface YtdlpAuthSession {
  args: string[];
  cleanup: () => void;
}

export interface ExportedYtdlpBrowserCookies {
  cookieFile: string;
  cleanup: () => void;
}

interface BrowserCookieExportDependencies {
  resolveYtdlp(): YtdlpLocation | null;
  spawnToFiles: typeof spawnToFiles;
  readTail: typeof readTail;
  secureDirectory: typeof securePrivateDirectory;
  secureFile: typeof securePrivateFile;
}

export interface ExportYtdlpBrowserCookiesOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  dependencies?: Partial<BrowserCookieExportDependencies>;
}

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const EXPORTED_COOKIE_FILE = 'yt-dlp.browser-cookies.txt';
const EXPORT_STDOUT_FILE = 'yt-dlp.browser-cookie-export.stdout';
const EXPORT_STDERR_FILE = 'yt-dlp.browser-cookie-export.stderr';
const MAX_EXPORTED_COOKIE_BYTES = 5 * 1024 * 1024;
const DEFAULT_BROWSER_COOKIE_EXPORT_TIMEOUT_MS = 30_000;
const BROWSER_COOKIE_ERROR_CODES = new Set<ErrorCode>([
  'BROWSER_COOKIE_LOCKED',
  'BROWSER_COOKIE_DECRYPT_FAILED',
  'BROWSER_PROFILE_NOT_FOUND',
  'BROWSER_NOT_SUPPORTED',
]);

const browserCookieExportDependencies: BrowserCookieExportDependencies = {
  resolveYtdlp,
  spawnToFiles,
  readTail,
  secureDirectory: securePrivateDirectory,
  secureFile: securePrivateFile,
};

/** Build authentication arguments without reading or exposing Cookie contents. */
export function buildYtdlpAuthArgs(auth: YtdlpAuthConfig = config): string[] {
  const cookiesFile = auth.ytdlpCookiesFile.trim();
  const cookiesFromBrowser = auth.ytdlpCookiesFromBrowser.trim();

  if (cookiesFile && cookiesFromBrowser) {
    throw new Error('yt-dlp Cookie sources are mutually exclusive');
  }
  if (cookiesFromBrowser.length > 256 || CONTROL_CHARACTER_PATTERN.test(cookiesFromBrowser)) {
    throw new Error('yt-dlp browser Cookie source is invalid');
  }
  if (cookiesFile) return ['--cookies', cookiesFile];
  if (cookiesFromBrowser) return ['--cookies-from-browser', cookiesFromBrowser];
  return [];
}

/**
 * Use yt-dlp's supported browser importer and Cookie jar writer without
 * contacting a media URL. The informational action creates a YoutubeDL
 * session, and closing that session writes the merged Netscape jar.
 */
export function buildYtdlpBrowserCookieExportArgs(
  ytdlp: YtdlpLocation,
  browserSource: string,
  cookieFile: string,
): string[] {
  const authArgs = buildYtdlpAuthArgs({
    ytdlpCookiesFile: '',
    ytdlpCookiesFromBrowser: browserSource,
  });
  if (authArgs[0] !== '--cookies-from-browser' || !authArgs[1]) {
    throw new Error('Unable to prepare browser Cookie export');
  }
  return [
    ...ytdlp.argsPrefix,
    '--ignore-config',
    '--quiet',
    ...authArgs,
    '--cookies',
    cookieFile,
    '--list-impersonate-targets',
  ];
}

function removePrivateFile(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true });
    forgetPrivatePathSecurity(filePath);
  } catch {
    // The private parent directory is also removed by the extraction owner.
  }
}

function exportedCookieFileIsUsable(filePath: string): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    return !stat.isSymbolicLink() && stat.isFile() && stat.size > 0 && stat.size <= MAX_EXPORTED_COOKIE_BYTES;
  } catch {
    return false;
  }
}

function sanitizedBrowserCookieExportError(diagnostics: string): AppError {
  const mapped = mapErrorToCode(new Error(diagnostics));
  if (BROWSER_COOKIE_ERROR_CODES.has(mapped.code)) {
    return new AppError(mapped.code, httpStatusForErrorCode(mapped.code));
  }
  return new AppError('DOUYIN_COOKIE_REQUIRED', 401);
}

/** Export browser Cookies to an invocation-private Netscape jar. */
export async function exportYtdlpBrowserCookies(
  tempDir: string,
  auth: YtdlpAuthConfig,
  options: ExportYtdlpBrowserCookiesOptions = {},
): Promise<ExportedYtdlpBrowserCookies> {
  const dependencies: BrowserCookieExportDependencies = {
    ...browserCookieExportDependencies,
    ...options.dependencies,
  };
  const authArgs = buildYtdlpAuthArgs(auth);
  if (authArgs[0] !== '--cookies-from-browser' || !authArgs[1]) {
    throw new AppError('DOUYIN_COOKIE_REQUIRED', 401);
  }

  const cookieFile = path.join(tempDir, EXPORTED_COOKIE_FILE);
  const stdoutFile = path.join(tempDir, EXPORT_STDOUT_FILE);
  const stderrFile = path.join(tempDir, EXPORT_STDERR_FILE);
  let handle: FileSpawnHandle | null = null;
  let timer: NodeJS.Timeout | null = null;
  let abortListener: (() => void) | null = null;
  let stoppedBy: 'abort' | 'timeout' | null = null;

  const cleanupArtifacts = (includeCookie: boolean) => {
    removePrivateFile(stdoutFile);
    removePrivateFile(stderrFile);
    if (includeCookie) removePrivateFile(cookieFile);
  };

  try {
    const tempStat = fs.lstatSync(tempDir);
    if (tempStat.isSymbolicLink() || !tempStat.isDirectory()) throw new Error('invalid temporary directory');
    dependencies.secureDirectory(tempDir);
    if (options.signal?.aborted) throw new AppError('DOWNLOAD_FAILED', 499);

    const ytdlp = dependencies.resolveYtdlp();
    if (!ytdlp) throw new AppError('EXTRACTOR_NOT_FOUND', 500);
    const args = buildYtdlpBrowserCookieExportArgs(ytdlp, authArgs[1], cookieFile);
    handle = dependencies.spawnToFiles(ytdlp.command, {
      args,
      stdoutFile,
      stderrFile,
      env: ytdlp.env,
    });

    const timeoutMs = options.timeoutMs === undefined || !Number.isFinite(options.timeoutMs)
      ? DEFAULT_BROWSER_COOKIE_EXPORT_TIMEOUT_MS
      : Math.max(1_000, Math.min(120_000, Math.trunc(options.timeoutMs)));
    const stop = (reason: 'abort' | 'timeout') => {
      if (stoppedBy) return;
      stoppedBy = reason;
      void handle?.terminate();
    };
    timer = setTimeout(() => stop('timeout'), timeoutMs);
    abortListener = () => stop('abort');
    options.signal?.addEventListener('abort', abortListener, { once: true });

    const processResult = await handle.done;
    if (stoppedBy === 'abort') throw new AppError('DOWNLOAD_FAILED', 499);
    if (stoppedBy === 'timeout') throw new AppError('DOWNLOAD_TIMEOUT', 504);
    if (processResult.error || processResult.code !== 0 || processResult.signal) {
      throw sanitizedBrowserCookieExportError(dependencies.readTail(stderrFile));
    }
    if (!exportedCookieFileIsUsable(cookieFile)) {
      throw sanitizedBrowserCookieExportError(dependencies.readTail(stderrFile));
    }
    dependencies.secureFile(cookieFile);
    cleanupArtifacts(false);

    let cleaned = false;
    return {
      cookieFile,
      cleanup: () => {
        if (cleaned) return;
        cleaned = true;
        removePrivateFile(cookieFile);
      },
    };
  } catch (error) {
    cleanupArtifacts(true);
    if (error instanceof AppError) throw error;
    throw new AppError('DOUYIN_COOKIE_REQUIRED', 401);
  } finally {
    if (timer) clearTimeout(timer);
    if (abortListener) options.signal?.removeEventListener('abort', abortListener);
  }
}

function removeSessionCookie(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // The caller also owns and removes the surrounding invocation directory.
  }
}

/**
 * Isolate a Cookie file for one yt-dlp invocation so concurrent processes cannot
 * rewrite the configured source or each other's Cookie state.
 */
export function createYtdlpAuthSession(
  tempDir: string,
  auth: YtdlpAuthConfig = config,
): YtdlpAuthSession {
  const baseArgs = buildYtdlpAuthArgs(auth);
  if (baseArgs[0] !== '--cookies') {
    return { args: baseArgs, cleanup: () => undefined };
  }

  const sourceCookie = baseArgs[1];
  if (!sourceCookie) throw new Error('Unable to prepare yt-dlp Cookie authentication');
  const sessionCookie = path.join(tempDir, 'yt-dlp.cookies.txt');
  try {
    if (!fs.statSync(tempDir).isDirectory()) throw new Error('not a directory');
    if (!fs.statSync(sourceCookie).isFile()) throw new Error('not a regular file');
    fs.accessSync(sourceCookie, fs.constants.R_OK);
    fs.copyFileSync(sourceCookie, sessionCookie, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(sessionCookie, 0o600);
  } catch {
    removeSessionCookie(sessionCookie);
    throw new Error('Unable to prepare yt-dlp Cookie authentication');
  }

  let cleaned = false;
  return {
    args: ['--cookies', sessionCookie],
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      removeSessionCookie(sessionCookie);
    },
  };
}
