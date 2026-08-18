/**
 * 在线视频下载管理器 · API 自动化测试
 * 运行前提：后端服务已启动（默认 http://127.0.0.1:4000），下载模式为 simulator。
 * 用法：node scripts/api-test.mjs
 */
import path from 'node:path';
import http from 'node:http';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4000';
const ALLOWED_DOWNLOAD_ROOT = process.env.TEST_ALLOWED_DOWNLOAD_ROOT;
const TEST_PHASE = process.argv[2] || 'full';
const fakeCookieSecret = 'fictional-bilibili-session-secret-api-test';
const fakeCookieSourcePath = String.raw`C:\private\Bilibili Account\cookies.txt`;
const replacementCookieSecret = 'fictional-bilibili-replacement-secret-api-test';
const replacementCookieSourcePath = String.raw`C:\private\Bilibili Account\replacement-cookies.txt`;
const foreignBilibiliFileCookieSecret = 'fictional-foreign-cookie-from-browser-export';
const textCookieSecret = 'abc==%2F%3D+fictional-bilibili-text-session,tail';
const textCookieUserId = 'fictional-bilibili-text-user-id';
const textCookieCsrf = 'fictional-bilibili-text-csrf=token';
const ignoredDuplicateTextCookie = 'fictional-bilibili-text-ignored-duplicate';
const instagramFileCookieSecret = 'fictional-instagram-file-session-secret-api-test';
const instagramFileCsrfSecret = 'fictional-instagram-file-csrf-secret-api-test';
const instagramTextCookieSecret = 'fictional-instagram-text-session-secret==%2F';
const instagramTextCsrfSecret = 'fictional-instagram-text-csrf-secret';
const douyinFileCookieSecret = 'fictional-douyin-session-secret-api-test';
const douyinSidTtCookieSecret = 'fictional-douyin-sid-tt-secret-api-test';
const douyinForeignCookieSecret = 'fictional-foreign-douyin-cookie-api-test';
const douyinMalformedCookieSecret = 'fictional-malformed-douyin-cookie-api-test';
const instagramCookieTextHeader =
  `Cookie: sessionid=${instagramTextCookieSecret}; csrftoken=${instagramTextCsrfSecret}; ds_user_id=424242`;
