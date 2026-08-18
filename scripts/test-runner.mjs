import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const mode = process.argv[2] || 'api';
const supportedModes = new Set(['api', 'browser', 'recovery']);

if (!supportedModes.has(mode)) {
  console.error('用法: node scripts/test-runner.mjs api|browser|recovery');
  process.exit(2);
}

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-test-'));
const port = Number(process.env.TEST_PORT) || 41000 + Math.floor(Math.random() * 2000);
const baseUrl = `http://127.0.0.1:${port}`;
const idsFile = path.join(testRoot, 'recovery-ids.json');
const allowedDownloadRoot = path.join(testRoot, 'allowed-downloads');
const browserToken = 'vdm-isolated-browser-test-token';
const mockQrCookieSecret = 'qr%2Cencoded%3Dsession%2Bsecret+literal-plus';
const mockQrCsrfSecret = 'mock-qr-csrf-secret';
const mockQrRefreshSecret = 'mock-qr-refresh-secret';
const mockQrHeaderCookieSecret = 'qr-header%2Cencoded%3Dsession%2Bsecret+literal-plus';
const mockQrHeaderCsrfSecret = 'mock-qr-header-csrf-secret';
const mockQrHostileCookieSecret = 'mock-qr-hostile-cookie-secret';
const serverEnv = {
  ...process.env,
  PORT: String(port),
  HOST: '127.0.0.1',
  DATABASE_PATH: path.join(testRoot, 'vdm.db'),
  DOWNLOAD_DIR: path.join(testRoot, 'downloads'),
  ALLOWED_DOWNLOAD_ROOTS: allowedDownloadRoot,
  DOWNLOADER_MODE: 'simulator',
  YTDLP_COOKIES_FILE: '',
  YTDLP_COOKIES_FROM_BROWSER: '',
  YTDLP_PROXY: '',
  DOUYIN_COOKIES_FILE: '',
  DOUYIN_COOKIES_FROM_BROWSER: '',
  DOUYIN_PROXY: '',
  ALLOWED_PLATFORMS: 'youtube,bilibili,vimeo,x,tiktok,douyin,instagram',
  MAX_CONCURRENT: mode === 'recovery' ? '1' : '3',
  AUTO_RETRY: '2',
  API_TOKEN: mode === 'browser' ? browserToken : '',
  VDM_TEST_INSTANCE: '1',
};

let server = null;
let activeScript = null;
let interruptedSignal = null;
let qrMockServer = null;
let qrGenerateCount = 0;
const qrKeys = new Map();
const qrPollCounts = new Map();

