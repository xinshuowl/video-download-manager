import { randomBytes } from 'node:crypto';
import { AppError } from '../lib/errors';
import type {
  BilibiliQrLoginPollResponse,
  BilibiliQrLoginStartResponse,
} from '../types';
import {
  assertBilibiliAuthWebManaged,
  getBilibiliAuthRevision,
  setBilibiliCookieText,
} from './bilibiliAuthService';

const PASSPORT_ORIGIN = resolvePassportOrigin();
const QR_GENERATE_PATH = '/x/passport-login/web/qrcode/generate';
const QR_POLL_PATH = '/x/passport-login/web/qrcode/poll';
const QR_SESSION_TTL_MS = 3 * 60 * 1000;
const QR_TERMINAL_RESULT_TTL_MS = 60 * 1000;
const PASSPORT_REQUEST_TIMEOUT_MS = 10 * 1000;
const MAX_PASSPORT_RESPONSE_BYTES = 64 * 1024;
const MAX_SET_COOKIE_HEADERS = 64;
const MAX_SET_COOKIE_BYTES = 16 * 1024;
const MAX_QR_SESSIONS = 128;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const QR_KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/u;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const INVALID_PERCENT_ESCAPE_PATTERN = /%(?![0-9A-Fa-f]{2})/u;
const RAW_COOKIE_VALUE_PATTERN = /^[\u0021-\u003a\u003c-\u007e]+$/u;
const ALLOWED_LOGIN_COOKIE_NAMES = new Set([
  'DedeUserID',
  'DedeUserID__ckMd5',
  'SESSDATA',
  'bili_jct',
  'sid',
]);
const ALLOWED_CONFIRMATION_ORIGINS = new Set([
  'https://passport.bilibili.com',
  'https://passport.biligame.com',
]);

interface QrLoginSession {
  qrcodeKey: string | null;
  expiresAtMs: number;
  authRevision: number;
  terminalResult?: BilibiliQrLoginPollResponse;
  terminalError?: AppError;
  pollInFlight?: Promise<BilibiliQrLoginPollResponse>;
}

interface PassportResponse {
  body: unknown;
  setCookies: string[];
}

const sessions = new Map<string, QrLoginSession>();
let pendingStarts = 0;
const cleanupTimer = setInterval(() => cleanupExpiredSessions(Date.now()), 60 * 1000);
cleanupTimer.unref();

function upstreamFailure(): never {
  throw new AppError('NETWORK_ERROR', 502);
}

function loginFailure(): never {
  throw new AppError('BILIBILI_LOGIN_FAILED', 502);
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLoopbackName(value: string): boolean {
  const hostname = value.toLowerCase().replace(/^\[|\]$/gu, '');
  return hostname === 'localhost' || hostname === '::1' || /^127(?:\.\d{1,3}){3}$/u.test(hostname);
}

function resolvePassportOrigin(): string {
  const officialOrigin = 'https://passport.bilibili.com';
  if (process.env.VDM_TEST_INSTANCE !== '1') return officialOrigin;

  const override = process.env.VDM_BILIBILI_QR_API_BASE?.trim();
  if (!override) return officialOrigin;

  try {
    const parsed = new URL(override);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !isLoopbackName(parsed.hostname) ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error('invalid test QR API origin');
    }
    return parsed.origin;
  } catch {
    throw new Error('VDM_BILIBILI_QR_API_BASE must be a loopback HTTP(S) origin in test instances');
  }
}

function cleanupExpiredSessions(nowMs: number): void {
  for (const [sessionId, session] of sessions) {
    if (session.expiresAtMs <= nowMs && !session.pollInFlight) sessions.delete(sessionId);
  }
}

function passportUrl(pathname: string, qrcodeKey?: string): URL {
  const url = new URL(pathname, PASSPORT_ORIGIN);
  if (qrcodeKey) url.searchParams.set('qrcode_key', qrcodeKey);
  return url;
}

async function readLimitedJson(response: Response): Promise<unknown> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength) {
    if (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > MAX_PASSPORT_RESPONSE_BYTES) {
      upstreamFailure();
    }
  }
  if (!response.body) upstreamFailure();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_PASSPORT_RESPONSE_BYTES) {
        await reader.cancel();
        upstreamFailure();
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')) as unknown;
  } catch (err) {
    if (err instanceof AppError) throw err;
    upstreamFailure();
  } finally {
    reader.releaseLock();
  }
}

async function requestPassport(pathname: string, qrcodeKey?: string): Promise<PassportResponse> {
  let response: Response;
  try {
    response = await fetch(passportUrl(pathname, qrcodeKey), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Origin: 'https://www.bilibili.com',
        Referer: 'https://www.bilibili.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(PASSPORT_REQUEST_TIMEOUT_MS),
    });
  } catch {
    upstreamFailure();
  }

  if (response.status === 429) throw new AppError('RATE_LIMITED', 429);
  if (!response.ok) upstreamFailure();
  const setCookies = response.headers.getSetCookie();
  return { body: await readLimitedJson(response), setCookies };
}