const qrCookieSecret = process.env.TEST_BILIBILI_QR_COOKIE_SECRET || 'missing-qr-cookie-secret';
const qrCsrfSecret = process.env.TEST_BILIBILI_QR_CSRF_SECRET || 'missing-qr-csrf-secret';
const qrRefreshSecret = process.env.TEST_BILIBILI_QR_REFRESH_SECRET || 'missing-qr-refresh-secret';
const qrHeaderCookieSecret = process.env.TEST_BILIBILI_QR_HEADER_COOKIE_SECRET || 'missing-qr-header-cookie-secret';
const qrHeaderCsrfSecret = process.env.TEST_BILIBILI_QR_HEADER_CSRF_SECRET || 'missing-qr-header-csrf-secret';
const qrHostileCookieSecret = process.env.TEST_BILIBILI_QR_HOSTILE_COOKIE_SECRET || 'missing-qr-hostile-cookie-secret';
const cookieTextHeader = `Cookie: SESSDATA=${textCookieSecret}; DedeUserID=${textCookieUserId}; DedeUserID=${ignoredDuplicateTextCookie}; bili_jct=${textCookieCsrf}`;
const lockedBrowserSpec = process.env.TEST_LOCKED_BROWSER_SPEC || 'firefox:vdm-test-locked-profile';
const sensitiveCookieValues = [
  fakeCookieSecret,
  fakeCookieSourcePath,
  replacementCookieSecret,
  replacementCookieSourcePath,
  foreignBilibiliFileCookieSecret,
  textCookieSecret,
  textCookieUserId,
  textCookieCsrf,
  ignoredDuplicateTextCookie,
  cookieTextHeader,
  qrCookieSecret,
  qrCsrfSecret,
  qrRefreshSecret,
  qrHeaderCookieSecret,
  qrHeaderCsrfSecret,
  qrHostileCookieSecret,
  instagramFileCookieSecret,
  instagramFileCsrfSecret,
  instagramTextCookieSecret,
  instagramTextCsrfSecret,
  instagramCookieTextHeader,
  douyinFileCookieSecret,
  douyinSidTtCookieSecret,
  douyinForeignCookieSecret,
  douyinMalformedCookieSecret,
];
const netscapeCookies = [
  '# Netscape HTTP Cookie File',
  `# source: ${fakeCookieSourcePath}`,
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${fakeCookieSecret}`,
  '',
].join('\n');
const httpOnlyNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `# source: ${fakeCookieSourcePath}`,
  `.accounts.example.com\tTRUE\t/\tTRUE\t0\tsessionid\t${foreignBilibiliFileCookieSecret}`,
  `#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${fakeCookieSecret}`,
  '',
].join('\n');
const sanitizedHttpOnlyNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${fakeCookieSecret}`,
  '',
].join('\n');
const replacementNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `# source: ${replacementCookieSourcePath}`,
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t${replacementCookieSecret}`,
  '',
].join('\n');
const sanitizedReplacementNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t${replacementCookieSecret}`,
  '',
].join('\n');
const unrelatedNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `# source: ${fakeCookieSourcePath}`,
  `.example.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${fakeCookieSecret}`,
  '',
].join('\n');
const textNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${textCookieSecret}`,
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t${textCookieUserId}`,
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tbili_jct\t${textCookieCsrf}`,
  '',
].join('\n');
const qrNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  '.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t424242',
  '.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID__ckMd5\tmock-user-checksum',
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${qrCookieSecret}`,
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tbili_jct\t${qrCsrfSecret}`,
  '.bilibili.com\tTRUE\t/\tTRUE\t0\tsid\tmock-qr-sid',
  '',
].join('\n');
const qrNetscapeCookiesWithoutOptionalSid = [
  '# Netscape HTTP Cookie File',
  '.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t424242',
  '.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID__ckMd5\tmock-user-checksum',
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${qrCookieSecret}`,
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tbili_jct\t${qrCsrfSecret}`,
  '',
].join('\n');
const qrHeaderNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  '.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t525252',
  '.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID__ckMd5\tmock-header-user-checksum',
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${qrHeaderCookieSecret}`,
  `.bilibili.com\tTRUE\t/\tTRUE\t0\tbili_jct\t${qrHeaderCsrfSecret}`,
  '',
].join('\n');
const instagramNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\t${instagramFileCookieSecret}`,
  `.instagram.com\tTRUE\t/\tTRUE\t0\tcsrftoken\t${instagramFileCsrfSecret}`,
  '',
].join('\n');
const instagramTextNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\t${instagramTextCookieSecret}`,
  `.instagram.com\tTRUE\t/\tTRUE\t0\tcsrftoken\t${instagramTextCsrfSecret}`,
  '.instagram.com\tTRUE\t/\tTRUE\t0\tds_user_id\t424242',
  '',
].join('\n');
const douyinNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `login.douyin.com\tFALSE\t/\tTRUE\t0\tsessionid_ss\t${douyinFileCookieSecret}`,
  '',
].join('\n');
const douyinSidTtNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.douyin.com\tTRUE\t/\tTRUE\t0\tsid_tt\t${douyinSidTtCookieSecret}`,
  '',
].join('\n');
const douyinMixedNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.attacker.invalid\tTRUE\t/\tTRUE\t0\tsessionid\t${douyinForeignCookieSecret}`,
  `.douyin.com\tTRUE\t/\tTRUE\t0\tbad name\t${douyinMalformedCookieSecret}`,
  `login.douyin.com\tTRUE\t/\tTRUE\t0\tsessionid_ss\t${douyinMalformedCookieSecret}`,
  `.douyin.com\tTRUE\t/\tTRUE\t0\tsid_tt\t${douyinSidTtCookieSecret}`,
  '',
].join('\n');
const sanitizedDouyinMixedNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.douyin.com\tTRUE\t/\tTRUE\t0\tsid_tt\t${douyinSidTtCookieSecret}`,
  '',
].join('\n');
const unusableDouyinMixedNetscapeCookies = [
  '# Netscape HTTP Cookie File',
  `.attacker.invalid\tTRUE\t/\tTRUE\t0\tsessionid\t${douyinForeignCookieSecret}`,
  `.douyin.com\tTRUE\t/\tTRUE\t0\tbad name\t${douyinMalformedCookieSecret}`,
  '',
].join('\n');

if (process.env.VDM_TEST_INSTANCE !== '1' || !ALLOWED_DOWNLOAD_ROOT) {
  console.error('拒绝运行：请使用 pnpm test:api 启动隔离测试实例。');
  process.exit(2);
}

const TEST_ROOT = path.dirname(ALLOWED_DOWNLOAD_ROOT);
const TEST_DATABASE_PATH = path.join(TEST_ROOT, 'vdm.db');
const SECRETS_DIR = path.join(TEST_ROOT, 'secrets');
const MANAGED_COOKIE_PATH = path.join(TEST_ROOT, 'secrets', 'bilibili.cookies.txt');
const MANAGED_INSTAGRAM_COOKIE_PATH = path.join(TEST_ROOT, 'secrets', 'instagram.cookies.txt');
const MANAGED_DOUYIN_COOKIE_PATH = path.join(TEST_ROOT, 'secrets', 'douyin.cookies.txt');

const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
};
const section = (t) => console.log(`\n== ${t} ==`);

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return { status: res.status, data: null, headers: res.headers };
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

async function binaryApi(path, body) {
  const res = await fetch(BASE + path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
  if (res.status === 204) return { status: res.status, data: null, headers: res.headers };
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

async function directHttp(requestPath, headers = {}, method = 'GET') {
  const target = new URL(BASE);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: requestPath,
        method,
        headers,
      },
      (res) => {
        res.resume();
        res.once('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      },
    );
    req.once('error', reject);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeout = 20000, interval = 250, desc = '' } = {}) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await fn();
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`waitFor 超时: ${desc || ''} (last=${JSON.stringify(last)})`);
}

const assertStatus = (res, expected, name) =>
  ok(name, res.status === expected, `status=${res.status} 期望=${expected}`);

const BILIBILI_AUTH_STATUS_KEYS = ['browser', 'configured', 'managedBy', 'mode'];

function isSafeBilibiliAuthStatus(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify(BILIBILI_AUTH_STATUS_KEYS) &&
    typeof value.configured === 'boolean' &&
    ['web', 'environment'].includes(value.managedBy) &&
    ['none', 'browser', 'file', 'text'].includes(value.mode) &&
    (value.browser === null || typeof value.browser === 'string')
  );
}

function isSafeInstagramAuthStatus(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify(BILIBILI_AUTH_STATUS_KEYS) &&
    typeof value.configured === 'boolean' &&
    ['web', 'environment'].includes(value.managedBy) &&
    ['none', 'browser', 'file', 'text', 'login'].includes(value.mode) &&
    (value.browser === null || typeof value.browser === 'string')
  );
}

function isSafeDouyinAuthStatus(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify(['browser', 'configured', 'managedBy', 'mode']) &&
    typeof value.configured === 'boolean' &&
    ['web', 'environment'].includes(value.managedBy) &&
    ['none', 'file', 'browser', 'login'].includes(value.mode) &&
    value.browser === null
  );
}

function responseOmitsSensitiveValues(response, values) {
  const serialized = JSON.stringify(response.data ?? null);
  return values.every((value) => !serialized.includes(value));
}

function managedCookieMatches(content, targetPath = MANAGED_COOKIE_PATH) {
  try {
    return fs.lstatSync(targetPath).isFile() && fs.readFileSync(targetPath).equals(content);
  } catch {
    return false;
  }
}

function managedCookieHasPrivateMode(targetPath = MANAGED_COOKIE_PATH) {
  if (process.platform === 'win32') {
    const windowsRoot = process.env.SystemRoot || process.env.WINDIR || String.raw`C:\Windows`;
    const powershellPath = path.join(
      windowsRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const powershellModulePath = path.join(
      windowsRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'Modules',
    );
    const identity = spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
    });
    const currentSid = identity.status === 0
      ? /"(S-\d+(?:-\d+)+)"\s*$/mu.exec(identity.stdout)?.[1]
      : null;
    if (!currentSid) return false;

    const readAcl = (targetPath) => {
      const script = [
        '$ErrorActionPreference = "Stop"',
        '$acl = Get-Acl -LiteralPath $env:VDM_TEST_ACL_PATH',
        '$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object {',
        '  [pscustomobject]@{ identity = $_.IdentityReference.Value; rights = [int64]$_.FileSystemRights; type = [int]$_.AccessControlType; inherited = $_.IsInherited }',
        '})',
        '[pscustomobject]@{ protected = $acl.AreAccessRulesProtected; sddl = $acl.Sddl; fullControl = [int64][System.Security.AccessControl.FileSystemRights]::FullControl; rules = $rules } | ConvertTo-Json -Compress -Depth 4',
      ].join('\n');
      const result = spawnSync(powershellPath, ['-NoProfile', '-NonInteractive', '-Command', script], {
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        env: {
          ...process.env,
          PSModulePath: powershellModulePath,
          VDM_TEST_ACL_PATH: targetPath,
        },
      });
      if (result.status !== 0 || result.error || result.signal) return null;
      try {
        return JSON.parse(result.stdout.trim());
      } catch {
        return null;
      }
    };

    const expectedSids = new Set([currentSid, 'S-1-5-18']);
    const broadSids = new Set(['S-1-1-0', 'S-1-5-4', 'S-1-5-11', 'S-1-5-32-544', 'S-1-5-32-545', 'S-1-5-32-546']);
    const aclChecks = [SECRETS_DIR, targetPath].map((privatePath) => {
      const acl = readAcl(privatePath);
      const pass = acl?.protected === true &&
        typeof acl.sddl === 'string' &&
        Array.isArray(acl.rules) &&
        acl.rules.length === expectedSids.size &&
        acl.rules.every((rule) =>
          expectedSids.has(rule.identity) &&
          !broadSids.has(rule.identity) &&
          rule.type === 0 &&
          rule.inherited === false &&
          rule.rights === acl.fullControl,
        ) &&
        [...expectedSids].every((sid) => acl.rules.some((rule) => rule.identity === sid));
      return { privatePath, pass, acl };
      });
    return aclChecks.every((check) => check.pass);
  }
  try {
    return (fs.statSync(SECRETS_DIR).mode & 0o777) === 0o700 &&
      (fs.statSync(targetPath).mode & 0o777) === 0o600;
  } catch {
    return false;
  }
}

function databaseArtifactsOmitSensitiveValues(values) {
  try {
    const databaseName = path.basename(TEST_DATABASE_PATH);
    return fs.readdirSync(TEST_ROOT)
      .filter((name) => name === databaseName || name.startsWith(`${databaseName}-`))
      .every((name) => {
        const content = fs.readFileSync(path.join(TEST_ROOT, name));
        return values.every((value) => !content.includes(Buffer.from(value, 'utf8')));
      });
  } catch {
    return false;
  }
}

async function errorHandlerForwardsAfterHeadersSent() {
  const { errorHandler } = await import('../server/dist/middleware/errorHandler.js');
  const original = new Error('simulated stream failure');
  let forwarded = false;
  let wroteResponse = false;
  const response = {
    headersSent: true,
    status() {
      wroteResponse = true;
      return this;
    },
    json() {
      wroteResponse = true;
    },
  };
  errorHandler(original, {}, response, (error) => {
    forwarded = error === original;
  });
  return forwarded && !wroteResponse;
}

async function fileManagerCommands() {
  const { fileManagerCommand } = await import('../server/dist/routes/files.js');
  const windowsFile = 'C:\\Video Files\\clip, final.mp4';
  const macFile = '/Users/test/Video Files/clip, final.mp4';
  const linuxFile = '/home/test/Video Files/clip, final.mp4';
  return {
    windowsFile,
    windows: fileManagerCommand(windowsFile, 'win32'),
    macFile,
    mac: fileManagerCommand(macFile, 'darwin'),
    linuxFile,
    linux: fileManagerCommand(linuxFile, 'linux'),
  };
}

let uid = 0;
const mkUrl = (platform, query = '') => {
  uid += 1;
  const base = {
    youtube: 'https://www.youtube.com/watch?v=',
    bilibili: 'https://www.bilibili.com/video/BV',
    vimeo: 'https://vimeo.com/',
    x: 'https://x.com/user/status/',
    tiktok: 'https://www.tiktok.com/@user/video/',
    douyin: 'https://www.douyin.com/video/',
    instagram: 'https://www.instagram.com/reel/',
  };
  const id = platform === 'bilibili'
    ? `1xx${uid}11`
    : platform === 'vimeo'
      ? `${1230000 + uid}`
      : platform === 'douyin'
        ? `700000000000000${String(uid).padStart(4, '0')}`
        : `${1000000 + uid}`;
  const url = `${base[platform]}${id}`;
  if (!query) return url;
  return url + (url.includes('?') ? '&' : '?') + query;
};

async function addTask(url, { resolution = '360p', format = 'mp4' } = {}) {
  return api('/api/tasks', { method: 'POST', body: { url, resolution, format } });
}

async function main() {
  // ---------- 1. 健康检查 & 平台 ----------
  section('1. 健康检查 / 平台列表');
  const health = await api('/api/health');
  assertStatus(health, 200, 'GET /api/health');
  ok('健康状态 ok', health.data?.status === 'ok');
  const healthCsp = health.headers.get('content-security-policy') ?? '';
  ok(
    '所有响应启用防点击劫持、MIME 嗅探及隐私安全头',
    health.headers.get('x-frame-options') === 'DENY' &&
      health.headers.get('x-content-type-options') === 'nosniff' &&
      health.headers.get('referrer-policy') === 'no-referrer' &&
      health.headers.get('x-powered-by') === null &&
      /frame-ancestors 'none'/u.test(healthCsp),
  );
  ok(
    'CSP 允许远程及 data/blob 缩略图媒体但禁止 object',
    /img-src[^;]*data:[^;]*blob:[^;]*http:[^;]*https:/u.test(healthCsp) &&
      /media-src[^;]*blob:[^;]*http:[^;]*https:/u.test(healthCsp) &&
      /object-src 'none'/u.test(healthCsp),
  );
  const indexResponse = await fetch(`${BASE}/`);
  const indexHtml = await indexResponse.text();
  const assetPath = /(?:src|href)="(\/assets\/[^"?]+)"/u.exec(indexHtml)?.[1];
  ok(
    '入口 HTML 禁止陈旧缓存',
    indexResponse.ok && indexResponse.headers.get('cache-control') === 'no-cache',
  );
  const assetResponse = assetPath ? await fetch(new URL(assetPath, BASE)) : null;
  ok(
    '带哈希的前端资源使用长期不可变缓存',
    Boolean(
      assetResponse?.ok &&
      /(?:^|,)\s*public\b/u.test(assetResponse.headers.get('cache-control') ?? '') &&
      /\bmax-age=31536000\b/u.test(assetResponse.headers.get('cache-control') ?? '') &&
      /\bimmutable\b/u.test(assetResponse.headers.get('cache-control') ?? ''),
    ),
    assetPath ?? '未在 index.html 中找到构建资源',
  );
  ok('流式响应出错后不重复写响应头', await errorHandlerForwardsAfterHeadersSent());
  const fileManager = await fileManagerCommands();
  ok(
    'Windows 资源管理器参数可正确处理空格和逗号',
    path.win32.isAbsolute(fileManager.windows.command) &&
      path.win32.basename(fileManager.windows.command).toLowerCase() === 'explorer.exe' &&
      fileManager.windows.args.length === 1 &&
      fileManager.windows.args[0] === path.win32.dirname(fileManager.windowsFile),
  );
  ok(
    'macOS Finder 定位具体文件',
    fileManager.mac.command === 'open' &&
      fileManager.mac.args[0] === '-R' &&
      fileManager.mac.args[1] === fileManager.macFile,
  );
  ok(
    'Linux 文件管理器打开视频父目录',
    fileManager.linux.command === 'xdg-open' &&
      fileManager.linux.args[0] === path.dirname(fileManager.linuxFile),
  );
  const rebound = await directHttp('/api/settings', { Host: 'evil.example', Origin: 'http://evil.example' });
  ok('无令牌本机服务拒绝 DNS rebinding Host', rebound.status === 403, `status=${rebound.status}`);
  const serviceUrl = new URL(BASE);
  const servicePort = serviceUrl.port || (serviceUrl.protocol === 'https:' ? '443' : '80');
  const loopbackHost = `127.0.0.1:${servicePort}`;
  const loopbackAliasOrigin = `http://localhost:${servicePort}`;
  const loopbackAlias = await directHttp('/api/settings', {
    Host: loopbackHost,
    Origin: loopbackAliasOrigin,
  });
  ok(
    '同端口 localhost/127.0.0.1 别名来源可访问',
    loopbackAlias.status === 200 && loopbackAlias.headers['access-control-allow-origin'] === loopbackAliasOrigin,
    `status=${loopbackAlias.status}`,
  );
  const loopbackPreflight = await directHttp(
    '/api/settings',
    {
      Host: loopbackHost,
      Origin: loopbackAliasOrigin,
      'Access-Control-Request-Method': 'GET',
    },
    'OPTIONS',
  );
  ok(
    '同端口本机别名 CORS 预检通过',
    loopbackPreflight.status === 204 &&
      loopbackPreflight.headers['access-control-allow-origin'] === loopbackAliasOrigin,
    `status=${loopbackPreflight.status}`,
  );
  const otherPort = servicePort === '65535' ? '65534' : String(Number(servicePort) + 1);
  const crossPortOrigin = `http://localhost:${otherPort}`;
  const crossPort = await directHttp('/api/settings', { Host: loopbackHost, Origin: crossPortOrigin });
  ok('不同端口的本机来源仍被拒绝', crossPort.status === 403, `status=${crossPort.status}`);
  const crossSchemeOrigin = `https://localhost:${servicePort}`;
  const crossScheme = await directHttp('/api/settings', { Host: loopbackHost, Origin: crossSchemeOrigin });
  ok('不同协议的本机来源仍被拒绝', crossScheme.status === 403, `status=${crossScheme.status}`);
  const malformedOrigin = await directHttp('/api/settings', {
    Host: loopbackHost,
    Origin: 'http://localhost:5173/path',
  });
  ok('非标准 Origin 不会规范化后命中白名单', malformedOrigin.status === 403, `status=${malformedOrigin.status}`);
  const proxiedOrigin = `http://vdm.local:${servicePort}`;
  const browserReportedSameOrigin = await directHttp('/api/settings', {
    Host: loopbackHost,
    Origin: proxiedOrigin,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
  });
  ok(
    '浏览器确认同源时允许代理改写 Host',
    browserReportedSameOrigin.status === 200 &&
      browserReportedSameOrigin.headers['access-control-allow-origin'] === proxiedOrigin,
    `status=${browserReportedSameOrigin.status}`,
  );
  const browserReportedCrossSite = await directHttp('/api/settings', {
    Host: loopbackHost,
    Origin: proxiedOrigin,
    'Sec-Fetch-Site': 'cross-site',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
  });
  ok('浏览器标记跨站的来源仍被拒绝', browserReportedCrossSite.status === 403, `status=${browserReportedCrossSite.status}`);
  const incompleteFetchMetadata = await directHttp('/api/settings', {
    Host: loopbackHost,
    Origin: proxiedOrigin,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
  });
  ok('Fetch Metadata 不完整时仍被拒绝', incompleteFetchMetadata.status === 403, `status=${incompleteFetchMetadata.status}`);
  const opaqueOrigin = await directHttp('/api/settings', {
    Host: loopbackHost,
    Origin: 'null',
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
  });
  ok('Origin null 不能通过同源元数据放行', opaqueOrigin.status === 403, `status=${opaqueOrigin.status}`);
  const spoofedHost = await directHttp('/api/settings', {
    Host: 'evil.example',
    Origin: proxiedOrigin,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
  });
  ok('Fetch Metadata 不能绕过 Host 防护', spoofedHost.status === 403, `status=${spoofedHost.status}`);
  const sameOriginNavigation = await directHttp('/api/settings', {
    Host: loopbackHost,
    Origin: proxiedOrigin,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Dest': 'document',
  });
  ok('同源导航元数据不能绕过 API 来源校验', sameOriginNavigation.status === 403, `status=${sameOriginNavigation.status}`);
  const platforms = await api('/api/parse/platforms');
  if (platforms.data?.mode !== 'simulator') {
    throw new Error(`拒绝运行：测试服务必须使用 simulator，当前为 ${platforms.data?.mode ?? 'unknown'}`);
  }
  ok('平台列表返回', platforms.status === 200 && Array.isArray(platforms.data?.platforms));
  const expectedPlatforms = [
    { id: 'youtube', name: 'YouTube' },
    { id: 'bilibili', name: 'Bilibili' },
    { id: 'vimeo', name: 'Vimeo' },
    { id: 'x', name: 'X (Twitter)' },
    { id: 'tiktok', name: 'TikTok' },
    { id: 'douyin', name: '抖音' },
    { id: 'instagram', name: 'Instagram' },
  ];
  const byPlatformId = (left, right) => left.id.localeCompare(right.id);
  const actualPlatforms = Array.isArray(platforms.data?.platforms)
    ? [...platforms.data.platforms].sort(byPlatformId)
    : [];
  ok(
    '平台列表返回完整且名称准确的 7 平台集合',
    JSON.stringify(actualPlatforms) === JSON.stringify([...expectedPlatforms].sort(byPlatformId)),
    JSON.stringify(platforms.data?.platforms),
  );

  // ---------- 2. URL 校验 & 平台识别 ----------
  section('2. URL 校验 & 平台识别');
  const bad1 = await api('/api/parse', { method: 'POST', body: { url: 'not a url' } });
  ok('无效 URL 被拒绝', bad1.status === 400 && bad1.data?.error?.code === 'INVALID_URL');
  const bad2 = await api('/api/parse', { method: 'POST', body: { url: 'https://example.com/watch?v=1' } });
  ok('不支持的平台被拒绝', bad2.status === 400 && bad2.data?.error?.code === 'UNSUPPORTED_PLATFORM');
  const yt = await api('/api/parse', { method: 'POST', body: { url: mkUrl('youtube') } });
  ok('YouTube 解析成功', yt.status === 200 && yt.data?.platform === 'youtube');
  ok('返回标题', !!yt.data?.title, yt.data?.title?.slice(0, 30));
  ok('返回作者/时长/分辨率', !!yt.data?.author && Array.isArray(yt.data?.availableResolutions), `${yt.data?.availableResolutions?.length} 分辨率`);
  ok('返回格式列表', Array.isArray(yt.data?.availableFormats) && yt.data.availableFormats.length > 0);
  const bare = await api('/api/parse', { method: 'POST', body: { url: 'www.youtube.com/watch?v=xyz' } });
  ok('裸域名自动补全协议', bare.status === 200 && bare.data?.platform === 'youtube');
  const douyinVideoId = '7512345678901234567';
  const douyinUrl = `https://www.douyin.com/video/${douyinVideoId}`;
  const douyinDirect = await api('/api/parse', { method: 'POST', body: { url: douyinUrl } });
  ok(
    '抖音视频直链解析为独立平台',
    douyinDirect.status === 200 &&
      douyinDirect.data?.platform === 'douyin' &&
      douyinDirect.data?.platformName === '抖音' &&
      douyinDirect.data?.webpageUrl === douyinUrl,
  );
  const douyinShortUrl = 'https://v.douyin.com/AbC_1234/';
  const douyinShareText =
    `复制打开抖音，看看【创作者的作品】 ${douyinShortUrl}?from_ssr=copy&utm_source=share。`;
  const douyinShare = await api('/api/parse', {
    method: 'POST',
    body: { url: douyinShareText },
  });
  ok(
    '抖音分享文案提取短链并清理跟踪参数',
    douyinShare.status === 200 &&
      douyinShare.data?.platform === 'douyin' &&
      douyinShare.data?.webpageUrl === douyinShortUrl,
    douyinShare.data?.webpageUrl,
  );
  const douyinShareTask = await api('/api/tasks', {
    method: 'POST',
    body: { url: douyinShareText, resolution: '360p', format: 'mp4' },
  });
  ok(
    '抖音整段分享文案可直接创建短链任务',
    douyinShareTask.status === 201 &&
      douyinShareTask.data?.platform === 'douyin' &&
      douyinShareTask.data?.platformName === '抖音' &&
      douyinShareTask.data?.url === douyinShortUrl &&
      !!douyinShareTask.data?.id,
    JSON.stringify(douyinShareTask.data),
  );
  const douyinShareDone = await waitFor(async () => {
    if (!douyinShareTask.data?.id) return null;
    const task = (await api(`/api/tasks/${douyinShareTask.data.id}`)).data;
    return task?.status === 'completed' ? task : null;
  }, { desc: '抖音分享短链任务完成', timeout: 30000 });
  ok(
    '抖音分享短链任务完成并保留独立平台',
    douyinShareDone.platform === 'douyin' &&
      douyinShareDone.platformName === '抖音' &&
      douyinShareDone.url === douyinShortUrl &&
      !!douyinShareDone.filePath,
  );
  const douyinShareHistory = await api('/api/history?platform=douyin&pageSize=100');
  ok(
    '抖音分享短链完成任务进入独立历史记录',
    douyinShareHistory.status === 200 &&
      douyinShareHistory.data?.items?.some(
        (task) =>
          task.id === douyinShareTask.data.id &&
          task.url === douyinShortUrl &&
          task.platform === 'douyin' &&
          task.platformName === '抖音' &&
          task.status === 'completed',
      ),
  );
  const douyinModal = await api('/api/parse', {
    method: 'POST',
    body: {
      url: `https://www.douyin.com/user/example?modal_id=${douyinVideoId}&previous_page=web_code_link`,
    },
  });
  ok(
    '抖音 modal_id 分享页在联网前规范为视频直链',
    douyinModal.status === 200 && douyinModal.data?.webpageUrl === douyinUrl,
    douyinModal.data?.webpageUrl,
  );
  const douyinLegacy = await api('/api/parse', {
    method: 'POST',
    body: { url: `https://www.iesdouyin.com/share/video/${douyinVideoId}/?region=CN` },
  });
  ok(
    '抖音旧版分享链接在联网前规范为官方视频直链',
    douyinLegacy.status === 200 && douyinLegacy.data?.webpageUrl === douyinUrl,
    douyinLegacy.data?.webpageUrl,
  );
  const bilibiliUrl = 'https://www.bilibili.com/video/BV1VwgM6gE5J/';
  const bilibiliShare = await api('/api/parse', {
    method: 'POST',
    body: {
      url: `【【牢猫TV】来感受下"弱势干员"的推进力】 ${bilibiliUrl}?share_source=copy_web&vd_source=865bdc20c252e8813efddef89c804306`,
    },
  });
  ok(
    'Bilibili 分享文案自动提取并清理跟踪参数',
    bilibiliShare.status === 200 &&
      bilibiliShare.data?.platform === 'bilibili' &&
      bilibiliShare.data?.webpageUrl === bilibiliUrl,
    bilibiliShare.data?.webpageUrl,
  );
  ok(
    'Bilibili 元数据保留 4K60 与 1080p60 质量档',
    bilibiliShare.data?.availableResolutions?.includes('2160p60') &&
      bilibiliShare.data?.availableResolutions?.includes('1080p60'),
    bilibiliShare.data?.availableResolutions?.join(', '),
  );
  const supportedAfterUnrelated = await api('/api/parse', {
    method: 'POST',
    body: {
      url: `说明 https://example.com/source\n视频 ${bilibiliUrl}?p=2&utm_source=share。复制后打开`,
    },
  });
  ok(
    '忽略无关链接并保留视频功能参数',
    supportedAfterUnrelated.status === 200 &&
      supportedAfterUnrelated.data?.webpageUrl === `${bilibiliUrl}?p=2`,
    supportedAfterUnrelated.data?.webpageUrl,
  );
  const embeddedBare = await api('/api/parse', {
    method: 'POST',
    body: { url: `分享 ${bilibiliUrl.replace('https://', '')} 复制打开` },
  });
  ok(
    '分享文案中的裸域名自动补全协议',
    embeddedBare.status === 200 && embeddedBare.data?.webpageUrl === bilibiliUrl,
    embeddedBare.data?.webpageUrl,
  );
  const deceptiveHost = await api('/api/parse', {
    method: 'POST',
    body: { url: '分享 https://www.bilibili.com.evil.example/video/BV1VwgM6gE5J/' },
  });
  ok(
    '相似域名不能冒充受支持平台',
    deceptiveHost.status === 400 && deceptiveHost.data?.error?.code === 'UNSUPPORTED_PLATFORM',
  );
  for (const unsafeDouyinUrl of [
    'https://v.douyin.com.evil.example/AbC_1234/',
    'https://evil-douyin.com/video/7512345678901234567',
    'https://www.douyin.com/user/example',
    'https://www.iesdouyin.com/share/user/7512345678901234567',
    'https://www.douyin.com/video/7512345678901234567?modal_id=7599999999999999999',
  ]) {
    const unsafeDouyin = await api('/api/parse', { method: 'POST', body: { url: unsafeDouyinUrl } });
    ok(
      `拒绝非官方或非视频抖音链接 ${new URL(unsafeDouyinUrl).hostname}`,
      unsafeDouyin.status === 400 && unsafeDouyin.data?.error?.code === 'UNSUPPORTED_PLATFORM',
    );
  }
  const parserMismatch = await api('/api/parse', {
    method: 'POST',
    body: { url: String.raw`https://b23.tv\@evil.example/video` },
  });
  ok(
    '拒绝不同 URL 解析器可能产生歧义的反斜杠链接',
    parserMismatch.status === 400 && parserMismatch.data?.error?.code === 'INVALID_URL',
  );
  const credentialUrl = await api('/api/parse', {
    method: 'POST',
    body: { url: 'https://source.example@www.bilibili.com/video/BV1VwgM6gE5J/' },
  });
  ok(
    '拒绝包含用户信息的视频链接',
    credentialUrl.status === 400 && credentialUrl.data?.error?.code === 'INVALID_URL',
  );
  const nonDefaultPort = await api('/api/parse', {
    method: 'POST',
    body: { url: 'https://www.bilibili.com:444/video/BV1VwgM6gE5J/' },
  });
  ok(
    '拒绝受支持域名的非默认端口',
    nonDefaultPort.status === 400 && nonDefaultPort.data?.error?.code === 'INVALID_URL',
  );
  const disguisedSchemeValues = [
    'ftp://b23.tv/video',
    'javascript:b23.tv/video',
    '//b23.tv/video',
    String.raw`https:\\b23.tv/video`,
    'https://b23.tv/video,https://evil.example/',
  ];
  const disguisedSchemeResults = await Promise.all(
    disguisedSchemeValues.map((url) => api('/api/parse', { method: 'POST', body: { url } })),
  );
  ok(
    '非 HTTP(S) 包装与同一 token 内的嵌套协议不会被升级为视频链接',
    disguisedSchemeResults.every(
      (result) => result.status === 400 && result.data?.error?.code === 'INVALID_URL',
    ),
  );
  const nestedSupportedUrl = await api('/api/parse', {
    method: 'POST',
    body: { url: 'https://evil.example/?next=https://b23.tv/video' },
  });
  ok(
    '不从不受支持 URL 的参数中提取嵌套视频链接',
    nestedSupportedUrl.status === 400 && nestedSupportedUrl.data?.error?.code === 'INVALID_URL',
  );
  const nullBodyResponse = await fetch(BASE + '/api/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'null',
  });
  ok('null JSON 返回 400', nullBodyResponse.status === 400);
  const emptyBodyResponse = await fetch(BASE + '/api/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  ok('空 JSON 请求返回 400', emptyBodyResponse.status === 400);
  const malformedResponse = await fetch(BASE + '/api/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"url":',
  });
  const malformedBody = await malformedResponse.json().catch(() => ({}));
  ok('畸形 JSON 返回结构化 400', malformedResponse.status === 400 && malformedBody?.error?.code === 'BAD_REQUEST');
  const oversizedResponse = await fetch(BASE + '/api/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'x'.repeat(2 * 1024 * 1024 + 1) }),
  });
  const oversizedBody = await oversizedResponse.json().catch(() => ({}));
  ok('超大 JSON 返回结构化 413', oversizedResponse.status === 413 && oversizedBody?.error?.code === 'PAYLOAD_TOO_LARGE');

  // ---------- 3. 任务创建 & 重复检测 ----------
  section('3. 任务创建 & 重复检测');
  const validationSettings = await api('/api/settings');
  const outsideSaveDir = path.resolve(validationSettings.data.saveDir, '..', 'outside-download-root');
  const badFormat = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('youtube'), resolution: '1080p', format: '../../exe' },
  });
  ok('非法下载格式被拒绝', badFormat.status === 400 && badFormat.data?.error?.code === 'BAD_REQUEST');
  const badResolution = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('youtube'), resolution: '../1080p', format: 'mp4' },
  });
  ok('非法分辨率被拒绝', badResolution.status === 400 && badResolution.data?.error?.code === 'BAD_REQUEST');
  const conflictingAudio = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('youtube'), resolution: 'audio only', format: 'mp4' },
  });
  ok('仅音频分辨率拒绝视频格式', conflictingAudio.status === 400 && conflictingAudio.data?.error?.code === 'BAD_REQUEST');
  const conflictingVideo = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('youtube'), resolution: '1080p', format: 'mp3' },
  });
  ok('视频分辨率拒绝音频格式', conflictingVideo.status === 400 && conflictingVideo.data?.error?.code === 'BAD_REQUEST');
  const badSaveDir = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('youtube'), resolution: '1080p', format: 'mp4', saveDir: outsideSaveDir },
  });
  ok('下载根目录外路径被拒绝', badSaveDir.status === 400 && badSaveDir.data?.error?.code === 'PATH_NOT_ALLOWED');
  const outsideTarget = path.resolve(validationSettings.data.saveDir, '..', 'outside-link-target');
  const escapeLink = path.join(validationSettings.data.saveDir, 'escape-link');
  fs.mkdirSync(validationSettings.data.saveDir, { recursive: true });
  fs.mkdirSync(outsideTarget, { recursive: true });
  fs.symlinkSync(outsideTarget, escapeLink, process.platform === 'win32' ? 'junction' : 'dir');
  const linkedSaveDir = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('youtube'), resolution: '1080p', format: 'mp4', saveDir: escapeLink },
  });
  ok('指向根目录外的链接目录被拒绝', linkedSaveDir.status === 400 && linkedSaveDir.data?.error?.code === 'PATH_NOT_ALLOWED');
  const unknownTaskField = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('youtube'), resolution: '1080p', format: 'mp4', command: '--exec' },
  });
  ok('任务未知字段被拒绝', unknownTaskField.status === 400 && unknownTaskField.data?.error?.code === 'BAD_REQUEST');
  const malformedSourceFormat = await api('/api/tasks', {
    method: 'POST',
    body: {
      url: mkUrl('youtube'),
      resolution: '360p',
      format: 'mp4',
      sourceFormatId: '../untrusted',
    },
  });
  ok(
    '非法预览格式锁被拒绝',
    malformedSourceFormat.status === 400 && malformedSourceFormat.data?.error?.code === 'BAD_REQUEST',
  );

  const foreignPlatformSourceLock = await api('/api/tasks', {
    method: 'POST',
    body: {
      url: mkUrl('youtube'),
      resolution: '360p',
      format: 'mp4',
      sourceFormatId: 'douyin-web-360-h264-fixture',
    },
  });
  ok(
    '非抖音任务不能注入客户端格式锁',
    foreignPlatformSourceLock.status === 400 &&
      foreignPlatformSourceLock.data?.error?.code === 'BAD_REQUEST',
  );

  const nonWebDouyinSourceLock = await api('/api/tasks', {
    method: 'POST',
    body: {
      url: mkUrl('douyin'),
      resolution: '360p',
      format: 'mp4',
      sourceFormatId: '360-30-mp4',
    },
  });
  ok(
    '抖音任务只接受网页解析器生成的格式锁',
    nonWebDouyinSourceLock.status === 400 &&
      nonWebDouyinSourceLock.data?.error?.code === 'BAD_REQUEST',
  );

  const staleDouyinSourceLock = await api('/api/tasks', {
    method: 'POST',
    body: {
      url: mkUrl('douyin'),
      resolution: '360p',
      format: 'mp4',
      sourceFormatId: 'douyin-web-360-h264-missing',
    },
  });
  const staleSourceDone = await waitFor(async () => {
    if (!staleDouyinSourceLock.data?.id) return null;
    const task = (await api(`/api/tasks/${staleDouyinSourceLock.data.id}`)).data;
    return task?.status === 'failed' ? task : null;
  }, { desc: '过期或不匹配的预览格式锁明确失败' });
  ok(
    '预览格式锁不匹配时不静默降级',
    staleDouyinSourceLock.status === 201 &&
      staleSourceDone.filePath === null &&
      /所选画质或格式不可用/.test(staleSourceDone.error ?? ''),
    staleSourceDone.error,
  );

  const urlA = mkUrl('youtube');
  const created = await addTask(urlA, { resolution: '1080p' });
  ok('任务创建成功', created.status === 201 && created.data?.id);
  ok('状态为 waiting/parsing', ['waiting', 'parsing'].includes(created.data?.status), created.data?.status);
  const dup = await addTask(urlA);
  ok('重复任务被拒绝', dup.status === 409 && dup.data?.error?.code === 'DUPLICATE_TASK');

  const unavailable = await addTask(mkUrl('youtube'), { resolution: '4320p60' });
  const unavailableDone = await waitFor(async () => {
    const task = (await api(`/api/tasks/${unavailable.data.id}`)).data;
    return task?.status === 'failed' ? task : null;
  }, { desc: '不存在的显式画质被拒绝' });
  ok(
    '显式画质不存在时失败且不静默降级',
    unavailableDone.filePath === null && /所选画质或格式不可用/.test(unavailableDone.error ?? ''),
    unavailableDone.error,
  );

  const unavailableContainer = await addTask(mkUrl('youtube'), {
    resolution: '360p',
    format: 'mov',
  });
  const unavailableContainerDone = await waitFor(async () => {
    const task = (await api(`/api/tasks/${unavailableContainer.data.id}`)).data;
    return task?.status === 'failed' ? task : null;
  }, { desc: '存在画质但容器组合不存在时返回 FORMAT_UNAVAILABLE' });
  ok(
    '存在 360p 画质但 MOV 容器不可用时失败且不静默生成 MP4',
    unavailableContainerDone.resolution === '360p' &&
      unavailableContainerDone.format === 'mov' &&
      unavailableContainerDone.filePath === null &&
      /所选画质或格式不可用/.test(unavailableContainerDone.error ?? ''),
    unavailableContainerDone.error,
  );

  const forgedUrl = mkUrl('vimeo');
  const forged = await api('/api/tasks', {
    method: 'POST',
    body: {
      url: forgedUrl,
      resolution: '360p',
      format: 'mp4',
      meta: { title: '伪造标题', simulated: false, webpageUrl: 'https://example.com/forged' },
    },
  });
  await waitFor(async () => {
    const task = (await api(`/api/tasks/${forged.data.id}`)).data;
    return task?.status === 'completed' ? task : null;
  }, { desc: '伪造元数据任务完成', timeout: 30000 });
  const forgedDone = (await api(`/api/tasks/${forged.data.id}`)).data;
  ok('客户端元数据不受信任', forgedDone.title !== '伪造标题' && forgedDone.simulated === true);

  const allowedTaskDir = path.join(ALLOWED_DOWNLOAD_ROOT, 'nested');
  const allowedCreated = await api('/api/tasks', {
    method: 'POST',
    body: { url: mkUrl('douyin'), resolution: '360p', format: 'mp4', saveDir: allowedTaskDir },
  });
  ok('显式允许的额外下载目录可创建任务', allowedCreated.status === 201 && !!allowedCreated.data?.id);
  const allowedDone = await waitFor(async () => {
    const task = (await api(`/api/tasks/${allowedCreated.data.id}`)).data;
    return task?.status === 'completed' ? task : null;
  }, { desc: '额外允许目录任务完成', timeout: 30000 });
  ok(
    '额外允许目录抖音任务完成并保持独立平台',
    allowedDone.status === 'completed' &&
      allowedDone.platform === 'douyin' &&
      allowedDone.platformName === '抖音',
  );
  // Match the server's native realpath representation. Windows runners may
  // expose the temporary directory through an 8.3 short name (RUNNER~1),
  // while native realpath expands it to the long user profile name.
  const allowedRootReal = fs.realpathSync.native(ALLOWED_DOWNLOAD_ROOT);
  const allowedFileReal = fs.realpathSync.native(allowedDone.filePath);
  const allowedFileRelative = path.relative(allowedRootReal, allowedFileReal);
  const fileIsWithinAllowedRoot =
    allowedFileRelative !== '' &&
    !path.isAbsolute(allowedFileRelative) &&
    allowedFileRelative !== '..' &&
    !allowedFileRelative.startsWith(`..${path.sep}`);
  ok(
    '完成文件实际落在额外允许目录',
    fileIsWithinAllowedRoot && fs.statSync(allowedFileReal).isFile(),
    allowedFileReal,
  );

  // ---------- 4. 任务列表 & 详情 ----------
  section('4. 任务列表 & 详情');
  const list = await api('/api/tasks');
  ok('任务列表返回', list.status === 200 && Array.isArray(list.data?.items));
  const detail = await api(`/api/tasks/${created.data.id}`);
  ok('任务详情返回', detail.status === 200 && detail.data?.id === created.data.id);

  // ---------- 5. 下载执行 & 进度 ----------
  section('5. 下载执行 & 进度');
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${created.data.id}`)).data;
    return t?.status === 'downloading' ? t : null;
  }, { desc: '进入下载状态' });
  const prog = await waitFor(async () => {
    const t = (await api(`/api/tasks/${created.data.id}`)).data;
    return t && t.progress > 0 ? t : null;
  }, { desc: '出现进度' });
  ok('进度实时更新', prog.progress > 0 && prog.speedBytesPerSec > 0, `progress=${prog.progress?.toFixed(1)}% speed=${Math.round(prog.speedBytesPerSec)}B/s`);
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${created.data.id}`)).data;
    return t?.status === 'completed' ? t : null;
  }, { desc: '下载完成', timeout: 30000 });
  const done = (await api(`/api/tasks/${created.data.id}`)).data;
  ok('下载完成', done.status === 'completed' && done.progress === 100);
  ok('记录文件路径', !!done.filePath, done.filePath);
  ok('文件名使用完整任务 ID 防碰撞', done.filePath?.includes(done.id), done.filePath);
  ok('记录文件大小', done.fileSizeBytes > 0, `${done.fileSizeBytes} bytes`);

  // ---------- 6. 暂停 / 继续 / 取消 ----------
  section('6. 暂停 / 继续 / 取消');
  const bigUrl = mkUrl('youtube');
  const big = await addTask(bigUrl, { resolution: '2160p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${big.data.id}`)).data;
    return t && t.status === 'downloading' && t.progress > 3 ? t : null;
  }, { desc: '大文件进入下载' });
  await api(`/api/tasks/${big.data.id}/pause`, { method: 'POST' });
  const pausedTask = await waitFor(async () => {
    const t = (await api(`/api/tasks/${big.data.id}`)).data;
    return t?.status === 'paused' ? t : null;
  }, { desc: '暂停生效' });
  ok('暂停成功', pausedTask?.status === 'paused');
  await api(`/api/tasks/${big.data.id}/resume`, { method: 'POST' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${big.data.id}`)).data;
    return t?.status === 'completed' ? t : null;
  }, { desc: '继续后完成', timeout: 40000 });
  ok('继续下载成功', ((await api(`/api/tasks/${big.data.id}`)).data)?.status === 'completed');

  const cancelUrl = mkUrl('vimeo');
  const c = await addTask(cancelUrl, { resolution: '2160p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${c.data.id}`)).data;
    return t && t.status === 'downloading' && t.progress > 2 ? t : null;
  }, { desc: '取消目标进入下载' });
  await api(`/api/tasks/${c.data.id}/cancel`, { method: 'POST' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${c.data.id}`)).data;
    return t?.status === 'cancelled' ? t : null;
  }, { desc: '取消生效' });
  ok('取消成功', ((await api(`/api/tasks/${c.data.id}`)).data)?.status === 'cancelled');

  // ---------- 7. 失败 & 重试 ----------
  section('7. 失败原因 & 重试');
  const failNet = await addTask(mkUrl('youtube', 'vdm_fail=network'), { resolution: '360p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${failNet.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '网络失败(含自动重试)', timeout: 30000 });
  const failedNet = (await api(`/api/tasks/${failNet.data.id}`)).data;
  ok('自动重试后失败', failedNet.retryCount >= 2, `retryCount=${failedNet.retryCount}`);
  ok('失败原因明确', /网络/.test(failedNet.error ?? ''), failedNet.error);
  const manualRetry = await api(`/api/tasks/${failNet.data.id}/retry`, { method: 'POST' });
  ok('重试会清空旧终态时间', manualRetry.data?.completedAt === null && manualRetry.data?.startedAt === null);
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${failNet.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '手动重试后再次失败', timeout: 30000 });
  ok('手动重试可执行', ((await api(`/api/tasks/${failNet.data.id}`)).data)?.retryCount >= 1);

  const failDisk = await addTask(mkUrl('bilibili', 'vdm_fail=disk'), { resolution: '360p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${failDisk.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '磁盘失败' });
  ok('磁盘空间不足提示', /磁盘/.test((await api(`/api/tasks/${failDisk.data.id}`)).data?.error ?? ''));

  const fail404 = await addTask(mkUrl('instagram', 'vdm_fail=notfound'), { resolution: '360p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${fail404.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '视频不存在失败' });
  ok('视频不存在提示', /视频不存在|不存在/.test((await api(`/api/tasks/${fail404.data.id}`)).data?.error ?? ''));

  // ---------- 8. 文件管理 ----------
  section('8. 文件管理');
  ok('任务删除仅删记录', (await api(`/api/tasks/${created.data.id}`, { method: 'DELETE' })).status === 204);
  const delFileTask = await addTask(mkUrl('vimeo'), { resolution: '360p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${delFileTask.data.id}`)).data;
    return t?.status === 'completed' ? t : null;
  }, { desc: '文件管理目标完成', timeout: 30000 });
  const fileTaskBeforeDelete = (await api(`/api/tasks/${delFileTask.data.id}`)).data;
  const fileResponse = await fetch(`${BASE}/api/files/${encodeURIComponent(delFileTask.data.id)}/download`);
  const fileBytes = fileResponse.ok ? (await fileResponse.arrayBuffer()).byteLength : 0;
  ok(
    '按任务 ID 下载文件',
    fileResponse.status === 200 && /attachment/i.test(fileResponse.headers.get('content-disposition') ?? '') && fileBytes === fileTaskBeforeDelete.fileSizeBytes,
    `status=${fileResponse.status} bytes=${fileBytes}`,
  );
  const legacyOpen = await api('/api/files/open', { method: 'POST', body: { path: fileTaskBeforeDelete.filePath } });
  ok('旧的任意路径打开接口被拒绝', legacyOpen.status === 400 && legacyOpen.data?.error?.code === 'BAD_REQUEST');
  const delFile = await api(`/api/tasks/${delFileTask.data.id}/file`, { method: 'DELETE' });
  ok('删除文件接口', delFile.status === 200 && delFile.data?.filePath === null, 'filePath 已清空');

  // ---------- 9. 历史记录 ----------
  section('9. 历史记录');
  const hist = await api('/api/history');
  ok('历史列表返回', hist.status === 200 && Array.isArray(hist.data?.items));
  const histYt = await api('/api/history?platform=youtube');
  ok('按平台筛选', histYt.status === 200 && histYt.data.items.every((t) => t.platform === 'youtube'));
  const histDouyin = await api('/api/history?platform=douyin');
  ok(
    '抖音历史记录独立筛选',
    histDouyin.status === 200 &&
      histDouyin.data.items.length > 0 &&
      histDouyin.data.items.every((task) => task.platform === 'douyin' && task.platformName === '抖音'),
  );
  const histDone = await api('/api/history?status=completed');
  ok('按状态筛选', histDone.status === 200 && histDone.data.items.every((t) => t.status === 'completed'));
  const histSearch = await api('/api/history?search=' + encodeURIComponent('演示'));
  ok('按名称搜索', histSearch.status === 200);
  const histSort = await api('/api/history?sort=fileSize&order=asc');
  ok('按文件大小排序', histSort.status === 200 && Array.isArray(histSort.data.items));
  const badPage = await api('/api/history?page=foo');
  ok('非法分页返回 400', badPage.status === 400 && badPage.data?.error?.code === 'BAD_REQUEST');
  const repeatedPage = await api('/api/history?page=1&page=2');
  ok('重复分页参数返回 400', repeatedPage.status === 400 && repeatedPage.data?.error?.code === 'BAD_REQUEST');
  const oversizedPage = await api('/api/history?pageSize=101');
  ok('过大分页返回 400', oversizedPage.status === 400 && oversizedPage.data?.error?.code === 'BAD_REQUEST');
  const badSort = await api('/api/history?sort=unknown');
  ok('非法排序字段返回 400', badSort.status === 400 && badSort.data?.error?.code === 'BAD_REQUEST');

  // ---------- 10. Dashboard 统计 ----------
  section('10. Dashboard 统计');
  const dash = await api('/api/stats');
  ok('统计返回', dash.status === 200);
  ok('包含累计任务', typeof dash.data?.totalTasks === 'number' && dash.data.totalTasks >= 1, `total=${dash.data?.totalTasks}`);
  ok('包含成功率', typeof dash.data?.successRate === 'number');
  ok('包含平台分布', Array.isArray(dash.data?.byPlatform));
  ok(
    'Dashboard 单独统计抖音任务',
    dash.data?.byPlatform?.some(
      (entry) => entry.platform === 'douyin' && entry.platformName === '抖音' && entry.count > 0,
    ),
  );
  ok('包含每日下载量', Array.isArray(dash.data?.dailyDownloads) && dash.data.dailyDownloads.length === 14);
  ok('包含最近任务', Array.isArray(dash.data?.recentTasks));

  // ---------- 11. 设置 & 系统 ----------
  section('11. 设置 & 系统');
  const set0 = await api('/api/settings');
  ok('读取设置', set0.status === 200 && typeof set0.data?.maxConcurrent === 'number');
  const set1 = await api('/api/settings', { method: 'PUT', body: { maxConcurrent: 5, autoRetry: 1, theme: 'dark' } });
  ok('更新设置', set1.status === 200 && set1.data?.maxConcurrent === 5 && set1.data?.theme === 'dark');
  const invalidSettings = await api('/api/settings', { method: 'PUT', body: { maxConcurrent: 99 } });
  ok('越界设置被拒绝', invalidSettings.status === 400 && invalidSettings.data?.error?.code === 'BAD_REQUEST');
  const incompatibleSettings = await api('/api/settings', { method: 'PUT', body: { downloadQuality: 'audio only' } });
  ok('冲突的默认音视频组合被拒绝', incompatibleSettings.status === 400 && incompatibleSettings.data?.error?.code === 'BAD_REQUEST');
  const unknownSetting = await api('/api/settings', { method: 'PUT', body: { shellCommand: 'calc' } });
  ok('设置未知字段被拒绝', unknownSetting.status === 400 && unknownSetting.data?.error?.code === 'BAD_REQUEST');
  const outsideSetting = await api('/api/settings', { method: 'PUT', body: { saveDir: outsideSaveDir } });
  ok('设置中的越界目录被拒绝', outsideSetting.status === 400 && outsideSetting.data?.error?.code === 'PATH_NOT_ALLOWED');
  const set2 = await api('/api/settings', { method: 'PUT', body: set0.data });
  ok('还原设置', set2.data?.maxConcurrent === set0.data?.maxConcurrent && set2.data?.autoRetry === set0.data?.autoRetry);

  const auth0 = await api('/api/settings/bilibili-auth');
  ok(
    'Bilibili 登录状态仅返回安全字段',
    auth0.status === 200 &&
      isSafeBilibiliAuthStatus(auth0.data) &&
      auth0.data.configured === false &&
      auth0.data.managedBy === 'web' &&
      auth0.data.mode === 'none' &&
      auth0.data.browser === null,
  );
  ok('Bilibili 登录状态不泄露 Cookie 内容或源路径', responseOmitsSensitiveValues(auth0, sensitiveCookieValues));
  ok('Bilibili 登录状态禁止缓存', auth0.headers.get('cache-control')?.includes('no-store') === true);

  const douyinAuth0 = await api('/api/settings/douyin-auth');
  ok(
    '抖音登录状态仅返回安全字段',
    douyinAuth0.status === 200 &&
      isSafeDouyinAuthStatus(douyinAuth0.data) &&
      douyinAuth0.data.configured === false &&
      douyinAuth0.data.managedBy === 'web' &&
      douyinAuth0.data.mode === 'none' &&
      douyinAuth0.data.browser === null,
  );
  ok('抖音登录状态不泄露 Cookie 内容或源路径', responseOmitsSensitiveValues(douyinAuth0, sensitiveCookieValues));
  ok('抖音登录状态禁止缓存', douyinAuth0.headers.get('cache-control')?.includes('no-store') === true);

  const douyinFileAuth = await binaryApi('/api/settings/douyin-auth/file', Buffer.from(douyinNetscapeCookies, 'utf8'));
  ok(
    '抖音 Cookie 文件接受登录子域并启用文件认证',
    douyinFileAuth.status === 200 &&
      isSafeDouyinAuthStatus(douyinFileAuth.data) &&
      douyinFileAuth.data.mode === 'file' &&
      douyinFileAuth.data.configured === true &&
      douyinFileAuth.headers.get('cache-control')?.includes('no-store') === true,
  );
  ok(
    '抖音 Cookie 文件响应不泄露内容或路径',
    responseOmitsSensitiveValues(douyinFileAuth, sensitiveCookieValues),
  );
  ok(
    '抖音 Cookie 文件保留 Netscape 制表符分隔格式',
    managedCookieMatches(Buffer.from(douyinNetscapeCookies, 'utf8'), MANAGED_DOUYIN_COOKIE_PATH),
  );
  const douyinSidTtAuth = await binaryApi(
    '/api/settings/douyin-auth/file',
    Buffer.from(douyinSidTtNetscapeCookies, 'utf8'),
  );
  ok(
    '抖音 Cookie 文件接受 yt-dlp 使用的 sid_tt 会话 Cookie',
    douyinSidTtAuth.status === 200 &&
      isSafeDouyinAuthStatus(douyinSidTtAuth.data) &&
      douyinSidTtAuth.data.mode === 'file' &&
      douyinSidTtAuth.data.configured === true &&
      responseOmitsSensitiveValues(douyinSidTtAuth, sensitiveCookieValues) &&
      managedCookieMatches(Buffer.from(douyinSidTtNetscapeCookies, 'utf8'), MANAGED_DOUYIN_COOKIE_PATH),
  );
  const douyinMixedAuth = await binaryApi(
    '/api/settings/douyin-auth/file',
    Buffer.from(douyinMixedNetscapeCookies, 'utf8'),
  );
  ok(
    '抖音 Cookie 文件逐条剔除外域和不可表示记录并保留有效登录凭据',
    douyinMixedAuth.status === 200 &&
      douyinMixedAuth.data?.configured === true &&
      responseOmitsSensitiveValues(douyinMixedAuth, sensitiveCookieValues) &&
      managedCookieMatches(
        Buffer.from(sanitizedDouyinMixedNetscapeCookies, 'utf8'),
        MANAGED_DOUYIN_COOKIE_PATH,
      ),
  );
  const unusableDouyinMixedAuth = await binaryApi(
    '/api/settings/douyin-auth/file',
    Buffer.from(unusableDouyinMixedNetscapeCookies, 'utf8'),
  );
  ok(
    '抖音 Cookie 文件净化后仍严格要求官方域有效登录凭据',
    unusableDouyinMixedAuth.status === 400 &&
      unusableDouyinMixedAuth.data?.error?.code === 'INVALID_DOUYIN_COOKIE_FILE' &&
      responseOmitsSensitiveValues(unusableDouyinMixedAuth, sensitiveCookieValues) &&
      managedCookieMatches(
        Buffer.from(sanitizedDouyinMixedNetscapeCookies, 'utf8'),
        MANAGED_DOUYIN_COOKIE_PATH,
      ),
  );
  const douyinFileClear = await api('/api/settings/douyin-auth', { method: 'DELETE' });
  ok(
    '清除抖音 Cookie 文件认证',
    douyinFileClear.status === 200 &&
      douyinFileClear.data?.mode === 'none' &&
      douyinFileClear.data?.configured === false &&
      !fs.existsSync(MANAGED_DOUYIN_COOKIE_PATH),
  );

  const invalidDouyinQrRequests = [
    await api('/api/settings/douyin-auth/qr/start', { method: 'POST', body: { unexpected: true } }),
    await api('/api/settings/douyin-auth/qr/status', { method: 'POST', body: {} }),
    await api('/api/settings/douyin-auth/qr/status', { method: 'POST', body: null }),
    await api('/api/settings/douyin-auth/qr/status', { method: 'POST', body: { sessionId: 'short' } }),
    await api('/api/settings/douyin-auth/qr/cancel', {
      method: 'POST',
      body: { sessionId: 'A'.repeat(43), unexpected: true },
    }),
  ];
  ok(
    '抖音扫码登录严格拒绝未知字段、空值和非法会话标识',
    invalidDouyinQrRequests.every((response) =>
      response.status === 400 &&
      response.data?.error?.code === 'BAD_REQUEST' &&
      response.headers.get('cache-control')?.includes('no-store') === true),
  );

  const invalidQrRequests = [
    await api('/api/settings/bilibili-auth/qr/start', { method: 'POST', body: { unexpected: true } }),
    await api('/api/settings/bilibili-auth/qr/poll', { method: 'POST', body: {} }),
    await api('/api/settings/bilibili-auth/qr/poll', { method: 'POST', body: null }),
    await api('/api/settings/bilibili-auth/qr/poll', { method: 'POST', body: { sessionId: 'short' } }),
    await api('/api/settings/bilibili-auth/qr/cancel', {
      method: 'POST',
      body: { sessionId: 'A'.repeat(43), unexpected: true },
    }),
  ];
  ok(
    '二维码登录严格拒绝未知字段、空值和非法会话标识',
    invalidQrRequests.every((response) =>
      response.status === 400 &&
      response.data?.error?.code === 'BAD_REQUEST' &&
      response.headers.get('cache-control')?.includes('no-store') === true),
  );

  const pendingQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const pendingQrUrl = pendingQrStart.status === 200 ? new URL(pendingQrStart.data.loginUrl) : null;
  const pendingQrExpiresAt = Date.parse(pendingQrStart.data?.expiresAt ?? '');
  ok(
    '二维码登录只返回渲染所需的短期安全会话',
    pendingQrStart.status === 200 &&
      JSON.stringify(Object.keys(pendingQrStart.data).sort()) === JSON.stringify(['expiresAt', 'loginUrl', 'sessionId']) &&
      /^[A-Za-z0-9_-]{43}$/u.test(pendingQrStart.data.sessionId) &&
      pendingQrUrl?.protocol === 'https:' &&
      pendingQrUrl.hostname === 'account.bilibili.com' &&
      pendingQrUrl.pathname === '/h5/account-h5/auth/scan-web' &&
      !pendingQrStart.data.loginUrl.includes(pendingQrStart.data.sessionId) &&
      pendingQrExpiresAt > Date.now() &&
      pendingQrExpiresAt <= Date.now() + 4 * 60 * 1000 &&
      pendingQrStart.headers.get('cache-control')?.includes('no-store') === true,
  );
  ok('二维码生成响应不包含登录 Cookie 或刷新令牌', responseOmitsSensitiveValues(pendingQrStart, sensitiveCookieValues));

  const pendingQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: pendingQrStart.data.sessionId },
  });
  ok(
    '二维码未扫码状态安全返回',
    pendingQrPoll.status === 200 &&
      JSON.stringify(pendingQrPoll.data) === JSON.stringify({ status: 'pending' }) &&
      pendingQrPoll.headers.get('cache-control')?.includes('no-store') === true,
  );
  const pendingQrCancel = await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: pendingQrStart.data.sessionId },
  });
  const cancelledQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: pendingQrStart.data.sessionId },
  });
  ok(
    '取消二维码会话后不能继续写入认证',
    pendingQrCancel.status === 204 &&
      pendingQrCancel.headers.get('cache-control')?.includes('no-store') === true &&
      cancelledQrPoll.status === 200 &&
      cancelledQrPoll.data?.status === 'expired',
  );

  const confirmedQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const scannedQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: confirmedQrStart.data.sessionId },
  });
  const confirmedQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: confirmedQrStart.data.sessionId },
  });
  const repeatedConfirmedQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: confirmedQrStart.data.sessionId },
  });
  ok('二维码已扫码待确认状态安全返回', scannedQrPoll.status === 200 && scannedQrPoll.data?.status === 'scanned');
  ok(
    '二维码确认后自动启用私有 Cookie 认证且响应可幂等重试',
    confirmedQrPoll.status === 200 &&
      confirmedQrPoll.data?.status === 'confirmed' &&
      isSafeBilibiliAuthStatus(confirmedQrPoll.data?.auth) &&
      confirmedQrPoll.data.auth.mode === 'text' &&
      confirmedQrPoll.data.auth.configured === true &&
      repeatedConfirmedQrPoll.status === 200 &&
      JSON.stringify(repeatedConfirmedQrPoll.data) === JSON.stringify(confirmedQrPoll.data) &&
      confirmedQrPoll.headers.get('cache-control')?.includes('no-store') === true,
  );
  ok(
    '二维码成功响应兼容旧版 URL Cookie 回退，且一次性成功不会被后续过期覆盖',
    confirmedQrPoll.data?.status === 'confirmed' &&
      repeatedConfirmedQrPoll.data?.status === 'confirmed' &&
      managedCookieMatches(Buffer.from(qrNetscapeCookies, 'utf8')),
  );
  ok(
    '扫码 Cookie 保留原始百分号编码并使用真实私有权限',
    managedCookieMatches(Buffer.from(qrNetscapeCookies, 'utf8')) && managedCookieHasPrivateMode(),
  );
  ok(
    '二维码确认响应、SQLite 和刷新令牌均不泄露敏感值',
    responseOmitsSensitiveValues(confirmedQrPoll, sensitiveCookieValues) &&
      responseOmitsSensitiveValues(repeatedConfirmedQrPoll, sensitiveCookieValues) &&
      databaseArtifactsOmitSensitiveValues([qrCookieSecret, qrCsrfSecret, qrRefreshSecret]),
  );
  await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: confirmedQrStart.data.sessionId },
  });

  const expiredQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const expiredQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: expiredQrStart.data.sessionId },
  });
  ok('Bilibili 返回二维码失效时提示重新生成', expiredQrPoll.status === 200 && expiredQrPoll.data?.status === 'expired');

  const skippedQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: skippedQrStart.data.sessionId },
  });
  const hostileQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const hostileQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: hostileQrStart.data.sessionId },
  });
  const repeatedHostileQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: hostileQrStart.data.sessionId },
  });
  const authAfterHostileQr = await api('/api/settings/bilibili-auth');
  ok(
    '二维码成功回调严格拒绝非 Bilibili 地址、缓存终态错误且不覆盖现有认证',
    hostileQrPoll.status === 502 &&
      hostileQrPoll.data?.error?.code === 'BILIBILI_LOGIN_FAILED' &&
      repeatedHostileQrPoll.status === 502 &&
      JSON.stringify(repeatedHostileQrPoll.data) === JSON.stringify(hostileQrPoll.data) &&
      !JSON.stringify(hostileQrPoll.data).includes('attacker.invalid') &&
      authAfterHostileQr.data?.mode === 'text' &&
      authAfterHostileQr.data?.configured === true &&
      managedCookieMatches(Buffer.from(qrNetscapeCookies, 'utf8')),
  );
  await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: hostileQrStart.data.sessionId },
  });
  const hostileQrGenerate = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  ok(
    '二维码生成严格拒绝非官方渲染地址',
    hostileQrGenerate.status === 502 &&
      hostileQrGenerate.data?.error?.code === 'NETWORK_ERROR' &&
      !JSON.stringify(hostileQrGenerate.data).includes('attacker.invalid') &&
      hostileQrGenerate.headers.get('cache-control')?.includes('no-store') === true,
  );
  const emptyOptionalQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const emptyOptionalQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: emptyOptionalQrStart.data.sessionId },
  });
  ok(
    '二维码成功回调忽略空的可选 Cookie，但仍要求并保存非空 SESSDATA',
    emptyOptionalQrStart.status === 200 &&
      emptyOptionalQrPoll.status === 200 &&
      emptyOptionalQrPoll.data?.status === 'confirmed' &&
      emptyOptionalQrPoll.data?.auth?.mode === 'text' &&
      emptyOptionalQrPoll.data?.auth?.configured === true &&
      managedCookieMatches(Buffer.from(qrNetscapeCookiesWithoutOptionalSid, 'utf8')),
  );
  await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: emptyOptionalQrStart.data.sessionId },
  });

  const headerQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const headerQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: headerQrStart.data.sessionId },
  });
  const repeatedHeaderQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: headerQrStart.data.sessionId },
  });
  ok(
    '二维码确认优先从 Set-Cookie 自动保存登录态、忽略空可选 Cookie 并缓存一次性成功结果',
    headerQrStart.status === 200 &&
      headerQrPoll.status === 200 &&
      headerQrPoll.data?.status === 'confirmed' &&
      headerQrPoll.data?.auth?.mode === 'text' &&
      headerQrPoll.data?.auth?.configured === true &&
      repeatedHeaderQrPoll.status === 200 &&
      JSON.stringify(repeatedHeaderQrPoll.data) === JSON.stringify(headerQrPoll.data) &&
      managedCookieMatches(Buffer.from(qrHeaderNetscapeCookies, 'utf8')) &&
      managedCookieHasPrivateMode(),
  );
  ok(
    'Set-Cookie 登录响应和 SQLite 均不泄露 Cookie 或刷新令牌',
    responseOmitsSensitiveValues(headerQrPoll, sensitiveCookieValues) &&
      responseOmitsSensitiveValues(repeatedHeaderQrPoll, sensitiveCookieValues) &&
      databaseArtifactsOmitSensitiveValues([qrHeaderCookieSecret, qrHeaderCsrfSecret, qrRefreshSecret]),
  );
  await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: headerQrStart.data.sessionId },
  });

  const hostileHeaderQrStart = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const hostileHeaderQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: hostileHeaderQrStart.data.sessionId },
  });
  const repeatedHostileHeaderQrPoll = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: hostileHeaderQrStart.data.sessionId },
  });
  const authAfterHostileHeaderQr = await api('/api/settings/bilibili-auth');
  ok(
    '二维码 Set-Cookie 拒绝非 Bilibili Domain、缓存终态错误且不覆盖现有认证',
    hostileHeaderQrPoll.status === 502 &&
      hostileHeaderQrPoll.data?.error?.code === 'BILIBILI_LOGIN_FAILED' &&
      repeatedHostileHeaderQrPoll.status === 502 &&
      JSON.stringify(repeatedHostileHeaderQrPoll.data) === JSON.stringify(hostileHeaderQrPoll.data) &&
      responseOmitsSensitiveValues(hostileHeaderQrPoll, sensitiveCookieValues) &&
      responseOmitsSensitiveValues(repeatedHostileHeaderQrPoll, sensitiveCookieValues) &&
      authAfterHostileHeaderQr.data?.mode === 'text' &&
      authAfterHostileHeaderQr.data?.configured === true &&
      managedCookieMatches(Buffer.from(qrHeaderNetscapeCookies, 'utf8')),
  );
  await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: hostileHeaderQrStart.data.sessionId },
  });

  const clearedQrAuth = await api('/api/settings/bilibili-auth', { method: 'DELETE' });
  ok(
    '二维码回归结束后恢复未配置基线',
    clearedQrAuth.status === 200 &&
      clearedQrAuth.data?.mode === 'none' &&
      clearedQrAuth.data?.configured === false &&
      !fs.existsSync(MANAGED_COOKIE_PATH),
  );

  const malformedAuthResponse = await fetch(BASE + '/api/settings/bilibili-auth/browser', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: '{"browser":',
  });
  const malformedAuthBody = await malformedAuthResponse.json().catch(() => ({}));
  ok(
    'Bilibili 认证畸形 JSON 返回结构化 400 且禁止缓存',
    malformedAuthResponse.status === 400 &&
      malformedAuthBody?.error?.code === 'BAD_REQUEST' &&
      malformedAuthResponse.headers.get('cache-control')?.includes('no-store') === true,
  );

  const unrelatedFileAuth = await binaryApi(
    '/api/settings/bilibili-auth/file',
    Buffer.from(unrelatedNetscapeCookies, 'utf8'),
  );
  ok(
    '仅含无关域名的 Netscape Cookie 被拒绝',
    unrelatedFileAuth.status === 400 && unrelatedFileAuth.data?.error?.code === 'INVALID_COOKIE_FILE',
  );
  ok('无关域名拒绝响应不泄露 Cookie 内容或源路径', responseOmitsSensitiveValues(unrelatedFileAuth, sensitiveCookieValues));
  ok('无关域名拒绝响应禁止缓存', unrelatedFileAuth.headers.get('cache-control')?.includes('no-store') === true);

  const invalidBrowserSpec = 'invalid\nbrowser-spec-api-secret';
  const invalidBrowserAuth = await api('/api/settings/bilibili-auth/browser', {
    method: 'PUT',
    body: { browser: invalidBrowserSpec },
  });
  ok(
    '无效浏览器规格返回专用错误码',
    invalidBrowserAuth.status === 400 && invalidBrowserAuth.data?.error?.code === 'INVALID_BROWSER_SPEC',
  );
  ok(
    '无效浏览器规格响应脱敏且禁止缓存',
    responseOmitsSensitiveValues(invalidBrowserAuth, [invalidBrowserSpec]) &&
      invalidBrowserAuth.headers.get('cache-control')?.includes('no-store') === true,
  );

  const invalidTextMarker = 'fictional-invalid-cookie-text-secret';
  const tooManyCookieItems = [
    `SESSDATA=${invalidTextMarker}`,
    ...Array.from({ length: 256 }, (_, index) => `cookie${index}=value${index}`),
  ].join('; ');
  const invalidCookieTextBodies = [
    {},
    [],
    { cookie: `DedeUserID=${invalidTextMarker}` },
    { cookie: 'SESSDATA=' },
    { cookie: `SESSDATA=${invalidTextMarker}\nDedeUserID=42` },
    { cookie: `SESSDATA=${invalidTextMarker}; malformed-item` },
    { cookie: `SESSDATA=${invalidTextMarker};` },
    { cookie: `SESSDATA=${invalidTextMarker}${'a'.repeat(16 * 1024)}` },
    { cookie: tooManyCookieItems },
    { cookie: `SESSDATA=${invalidTextMarker}`, extra: invalidTextMarker },
  ];
  const invalidCookieTextResponses = [];
  for (const body of invalidCookieTextBodies) {
    invalidCookieTextResponses.push(await api('/api/settings/bilibili-auth/text', { method: 'PUT', body }));
  }
  ok(
    'Cookie 文本严格拒绝缺少 SESSDATA、控制字符、超长、过多及畸形条目',
    invalidCookieTextResponses.every(
      (response) =>
        response.status === 400 &&
        response.data?.error?.code === 'INVALID_COOKIE_TEXT' &&
        response.data?.error?.message === 'Cookie 文本无效：请粘贴不超过 16 KiB、包含非空 SESSDATA 的单行 Bilibili Cookie 请求头',
    ),
  );
  ok(
    'Cookie 文本拒绝响应不泄露输入且禁止缓存',
    invalidCookieTextResponses.every(
      (response) =>
        responseOmitsSensitiveValues(response, [invalidTextMarker]) &&
        response.headers.get('cache-control')?.includes('no-store') === true,
    ),
  );
  ok('无效 Cookie 文本不会创建托管文件', !fs.existsSync(MANAGED_COOKIE_PATH));

  const nullCookieText = await api('/api/settings/bilibili-auth/text', { method: 'PUT', body: null });
  ok(
    '顶层 null 由全局 JSON 严格校验返回结构化 BAD_REQUEST',
    nullCookieText.status === 400 &&
      nullCookieText.data?.error?.code === 'BAD_REQUEST' &&
      nullCookieText.headers.get('cache-control')?.includes('no-store') === true,
  );

  const fileAuth = await binaryApi('/api/settings/bilibili-auth/file', Buffer.from(httpOnlyNetscapeCookies, 'utf8'));
  ok(
    '上传 #HttpOnly_ Bilibili Cookie 后启用文件认证',
    fileAuth.status === 200 &&
      isSafeBilibiliAuthStatus(fileAuth.data) &&
      fileAuth.data.configured === true &&
      fileAuth.data.managedBy === 'web' &&
      fileAuth.data.mode === 'file' &&
      fileAuth.data.browser === null,
  );
  ok('Cookie 上传响应不泄露内容或源路径', responseOmitsSensitiveValues(fileAuth, sensitiveCookieValues));
  ok('Cookie 上传响应禁止缓存', fileAuth.headers.get('cache-control')?.includes('no-store') === true);
  ok(
    '上传后仅将 Bilibili 域记录落盘到托管私有文件',
    managedCookieMatches(Buffer.from(sanitizedHttpOnlyNetscapeCookies, 'utf8')) &&
      !fs.readFileSync(MANAGED_COOKIE_PATH, 'utf8').includes(foreignBilibiliFileCookieSecret) &&
      !fs.readFileSync(MANAGED_COOKIE_PATH, 'utf8').includes(fakeCookieSourcePath),
  );
  ok('托管 Cookie 目录和文件具有真实私有权限', managedCookieHasPrivateMode());
  ok('SQLite 及其日志不含 Cookie 内容或源路径', databaseArtifactsOmitSensitiveValues(sensitiveCookieValues));
  const fileAuthStatus = await api('/api/settings/bilibili-auth');
  ok(
    '重新读取文件认证状态保持已配置',
    fileAuthStatus.status === 200 &&
      isSafeBilibiliAuthStatus(fileAuthStatus.data) &&
      fileAuthStatus.data.configured === true &&
      fileAuthStatus.data.managedBy === 'web' &&
      fileAuthStatus.data.mode === 'file' &&
      responseOmitsSensitiveValues(fileAuthStatus, sensitiveCookieValues),
  );
  const sysAfterFileAuth = await api('/api/settings/system');
  ok(
    'system 状态同步文件认证配置',
    sysAfterFileAuth.status === 200 && sysAfterFileAuth.data?.bilibiliAuthConfigured === true,
  );

  const replacementFileAuth = await binaryApi(
    '/api/settings/bilibili-auth/file',
    Buffer.from(replacementNetscapeCookies, 'utf8'),
  );
  ok(
    '文件模式下可直接上传新 Bilibili Cookie 替换旧文件',
    replacementFileAuth.status === 200 &&
      isSafeBilibiliAuthStatus(replacementFileAuth.data) &&
      replacementFileAuth.data.configured === true &&
      replacementFileAuth.data.managedBy === 'web' &&
      replacementFileAuth.data.mode === 'file' &&
      replacementFileAuth.data.browser === null &&
      responseOmitsSensitiveValues(replacementFileAuth, sensitiveCookieValues),
  );
  ok(
    '二次上传后托管文件内容已完整替换且保持私有权限',
    managedCookieMatches(Buffer.from(sanitizedReplacementNetscapeCookies, 'utf8')) && managedCookieHasPrivateMode(),
  );
  ok(
    '二次上传后 SQLite 及其日志仍不含两组 Cookie 敏感值',
    databaseArtifactsOmitSensitiveValues(sensitiveCookieValues),
  );
  const replacementFileStatus = await api('/api/settings/bilibili-auth');
  ok(
    '二次上传后重新读取仍为已配置文件模式',
    replacementFileStatus.status === 200 &&
      isSafeBilibiliAuthStatus(replacementFileStatus.data) &&
      replacementFileStatus.data.configured === true &&
      replacementFileStatus.data.managedBy === 'web' &&
      replacementFileStatus.data.mode === 'file' &&
      replacementFileStatus.data.browser === null &&
      responseOmitsSensitiveValues(replacementFileStatus, sensitiveCookieValues),
  );

  const textAuth = await api('/api/settings/bilibili-auth/text', {
    method: 'PUT',
    body: { cookie: cookieTextHeader },
  });
  ok(
    '可粘贴 Cookie 请求头并切换为文本认证',
    textAuth.status === 200 &&
      isSafeBilibiliAuthStatus(textAuth.data) &&
      textAuth.data.configured === true &&
      textAuth.data.managedBy === 'web' &&
      textAuth.data.mode === 'text' &&
      textAuth.data.browser === null,
  );
  ok(
    '文本认证响应不回显 Cookie、重复值或托管路径且禁止缓存',
    responseOmitsSensitiveValues(textAuth, sensitiveCookieValues) &&
      textAuth.headers.get('cache-control')?.includes('no-store') === true,
  );
  ok(
    'Cookie 文本转换后仅落盘为私有 Netscape 文件并保留特殊字符',
    managedCookieMatches(Buffer.from(textNetscapeCookies, 'utf8')) && managedCookieHasPrivateMode(),
  );
  ok(
    '重复 Cookie 名保留第一项且忽略后续重复值',
    !fs.readFileSync(MANAGED_COOKIE_PATH, 'utf8').includes(ignoredDuplicateTextCookie),
  );
  const rejectedTextReplacement = await api('/api/settings/bilibili-auth/text', {
    method: 'PUT',
    body: { cookie: `SESSDATA=${invalidTextMarker}; malformed-replacement` },
  });
  ok(
    '畸形文本替换在完整校验前不会覆盖已有托管 Cookie',
    rejectedTextReplacement.status === 400 &&
      rejectedTextReplacement.data?.error?.code === 'INVALID_COOKIE_TEXT' &&
      responseOmitsSensitiveValues(rejectedTextReplacement, [invalidTextMarker]) &&
      managedCookieMatches(Buffer.from(textNetscapeCookies, 'utf8')),
  );
  ok('文本 Cookie 未写入 SQLite/WAL', databaseArtifactsOmitSensitiveValues(sensitiveCookieValues));
  const textAuthStatus = await api('/api/settings/bilibili-auth');
  ok(
    '重新读取文本认证状态只返回安全配置标志',
    textAuthStatus.status === 200 &&
      isSafeBilibiliAuthStatus(textAuthStatus.data) &&
      textAuthStatus.data.configured === true &&
      textAuthStatus.data.managedBy === 'web' &&
      textAuthStatus.data.mode === 'text' &&
      textAuthStatus.data.browser === null &&
      responseOmitsSensitiveValues(textAuthStatus, sensitiveCookieValues),
  );
  const instagramWhileBilibiliConfigured = await api('/api/settings/instagram-auth');
  ok(
    'Bilibili 网页 Cookie 不会配置或泄露到 Instagram',
    instagramWhileBilibiliConfigured.status === 200 &&
      isSafeInstagramAuthStatus(instagramWhileBilibiliConfigured.data) &&
      instagramWhileBilibiliConfigured.data.configured === false &&
      instagramWhileBilibiliConfigured.data.mode === 'none' &&
      responseOmitsSensitiveValues(instagramWhileBilibiliConfigured, sensitiveCookieValues) &&
      instagramWhileBilibiliConfigured.headers.get('cache-control')?.includes('no-store') === true,
  );

  const browserAuth = await api('/api/settings/bilibili-auth/browser', {
    method: 'PUT',
    body: { browser: 'chrome:Profile 1' },
  });
  ok(
    '可从 Cookie 文本切换到浏览器认证',
    browserAuth.status === 200 &&
      isSafeBilibiliAuthStatus(browserAuth.data) &&
      browserAuth.data.configured === true &&
      browserAuth.data.managedBy === 'web' &&
      browserAuth.data.mode === 'browser' &&
      browserAuth.data.browser === 'chrome:Profile 1',
  );
  ok('浏览器认证响应不泄露旧 Cookie 内容或源路径', responseOmitsSensitiveValues(browserAuth, sensitiveCookieValues));
  ok('浏览器认证响应禁止缓存', browserAuth.headers.get('cache-control')?.includes('no-store') === true);
  ok('切换到浏览器认证后删除托管 Cookie 文件', !fs.existsSync(MANAGED_COOKIE_PATH));
  const browserAuthStatus = await api('/api/settings/bilibili-auth');
  ok(
    '重新读取浏览器认证状态保持已配置',
    browserAuthStatus.status === 200 &&
      isSafeBilibiliAuthStatus(browserAuthStatus.data) &&
      browserAuthStatus.data.mode === 'browser' &&
      browserAuthStatus.data.browser === 'chrome:Profile 1' &&
      responseOmitsSensitiveValues(browserAuthStatus, sensitiveCookieValues),
  );

  const clearedAuth = await api('/api/settings/bilibili-auth', { method: 'DELETE' });
  ok(
    '清除 Bilibili 登录配置',
    clearedAuth.status === 200 &&
      isSafeBilibiliAuthStatus(clearedAuth.data) &&
      clearedAuth.data.configured === false &&
      clearedAuth.data.managedBy === 'web' &&
      clearedAuth.data.mode === 'none' &&
      clearedAuth.data.browser === null,
  );
  ok('清除响应不泄露旧 Cookie 内容或源路径', responseOmitsSensitiveValues(clearedAuth, sensitiveCookieValues));
  ok('清除响应禁止缓存', clearedAuth.headers.get('cache-control')?.includes('no-store') === true);
  ok('清除认证后不存在托管 Cookie 文件', !fs.existsSync(MANAGED_COOKIE_PATH));
  const clearedAuthStatus = await api('/api/settings/bilibili-auth');
  ok(
    '重新读取认证状态确认配置已清除',
    clearedAuthStatus.status === 200 &&
      isSafeBilibiliAuthStatus(clearedAuthStatus.data) &&
      clearedAuthStatus.data.configured === false &&
      clearedAuthStatus.data.managedBy === 'web' &&
      clearedAuthStatus.data.mode === 'none' &&
      clearedAuthStatus.data.browser === null &&
      responseOmitsSensitiveValues(clearedAuthStatus, sensitiveCookieValues),
  );

  const instagramAuth0 = await api('/api/settings/instagram-auth');
  ok(
    'Instagram 登录状态仅返回安全字段且禁止缓存',
    instagramAuth0.status === 200 &&
      isSafeInstagramAuthStatus(instagramAuth0.data) &&
      instagramAuth0.data.configured === false &&
      instagramAuth0.data.managedBy === 'web' &&
      instagramAuth0.data.mode === 'none' &&
      instagramAuth0.data.browser === null &&
      responseOmitsSensitiveValues(instagramAuth0, sensitiveCookieValues) &&
      instagramAuth0.headers.get('cache-control')?.includes('no-store') === true,
  );

  const invalidInstagramLoginRequests = [
    await api('/api/settings/instagram-auth/login/start', {
      method: 'POST',
      body: { unexpected: true },
    }),
    await api('/api/settings/instagram-auth/login/status', { method: 'POST', body: {} }),
    await api('/api/settings/instagram-auth/login/status', {
      method: 'POST',
      body: { sessionId: 'short' },
    }),
    await api('/api/settings/instagram-auth/login/cancel', {
      method: 'POST',
      body: { sessionId: 'A'.repeat(43), extra: true },
    }),
  ];
  ok(
    'Instagram 交互登录严格拒绝未知字段和非法会话标识',
    invalidInstagramLoginRequests.every(
      (response) =>
        response.status === 400 &&
        response.data?.error?.code === 'BAD_REQUEST' &&
        response.headers.get('cache-control')?.includes('no-store') === true,
    ),
  );
  const unknownInstagramLoginId = 'A'.repeat(43);
  const unknownInstagramLoginStatus = await api('/api/settings/instagram-auth/login/status', {
    method: 'POST',
    body: { sessionId: unknownInstagramLoginId },
  });
  const unknownInstagramLoginCancel = await api('/api/settings/instagram-auth/login/cancel', {
    method: 'POST',
    body: { sessionId: unknownInstagramLoginId },
  });
  ok(
    '未知 Instagram 登录会话安全返回过期且 cancel 幂等',
    unknownInstagramLoginStatus.status === 200 &&
      JSON.stringify(unknownInstagramLoginStatus.data) === JSON.stringify({ status: 'expired' }) &&
      unknownInstagramLoginCancel.status === 204 &&
      [unknownInstagramLoginStatus, unknownInstagramLoginCancel].every(
        (response) => response.headers.get('cache-control')?.includes('no-store') === true,
      ),
  );

  const invalidInstagramTextMarker = 'fictional-invalid-instagram-cookie-text-secret';
  const invalidInstagramTextResponses = [
    await api('/api/settings/instagram-auth/text', { method: 'PUT', body: {} }),
    await api('/api/settings/instagram-auth/text', {
      method: 'PUT',
      body: { cookie: `csrftoken=${invalidInstagramTextMarker}` },
    }),
    await api('/api/settings/instagram-auth/text', {
      method: 'PUT',
      body: { cookie: `sessionid=${invalidInstagramTextMarker}\ncsrftoken=value` },
    }),
    await api('/api/settings/instagram-auth/text', {
      method: 'PUT',
      body: { cookie: `sessionid=${invalidInstagramTextMarker}`, extra: true },
    }),
  ];
  ok(
    'Instagram Cookie 文本严格拒绝缺失 sessionid、控制字符及未知字段',
    invalidInstagramTextResponses.every(
      (response) =>
        response.status === 400 &&
        response.data?.error?.code === 'INVALID_INSTAGRAM_COOKIE_TEXT' &&
        responseOmitsSensitiveValues(response, [invalidInstagramTextMarker]) &&
        response.headers.get('cache-control')?.includes('no-store') === true,
    ) && !fs.existsSync(MANAGED_INSTAGRAM_COOKIE_PATH),
  );

  const invalidInstagramFile = await binaryApi(
    '/api/settings/instagram-auth/file',
    Buffer.from(netscapeCookies, 'utf8'),
  );
  ok(
    'Instagram Cookie 文件拒绝仅含 Bilibili 域名的内容且不泄密',
    invalidInstagramFile.status === 400 &&
      invalidInstagramFile.data?.error?.code === 'INVALID_INSTAGRAM_COOKIE_FILE' &&
      responseOmitsSensitiveValues(invalidInstagramFile, sensitiveCookieValues) &&
      invalidInstagramFile.headers.get('cache-control')?.includes('no-store') === true &&
      !fs.existsSync(MANAGED_INSTAGRAM_COOKIE_PATH),
  );

  const instagramFileAuth = await binaryApi(
    '/api/settings/instagram-auth/file',
    Buffer.from(instagramNetscapeCookies, 'utf8'),
  );
  const [instagramFileStatus, bilibiliAfterInstagramFile, systemAfterInstagramFile] = await Promise.all([
    api('/api/settings/instagram-auth'),
    api('/api/settings/bilibili-auth'),
    api('/api/settings/system'),
  ]);
  ok(
    'Instagram Netscape Cookie 启用文件认证并保持私有权限',
    instagramFileAuth.status === 200 &&
      isSafeInstagramAuthStatus(instagramFileAuth.data) &&
      instagramFileAuth.data.configured === true &&
      instagramFileAuth.data.mode === 'file' &&
      instagramFileAuth.data.browser === null &&
      instagramFileStatus.status === 200 &&
      instagramFileStatus.data?.configured === true &&
      instagramFileStatus.data?.mode === 'file' &&
      managedCookieMatches(Buffer.from(instagramNetscapeCookies, 'utf8'), MANAGED_INSTAGRAM_COOKIE_PATH) &&
      managedCookieHasPrivateMode(MANAGED_INSTAGRAM_COOKIE_PATH),
  );
  ok(
    'Instagram 文件认证响应禁止缓存、不泄密且不改变 Bilibili 状态',
    [instagramFileAuth, instagramFileStatus].every(
      (response) =>
        responseOmitsSensitiveValues(response, sensitiveCookieValues) &&
        response.headers.get('cache-control')?.includes('no-store') === true,
    ) &&
      bilibiliAfterInstagramFile.status === 200 &&
      bilibiliAfterInstagramFile.data?.configured === false &&
      bilibiliAfterInstagramFile.data?.mode === 'none' &&
      systemAfterInstagramFile.status === 200 &&
      systemAfterInstagramFile.data?.instagramAuthConfigured === true &&
      databaseArtifactsOmitSensitiveValues(sensitiveCookieValues),
  );

  const instagramTextAuth = await api('/api/settings/instagram-auth/text', {
    method: 'PUT',
    body: { cookie: instagramCookieTextHeader },
  });
  const instagramTextStatus = await api('/api/settings/instagram-auth');
  ok(
    'Instagram Cookie 请求头切换为文本认证且保存后不回显',
    instagramTextAuth.status === 200 &&
      isSafeInstagramAuthStatus(instagramTextAuth.data) &&
      instagramTextAuth.data.configured === true &&
      instagramTextAuth.data.mode === 'text' &&
      instagramTextAuth.data.browser === null &&
      instagramTextStatus.status === 200 &&
      instagramTextStatus.data?.configured === true &&
      instagramTextStatus.data?.mode === 'text' &&
      [instagramTextAuth, instagramTextStatus].every(
        (response) =>
          responseOmitsSensitiveValues(response, sensitiveCookieValues) &&
          response.headers.get('cache-control')?.includes('no-store') === true,
      ) &&
      managedCookieMatches(Buffer.from(instagramTextNetscapeCookies, 'utf8'), MANAGED_INSTAGRAM_COOKIE_PATH) &&
      managedCookieHasPrivateMode(MANAGED_INSTAGRAM_COOKIE_PATH) &&
      databaseArtifactsOmitSensitiveValues(sensitiveCookieValues),
  );

  const instagramBrowserSpec = 'chrome:Instagram Profile';
  const instagramBrowserAuth = await api('/api/settings/instagram-auth/browser', {
    method: 'PUT',
    body: { browser: instagramBrowserSpec },
  });
  const instagramBrowserStatus = await api('/api/settings/instagram-auth');
  ok(
    'Instagram 可切换到浏览器认证并删除此前托管 Cookie',
    instagramBrowserAuth.status === 200 &&
      isSafeInstagramAuthStatus(instagramBrowserAuth.data) &&
      instagramBrowserAuth.data.configured === true &&
      instagramBrowserAuth.data.mode === 'browser' &&
      instagramBrowserAuth.data.browser === instagramBrowserSpec &&
      instagramBrowserStatus.status === 200 &&
      instagramBrowserStatus.data?.mode === 'browser' &&
      instagramBrowserStatus.data?.browser === instagramBrowserSpec &&
      [instagramBrowserAuth, instagramBrowserStatus].every(
        (response) =>
          responseOmitsSensitiveValues(response, sensitiveCookieValues) &&
          response.headers.get('cache-control')?.includes('no-store') === true,
      ) &&
      !fs.existsSync(MANAGED_INSTAGRAM_COOKIE_PATH),
  );

  const instagramClearedAuth = await api('/api/settings/instagram-auth', { method: 'DELETE' });
  const instagramClearedStatus = await api('/api/settings/instagram-auth');
  ok(
    '清除 Instagram 登录配置后状态安全、禁止缓存且文件不存在',
    instagramClearedAuth.status === 200 &&
      isSafeInstagramAuthStatus(instagramClearedAuth.data) &&
      instagramClearedAuth.data.configured === false &&
      instagramClearedAuth.data.mode === 'none' &&
      instagramClearedStatus.status === 200 &&
      instagramClearedStatus.data?.configured === false &&
      instagramClearedStatus.data?.mode === 'none' &&
      [instagramClearedAuth, instagramClearedStatus].every(
        (response) =>
          responseOmitsSensitiveValues(response, sensitiveCookieValues) &&
          response.headers.get('cache-control')?.includes('no-store') === true,
      ) &&
      !fs.existsSync(MANAGED_INSTAGRAM_COOKIE_PATH),
  );

  const sys = await api('/api/settings/system');
  ok('系统状态返回', sys.status === 200 && typeof sys.data?.diskFreeBytes === 'number' && !!sys.data?.version);
  ok('数据库状态正常', sys.data?.dbStatus === 'ok');
  ok(
    '系统状态返回下载器、FFmpeg 与平台登录标志',
    typeof sys.data?.ytdlpAvailable === 'boolean' &&
      typeof sys.data?.ffmpegAvailable === 'boolean' &&
      typeof sys.data?.bilibiliAuthConfigured === 'boolean' &&
      typeof sys.data?.instagramAuthConfigured === 'boolean' &&
      typeof sys.data?.proxyConfigured === 'boolean',
  );
  ok(
    'system 状态同步已清除的双平台认证配置',
    sys.data?.bilibiliAuthConfigured === false && sys.data?.instagramAuthConfigured === false,
  );

  // ---------- 12. 压力测试（20 任务 + 并发限制） ----------
  section('12. 压力测试（20 个任务）');
  const stressIds = [];
  for (let i = 0; i < 20; i++) {
    const r = await addTask(mkUrl(i % 2 ? 'youtube' : 'tiktok'), { resolution: '1080p' });
    stressIds.push(r.data.id);
  }
  let maxActive = 0;
  let maxWaiting = 0;
  const doneCount = await waitFor(async () => {
    const items = (await api('/api/tasks')).data.items;
    const activeNow = items.filter((t) => t.status === 'downloading').length;
    const waitingNow = items.filter((t) => t.status === 'waiting' || t.status === 'parsing').length;
    maxActive = Math.max(maxActive, activeNow);
    maxWaiting = Math.max(maxWaiting, waitingNow);
    const hist = (await api('/api/history?status=completed&pageSize=100')).data;
    return hist.items.filter((t) => stressIds.includes(t.id)).length === 20 ? 20 : null;
  }, { desc: '20 任务全部完成', timeout: 120000 });
  ok('并发始终不超过 3', maxActive <= 3, `maxActive=${maxActive}`);
  ok('存在排队等待', maxWaiting >= 10, `maxWaiting=${maxWaiting}`);
  ok('20 任务全部完成', doneCount === 20, `completed=${doneCount}/20`);

  // ---------- 13. 重启持久化准备 ----------
  section('13. 重启持久化准备');
  const persistenceSeed = await binaryApi('/api/settings/bilibili-auth/file', Buffer.from(netscapeCookies, 'utf8'));
  ok(
    '写入待重启验证的 Bilibili Cookie 配置',
    persistenceSeed.status === 200 &&
      isSafeBilibiliAuthStatus(persistenceSeed.data) &&
      persistenceSeed.data.configured === true &&
      persistenceSeed.data.managedBy === 'web' &&
      persistenceSeed.data.mode === 'file' &&
      persistenceSeed.data.browser === null,
  );
  ok('持久化准备响应不泄露 Cookie 内容或源路径', responseOmitsSensitiveValues(persistenceSeed, sensitiveCookieValues));
}