function sendQrMockJson(res, value, statusCode = 200, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function qrPollData(code, message, extra = {}) {
  return { code: 0, message: 'OK', ttl: 1, data: { url: '', refresh_token: '', timestamp: Date.now(), code, message, ...extra } };
}

function qrSuccessData({ emptyOptionalSid = false, includeUrl = true } = {}) {
  const callbackUrl = [
    'https://passport.biligame.com/crossDomain',
    '?DedeUserID=424242',
    '&DedeUserID__ckMd5=mock-user-checksum',
    '&Expires=1999999999',
    `&SESSDATA=${mockQrCookieSecret}`,
    `&bili_jct=${mockQrCsrfSecret}`,
    `&sid=${emptyOptionalSid ? '' : 'mock-qr-sid'}`,
    '&gourl=https%3A%2F%2Fwww.bilibili.com%2F',
  ].join('');
  return qrPollData(0, '', {
    url: includeUrl ? callbackUrl : '',
    refresh_token: mockQrRefreshSecret,
  });
}

function qrSetCookieHeaders({ hostileDomain = false, emptyOptionalSid = false } = {}) {
  const domain = hostileDomain ? '.attacker.invalid' : '.bilibili.com';
  const sessionSecret = hostileDomain ? mockQrHostileCookieSecret : mockQrHeaderCookieSecret;
  return {
    'Set-Cookie': [
      `DedeUserID=525252; Domain=${domain}; Path=/; Secure; SameSite=None`,
      `DedeUserID__ckMd5=mock-header-user-checksum; Domain=${domain}; Path=/; Secure; SameSite=None`,
      `SESSDATA=${sessionSecret}; Domain=${domain}; Path=/; HttpOnly; Secure; SameSite=None`,
      `bili_jct=${mockQrHeaderCsrfSecret}; Domain=${domain}; Path=/; Secure; SameSite=None`,
      `sid=${emptyOptionalSid ? '' : 'mock-qr-header-sid'}; Domain=${domain}; Path=/; Secure; SameSite=None`,
    ],
  };
}

function handleQrMock(req, res) {
  if (!req.url || req.method !== 'GET') {
    sendQrMockJson(res, { code: -404, message: 'not found' }, 404);
    return;
  }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/x/passport-login/web/qrcode/generate') {
    qrGenerateCount += 1;
    const key = `vdmMockQrKey${String(qrGenerateCount).padStart(20, '0')}`;
    qrKeys.set(key, qrGenerateCount);
    const loginUrl = new URL('https://account.bilibili.com/h5/account-h5/auth/scan-web');
    loginUrl.searchParams.set('navhide', '1');
    loginUrl.searchParams.set('callback', 'close');
    loginUrl.searchParams.set('qrcode_key', key);
    loginUrl.searchParams.set('from', 'main-fe-header');
    if (mode === 'api' && qrGenerateCount === 6) loginUrl.hostname = 'attacker.invalid';
    sendQrMockJson(res, { code: 0, message: 'OK', ttl: 1, data: { url: loginUrl.href, qrcode_key: key } });
    return;
  }
  if (url.pathname === '/x/passport-login/web/qrcode/poll') {
    const key = url.searchParams.get('qrcode_key') ?? '';
    const sequence = qrKeys.get(key);
    if (!sequence) {
      sendQrMockJson(res, { code: -400, message: 'invalid key', data: null });
      return;
    }
    const pollCount = (qrPollCounts.get(key) ?? 0) + 1;
    qrPollCounts.set(key, pollCount);
    if (mode === 'browser') {
      if (pollCount === 1) {
        sendQrMockJson(res, qrPollData(86090, '二维码已扫码'));
      } else if (pollCount === 2) {
        sendQrMockJson(res, { code: -503, message: 'temporary unavailable' }, 502);
      } else {
        sendQrMockJson(res, qrSuccessData());
      }
      return;
    }
    if (sequence === 1) {
      sendQrMockJson(res, qrPollData(86101, '未扫码'));
      return;
    }
    if (sequence === 2) {
      if (pollCount === 1) {
        sendQrMockJson(res, qrPollData(86090, '二维码已扫码'));
      } else if (pollCount === 2) {
        sendQrMockJson(res, qrSuccessData());
      } else {
        sendQrMockJson(res, qrPollData(86038, '已消费的二维码不能再次查询'));
      }
      return;
    }
    if (sequence === 3) {
      sendQrMockJson(res, qrPollData(86038, '二维码已失效'));
      return;
    }
    if (sequence === 5) {
      if (pollCount === 1) {
        sendQrMockJson(res, { code: 0, message: 'OK', data: { code: 0, message: '', url: 'https://attacker.invalid/?SESSDATA=leak' } });
      } else {
        sendQrMockJson(res, qrPollData(86038, '已消费的二维码不能再次查询'));
      }
      return;
    }
    if (sequence === 7) {
      sendQrMockJson(res, qrSuccessData({ emptyOptionalSid: true }));
      return;
    }
    if (sequence === 8) {
      if (pollCount === 1) {
        sendQrMockJson(
          res,
          qrSuccessData({ includeUrl: false }),
          200,
          qrSetCookieHeaders({ emptyOptionalSid: true }),
        );
      } else {
        sendQrMockJson(res, qrPollData(86038, '已消费的二维码不能再次查询'));
      }
      return;
    }
    if (sequence === 9) {
      if (pollCount === 1) {
        sendQrMockJson(
          res,
          qrSuccessData({ includeUrl: false }),
          200,
          qrSetCookieHeaders({ hostileDomain: true }),
        );
      } else {
        sendQrMockJson(res, qrPollData(86038, '已消费的二维码不能再次查询'));
      }
      return;
    }
    sendQrMockJson(res, qrSuccessData());
    return;
  }
  sendQrMockJson(res, { code: -404, message: 'not found' }, 404);
}

async function startQrMockServer() {
  qrMockServer = http.createServer(handleQrMock);
  await new Promise((resolve, reject) => {
    qrMockServer.once('error', reject);
    qrMockServer.listen(0, '127.0.0.1', () => {
      qrMockServer.off('error', reject);
      resolve();
    });
  });
  const address = qrMockServer.address();
  if (!address || typeof address === 'string') throw new Error('无法获取 Bilibili 二维码 Mock 地址');
  serverEnv.VDM_BILIBILI_QR_API_BASE = `http://127.0.0.1:${address.port}`;
}

async function stopQrMockServer() {
  if (!qrMockServer) return;
  const current = qrMockServer;
  qrMockServer = null;
  await new Promise((resolve) => current.close(() => resolve()));
}

function isChildRunning(child) {
  return child !== null && child.exitCode === null && child.signalCode === null;
}

function throwIfInterrupted() {
  if (!interruptedSignal) return;
  const error = new Error(`测试被 ${interruptedSignal} 中断`);
  error.name = 'InterruptedError';
  throw error;
}

