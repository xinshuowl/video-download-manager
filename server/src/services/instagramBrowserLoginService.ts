import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type Page, type Response } from 'playwright-core';
import { config, validateYtdlpProxy } from '../config';
import { AppError, isAppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { forgetPrivatePathSecurity, securePrivateDirectory } from '../lib/privatePath';
import { isPlainRecord } from '../lib/validation';
import type {
  InstagramAuthStatus,
  InstagramBrowserLoginFailureReason,
  InstagramBrowserLoginStartResponse,
  InstagramBrowserLoginStatusResponse,
} from '../types';
import {
  assertInstagramAuthWebManaged,
  getInstagramAuthRevision,
  setInstagramLoginCookieFile,
} from './instagramAuthService';

const INSTAGRAM_LOGIN_URL = 'https://www.instagram.com/accounts/login/';
const PROFILE_PREFIX = 'vdm-instagram-login-';
const PROFILE_USER_DATA_DIRECTORY = 'user-data';
const SESSION_TTL_MS = 15 * 60 * 1000;
const TERMINAL_TTL_MS = 60 * 1000;
const MONITOR_INTERVAL_MS = 1000;
const BROWSER_LAUNCH_TIMEOUT_MS = 20 * 1000;
const BROWSER_NAVIGATION_TIMEOUT_MS = 15 * 1000;
const BROWSER_CLOSE_TIMEOUT_MS = 5000;
const STALE_PROFILE_AGE_MS = 60 * 60 * 1000;
const STALE_PROFILE_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 1;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;

/**
 * Convert the already validated yt-dlp proxy into Chromium's supported syntax.
 * Chromium SOCKS5 resolves hostnames through the proxy, matching socks5h.
 */
export function ytdlpProxyToChromiumProxyServer(proxyValue: string): string | null {
  const proxy = validateYtdlpProxy(proxyValue);
  if (!proxy) return null;
  const parsed = new URL(proxy);
  switch (parsed.protocol) {
    case 'http:':
    case 'https:':
    case 'socks4:':
    case 'socks5:':
      return `${parsed.protocol}//${parsed.host}`;
    case 'socks5h:':
      return `socks5://${parsed.host}`;
    case 'socks4a:':
      throw new AppError('BROWSER_PROXY_NOT_SUPPORTED', 409);
    default:
      throw new AppError('BROWSER_PROXY_NOT_SUPPORTED', 409);
  }
}

export interface InstagramPersistentLaunchSettings {
  headless: false;
  viewport: null;
  chromiumSandbox: true;
  args: string[];
  proxy?: { server: string };
}

export function buildPersistentContextLaunchSettings(
  proxyValue: string,
): InstagramPersistentLaunchSettings {
  const proxyServer = ytdlpProxyToChromiumProxyServer(proxyValue);
  const proxyNeedsChromiumArgument = proxyServer?.startsWith('socks4://') ?? false;
  return {
    headless: false,
    viewport: null,
    chromiumSandbox: true,
    args: [
      '--start-maximized',
      ...(proxyNeedsChromiumArgument ? [`--proxy-server=${proxyServer}`] : []),
    ],
    ...(proxyServer && !proxyNeedsChromiumArgument ? { proxy: { server: proxyServer } } : {}),
  };
}

export interface InstagramBrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
}

export interface InstagramLoginBrowser {
  cookies(): Promise<InstagramBrowserCookie[]>;
  failureReason(): InstagramBrowserLoginFailureReason | null;
  authenticationReady(): boolean;
  close(): Promise<void>;
  onClose(callback: () => void): void;
}

export interface InstagramBrowserLoginDependencies {
  assertWebManaged(): void;
  getAuthRevision(): number;
  saveCookies(cookies: Buffer, expectedRevision: number): InstagramAuthStatus;
  findBrowserExecutable(): string | null;
  createProfileDirectory(): string;
  removeProfileDirectory(profileDirectory: string): Promise<void>;
  launchBrowser(
    executablePath: string,
    profileDirectory: string,
    signal: AbortSignal,
    registerLaunchCleanup: (cleanup: () => Promise<void>) => void,
  ): Promise<InstagramLoginBrowser>;
  now(): number;
}

interface ManagerOptions {
  sessionTtlMs?: number;
  terminalTtlMs?: number;
  monitorIntervalMs?: number;
  maxActiveSessions?: number;
}