function envelopeData(value: unknown): Record<string, unknown> {
  if (!isPlainRecord(value) || value.code !== 0 || !isPlainRecord(value.data)) {
    if (isPlainRecord(value) && value.code === -412) throw new AppError('RATE_LIMITED', 429);
    upstreamFailure();
  }
  return value.data;
}

function validateQrKey(value: unknown): string {
  if (typeof value !== 'string' || !QR_KEY_PATTERN.test(value)) upstreamFailure();
  return value;
}

function validateLoginUrl(value: unknown, qrcodeKey: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 4096 ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    upstreamFailure();
  }
  try {
    const parsed = new URL(value);
    const allowedDestination =
      (parsed.origin === 'https://account.bilibili.com' &&
        parsed.pathname === '/h5/account-h5/auth/scan-web') ||
      (parsed.origin === 'https://passport.bilibili.com' &&
        parsed.pathname === '/h5-app/passport/login/scan');
    if (
      parsed.protocol !== 'https:' ||
      !allowedDestination ||
      parsed.username ||
      parsed.password ||
      parsed.hash ||
      parsed.searchParams.getAll('qrcode_key').length !== 1 ||
      parsed.searchParams.get('qrcode_key') !== qrcodeKey
    ) {
      upstreamFailure();
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    upstreamFailure();
  }
  return value;
}

function extractSetCookieText(values: readonly string[]): string | null {
  if (
    values.length > MAX_SET_COOKIE_HEADERS ||
    values.some((value) => Buffer.byteLength(value, 'utf8') > MAX_SET_COOKIE_BYTES)
  ) {
    loginFailure();
  }

  const cookies = new Map<string, string>();
  const seenCookieNames = new Set<string>();
  let sawLoginCookie = false;

  for (const value of values) {
    const pairEnd = value.indexOf(';');
    const pair = value.slice(0, pairEnd < 0 ? value.length : pairEnd);
    const separator = pair.indexOf('=');
    if (separator <= 0) continue;

    const name = pair.slice(0, separator).trim();
    if (!ALLOWED_LOGIN_COOKIE_NAMES.has(name)) continue;
    if (seenCookieNames.has(name)) loginFailure();
    seenCookieNames.add(name);
    sawLoginCookie = true;

    if (CONTROL_CHARACTER_PATTERN.test(value)) loginFailure();

    let domain: string | null = null;
    const attributes = pairEnd < 0 ? [] : value.slice(pairEnd + 1).split(';');
    for (const rawAttribute of attributes) {
      const attribute = rawAttribute.trim();
      const attributeSeparator = attribute.indexOf('=');
      if (attributeSeparator <= 0) continue;
      if (attribute.slice(0, attributeSeparator).trim().toLowerCase() !== 'domain') continue;
      if (domain !== null) loginFailure();
      domain = attribute.slice(attributeSeparator + 1).trim().toLowerCase();
    }
    if (domain !== 'bilibili.com' && domain !== '.bilibili.com') loginFailure();

    const cookieValue = pair.slice(separator + 1);
    if (!cookieValue) {
      cookies.delete(name);
      continue;
    }
    if (
      CONTROL_CHARACTER_PATTERN.test(cookieValue) ||
      !RAW_COOKIE_VALUE_PATTERN.test(cookieValue) ||
      INVALID_PERCENT_ESCAPE_PATTERN.test(cookieValue)
    ) {
      loginFailure();
    }
    cookies.set(name, cookieValue);
  }

  if (!sawLoginCookie) return null;
  if (!cookies.has('SESSDATA')) loginFailure();
  return Array.from(cookies, ([name, cookieValue]) => `${name}=${cookieValue}`).join('; ');
}

function extractCallbackCookieText(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 16 * 1024 ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    loginFailure();
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    loginFailure();
  }
  if (
    parsed.protocol !== 'https:' ||
    !ALLOWED_CONFIRMATION_ORIGINS.has(parsed.origin) ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  ) {
    loginFailure();
  }

  const queryStart = value.indexOf('?');
  if (queryStart < 0) loginFailure();
  const rawQuery = value.slice(queryStart + 1);
  const cookies = new Map<string, string>();
  const seenCookieNames = new Set<string>();
  for (const item of rawQuery.split('&')) {
    const separator = item.indexOf('=');
    if (separator <= 0) continue;
    const name = item.slice(0, separator);
    if (!ALLOWED_LOGIN_COOKIE_NAMES.has(name)) continue;
    if (seenCookieNames.has(name)) loginFailure();
    seenCookieNames.add(name);
    const cookieValue = item.slice(separator + 1);
    if (!cookieValue) {
      if (name === 'SESSDATA') loginFailure();
      continue;
    }
    if (
      CONTROL_CHARACTER_PATTERN.test(cookieValue) ||
      !RAW_COOKIE_VALUE_PATTERN.test(cookieValue) ||
      INVALID_PERCENT_ESCAPE_PATTERN.test(cookieValue)
    ) {
      loginFailure();
    }
    cookies.set(name, cookieValue);
  }
  if (!cookies.has('SESSDATA')) loginFailure();

  return Array.from(cookies, ([name, cookieValue]) => `${name}=${cookieValue}`).join('; ');
}