async function verifyFileAuthPersistence() {
  section('Bilibili Cookie 文件配置重启持久化');
  const persisted = await api('/api/settings/bilibili-auth');
  ok(
    '服务重启后仍读取到托管 Cookie 配置',
    persisted.status === 200 &&
      isSafeBilibiliAuthStatus(persisted.data) &&
      persisted.data.configured === true &&
      persisted.data.managedBy === 'web' &&
      persisted.data.mode === 'file' &&
      persisted.data.browser === null,
  );
  ok('重启后状态不泄露 Cookie 内容或源路径', responseOmitsSensitiveValues(persisted, sensitiveCookieValues));
  ok('重启后认证状态禁止缓存', persisted.headers.get('cache-control')?.includes('no-store') === true);

  const system = await api('/api/settings/system');
  ok('重启后 system 状态同步认证配置', system.status === 200 && system.data?.bilibiliAuthConfigured === true);

  const text = await api('/api/settings/bilibili-auth/text', {
    method: 'PUT',
    body: { cookie: cookieTextHeader },
  });
  ok(
    '文件持久化验证后切换为待重启验证的文本配置',
    text.status === 200 &&
      isSafeBilibiliAuthStatus(text.data) &&
      text.data.configured === true &&
      text.data.managedBy === 'web' &&
      text.data.mode === 'text' &&
      text.data.browser === null &&
      responseOmitsSensitiveValues(text, sensitiveCookieValues) &&
      managedCookieMatches(Buffer.from(textNetscapeCookies, 'utf8')),
  );
}