interface LoginSession {
  id: string;
  state: InstagramBrowserLoginStatusResponse['status'];
  expiresAtMs: number;
  retainUntilMs: number;
  authRevision: number;
  profileDirectory: string;
  browser?: InstagramLoginBrowser;
  launchPromise?: Promise<InstagramLoginBrowser>;
  launchAbortController?: AbortController;
  launchResourceCleanup?: () => Promise<void>;
  inspectPromise?: Promise<void>;
  cleanupPromise?: Promise<void>;
  cleanupRetryTimer?: NodeJS.Timeout;
  monitorTimer?: NodeJS.Timeout;
  auth?: InstagramAuthStatus;
  failureReason?: InstagramBrowserLoginFailureReason;
  consecutiveInspectFailures: number;
  consecutiveCleanupFailures: number;
}

function badRequest(): never {
  throw new AppError('BAD_REQUEST', 400);
}

function readSessionId(input: unknown): string {
  if (
    !isPlainRecord(input) ||
    !Object.hasOwn(input, 'sessionId') ||
    Object.keys(input).length !== 1 ||
    typeof input.sessionId !== 'string' ||
    !SESSION_ID_PATTERN.test(input.sessionId)
  ) {
    badRequest();
  }
  return input.sessionId;
}

function isInstagramDomain(domain: string): boolean {
  const normalized = domain.replace(/^\./u, '').toLowerCase();
  return normalized === 'instagram.com' || normalized.endsWith('.instagram.com');
}

function isIncompleteInstagramLoginPath(pathname: string): boolean {
  const normalized = pathname.toLowerCase();
  return (
    normalized.startsWith('/accounts/login') ||
    normalized.startsWith('/accounts/signup') ||
    normalized.startsWith('/accounts/password') ||
    normalized.startsWith('/accounts/confirm_email') ||
    normalized.startsWith('/challenge') ||
    normalized.startsWith('/checkpoint')
  );
}

export function classifyInstagramDocumentResponse(
  responseUrl: string,
  status: number,
): 'rate_limited' | 'login_incomplete' | 'authenticated' | 'unavailable' | null {
  let target: URL;
  try {
    target = new URL(responseUrl);
  } catch {
    return null;
  }
  if (target.protocol !== 'https:' || !isInstagramDomain(target.hostname)) return null;
  if (status === 429) return 'rate_limited';
  if (status < 200 || status >= 400) return 'unavailable';
  return isIncompleteInstagramLoginPath(target.pathname) ? 'login_incomplete' : 'authenticated';
}

/** Convert only Instagram cookies obtained from the managed login context; no value leaves the backend. */
export function instagramBrowserCookiesToNetscape(cookies: InstagramBrowserCookie[]): Buffer {
  if (!Array.isArray(cookies) || cookies.length > 512) {
    throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);
  }

  const records: string[] = [];
  let hasSessionId = false;
  for (const cookie of cookies) {
    if (
      !cookie ||
      typeof cookie.name !== 'string' ||
      typeof cookie.value !== 'string' ||
      typeof cookie.domain !== 'string' ||
      typeof cookie.path !== 'string' ||
      typeof cookie.expires !== 'number' ||
      typeof cookie.httpOnly !== 'boolean' ||
      typeof cookie.secure !== 'boolean' ||
      !isInstagramDomain(cookie.domain)
    ) {
      continue;
    }
    if (
      !COOKIE_NAME_PATTERN.test(cookie.name) ||
      !cookie.path.startsWith('/') ||
      CONTROL_CHARACTER_PATTERN.test(cookie.value) ||
      CONTROL_CHARACTER_PATTERN.test(cookie.domain) ||
      CONTROL_CHARACTER_PATTERN.test(cookie.path) ||
      cookie.domain.includes('\t') ||
      cookie.path.includes('\t') ||
      cookie.value.includes('\t')
    ) {
      throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);
    }

    const normalizedDomain = cookie.domain.toLowerCase();
    const includeSubdomains = normalizedDomain.startsWith('.') ? 'TRUE' : 'FALSE';
    const domain = `${cookie.httpOnly ? '#HttpOnly_' : ''}${normalizedDomain}`;
    const expires = Number.isFinite(cookie.expires) && cookie.expires > 0
      ? String(Math.floor(cookie.expires))
      : '0';
    records.push([
      domain,
      includeSubdomains,
      cookie.path,
      cookie.secure ? 'TRUE' : 'FALSE',
      expires,
      cookie.name,
      cookie.value,
    ].join('\t'));
    if (cookie.name === 'sessionid' && cookie.value.length > 0) hasSessionId = true;
  }

  if (!hasSessionId) throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);
  return Buffer.from(`# Netscape HTTP Cookie File\n${records.join('\n')}\n`, 'utf8');
}