function startServer(overrides = {}) {
  const child = spawn(process.execPath, ['server/dist/index.js'], {
    cwd: ROOT,
    env: { ...serverEnv, ...overrides },
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  child.on('error', (error) => console.error('测试服务启动失败:', error));
  return child;
}

async function waitForHealth(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    throwIfInterrupted();
    if (!isChildRunning(server)) {
      throw new Error(`测试服务已退出: code=${server?.exitCode ?? 'none'} signal=${server?.signalCode ?? 'none'}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // Service is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`等待测试服务超时: ${baseUrl}`);
}

function runScript(file, args = [], extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], {
      cwd: ROOT,
      env: {
        ...process.env,
        YTDLP_COOKIES_FILE: '',
        YTDLP_COOKIES_FROM_BROWSER: '',
        YTDLP_PROXY: '',
        BASE_URL: baseUrl,
        RECOVERY_IDS_FILE: idsFile,
        TEST_ALLOWED_DOWNLOAD_ROOT: allowedDownloadRoot,
        TEST_BILIBILI_QR_COOKIE_SECRET: mockQrCookieSecret,
        TEST_BILIBILI_QR_CSRF_SECRET: mockQrCsrfSecret,
        TEST_BILIBILI_QR_REFRESH_SECRET: mockQrRefreshSecret,
        TEST_BILIBILI_QR_HEADER_COOKIE_SECRET: mockQrHeaderCookieSecret,
        TEST_BILIBILI_QR_HEADER_CSRF_SECRET: mockQrHeaderCsrfSecret,
        TEST_BILIBILI_QR_HOSTILE_COOKIE_SECRET: mockQrHostileCookieSecret,
        VDM_TEST_INSTANCE: '1',
        ...extraEnv,
      },
      stdio: 'inherit',
      windowsHide: true,
    });
    activeScript = child;
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (activeScript === child) activeScript = null;
      if (code === 0) resolve();
      else reject(new Error(`${file} 失败: code=${code} signal=${signal ?? 'none'}`));
    });
  });
}

async function terminateChild(child, signal = 'SIGTERM', timeoutMs = 8000) {
  if (!isChildRunning(child)) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => {
      if (isChildRunning(child)) child.kill('SIGKILL');
      else resolve();
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
    if (!child.kill(signal)) {
      clearTimeout(timeout);
      resolve();
    }
  });
}

async function stopActiveScript() {
  const child = activeScript;
  if (!child) return;
  await terminateChild(child);
  if (activeScript === child) activeScript = null;
}

async function stopServer() {
  const child = server;
  if (!child) return;
  await terminateChild(child);
  if (server === child) server = null;
}

async function crashServer() {
  if (!isChildRunning(server)) return;
  const child = server;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('强制终止测试服务超时')), 8000);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
    if (!child.kill('SIGKILL')) {
      clearTimeout(timeout);
      reject(new Error('无法强制终止测试服务'));
    }
  });
  server = null;
}

async function main() {
  await startQrMockServer();
  server = startServer();
  await waitForHealth();
  throwIfInterrupted();

  if (mode === 'api') {
    await runScript('scripts/api-test.mjs');
    await stopServer();
    throwIfInterrupted();

    server = startServer();
    await waitForHealth();
    await runScript('scripts/api-test.mjs', ['auth-persistence-file']);
    await stopServer();
    throwIfInterrupted();

    server = startServer();
    await waitForHealth();
    await runScript('scripts/api-test.mjs', ['auth-persistence-text']);
    await stopServer();
    throwIfInterrupted();

    server = startServer();
    await waitForHealth();
    await runScript('scripts/api-test.mjs', ['auth-persistence-browser']);
    await stopServer();
    throwIfInterrupted();

    server = startServer();
    await waitForHealth();
    await runScript('scripts/api-test.mjs', ['auth-persistence-cleared']);
    await stopServer();
    throwIfInterrupted();

    const lockedBrowserSpec = 'firefox:vdm-test-locked-profile';
    server = startServer({ YTDLP_COOKIES_FROM_BROWSER: lockedBrowserSpec });
    await waitForHealth();
    await runScript(
      'scripts/api-test.mjs',
      ['auth-env-lock'],
      { TEST_LOCKED_BROWSER_SPEC: lockedBrowserSpec },
    );
    await stopServer();
    throwIfInterrupted();

    const testToken = 'vdm-isolated-auth-test-token';
    server = startServer({ API_TOKEN: testToken });
    await waitForHealth();
    await runScript('scripts/auth-test.mjs', [], { TEST_API_TOKEN: testToken });
  } else if (mode === 'browser') {
    await runScript('scripts/browser-test.mjs', [], { TEST_API_TOKEN: browserToken });
  } else {
    await runScript('scripts/recovery-test.mjs', ['setup']);
    await crashServer();
    throwIfInterrupted();
    server = startServer();
    await waitForHealth();
    await runScript('scripts/recovery-test.mjs', ['verify']);
  }
}

function handleSignal(signal) {
  if (interruptedSignal) return;
  interruptedSignal = signal;
  if (isChildRunning(activeScript)) activeScript.kill('SIGTERM');
  if (isChildRunning(server)) server.kill('SIGTERM');
}

function cleanupTestRoot() {
  const resolved = path.resolve(testRoot);
  if (resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('vdm-test-')) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

process.once('SIGINT', () => handleSignal('SIGINT'));
process.once('SIGTERM', () => handleSignal('SIGTERM'));

try {
  await main();
} catch (error) {
  if (!interruptedSignal) throw error;
} finally {
  await stopActiveScript();
  await stopServer();
  await stopQrMockServer();
  cleanupTestRoot();
}

if (interruptedSignal) process.exitCode = interruptedSignal === 'SIGINT' ? 130 : 143;