async function verifyTextAuthPersistence() {
  section('Bilibili Cookie 文本配置重启持久化');
  const persisted = await api('/api/settings/bilibili-auth');
  ok(
    '再次重启后仍读取到安全的文本认证状态',
    persisted.status === 200 &&
      isSafeBilibiliAuthStatus(persisted.data) &&
      persisted.data.configured === true &&
      persisted.data.managedBy === 'web' &&
      persisted.data.mode === 'text' &&
      persisted.data.browser === null &&
      responseOmitsSensitiveValues(persisted, sensitiveCookieValues),
  );
  ok('文本认证重启后仍使用私有托管文件', managedCookieMatches(Buffer.from(textNetscapeCookies, 'utf8')) && managedCookieHasPrivateMode());
  ok('文本认证重启后 SQLite/WAL 仍不含 Cookie', databaseArtifactsOmitSensitiveValues(sensitiveCookieValues));
  ok('文本认证重启后状态禁止缓存', persisted.headers.get('cache-control')?.includes('no-store') === true);

  const system = await api('/api/settings/system');
  ok('文本认证重启后 system 状态同步', system.status === 200 && system.data?.bilibiliAuthConfigured === true);

  const browser = await api('/api/settings/bilibili-auth/browser', {
    method: 'PUT',
    body: { browser: 'chrome:Profile 1' },
  });
  ok(
    '文本持久化验证后切换为待重启验证的浏览器配置',
    browser.status === 200 &&
      isSafeBilibiliAuthStatus(browser.data) &&
      browser.data.configured === true &&
      browser.data.managedBy === 'web' &&
      browser.data.mode === 'browser' &&
      browser.data.browser === 'chrome:Profile 1' &&
      responseOmitsSensitiveValues(browser, sensitiveCookieValues),
  );
  ok('从文本模式切换到浏览器后删除托管 Cookie 文件', !fs.existsSync(MANAGED_COOKIE_PATH));
}