function createSessionId(sessions: Map<string, LoginSession>): string {
  let sessionId: string;
  do {
    sessionId = randomBytes(32).toString('base64url');
  } while (sessions.has(sessionId));
  return sessionId;
}

export class InstagramBrowserLoginManager {
  private readonly sessions = new Map<string, LoginSession>();
  private readonly sessionTtlMs: number;
  private readonly terminalTtlMs: number;
  private readonly monitorIntervalMs: number;
  private readonly maxActiveSessions: number;
  private shuttingDown = false;
  private startTail: Promise<void> = Promise.resolve();

  constructor(
    private readonly dependencies: InstagramBrowserLoginDependencies,
    options: ManagerOptions = {},
  ) {
    this.sessionTtlMs = options.sessionTtlMs ?? SESSION_TTL_MS;
    this.terminalTtlMs = options.terminalTtlMs ?? TERMINAL_TTL_MS;
    this.monitorIntervalMs = options.monitorIntervalMs ?? MONITOR_INTERVAL_MS;
    this.maxActiveSessions = options.maxActiveSessions ?? MAX_ACTIVE_SESSIONS;
  }

  async start(): Promise<InstagramBrowserLoginStartResponse> {
    const previousStart = this.startTail;
    let releaseStart!: () => void;
    this.startTail = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    await previousStart;
    try {
      return await this.startExclusive();
    } finally {
      releaseStart();
    }
  }