export async function startBilibiliQrLogin(): Promise<BilibiliQrLoginStartResponse> {
  assertBilibiliAuthWebManaged();
  cleanupExpiredSessions(Date.now());
  if (sessions.size + pendingStarts >= MAX_QR_SESSIONS) {
    throw new AppError('RATE_LIMITED', 429);
  }

  const authRevision = getBilibiliAuthRevision();
  pendingStarts += 1;
  try {
    const response = await requestPassport(QR_GENERATE_PATH);
    const data = envelopeData(response.body);
    if (authRevision !== getBilibiliAuthRevision()) {
      throw new AppError('INVALID_STATE', 409);
    }
    const qrcodeKey = validateQrKey(data.qrcode_key);
    const loginUrl = validateLoginUrl(data.url, qrcodeKey);
    let sessionId: string;
    do {
      sessionId = randomBytes(32).toString('base64url');
    } while (sessions.has(sessionId));
    const expiresAtMs = Date.now() + QR_SESSION_TTL_MS;
    sessions.set(sessionId, { qrcodeKey, expiresAtMs, authRevision });
    return { sessionId, loginUrl, expiresAt: new Date(expiresAtMs).toISOString() };
  } finally {
    pendingStarts -= 1;
  }
}

async function performPoll(
  sessionId: string,
  session: QrLoginSession,
): Promise<BilibiliQrLoginPollResponse> {
  if (!session.qrcodeKey) upstreamFailure();
  const response = await requestPassport(QR_POLL_PATH, session.qrcodeKey);
  const data = envelopeData(response.body);
  if (sessions.get(sessionId) !== session) {
    return { status: 'expired' };
  }
  if (session.authRevision !== getBilibiliAuthRevision()) {
    sessions.delete(sessionId);
    return { status: 'expired' };
  }
  if (typeof data.code !== 'number' || !Number.isInteger(data.code)) upstreamFailure();

  // A poll admitted before expiry may commit a success that arrives during the
  // request timeout window. Other late upstream statuses remain expired.
  if (data.code !== 0 && session.expiresAtMs <= Date.now()) {
    sessions.delete(sessionId);
    return { status: 'expired' };
  }

  if (data.code === 86101) return { status: 'pending' };
  if (data.code === 86090) return { status: 'scanned' };
  if (data.code === 86038) {
    sessions.delete(sessionId);
    return { status: 'expired' };
  }
  if (data.code !== 0) upstreamFailure();

  try {
    const cookieText = extractSetCookieText(response.setCookies) ?? extractCallbackCookieText(data.url);
    const auth = setBilibiliCookieText({ cookie: cookieText });
    const result: BilibiliQrLoginPollResponse = { status: 'confirmed', auth };
    session.qrcodeKey = null;
    session.expiresAtMs = Date.now() + QR_TERMINAL_RESULT_TTL_MS;
    session.terminalResult = result;
    return result;
  } catch {
    const error = new AppError('BILIBILI_LOGIN_FAILED', 502);
    session.qrcodeKey = null;
    session.expiresAtMs = Date.now() + QR_TERMINAL_RESULT_TTL_MS;
    session.terminalError = error;
    throw error;
  }
}

export async function pollBilibiliQrLogin(
  input: unknown,
): Promise<BilibiliQrLoginPollResponse> {
  assertBilibiliAuthWebManaged();
  const sessionId = readSessionId(input);

  const nowMs = Date.now();
  const session = sessions.get(sessionId);
  cleanupExpiredSessions(nowMs);
  if (!session || session.expiresAtMs <= nowMs) return { status: 'expired' };
  if (session.terminalResult) return session.terminalResult;
  if (session.terminalError) throw session.terminalError;
  if (session.authRevision !== getBilibiliAuthRevision()) {
    sessions.delete(sessionId);
    return { status: 'expired' };
  }
  if (session.pollInFlight) return session.pollInFlight;

  const poll = performPoll(sessionId, session);
  session.pollInFlight = poll;
  try {
    return await poll;
  } finally {
    const current = sessions.get(sessionId);
    if (current === session) delete current.pollInFlight;
  }
}

export function cancelBilibiliQrLogin(input: unknown): void {
  assertBilibiliAuthWebManaged();
  const sessionId = readSessionId(input);
  sessions.delete(sessionId);
}