async function verifyBrowserAuthPersistence() {
  section('Bilibili 浏览器配置重启持久化');
  const persisted = await api('/api/settings/bilibili-auth');
  ok(
    '再次重启后仍读取到浏览器配置',
    persisted.status === 200 &&
      isSafeBilibiliAuthStatus(persisted.data) &&
      persisted.data.configured === true &&
      persisted.data.managedBy === 'web' &&
      persisted.data.mode === 'browser' &&
      persisted.data.browser === 'chrome:Profile 1',
  );
  const system = await api('/api/settings/system');
  ok('浏览器配置重启后 system 状态同步', system.status === 200 && system.data?.bilibiliAuthConfigured === true);

  const cleared = await api('/api/settings/bilibili-auth', { method: 'DELETE' });
  ok(
    '浏览器持久化验证后清除配置',
    cleared.status === 200 &&
      isSafeBilibiliAuthStatus(cleared.data) &&
      cleared.data.configured === false &&
      cleared.data.managedBy === 'web' &&
      cleared.data.mode === 'none' &&
      cleared.data.browser === null,
  );
  const systemAfterClear = await api('/api/settings/system');
  ok(
    '浏览器配置清除后 system 状态同步',
    systemAfterClear.status === 200 && systemAfterClear.data?.bilibiliAuthConfigured === false,
  );
}