  private async startExclusive(): Promise<InstagramBrowserLoginStartResponse> {
    this.dependencies.assertWebManaged();
    this.cleanupRetainedSessions(this.dependencies.now());
    if (this.shuttingDown) throw new AppError('INVALID_STATE', 409);
    const activeSessions = Array.from(this.sessions.values()).filter(
      (session) => session.state === 'waiting',
    );
    const sessionsToReplace = activeSessions.slice(
      0,
      Math.max(0, activeSessions.length - this.maxActiveSessions + 1),
    );
    for (const session of sessionsToReplace) this.transition(session, 'cancelled');
    await Promise.all(sessionsToReplace.map((session) => this.cleanupSession(session)));

    const executablePath = this.dependencies.findBrowserExecutable();
    if (!executablePath) throw new AppError('BROWSER_EXECUTABLE_NOT_FOUND', 503);

    let profileDirectory: string;
    try {
      profileDirectory = this.dependencies.createProfileDirectory();
    } catch {
      throw new AppError('INSTAGRAM_LOGIN_FAILED', 500);
    }

    const nowMs = this.dependencies.now();
    const session: LoginSession = {
      id: createSessionId(this.sessions),
      state: 'waiting',
      expiresAtMs: nowMs + this.sessionTtlMs,
      retainUntilMs: nowMs + this.sessionTtlMs,
      authRevision: this.dependencies.getAuthRevision(),
      profileDirectory,
      consecutiveInspectFailures: 0,
      consecutiveCleanupFailures: 0,
    };
    this.sessions.set(session.id, session);

    const launchAbortController = new AbortController();
    session.launchAbortController = launchAbortController;
    const launchPromise = this.dependencies.launchBrowser(
      executablePath,
      profileDirectory,
      launchAbortController.signal,
      (cleanup) => {
        session.launchResourceCleanup = cleanup;
      },
    );
    session.launchPromise = launchPromise;
    try {
      const browser = await launchPromise;
      delete session.launchPromise;
      delete session.launchAbortController;
      session.browser = browser;
      browser.onClose(() => this.handleUnexpectedBrowserClose(session));

      if (
        this.shuttingDown ||
        session.state !== 'waiting' ||
        session.authRevision !== this.dependencies.getAuthRevision()
      ) {
        this.transition(session, 'cancelled');
        await this.cleanupSession(session);
        throw new AppError('INVALID_STATE', 409);
      }
      this.scheduleMonitor(session);
      return {
        sessionId: session.id,
        status: 'waiting',
        expiresAt: new Date(session.expiresAtMs).toISOString(),
      };
    } catch (error) {
      delete session.launchPromise;
      delete session.launchAbortController;
      if (session.state === 'waiting') this.transition(session, 'failed');
      await this.cleanupSession(session);
      if (isAppError(error)) throw error;
      throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);
    }
  }

  async status(input: unknown): Promise<InstagramBrowserLoginStatusResponse> {
    this.dependencies.assertWebManaged();
    const sessionId = readSessionId(input);
    const nowMs = this.dependencies.now();
    this.cleanupRetainedSessions(nowMs);
    const session = this.sessions.get(sessionId);
    if (!session) return { status: 'expired' };

    if (session.state === 'waiting') {
      if (session.authRevision !== this.dependencies.getAuthRevision()) {
        this.transition(session, 'cancelled');
        await this.cleanupSession(session);
      } else if (session.expiresAtMs <= nowMs) {
        this.transition(session, 'expired');
        await this.cleanupSession(session);
      } else if (session.browser) {
        await this.inspectSession(session);
      }
    }
    return this.responseFor(session);
  }

  async cancel(input: unknown): Promise<void> {
    this.dependencies.assertWebManaged();
    const sessionId = readSessionId(input);
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (session.state === 'waiting') this.transition(session, 'cancelled');
    await this.cleanupSession(session);
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) {
      await Promise.all(Array.from(this.sessions.values(), (session) => this.cleanupSession(session)));
      return;
    }
    this.shuttingDown = true;
    const sessions = Array.from(this.sessions.values());
    for (const session of sessions) {
      if (session.state === 'waiting') this.transition(session, 'cancelled');
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await Promise.all(sessions.map((session) => this.cleanupSession(session)));
      if (sessions.every((session) => !this.sessionHasResources(session))) break;
      await delay(250);
    }
    this.sessions.clear();
  }

  private responseFor(session: LoginSession): InstagramBrowserLoginStatusResponse {
    switch (session.state) {
      case 'authenticated':
        return session.auth
          ? { status: 'authenticated', auth: session.auth }
          : { status: 'failed' };
      case 'waiting':
        return { status: 'waiting' };
      case 'expired':
      case 'cancelled':
        return { status: session.state };
      case 'failed':
        return session.failureReason
          ? { status: 'failed', reason: session.failureReason }
          : { status: 'failed' };
    }
  }

  private transition(
    session: LoginSession,
    state: Exclude<InstagramBrowserLoginStatusResponse['status'], 'waiting'>,
    auth?: InstagramAuthStatus,
    failureReason?: InstagramBrowserLoginFailureReason,
  ): void {
    if (session.state !== 'waiting') return;
    session.state = state;
    session.auth = auth;
    session.failureReason = failureReason;
    session.retainUntilMs = this.dependencies.now() + this.terminalTtlMs;
    if (session.monitorTimer) {
      clearTimeout(session.monitorTimer);
      delete session.monitorTimer;
    }
  }

  private scheduleMonitor(session: LoginSession): void {
    if (session.state !== 'waiting' || session.monitorTimer) return;
    const remaining = session.expiresAtMs - this.dependencies.now();
    const delayMs = Math.max(1, Math.min(this.monitorIntervalMs, remaining));
    session.monitorTimer = setTimeout(() => {
      delete session.monitorTimer;
      void this.inspectSession(session);
    }, delayMs);
    session.monitorTimer.unref();
  }

  private async inspectSession(session: LoginSession): Promise<void> {
    if (session.inspectPromise) return session.inspectPromise;
    const inspectPromise = this.performInspection(session);
    session.inspectPromise = inspectPromise;
    try {
      await inspectPromise;
    } finally {
      if (session.inspectPromise === inspectPromise) delete session.inspectPromise;
    }
  }

  private async performInspection(session: LoginSession): Promise<void> {
    if (this.sessions.get(session.id) !== session || session.state !== 'waiting') return;
    const nowMs = this.dependencies.now();
    if (session.authRevision !== this.dependencies.getAuthRevision()) {
      this.transition(session, 'cancelled');
      await this.cleanupSession(session);
      return;
    }
    if (session.expiresAtMs <= nowMs) {
      this.transition(session, 'expired');
      await this.cleanupSession(session);
      return;
    }
    if (!session.browser) return;

    // A main-frame 429 always wins over cookies created by a challenge/error page.
    const browserFailureReason = session.browser.failureReason();
    if (browserFailureReason) {
      this.transition(session, 'failed', undefined, browserFailureReason);
      await this.cleanupSession(session);
      return;
    }

    let cookies: InstagramBrowserCookie[];
    try {
      cookies = await session.browser.cookies();
      session.consecutiveInspectFailures = 0;
    } catch {
      session.consecutiveInspectFailures += 1;
      if (session.consecutiveInspectFailures >= 3) {
        this.transition(session, 'failed');
        await this.cleanupSession(session);
      } else {
        this.scheduleMonitor(session);
      }
      return;
    }

    const failureAfterCookieRead = session.browser.failureReason();
    if (failureAfterCookieRead) {
      this.transition(session, 'failed', undefined, failureAfterCookieRead);
      await this.cleanupSession(session);
      return;
    }

    if (
      this.sessions.get(session.id) !== session ||
      session.state !== 'waiting' ||
      session.authRevision !== this.dependencies.getAuthRevision()
    ) {
      if (session.state === 'waiting') this.transition(session, 'cancelled');
      await this.cleanupSession(session);
      return;
    }

    const hasSessionId = cookies.some(
      (cookie) => cookie.name === 'sessionid' && cookie.value.length > 0 && isInstagramDomain(cookie.domain),
    );
    if (!hasSessionId) {
      this.scheduleMonitor(session);
      return;
    }
    if (!session.browser.authenticationReady()) {
      this.scheduleMonitor(session);
      return;
    }

    try {
      const auth = this.dependencies.saveCookies(
        instagramBrowserCookiesToNetscape(cookies),
        session.authRevision,
      );
      this.transition(session, 'authenticated', auth);
    } catch (error) {
      this.transition(session, isAppError(error) && error.code === 'INVALID_STATE' ? 'cancelled' : 'failed');
    }
    await this.cleanupSession(session);
  }

  private handleUnexpectedBrowserClose(session: LoginSession): void {
    if (this.sessions.get(session.id) !== session || session.state !== 'waiting') return;
    this.transition(session, 'failed', undefined, session.browser?.failureReason() ?? undefined);
    void this.cleanupSession(session);
  }

  private cleanupSession(session: LoginSession): Promise<void> {
    if (session.cleanupPromise) return session.cleanupPromise;
    if (session.monitorTimer) {
      clearTimeout(session.monitorTimer);
      delete session.monitorTimer;
    }
    const cleanupPromise = (async () => {
      session.launchAbortController?.abort();
      let browser = session.browser;
      if (!browser && session.launchPromise) {
        try {
          browser = await session.launchPromise;
        } catch {
          // The launcher already terminates a partially started process.
        }
      }
      delete session.launchPromise;
      delete session.launchAbortController;
      if (browser) {
        try {
          await browser.close();
          if (session.browser === browser) delete session.browser;
        } catch {
          session.browser = browser;
        }
      }
      if (session.launchResourceCleanup) {
        const cleanup = session.launchResourceCleanup;
        try {
          await cleanup();
          if (session.launchResourceCleanup === cleanup) delete session.launchResourceCleanup;
        } catch {
          session.launchResourceCleanup = cleanup;
        }
      }
      if (!session.browser && !session.launchResourceCleanup && session.profileDirectory) {
        const profileDirectory = session.profileDirectory;
        try {
          await this.dependencies.removeProfileDirectory(profileDirectory);
          if (session.profileDirectory === profileDirectory) session.profileDirectory = '';
        } catch {
          logger.warn('Unable to remove an Instagram login temporary profile');
        }
      }
      if (this.sessionHasResources(session)) {
        session.consecutiveCleanupFailures += 1;
        if (!this.shuttingDown && !session.cleanupRetryTimer) {
          const retryDelayMs = Math.min(10_000, 500 * (2 ** Math.min(5, session.consecutiveCleanupFailures)));
          session.cleanupRetryTimer = setTimeout(() => {
            delete session.cleanupRetryTimer;
            void this.cleanupSession(session);
          }, retryDelayMs);
          session.cleanupRetryTimer.unref();
        }
      } else {
        session.consecutiveCleanupFailures = 0;
        if (session.cleanupRetryTimer) {
          clearTimeout(session.cleanupRetryTimer);
          delete session.cleanupRetryTimer;
        }
      }
    })();
    session.cleanupPromise = cleanupPromise;
    void cleanupPromise.finally(() => {
      if (session.cleanupPromise === cleanupPromise) delete session.cleanupPromise;
    });
    return cleanupPromise;
  }

  private sessionHasResources(session: LoginSession): boolean {
    return Boolean(
      session.browser ||
      session.launchPromise ||
      session.launchResourceCleanup ||
      session.profileDirectory
    );
  }

  private cleanupRetainedSessions(nowMs: number): void {
    for (const [sessionId, session] of this.sessions) {
      if (session.state === 'waiting') {
        if (session.expiresAtMs <= nowMs) {
          this.transition(session, 'expired');
          void this.cleanupSession(session);
        }
        continue;
      }
      if (session.retainUntilMs <= nowMs) {
        if (this.sessionHasResources(session)) void this.cleanupSession(session);
        else this.sessions.delete(sessionId);
      }
    }
  }
}

function browserCandidates(): string[] {
  if (process.platform === 'win32') {
    const roots = [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']]
      .filter((value): value is string => Boolean(value));
    return roots.flatMap((root) => [
      path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ]);
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
}

export function findInstalledChromiumBrowser(): string | null {
  for (const candidate of browserCandidates()) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Continue with the next known installation path.
    }
  }
  return null;
}

function createPrivateProfileDirectory(): string {
  const profileDirectory = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  try {
    securePrivateDirectory(profileDirectory);
    fs.mkdirSync(path.join(profileDirectory, PROFILE_USER_DATA_DIRECTORY), { mode: 0o700 });
    return profileDirectory;
  } catch (error) {
    try {
      fs.rmSync(profileDirectory, { recursive: true, force: true });
      forgetPrivatePathSecurity(profileDirectory);
    } catch {
      // The stale-profile sweep will retry a wrapper that could not be removed here.
    }
    throw error;
  }
}

async function removeTemporaryProfileDirectory(profileDirectory: string): Promise<void> {
  const resolvedTemp = path.resolve(os.tmpdir());
  const resolvedProfile = path.resolve(profileDirectory);
  if (
    path.dirname(resolvedProfile) !== resolvedTemp ||
    !path.basename(resolvedProfile).startsWith(PROFILE_PREFIX)
  ) {
    throw new Error('Refusing to remove an unrecognized profile directory');
  }
  await fs.promises.rm(resolvedProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  forgetPrivatePathSecurity(resolvedProfile);
}

async function cleanupStaleTemporaryProfiles(): Promise<void> {
  const tempDirectory = path.resolve(os.tmpdir());
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(tempDirectory, { withFileTypes: true });
  } catch {
    return;
  }
  const cutoffMs = Date.now() - STALE_PROFILE_AGE_MS;
  await Promise.all(entries.map(async (entry) => {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !entry.name.startsWith(PROFILE_PREFIX)) return;
    const candidate = path.join(tempDirectory, entry.name);
    try {
      const stat = await fs.promises.lstat(candidate);
      if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mtimeMs > cutoffMs) return;
      await removeTemporaryProfileDirectory(candidate);
    } catch {
      // A profile may still be active in another app instance; leave it untouched.
    }
  }));
}