async function verifyClearedAuthPersistence() {
  section('Bilibili 已清除状态重启持久化');
  const persisted = await api('/api/settings/bilibili-auth');
  ok(
    '第三次重启后认证配置仍为已清除',
    persisted.status === 200 &&
      isSafeBilibiliAuthStatus(persisted.data) &&
      persisted.data.configured === false &&
      persisted.data.managedBy === 'web' &&
      persisted.data.mode === 'none' &&
      persisted.data.browser === null &&
      responseOmitsSensitiveValues(persisted, sensitiveCookieValues),
  );
  const system = await api('/api/settings/system');
  ok('已清除状态重启后 system 保持未配置', system.status === 200 && system.data?.bilibiliAuthConfigured === false);
}

async function verifyEnvironmentAuthLock() {
  section('平台环境变量认证锁定');
  const lockedInvalidBrowser = 'invalid\nbrowser-lock-probe';
  const lockedInvalidCookie = 'not-a-netscape-cookie-lock-probe';
  const lockedInvalidText = 'SESSDATA=locked-text-secret\ninvalid-control';
  const lockedInvalidInstagramText = 'sessionid=locked-instagram-text-secret\ninvalid-control';
  const environmentSensitiveValues = [
    ...sensitiveCookieValues,
    lockedBrowserSpec,
    lockedInvalidBrowser,
    lockedInvalidCookie,
    lockedInvalidText,
    lockedInvalidInstagramText,
  ];
  const [status, instagramStatus] = await Promise.all([
    api('/api/settings/bilibili-auth'),
    api('/api/settings/instagram-auth'),
  ]);
  ok(
    '环境变量认证为双平台返回锁定状态且隐藏浏览器规格',
    [status, instagramStatus].every(
      (response) =>
        response.status === 200 &&
        isSafeBilibiliAuthStatus(response.data) &&
        response.data.configured === true &&
        response.data.managedBy === 'environment' &&
        response.data.mode === 'browser' &&
        response.data.browser === null &&
        responseOmitsSensitiveValues(response, environmentSensitiveValues),
    ),
  );
  ok(
    '双平台环境变量认证状态禁止缓存',
    [status, instagramStatus].every(
      (response) => response.headers.get('cache-control')?.includes('no-store') === true,
    ),
  );

  const browserWrite = await api('/api/settings/bilibili-auth/browser', {
    method: 'PUT',
    body: { browser: lockedInvalidBrowser },
  });
  const fileWrite = await binaryApi('/api/settings/bilibili-auth/file', Buffer.from(lockedInvalidCookie, 'utf8'));
  const textWrite = await api('/api/settings/bilibili-auth/text', {
    method: 'PUT',
    body: { cookie: lockedInvalidText, extra: lockedInvalidText },
  });
  const qrStartWrite = await api('/api/settings/bilibili-auth/qr/start', { method: 'POST' });
  const lockedQrSessionId = 'A'.repeat(43);
  const qrPollWrite = await api('/api/settings/bilibili-auth/qr/poll', {
    method: 'POST',
    body: { sessionId: lockedQrSessionId },
  });
  const qrCancelWrite = await api('/api/settings/bilibili-auth/qr/cancel', {
    method: 'POST',
    body: { sessionId: lockedQrSessionId },
  });
  const deleteWrite = await api('/api/settings/bilibili-auth', { method: 'DELETE' });
  const instagramBrowserWrite = await api('/api/settings/instagram-auth/browser', {
    method: 'PUT',
    body: { browser: lockedInvalidBrowser },
  });
  const instagramFileWrite = await binaryApi(
    '/api/settings/instagram-auth/file',
    Buffer.from(lockedInvalidCookie, 'utf8'),
  );
  const instagramTextWrite = await api('/api/settings/instagram-auth/text', {
    method: 'PUT',
    body: { cookie: lockedInvalidInstagramText, extra: lockedInvalidInstagramText },
  });
  const instagramLoginStartWrite = await api('/api/settings/instagram-auth/login/start', {
    method: 'POST',
  });
  const instagramLoginSessionId = 'B'.repeat(43);
  const instagramLoginStatusWrite = await api('/api/settings/instagram-auth/login/status', {
    method: 'POST',
    body: { sessionId: instagramLoginSessionId },
  });
  const instagramLoginCancelWrite = await api('/api/settings/instagram-auth/login/cancel', {
    method: 'POST',
    body: { sessionId: instagramLoginSessionId },
  });
  const instagramDeleteWrite = await api('/api/settings/instagram-auth', { method: 'DELETE' });
  const lockedWrites = [
    browserWrite,
    fileWrite,
    textWrite,
    qrStartWrite,
    qrPollWrite,
    qrCancelWrite,
    deleteWrite,
    instagramBrowserWrite,
    instagramFileWrite,
    instagramTextWrite,
    instagramLoginStartWrite,
    instagramLoginStatusWrite,
    instagramLoginCancelWrite,
    instagramDeleteWrite,
  ];
  ok(
    '环境变量管理时双平台所有网页写操作均返回 CONFIG_LOCKED',
    lockedWrites.every(
      (response) =>
        response.status === 409 &&
        response.data?.error?.code === 'CONFIG_LOCKED' &&
        response.data?.error?.message === '登录配置由环境变量管理，网页端不可修改' &&
        response.headers.get('cache-control')?.includes('no-store') === true &&
        responseOmitsSensitiveValues(response, environmentSensitiveValues),
    ),
  );

  const [statusAfterWrites, instagramStatusAfterWrites] = await Promise.all([
    api('/api/settings/bilibili-auth'),
    api('/api/settings/instagram-auth'),
  ]);
  ok(
    '被拒绝的写操作不改变双平台环境变量认证状态',
    [statusAfterWrites, instagramStatusAfterWrites].every(
      (response) =>
        response.status === 200 &&
        isSafeBilibiliAuthStatus(response.data) &&
        response.data.configured === true &&
        response.data.managedBy === 'environment' &&
        response.data.mode === 'browser' &&
        response.data.browser === null &&
        responseOmitsSensitiveValues(response, environmentSensitiveValues) &&
        response.headers.get('cache-control')?.includes('no-store') === true,
    ),
  );
  const system = await api('/api/settings/system');
  ok(
    '环境变量认证同步到双平台 system 状态',
    system.status === 200 &&
      system.data?.bilibiliAuthConfigured === true &&
      system.data?.instagramAuthConfigured === true,
  );
}

function finish() {
  section('汇总');
  const pass = results.filter((r) => r.pass).length;
  const fail = results.filter((r) => !r.pass).length;
  console.log(`\n结果：${pass} 通过 / ${fail} 失败（共 ${results.length} 项）`);
  if (fail > 0) {
    console.log('\n失败项：');
    results.filter((r) => !r.pass).forEach((r) => console.log(`  - ${r.name}`));
    process.exitCode = 1;
  }
}

async function runPhase() {
  if (TEST_PHASE === 'full') return main();
  if (TEST_PHASE === 'auth-persistence-file') return verifyFileAuthPersistence();
  if (TEST_PHASE === 'auth-persistence-text') return verifyTextAuthPersistence();
  if (TEST_PHASE === 'auth-persistence-browser') return verifyBrowserAuthPersistence();
  if (TEST_PHASE === 'auth-persistence-cleared') return verifyClearedAuthPersistence();
  if (TEST_PHASE === 'auth-env-lock') return verifyEnvironmentAuthLock();
  throw new Error(`未知 API 测试阶段: ${TEST_PHASE}`);
}

runPhase().then(finish).catch((err) => {
  console.error('\n测试脚本异常:', err);
  process.exitCode = 2;
});