let staleProfileCleanupPromise: Promise<void> | null = null;

function triggerStaleTemporaryProfileCleanup(): Promise<void> {
  if (staleProfileCleanupPromise) return staleProfileCleanupPromise;
  const cleanupPromise = cleanupStaleTemporaryProfiles();
  staleProfileCleanupPromise = cleanupPromise;
  void cleanupPromise.finally(() => {
    if (staleProfileCleanupPromise === cleanupPromise) staleProfileCleanupPromise = null;
  });
  return cleanupPromise;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') return code.toUpperCase();
  const cause = (error as { cause?: unknown }).cause;
  if (cause && cause !== error) return errorCode(cause);
  return '';
}

export type PersistentBrowserLaunchFailure =
  | 'sandbox_unavailable'
  | 'timeout'
  | 'browser_exited'
  | 'failed';

export function isRestrictedInteractiveBrowserEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return environment.CODEX_SANDBOX_NETWORK_DISABLED === '1';
}

/** Classify Playwright launch errors without returning their potentially sensitive command line. */
export function classifyPersistentBrowserLaunchError(
  error: unknown,
  platform: NodeJS.Platform = process.platform,
): PersistentBrowserLaunchFailure {
  const code = errorCode(error);
  const message = error instanceof Error ? error.message : '';
  if (
    /chromium sandboxing failed|no usable sandbox|(?:fatal[^\r\n]*sandbox|sandbox[^\r\n]*fatal)/iu
      .test(message) ||
    (
      platform === 'win32' &&
      /gpu process exited unexpectedly[^\r\n]*(?:-1073741790|0xc0000022)/iu.test(message) &&
      /gpu process (?:isn't|is not) usable/iu.test(message)
    )
  ) {
    return 'sandbox_unavailable';
  }
  if (code === 'ETIMEDOUT' || /timed?\s*out|timeout[^\r\n]*exceeded/iu.test(message)) {
    return 'timeout';
  }
  if (
    /target[^\r\n]*(?:closed|crashed)|browser[^\r\n]*(?:closed|crashed|exited)|process[^\r\n]*exited/iu
      .test(message)
  ) {
    return 'browser_exited';
  }
  return 'failed';
}

class PersistentContextOwner {
  private context: BrowserContext | null = null;
  private closeOperation: Promise<boolean> | null = null;
  private readonly closeCallbacks = new Set<() => void>();
  private closed = false;

  attach(context: BrowserContext): void {
    if (this.context) throw new Error('Persistent browser context already attached');
    this.context = context;
    context.once('close', () => this.markClosed(context));
  }

  onClose(callback: () => void): void {
    if (this.closed) {
      queueMicrotask(callback);
      return;
    }
    this.closeCallbacks.add(callback);
  }

  async close(): Promise<void> {
    const context = this.context;
    if (!context) return;
    if (!this.closeOperation) {
      this.closeOperation = context.close().then(() => true, () => false);
    }
    const result = await Promise.race([
      this.closeOperation,
      delay(BROWSER_CLOSE_TIMEOUT_MS).then(() => 'timeout' as const),
    ]);
    if (result === true) {
      this.markClosed(context);
      return;
    }
    if (result === false) this.closeOperation = null;
    if (this.context === context) throw new Error('Unable to close persistent browser context');
  }

  private markClosed(context: BrowserContext): void {
    if (this.context !== context) return;
    this.context = null;
    this.closeOperation = null;
    this.closed = true;
    for (const callback of this.closeCallbacks) callback();
    this.closeCallbacks.clear();
  }
}

class PersistentBrowserHandle implements InstagramLoginBrowser {
  private detectedFailureReason: InstagramBrowserLoginFailureReason | null = null;
  private currentInstagramDocumentIsSuccessful = false;
  private initialNavigation: Promise<unknown> = Promise.resolve();
  private primaryPage: Page;

  constructor(
    private readonly context: BrowserContext,
    private readonly owner: PersistentContextOwner,
    loginPage: Page,
  ) {
    this.primaryPage = loginPage;
    context.on('response', (response) => this.inspectResponse(response));
  }

  async cookies(): Promise<InstagramBrowserCookie[]> {
    await this.initialNavigation;
    return this.context.cookies(['https://www.instagram.com/']);
  }

  failureReason(): InstagramBrowserLoginFailureReason | null {
    return this.detectedFailureReason;
  }

  authenticationReady(): boolean {
    if (!this.currentInstagramDocumentIsSuccessful || this.primaryPage.isClosed()) return false;
    return classifyInstagramDocumentResponse(this.primaryPage.url(), 200) === 'authenticated';
  }

  setInitialNavigation(navigation: Promise<unknown>): void {
    this.initialNavigation = navigation;
  }

  private inspectResponse(response: Response): void {
    if (this.detectedFailureReason) return;
    try {
      const request = response.request();
      const frame = response.frame();
      const page = frame.page();
      if (
        frame !== page.mainFrame() ||
        !request.isNavigationRequest() ||
        request.resourceType() !== 'document'
      ) {
        return;
      }
      const classification = classifyInstagramDocumentResponse(response.url(), response.status());
      if (classification === 'rate_limited') {
        this.primaryPage = page;
        this.detectedFailureReason = 'rate_limited';
      } else if (classification === 'authenticated' || classification === 'login_incomplete') {
        this.primaryPage = page;
        this.currentInstagramDocumentIsSuccessful = true;
      } else if (classification === 'unavailable') {
        this.primaryPage = page;
        this.currentInstagramDocumentIsSuccessful = false;
      }
    } catch {
      // Ignore malformed URLs and response objects detached during shutdown.
    }
  }

  onClose(callback: () => void): void {
    this.owner.onClose(callback);
  }

  async close(): Promise<void> {
    await this.owner.close();
  }
}

async function launchPersistentBrowser(
  executablePath: string,
  profileDirectory: string,
  signal: AbortSignal,
  registerLaunchCleanup: (cleanup: () => Promise<void>) => void,
): Promise<InstagramLoginBrowser> {
  if (isRestrictedInteractiveBrowserEnvironment()) {
    throw new AppError('INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE', 503);
  }
  const userDataDirectory = path.join(profileDirectory, PROFILE_USER_DATA_DIRECTORY);
  const owner = new PersistentContextOwner();
  registerLaunchCleanup(() => owner.close());
  if (signal.aborted) throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);

  try {
    const context = await chromium.launchPersistentContext(userDataDirectory, {
      executablePath,
      ...buildPersistentContextLaunchSettings(config.ytdlpProxy),
      timeout: BROWSER_LAUNCH_TIMEOUT_MS,
    });
    owner.attach(context);
    if (signal.aborted) {
      await owner.close();
      throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);
    }
    const page = context.pages()[0] ?? await context.newPage();
    if (signal.aborted) {
      await owner.close();
      throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);
    }
    const handle = new PersistentBrowserHandle(context, owner, page);
    handle.setInitialNavigation(
      page.goto(INSTAGRAM_LOGIN_URL, { waitUntil: 'commit', timeout: BROWSER_NAVIGATION_TIMEOUT_MS })
        .catch(() => undefined),
    );
    return handle;
  } catch (error) {
    try {
      await owner.close();
    } catch {
      throw new AppError('INSTAGRAM_LOGIN_CLEANUP_FAILED', 500);
    }
    if (isAppError(error)) throw error;
    switch (classifyPersistentBrowserLaunchError(error)) {
      case 'sandbox_unavailable':
        throw new AppError('INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE', 503);
      case 'timeout':
        throw new AppError('INSTAGRAM_LOGIN_CDP_TIMEOUT', 504);
      case 'browser_exited':
        throw new AppError('INSTAGRAM_LOGIN_BROWSER_EXITED', 502);
      case 'failed':
        throw new AppError('INSTAGRAM_LOGIN_FAILED', 502);
    }
  }
}

const productionDependencies: InstagramBrowserLoginDependencies = {
  assertWebManaged: assertInstagramAuthWebManaged,
  getAuthRevision: getInstagramAuthRevision,
  saveCookies: setInstagramLoginCookieFile,
  findBrowserExecutable: findInstalledChromiumBrowser,
  createProfileDirectory: createPrivateProfileDirectory,
  removeProfileDirectory: removeTemporaryProfileDirectory,
  launchBrowser: launchPersistentBrowser,
  now: Date.now,
};

const manager = new InstagramBrowserLoginManager(productionDependencies);
void triggerStaleTemporaryProfileCleanup();
const staleProfileCleanupTimer = setInterval(
  () => void triggerStaleTemporaryProfileCleanup(),
  STALE_PROFILE_SWEEP_INTERVAL_MS,
);
staleProfileCleanupTimer.unref();

export function startInstagramBrowserLogin(): Promise<InstagramBrowserLoginStartResponse> {
  return manager.start();
}

export function getInstagramBrowserLoginStatus(
  input: unknown,
): Promise<InstagramBrowserLoginStatusResponse> {
  return manager.status(input);
}

export function cancelInstagramBrowserLogin(input: unknown): Promise<void> {
  return manager.cancel(input);
}

export async function shutdownInstagramBrowserLogin(): Promise<void> {
  clearInterval(staleProfileCleanupTimer);
  await manager.shutdown();
  await staleProfileCleanupPromise;
}
