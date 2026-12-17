import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);

function loadDistModule(relativePath) {
  return require(fileURLToPath(new URL(`../server/dist/${relativePath}`, import.meta.url)));
}

const validation = loadDistModule('lib/validation.js');
const quality = loadDistModule('lib/quality.js');
const formatLock = loadDistModule('lib/formatLock.js');
const ytdlpEngine = loadDistModule('downloader/ytdlpEngine.js');
const extractor = loadDistModule('downloader/extractor.js');
const ytdlpAuth = loadDistModule('downloader/ytdlpAuth.js');
const errors = loadDistModule('lib/errors.js');
const cookieText = loadDistModule('lib/cookieText.js');
const configModule = loadDistModule('config.js');
const tiktokRetry = loadDistModule('downloader/tiktokRetry.js');
const bilibiliAuthService = loadDistModule('services/bilibiliAuthService.js');
const concurrencyLimiterModule = loadDistModule('lib/concurrencyLimiter.js');
const clientDisconnectModule = loadDistModule('lib/clientDisconnect.js');
const failureRateLimiterModule = loadDistModule('lib/failureRateLimiter.js');
const typescript = require(
  fileURLToPath(new URL('../server/node_modules/typescript/lib/typescript.js', import.meta.url)),
);

function loadTypeScriptModule(relativeUrl) {
  const filePath = fileURLToPath(new URL(relativeUrl, import.meta.url));
  const source = fs.readFileSync(filePath, 'utf8');
  const output = typescript.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      module: typescript.ModuleKind.CommonJS,
      target: typescript.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  const evaluate = new Function('module', 'exports', 'require', output);
  evaluate(module, module.exports, (specifier) => {
    if (specifier === '../../../server/src/shared/quality') return loadDistModule('shared/quality.js');
    throw new Error('Unexpected runtime import in transpiled web quality module');
  });
  return module.exports;
}

const webQuality = loadTypeScriptModule('../web/src/lib/quality.ts');
const queueSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/queue/queue.ts', import.meta.url)),
  'utf8',
);
const authServiceSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/services/bilibiliAuthService.ts', import.meta.url)),
  'utf8',
);
const instagramAuthServiceSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/services/instagramAuthService.ts', import.meta.url)),
  'utf8',
);
const platformAuthServiceSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/services/platformAuthService.ts', import.meta.url)),
  'utf8',
);
const qrLoginServiceSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/services/bilibiliQrLoginService.ts', import.meta.url)),
  'utf8',
);
const settingsRoutesSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/routes/settings.ts', import.meta.url)),
  'utf8',
);
const settingsPageSource = [
  '../web/src/features/settings/BilibiliAuthSettings.tsx',
  '../web/src/features/settings/useBilibiliAuth.ts',
].map(file => fs.readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
const extractorSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/downloader/extractor.ts', import.meta.url)),
  'utf8',
);
const ytdlpEngineSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/downloader/ytdlpEngine.ts', import.meta.url)),
  'utf8',
);
const appSource = fs.readFileSync(
  fileURLToPath(new URL('../server/src/app.ts', import.meta.url)),
  'utf8',
);
const dockerfileSource = fs.readFileSync(
  fileURLToPath(new URL('../Dockerfile', import.meta.url)),
  'utf8',
);
const composeSource = fs.readFileSync(
  fileURLToPath(new URL('../docker-compose.yml', import.meta.url)),
  'utf8',
);
const projectRoot = path.resolve(import.meta.dirname, '..');

function exportedFunction(module, name, modulePath) {
  assert.equal(
    typeof module[name],
    'function',
    `${modulePath} 必须导出 ${name}；请先重新构建服务端`,
  );
  return module[name];
}

const normalizeResolution = exportedFunction(validation, 'normalizeResolution', 'lib/validation.js');
const buildAvailableResolutions = exportedFunction(quality, 'buildAvailableResolutions', 'lib/quality.js');
const formatQualityLabel = exportedFunction(quality, 'formatQualityLabel', 'lib/quality.js');
const qualityDimension = exportedFunction(quality, 'qualityDimension', 'lib/quality.js');
const selectVideoFormat = exportedFunction(quality, 'selectVideoFormat', 'lib/quality.js');
const selectWebVideoFormat = exportedFunction(webQuality, 'selectVideoFormat', 'web/src/lib/quality.ts');
const availableWebFormatsForResolution = exportedFunction(
  webQuality,
  'availableFormatsForResolution',
  'web/src/lib/quality.ts',
);
const sourceFormatIdForSelection = exportedFunction(
  webQuality,
  'sourceFormatIdForSelection',
  'web/src/lib/quality.ts',
);
const requireSourceFormatId = exportedFunction(formatLock, 'requireSourceFormatId', 'lib/formatLock.js');
const resolveLockedVideoFormat = exportedFunction(
  formatLock,
  'resolveLockedVideoFormat',
  'lib/formatLock.js',
);
const buildFormatSelector = exportedFunction(ytdlpEngine, 'buildFormatSelector', 'downloader/ytdlpEngine.js');
const buildYtdlpArgs = exportedFunction(ytdlpEngine, 'buildYtdlpArgs', 'downloader/ytdlpEngine.js');
const mapYtdlpInfo = exportedFunction(extractor, 'mapYtdlpInfo', 'downloader/extractor.js');
const isPlayableYtdlpFormat = exportedFunction(
  extractor,
  'isPlayableYtdlpFormat',
  'downloader/extractor.js',
);
const douyinFormatQualityHint = exportedFunction(
  extractor,
  'douyinFormatQualityHint',
  'downloader/extractor.js',
);
const buildExtractMetaArgs = exportedFunction(
  extractor,
  'buildExtractMetaArgs',
  'downloader/extractor.js',
);
const resolveVimeoPlayerFallbackUrl = exportedFunction(
  extractor,
  'resolveVimeoPlayerFallbackUrl',
  'downloader/extractor.js',
);
const buildYtdlpAuthArgs = exportedFunction(ytdlpAuth, 'buildYtdlpAuthArgs', 'downloader/ytdlpAuth.js');
const buildYtdlpBrowserCookieExportArgs = exportedFunction(
  ytdlpAuth,
  'buildYtdlpBrowserCookieExportArgs',
  'downloader/ytdlpAuth.js',
);
const createYtdlpAuthSession = exportedFunction(
  ytdlpAuth,
  'createYtdlpAuthSession',
  'downloader/ytdlpAuth.js',
);
const exportYtdlpBrowserCookies = exportedFunction(
  ytdlpAuth,
  'exportYtdlpBrowserCookies',
  'downloader/ytdlpAuth.js',
);
const mapErrorToCode = exportedFunction(errors, 'mapErrorToCode', 'lib/errors.js');
const httpStatusForErrorCode = exportedFunction(
  errors,
  'httpStatusForErrorCode',
  'lib/errors.js',
);
const validateYtdlpProxy = exportedFunction(configModule, 'validateYtdlpProxy', 'config.js');
const validateDouyinProxyOverride = exportedFunction(
  configModule,
  'validateDouyinProxyOverride',
  'config.js',
);
const validateApiToken = exportedFunction(configModule, 'validateApiToken', 'config.js');
const validateCorsOrigins = exportedFunction(configModule, 'validateCorsOrigins', 'config.js');
const sanitizeBilibiliNetscapeCookieFile = exportedFunction(
  bilibiliAuthService,
  'sanitizeBilibiliNetscapeCookieFile',
  'services/bilibiliAuthService.js',
);
const ImmediateConcurrencyLimiter = concurrencyLimiterModule.ImmediateConcurrencyLimiter;
const bindClientDisconnect = exportedFunction(
  clientDisconnectModule,
  'bindClientDisconnect',
  'lib/clientDisconnect.js',
);
const FailureRateLimiter = failureRateLimiterModule.FailureRateLimiter;
const isRetryableTikTokProcessError = exportedFunction(
  tiktokRetry,
  'isRetryableTikTokProcessError',
  'downloader/tiktokRetry.js',
);
const runYtdlpProcessWithRetries = exportedFunction(
  tiktokRetry,
  'runYtdlpProcessWithRetries',
  'downloader/tiktokRetry.js',
);
const tiktokProcessAttempt = exportedFunction(
  tiktokRetry,
  'tiktokProcessAttempt',
  'downloader/tiktokRetry.js',
);
const bilibiliCookieTextToNetscape = exportedFunction(
  cookieText,
  'bilibiliCookieTextToNetscape',
  'lib/cookieText.js',
);

const checks = [];

function check(name, fn) {
  fn();
  checks.push(name);
  console.log(`  PASS  ${name}`);
}

async function checkAsync(name, fn) {
  await fn();
  checks.push(name);
  console.log(`  PASS  ${name}`);
}

function format({
  id,
  height,
  width = height === null ? null : Math.round((height * 16) / 9),
  fps,
  resolution,
  ext = 'mp4',
  vcodec = 'avc1',
  acodec = 'none',
  tbr = 1000,
  filesize = null,
  filesizeApprox = null,
}) {
  return {
    formatId: id,
    ext,
    resolution: resolution ?? (height === null
      ? 'audio only'
      : `${width === null ? height : Math.min(width, height)}p${fps >= 50 ? Math.round(fps) : ''}`),
    height,
    width,
    vcodec,
    acodec,
    filesize,
    filesizeApprox,
    tbr,
    fps,
  };
}

function assertEveryBranchHas(selector, expectedFilter) {
  const branches = selector.split('/');
  assert.ok(branches.length > 1, `selector 应包含受约束的降级分支: ${selector}`);
  for (const branch of branches) {
    assert.ok(branch.includes(expectedFilter), `分支缺少 ${expectedFilter}: ${branch}`);
  }
}

function assertEveryBranchHasDimension(selector, dimension) {
  const branches = selector.split('/');
  assert.ok(branches.length > 1, `selector 应包含受约束的降级分支: ${selector}`);
  for (const branch of branches) {
    assert.ok(
      branch.includes(`[height=${dimension}]`) || branch.includes(`[width=${dimension}]`),
      `分支缺少 ${dimension}p 短边约束: ${branch}`,
    );
  }
}

function captureError(fn) {
  let captured = null;
  try {
    fn();
  } catch (error) {
    captured = error;
  }
  assert.ok(captured instanceof Error, '调用必须明确抛出 Error');
  return captured;
}

function assertErrorDoesNotLeak(error, forbiddenValues) {
  for (const value of forbiddenValues) {
    if (!value) continue;
    assert.ok(!error.message.includes(value), '认证错误不得泄露 Cookie 内容或本地源路径');
  }
}

console.log('\n== 发布安全边界 ==');

check('Bilibili Cookie 文件规范化后仅保留 bilibili.com 域记录', () => {
  const foreignSecret = 'foreign-cookie-secret-quality-test';
  const bilibiliSecret = 'bilibili-cookie-secret-quality-test';
  const sourcePath = String.raw`C:\private\browser-profile\cookies.txt`;
  const input = Buffer.from([
    '# Netscape HTTP Cookie File',
    `# source: ${sourcePath}`,
    `.example.com\tTRUE\t/\tTRUE\t0\tsessionid\t${foreignSecret}`,
    `#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${bilibiliSecret}`,
    `api.bilibili.com\tFALSE\t/\tTRUE\t0\tbili_jct\tquality-csrf`,
    '',
  ].join('\n'));
  const sanitized = sanitizeBilibiliNetscapeCookieFile(input).toString('utf8');
  assert.equal(
    sanitized,
    [
      '# Netscape HTTP Cookie File',
      `#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${bilibiliSecret}`,
      'api.bilibili.com\tFALSE\t/\tTRUE\t0\tbili_jct\tquality-csrf',
      '',
    ].join('\n'),
  );
  assert.ok(!sanitized.includes(foreignSecret));
  assert.ok(!sanitized.includes(sourcePath));
});

check('Bilibili Cookie 文件拒绝仅含外域记录', () => {
  const error = captureError(() =>
    sanitizeBilibiliNetscapeCookieFile(
      Buffer.from('# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tTRUE\t0\tsessionid\tsecret\n'),
    ),
  );
  assert.equal(error.code, 'INVALID_COOKIE_FILE');
});

check('解析并发门控达到容量后立即拒绝且释放幂等', () => {
  assert.equal(typeof ImmediateConcurrencyLimiter, 'function');
  const limiter = new ImmediateConcurrencyLimiter(2);
  const releaseFirst = limiter.tryAcquire();
  const releaseSecond = limiter.tryAcquire();
  assert.equal(typeof releaseFirst, 'function');
  assert.equal(typeof releaseSecond, 'function');
  assert.equal(limiter.activeCount, 2);
  assert.equal(limiter.tryAcquire(), null);
  releaseFirst();
  releaseFirst();
  assert.equal(limiter.activeCount, 1);
  assert.equal(typeof limiter.tryAcquire(), 'function');
});

await checkAsync('解析并发等待按释放继续且支持取消', async () => {
  const limiter = new ImmediateConcurrencyLimiter(1);
  const releaseFirst = limiter.tryAcquire();
  assert.equal(typeof releaseFirst, 'function');

  const queued = limiter.acquire();
  assert.equal(limiter.activeCount, 1);
  releaseFirst();
  const releaseQueued = await queued;
  assert.equal(typeof releaseQueued, 'function');
  assert.equal(limiter.activeCount, 1);

  const cancellation = new AbortController();
  const cancelled = limiter.acquire(cancellation.signal);
  cancellation.abort();
  assert.equal(await cancelled, null);
  releaseQueued();
  assert.equal(limiter.activeCount, 0);
});

check('客户端提前断连只触发一次取消且正常响应关闭不取消', () => {
  const req = new EventEmitter();
  req.aborted = false;
  const res = new EventEmitter();
  res.writableEnded = false;
  let cancelled = 0;
  const unbind = bindClientDisconnect(req, res, () => {
    cancelled += 1;
  });
  res.emit('close');
  req.emit('aborted');
  assert.equal(cancelled, 1);
  unbind();

  const completedReq = new EventEmitter();
  completedReq.aborted = false;
  const completedRes = new EventEmitter();
  completedRes.writableEnded = true;
  bindClientDisconnect(completedReq, completedRes, () => {
    cancelled += 1;
  });
  completedRes.emit('close');
  assert.equal(cancelled, 1);
});

check('认证失败限流具有阈值、恢复和有界 key 数量', () => {
  assert.equal(typeof FailureRateLimiter, 'function');
  const limiter = new FailureRateLimiter({
    maxFailures: 2,
    windowMs: 1_000,
    blockMs: 5_000,
    maxKeys: 2,
  });
  assert.equal(limiter.recordFailure('client-a', 100).limited, false);
  const blocked = limiter.recordFailure('client-a', 200);
  assert.equal(blocked.limited, true);
  assert.equal(blocked.retryAfterSeconds, 5);
  limiter.clear('client-a');
  assert.equal(limiter.recordFailure('client-a', 300).limited, false);
  limiter.recordFailure('client-b', 300);
  limiter.recordFailure('client-c', 300);
  assert.equal(limiter.keyCount, 2);
});

check('远程 API_TOKEN 与显式 CORS origin 执行严格配置校验', () => {
  assert.equal(validateApiToken('127.0.0.1', 'short'), 'short');
  assert.throws(() => validateApiToken('0.0.0.0', 'short'));
  assert.throws(() => validateApiToken('0.0.0.0', 'replace-with-a-long-random-secret'));
  assert.throws(() => validateApiToken('0.0.0.0', 'valid-looking-token-with\ncontrol'));
  assert.equal(
    validateApiToken('0.0.0.0', 'vdm-random-remote-token-0123456789'),
    'vdm-random-remote-token-0123456789',
  );
  assert.deepEqual(
    validateCorsOrigins('https://example.com,http://localhost:5173,https://example.com'),
    ['https://example.com', 'http://localhost:5173'],
  );
  for (const invalid of ['not-an-origin', 'ftp://example.com', 'https://example.com/', 'https://example.com/path']) {
    assert.throws(() => validateCorsOrigins(invalid));
  }
});

check('解析过载错误映射为 429', () => {
  assert.equal(httpStatusForErrorCode('PARSE_BUSY'), 429);
});

console.log('\n== 浏览器 Cookie 错误诊断 ==');

const browserCookieDiagnostics = [
  {
    name: '浏览器 Cookie 数据库被占用',
    stderr: 'ERROR: Could not copy Chrome cookie database. cookies required to sign in',
    code: 'BROWSER_COOKIE_LOCKED',
    status: 409,
    message: '无法读取浏览器 Cookie：请优先改用设置页的 Cookie 文本或 Cookie 文件；如需继续使用浏览器模式，请完全退出 Chrome/Edge（包括后台进程）后重试',
  },
  {
    name: 'Windows DPAPI 解密失败',
    stderr: 'ERROR: Failed to decrypt with DPAPI. Cookies required to log in',
    code: 'BROWSER_COOKIE_DECRYPT_FAILED',
    status: 400,
    message: '新版 Chrome 可能阻止第三方解密 Cookie：请改用设置页的 Cookie 文本或 Cookie 文件',
  },
  {
    name: '浏览器 Profile 或 Cookies 数据库不存在',
    stderr: 'ERROR: browser profile does not exist; could not find chrome cookies database in "C:\\private\\Chrome\\User Data\\Missing Profile"',
    code: 'BROWSER_PROFILE_NOT_FOUND',
    status: 400,
    message: '未找到浏览器 Cookie 数据库：请优先改用设置页的 Cookie 文本或 Cookie 文件；如需继续使用浏览器模式，请检查浏览器名称和 Profile（如 chrome:Default）',
  },
  {
    name: 'yt-dlp 不支持浏览器规格',
    stderr: 'ERROR: unsupported browser specified for cookies: "private-browser-name"',
    code: 'BROWSER_NOT_SUPPORTED',
    status: 400,
    message: 'yt-dlp 不支持该浏览器规格：请改用设置页的 Cookie 文本或 Cookie 文件，或使用 chrome、edge、firefox 等受支持浏览器',
  },
];

for (const diagnostic of browserCookieDiagnostics) {
  check(`${diagnostic.name}返回独立且可操作的诊断`, () => {
    const mapped = mapErrorToCode(new Error(diagnostic.stderr));
    assert.deepEqual(mapped, { code: diagnostic.code, message: diagnostic.message });
    assert.equal(httpStatusForErrorCode(mapped.code), diagnostic.status);
    assert.ok(!mapped.message.includes('C:\\private'));
    assert.ok(!mapped.message.includes('private-browser-name'));
  });
}

console.log('\n== Vimeo 安全播放器回退 ==');

const vimeoMacosOAuth401 =
  'ERROR: [vimeo] 1217754249: Failed to fetch macos OAuth token: HTTP Error 401: Unauthorized';
const vimeoLoginOnly =
  'ERROR: [vimeo] 1217754249: The Vimeo extractor only works when logged-in';

check('Vimeo 主域纯数字链接仅在精确上游诊断下回退到官方播放器', () => {
  const expected = 'https://player.vimeo.com/video/1217754249';
  assert.equal(
    resolveVimeoPlayerFallbackUrl(
      'https://vimeo.com/1217754249?share=copy&fl=cl&fe=ci',
      vimeoMacosOAuth401,
    ),
    expected,
  );
  assert.equal(
    resolveVimeoPlayerFallbackUrl('https://www.vimeo.com/1217754249/', vimeoLoginOnly),
    expected,
  );
});

check('Vimeo 回退拒绝非简单数字链接、非跟踪查询及非精确诊断', () => {
  const rejectedInputs = [
    ['http://vimeo.com/1217754249', vimeoMacosOAuth401],
    ['https://player.vimeo.com/video/1217754249', vimeoMacosOAuth401],
    ['https://vimeo.com/channels/staffpicks/1217754249', vimeoMacosOAuth401],
    ['https://vimeo.com/1217754249/private-hash', vimeoMacosOAuth401],
    ['https://vimeo.com/1217754249#private-hash', vimeoMacosOAuth401],
    ['https://vimeo.com/1217754249?h=private-hash', vimeoMacosOAuth401],
    ['https://vimeo.com/1217754249?share=copy&token=private', vimeoMacosOAuth401],
    ['https://example.com/1217754249', vimeoMacosOAuth401],
    ['https://vimeo.com/1217754249', 'ERROR: HTTP Error 401: Unauthorized'],
    ['https://vimeo.com/1217754249', 'This extractor only works when logged-in'],
    ['https://vimeo.com/1217754249', 'Failed to fetch OAuth token: HTTP Error 401: Unauthorized'],
  ];

  for (const [url, diagnostics] of rejectedInputs) {
    assert.equal(resolveVimeoPlayerFallbackUrl(url, diagnostics), null, `${url} 不得被回退`);
  }
});

check('Vimeo 普通 401 与注册用户限制映射为登录授权错误', () => {
  for (const diagnostic of [
    'ERROR: [vimeo] Unable to download webpage: HTTP Error 401: Unauthorized',
    'ERROR: [vimeo] This video is only available to registered users',
  ]) {
    const mapped = mapErrorToCode(new Error(diagnostic));
    assert.equal(mapped.code, 'AUTH_REQUIRED');
    assert.equal(httpStatusForErrorCode(mapped.code), 401);
  }
});

check('Vimeo 密码、嵌入来源与 TLS 指纹限制返回可操作的独立错误', () => {
  const diagnostics = [
    {
      stderr: 'This video is password-protected, use the --video-password option',
      code: 'VIDEO_PASSWORD_REQUIRED',
      status: 401,
    },
    {
      stderr: 'Cannot download embed-only video without embedding URL',
      code: 'EMBED_URL_REQUIRED',
      status: 403,
    },
    {
      stderr:
        'This request has been blocked due to its TLS fingerprint. If you are using a data center IP or VPN/proxy, your IP may be blocked',
      code: 'UPSTREAM_BLOCKED',
      status: 502,
    },
  ];

  for (const diagnostic of diagnostics) {
    const mapped = mapErrorToCode(new Error(diagnostic.stderr));
    assert.equal(mapped.code, diagnostic.code);
    assert.equal(httpStatusForErrorCode(mapped.code), diagnostic.status);
  }
});

check('Vimeo 限流诊断即使包含 logged-in 仍优先映射为 429', () => {
  const mapped = mapErrorToCode(
    new Error('ERROR: HTTP Error 429: Too Many Requests; The Vimeo extractor only works when logged-in'),
  );
  assert.equal(mapped.code, 'RATE_LIMITED');
  assert.equal(httpStatusForErrorCode(mapped.code), 429);
});

console.log('\n== Instagram 错误诊断 ==');

check('Instagram 受限、私密及关注者内容映射为平台登录授权错误', () => {
  for (const diagnostic of [
    'ERROR: [Instagram] Restricted Video. Use --cookies-from-browser or --cookies for the authentication',
    'ERROR: [Instagram] This content is only available for registered users who follow this account',
    'ERROR: [instagram:story] You need to log in to access this content',
  ]) {
    const mapped = mapErrorToCode(new Error(diagnostic));
    assert.equal(mapped.code, 'AUTH_REQUIRED', diagnostic);
    assert.equal(httpStatusForErrorCode(mapped.code), 401);
    assert.match(mapped.message, /该平台.*Cookie|Cookie.*登录状态/u);
    assert.doesNotMatch(mapped.message, /会员|画质/u);
  }
});

check('Instagram 匿名访问限流优先于登录页重定向诊断', () => {
  const mapped = mapErrorToCode(
    new Error(
      'ERROR: [Instagram] The webpage request was redirected to the login page. ' +
        'You have exceeded the rate-limit for accessing posts anonymously',
    ),
  );
  assert.equal(mapped.code, 'RATE_LIMITED');
  assert.equal(httpStatusForErrorCode(mapped.code), 429);
});

check('Instagram 空媒体响应提供 Cookie、网络出口及临时异常指引', () => {
  const mapped = mapErrorToCode(
    new Error(
      'ERROR: [Instagram] Instagram sent an empty media response. ' +
        'Check if this post is accessible in your browser without being logged-in',
    ),
  );
  assert.equal(mapped.code, 'INSTAGRAM_MEDIA_UNAVAILABLE');
  assert.equal(httpStatusForErrorCode(mapped.code), 502);
  assert.match(mapped.message, /Instagram/u);
  assert.match(mapped.message, /Cookie/u);
  assert.match(mapped.message, /网络出口|平台临时异常/u);
});

check('Instagram 纯图片帖子与不存在的视频使用不同错误', () => {
  const mapped = mapErrorToCode(
    new Error('ERROR: [Instagram] CExample: There is no video in this post'),
  );
  assert.equal(mapped.code, 'POST_HAS_NO_VIDEO');
  assert.equal(httpStatusForErrorCode(mapped.code), 422);
  assert.match(mapped.message, /帖子不包含可下载的视频/u);
});

check('TikTok process retry only accepts transient WAF and TLS diagnostics', () => {
  assert.equal(
    isRetryableTikTokProcessError(
      'tiktok',
      'ERROR: Unable to extract universal data for rehydration',
    ),
    true,
  );
  assert.equal(
    isRetryableTikTokProcessError(
      'tiktok',
      'curl: (35) TLS connect error: OPENSSL_internal:invalid library',
    ),
    true,
  );
  assert.equal(
    isRetryableTikTokProcessError(
      'tiktok',
      'ERROR: [TikTok] Unexpected response from webpage request: HTTP Error 403: Forbidden',
    ),
    true,
  );
  assert.equal(
    isRetryableTikTokProcessError(
      'tiktok',
      'ERROR: [TikTok] Got HTTP error 403 when using impersonate target chrome',
    ),
    true,
  );
  assert.equal(
    isRetryableTikTokProcessError('tiktok', 'ERROR: HTTP Error 403: Forbidden'),
    false,
  );
  assert.equal(isRetryableTikTokProcessError('tiktok', 'login required'), false);
  for (const diagnostic of [
    'Unexpected response from webpage request; login required',
    'Unexpected response from webpage request; private video',
    'Unexpected response from webpage request; not available in your country',
    'Unexpected response from webpage request; HTTP Error 429: Too Many Requests',
  ]) {
    assert.equal(isRetryableTikTokProcessError('tiktok', diagnostic), false);
  }
  assert.equal(
    isRetryableTikTokProcessError(
      'vimeo',
      'ERROR: Unable to extract universal data for rehydration',
    ),
    false,
  );
  assert.equal(
    isRetryableTikTokProcessError(
      'douyin',
      'ERROR: Unable to extract universal data for rehydration',
    ),
    false,
  );
});

await checkAsync('TikTok process retry rotates impersonation and respects the retry budget', async () => {
  const seenAttempts = [];
  const seenDelays = [];
  const result = await runYtdlpProcessWithRetries({
    platform: 'tiktok',
    retryCount: 2,
    run: async (attempt) => {
      seenAttempts.push(attempt);
      if (attempt.attempt < 2) {
        throw new Error('Unable to extract universal data for rehydration');
      }
      return 'ok';
    },
    delay: async (delayMs) => {
      seenDelays.push(delayMs);
    },
  });

  assert.equal(result, 'ok');
  assert.deepEqual(seenAttempts, [
    tiktokProcessAttempt(0),
    tiktokProcessAttempt(1),
    tiktokProcessAttempt(2),
  ]);
  assert.deepEqual(seenDelays, [250, 500]);

  let definitiveAttempts = 0;
  await assert.rejects(
    runYtdlpProcessWithRetries({
      platform: 'tiktok',
      retryCount: 5,
      run: async () => {
        definitiveAttempts += 1;
        throw new Error('TikTok is requiring login for access to this content');
      },
      delay: async () => undefined,
    }),
    /requiring login/u,
  );
  assert.equal(definitiveAttempts, 1);
});

console.log('\n== TikTok 网络与格式回退 ==');

check('TikTok 地区、WAF 和空媒体响应返回可操作的上游阻断错误', () => {
  const diagnostics = [
    'ERROR: [TikTok] 123: Unexpected response from webpage request',
    'ERROR: [TikTok] 123: Unable to extract universal data for rehydration',
    'ERROR: [TikTok] 123: Unable to solve JS challenge',
    'ERROR: [TikTok] 123: Video not available, status code -1',
    'ERROR: [TikTok] 123: Your IP address is blocked from accessing this post',
    'ERROR: Did not get any data blocks',
    'ERROR: The downloaded file is empty',
  ];

  for (const diagnostic of diagnostics) {
    const mapped = mapErrorToCode(new Error(diagnostic));
    assert.equal(mapped.code, 'UPSTREAM_BLOCKED', diagnostic);
    assert.equal(httpStatusForErrorCode(mapped.code), 502);
    assert.match(mapped.message, /更换代理\/VPN 节点|切换到可访问该平台的网络/u);
  }
});

check('TikTok 视频状态与登录限制保持独立错误分类', () => {
  for (const diagnostic of [
    'ERROR: [TikTok] 123: Video not available, status code 10216',
    'ERROR: [TikTok] 123: Video not available, status code 10222',
  ]) {
    const mapped = mapErrorToCode(new Error(diagnostic));
    assert.equal(mapped.code, 'VIDEO_UNAVAILABLE');
    assert.equal(httpStatusForErrorCode(mapped.code), 403);
  }

  for (const diagnostic of [
    'ERROR: [TikTok] TikTok is requiring login for access to this content',
    'ERROR: [TikTok] Fresh cookies (not necessarily logged in) are needed',
  ]) {
    const mapped = mapErrorToCode(new Error(diagnostic));
    assert.equal(mapped.code, 'AUTH_REQUIRED');
    assert.equal(httpStatusForErrorCode(mapped.code), 401);
  }
});

check('TikTok 限流诊断优先于网页阻断诊断', () => {
  const mapped = mapErrorToCode(
    new Error('ERROR: [TikTok] HTTP Error 429: Too Many Requests; Unexpected response from webpage request'),
  );
  assert.equal(mapped.code, 'RATE_LIMITED');
  assert.equal(httpStatusForErrorCode(mapped.code), 429);
});

console.log('\n== 抖音 Cookie 与访问诊断 ==');

check('抖音 fresh-cookie 诊断返回专用可操作提示', () => {
  const mapped = mapErrorToCode(
    new Error('ERROR: [Douyin] 7512345678901234567: Fresh cookies (not necessarily logged in) are needed'),
  );
  assert.equal(mapped.code, 'DOUYIN_COOKIE_REQUIRED');
  assert.equal(httpStatusForErrorCode(mapped.code), 401);
  assert.match(mapped.message, /抖音/u);
  assert.match(mapped.message, /DOUYIN_COOKIES_(?:FILE|FROM_BROWSER)/u);
  assert.doesNotMatch(mapped.message, /Bilibili|Instagram/u);
});

check('抖音限流和访问挑战优先于通用错误', () => {
  const limited = mapErrorToCode(
    new Error('ERROR: [Douyin] HTTP Error 429: Too Many Requests; Fresh cookies are needed'),
  );
  assert.equal(limited.code, 'RATE_LIMITED');
  assert.equal(httpStatusForErrorCode(limited.code), 429);

  for (const diagnostic of [
    'ERROR: [Douyin] Failed to download web detail JSON: HTTP Error 403: Forbidden',
    'ERROR: [Douyin] Verification challenge returned HTTP Error 412: Precondition Failed',
  ]) {
    const mapped = mapErrorToCode(new Error(diagnostic));
    assert.equal(mapped.code, 'UPSTREAM_BLOCKED', diagnostic);
    assert.equal(httpStatusForErrorCode(mapped.code), 502);
  }
});

check('yt-dlp 代理配置只接受无凭据的显式代理 URL', () => {
  for (const proxy of [
    'http://127.0.0.1:7890',
    'https://proxy.example:8443',
    'socks4://127.0.0.1:1080',
    'socks4a://proxy.example:1080',
    'socks5://127.0.0.1:1080',
    'socks5h://[::1]:1080',
  ]) {
    assert.equal(validateYtdlpProxy(proxy), proxy);
  }
  assert.equal(validateYtdlpProxy('  '), '');

  const secret = 'private-proxy-password';
  for (const proxy of [
    'ftp://proxy.example:21',
    `http://user:${secret}@proxy.example:8080`,
    'http://proxy.example:8080/path',
    'http://proxy.example:8080?mode=private',
    'http://proxy.example:8080#fragment',
    'not-a-proxy-url',
    'http://proxy.example:8080\nnext',
  ]) {
    assert.throws(
      () => validateYtdlpProxy(proxy),
      (err) => err instanceof Error && !err.message.includes(secret) && /YTDLP_PROXY/u.test(err.message),
    );
  }
});

check('抖音代理覆盖区分继承、直连和独立代理 URL', () => {
  for (const inherited of [undefined, '', '   ']) {
    assert.equal(validateDouyinProxyOverride(inherited), null);
  }
  assert.equal(validateDouyinProxyOverride('direct'), '');
  assert.equal(validateDouyinProxyOverride(' DIRECT '), '');

  for (const proxy of [
    'http://127.0.0.1:7890',
    'https://proxy.example:8443',
    'socks5h://proxy.example:1080',
  ]) {
    assert.equal(validateDouyinProxyOverride(proxy), proxy);
  }

  const secret = 'douyin-private-proxy-password';
  for (const proxy of [
    'ftp://proxy.example:21',
    `http://user:${secret}@proxy.example:8080`,
    'http://proxy.example:8080/path',
    'not-a-proxy-url',
  ]) {
    assert.throws(
      () => validateDouyinProxyOverride(proxy),
      (err) => err instanceof Error && !err.message.includes(secret) && /DOUYIN_PROXY/u.test(err.message),
    );
  }

  assert.match(platformAuthServiceSource, /config\.douyinProxyOverride !== null/u);
  assert.match(platformAuthServiceSource, /return config\.douyinProxyOverride/u);
  assert.match(extractorSource, /proxy: getYtdlpProxy\(platform\)/u);
  assert.match(ytdlpEngineSource, /proxy: getYtdlpProxy\(req\.platform\)/u);
});

check('代理同时进入解析和下载参数且 TikTok/抖音下载探测候选格式', () => {
  const proxy = 'socks5h://127.0.0.1:7890';
  const parseUrl = 'https://www.tiktok.com/@user/video/1234567890123456789';
  const bestSelector = buildFormatSelector('best', 'mp4');
  const parseArgs = buildExtractMetaArgs({
    proxy,
    url: parseUrl,
    requestTimeoutSec: 30,
    retryCount: 2,
  });
  assert.equal(parseArgs.filter((arg) => arg === '--proxy').length, 1);
  assert.equal(parseArgs[parseArgs.indexOf('--proxy') + 1], proxy);
  assert.equal(parseArgs.at(-1), parseUrl);

  const downloadArgs = buildYtdlpArgs({
    platform: 'tiktok',
    proxy,
    url: parseUrl,
    selector: bestSelector,
    outputTemplate: 'tiktok-test.%(ext)s',
    resolution: 'best',
    format: 'mp4',
    resume: false,
    requestTimeoutSec: 30,
    retryCount: 2,
    maxSpeedBytesPerSec: 0,
    ffmpegPath: 'ffmpeg',
  });
  assert.equal(downloadArgs.filter((arg) => arg === '--proxy').length, 1);
  assert.equal(downloadArgs[downloadArgs.indexOf('--proxy') + 1], proxy);
  assert.equal(downloadArgs.filter((arg) => arg === '--check-formats').length, 1);
  assert.equal(downloadArgs.at(-1), parseUrl);

  const douyinUrl = 'https://www.douyin.com/video/7512345678901234567';
  const douyinArgs = buildYtdlpArgs({
    platform: 'douyin',
    proxy,
    url: douyinUrl,
    selector: bestSelector,
    outputTemplate: 'douyin-test.%(ext)s',
    resolution: 'best',
    format: 'mp4',
    resume: false,
    requestTimeoutSec: 30,
    retryCount: 2,
    maxSpeedBytesPerSec: 0,
    ffmpegPath: 'ffmpeg',
  });
  assert.equal(douyinArgs[douyinArgs.indexOf('--proxy') + 1], proxy);
  assert.equal(douyinArgs.filter((arg) => arg === '--check-formats').length, 1);
  assert.equal(douyinArgs.at(-1), douyinUrl);

  const regularArgs = buildYtdlpArgs({
    platform: 'youtube',
    url: 'https://www.youtube.com/watch?v=quality-test',
    selector: bestSelector,
    outputTemplate: 'regular-test.%(ext)s',
    resolution: 'best',
    format: 'mp4',
    resume: false,
    requestTimeoutSec: 30,
    retryCount: 2,
    maxSpeedBytesPerSec: 0,
    ffmpegPath: 'ffmpeg',
  });
  assert.ok(!regularArgs.includes('--proxy'));
  assert.ok(!regularArgs.includes('--check-formats'));
});

check('Docker 安装 TikTok 指纹依赖并透传显式代理', () => {
  assert.match(dockerfileSource, /yt-dlp\[default,curl-cffi\]/u);
  assert.match(composeSource, /YTDLP_PROXY:\s*"\$\{VDM_YTDLP_PROXY:-\}"/u);
});

check('拒绝来源日志只记录路径且不会记录查询串', () => {
  const logStart = appSource.indexOf("logger.warn('Rejected API origin'");
  const logEnd = appSource.indexOf('});', logStart);
  assert.ok(logStart >= 0 && logEnd > logStart);
  const logSource = appSource.slice(logStart, logEnd);
  assert.match(logSource, /path:\s*req\.path/u);
  assert.doesNotMatch(logSource, /originalUrl/u);
});

console.log('\n== Bilibili Cookie 文本解析 ==');

check('单行 Cookie 请求头转换为 Netscape 格式并保留值中的等号、百分号与逗号', () => {
  const converted = bilibiliCookieTextToNetscape(
    'Cookie: SESSDATA=abc==%2F%3D+plus,tail; DedeUserID=42; DedeUserID=ignored; bili_jct=csrf=token',
  );
  assert.ok(Buffer.isBuffer(converted));
  assert.equal(
    converted.toString('utf8'),
    [
      '# Netscape HTTP Cookie File',
      '.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tabc==%2F%3D+plus,tail',
      '.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t42',
      '.bilibili.com\tTRUE\t/\tTRUE\t0\tbili_jct\tcsrf=token',
      '',
    ].join('\n'),
  );
  assert.ok(!converted.includes(Buffer.from('ignored', 'utf8')), '重复 Cookie 名应保留第一次出现的值');
});

check('Cookie 文本拒绝缺失 SESSDATA、控制字符、超长及畸形项且不泄露输入', () => {
  const privateMarker = 'private-cookie-text-marker';
  const invalidValues = [
    null,
    '',
    'Cookie:',
    `DedeUserID=${privateMarker}`,
    'SESSDATA=',
    `SESSDATA=${privateMarker}\nDedeUserID=42`,
    `SESSDATA=${privateMarker}; malformed-item`,
    `SESS DATA=${privateMarker}`,
    `SESSDATA=${privateMarker};`,
    `SESSDATA=${'a'.repeat(16 * 1024)}`,
    [`SESSDATA=${privateMarker}`, ...Array.from({ length: 256 }, (_, index) => `c${index}=v`)].join(';'),
  ];
  for (const value of invalidValues) {
    const error = captureError(() => bilibiliCookieTextToNetscape(value));
    assert.equal(error.code, 'INVALID_COOKIE_TEXT');
    assert.equal(
      error.message,
      'Cookie 文本无效：请粘贴不超过 16 KiB、包含非空 SESSDATA 的单行 Bilibili Cookie 请求头',
    );
    assert.ok(!error.message.includes(privateMarker));
  }
});

console.log('\n== Bilibili 官方二维码登录 ==');

check('二维码协议固定官方端点并兼容当前及旧版官方二维码地址', () => {
  assert.match(qrLoginServiceSource, /officialOrigin\s*=\s*'https:\/\/passport\.bilibili\.com'/u);
  assert.match(qrLoginServiceSource, /parsed\.origin\s*===\s*'https:\/\/account\.bilibili\.com'/u);
  assert.match(qrLoginServiceSource, /\/h5\/account-h5\/auth\/scan-web/u);
  assert.match(qrLoginServiceSource, /parsed\.origin\s*===\s*'https:\/\/passport\.bilibili\.com'/u);
  assert.match(qrLoginServiceSource, /process\.env\.VDM_TEST_INSTANCE\s*!==\s*'1'/u);
  assert.match(qrLoginServiceSource, /!isLoopbackName\(parsed\.hostname\)/u);
});

check('本地二维码会话只通过静态 POST 路径和 JSON body 传递', () => {
  assert.match(settingsRoutesSource, /'\/bilibili-auth\/qr\/poll'/u);
  assert.match(settingsRoutesSource, /'\/bilibili-auth\/qr\/cancel'/u);
  assert.doesNotMatch(settingsRoutesSource, /bilibili-auth\/qr\/:sessionId/u);
  assert.match(qrLoginServiceSource, /Object\.keys\(input\)\.length\s*!==\s*1/u);
});

check('二维码成功优先使用受限 Set-Cookie，并安全回退到旧版 URL Cookie', () => {
  const headerStart = qrLoginServiceSource.indexOf('function extractSetCookieText');
  const callbackStart = qrLoginServiceSource.indexOf('function extractCallbackCookieText');
  const extractEnd = qrLoginServiceSource.indexOf('export async function startBilibiliQrLogin', callbackStart);
  assert.ok(headerStart >= 0 && callbackStart > headerStart && extractEnd > callbackStart);
  const headerSource = qrLoginServiceSource.slice(headerStart, callbackStart);
  const callbackSource = qrLoginServiceSource.slice(callbackStart, extractEnd);
  assert.match(qrLoginServiceSource, /response\.headers\.getSetCookie\(\)/u);
  assert.match(qrLoginServiceSource, /extractSetCookieText\(response\.setCookies\)\s*\?\?\s*extractCallbackCookieText\(data\.url\)/u);
  assert.match(headerSource, /domain !== 'bilibili\.com' && domain !== '\.bilibili\.com'/u);
  assert.match(headerSource, /ALLOWED_LOGIN_COOKIE_NAMES\.has\(name\)/u);
  assert.match(headerSource, /if \(!cookies\.has\('SESSDATA'\)\) loginFailure\(\)/u);
  assert.match(callbackSource, /const rawQuery = value\.slice\(queryStart \+ 1\)/u);
  assert.match(callbackSource, /const separator = item\.indexOf\('='\)/u);
  assert.match(callbackSource, /ALLOWED_LOGIN_COOKIE_NAMES\.has\(name\)/u);
  assert.match(callbackSource, /seenCookieNames\.has\(name\)/u);
  assert.doesNotMatch(callbackSource, /searchParams\.get\(/u);
  assert.doesNotMatch(`${headerSource}${callbackSource}`, /refresh_token/u);
});

check('二维码轮询具备并发上限、single-flight、幂等终态和认证版本失效', () => {
  assert.match(qrLoginServiceSource, /sessions\.size \+ pendingStarts >= MAX_QR_SESSIONS/u);
  assert.match(qrLoginServiceSource, /session\.pollInFlight/u);
  assert.match(qrLoginServiceSource, /session\.terminalResult/u);
  assert.match(qrLoginServiceSource, /session\.terminalError/u);
  assert.match(qrLoginServiceSource, /session\.authRevision !== getBilibiliAuthRevision\(\)/u);
  assert.match(qrLoginServiceSource, /AbortSignal\.timeout\(PASSPORT_REQUEST_TIMEOUT_MS\)/u);
  assert.match(qrLoginServiceSource, /MAX_PASSPORT_RESPONSE_BYTES/u);
});

check('设置页使用本地 QR 组件且不会把登录 URL 渲染为文本', () => {
  assert.match(settingsPageSource, /import \{ QRCodeSVG \} from 'qrcode\.react'/u);
  assert.match(settingsPageSource, /<QRCodeSVG[\s\S]*?value=\{bilibiliQrSession\.loginUrl\}/u);
  assert.doesNotMatch(settingsPageSource, />\{bilibiliQrSession\.loginUrl\}</u);
  assert.match(settingsPageSource, /扫码登录（推荐）/u);
  assert.match(settingsPageSource, /isRetryableBilibiliQrPollError/u);
  assert.match(settingsPageSource, /setBilibiliQrState\('recovering'\)/u);
  assert.match(settingsPageSource, /网络波动，正在自动重试登录状态/u);
});

console.log('\n== 清晰度规范化 ==');

check('规范化大小写、空白与 fps 后缀', () => {
  assert.equal(normalizeResolution(' 2160P '), '2160p');
  assert.equal(normalizeResolution('1080P60'), '1080p60');
  assert.equal(normalizeResolution(' 1080p60FPS '), '1080p60');
  assert.equal(normalizeResolution(' Audio Only '), 'audio only');
  assert.equal(normalizeResolution(' BEST '), 'best');
});

check('拒绝越界或含糊的清晰度', () => {
  assert.equal(normalizeResolution('15p'), null);
  assert.equal(normalizeResolution('1080p0'), null);
  assert.equal(normalizeResolution('1080p241'), null);
  assert.equal(normalizeResolution('1080p60hz'), null);
  assert.equal(normalizeResolution(1080), null);
});

console.log('\n== 可用质量排序 ==');

check('五档原生画质使用面向用户的中文名称', () => {
  assert.equal(formatQualityLabel('2160p'), '超清 4K');
  assert.equal(formatQualityLabel('1440p'), '超清 2K');
  assert.equal(formatQualityLabel('1080p'), '高清 1080P');
  assert.equal(formatQualityLabel('720p'), '高清 720P');
  assert.equal(formatQualityLabel('540p'), '标清 540P');
  assert.equal(formatQualityLabel('1080p60'), '高清 1080P 60fps');
});

const availableFormats = [
  format({ id: '1080-30', height: 1080, fps: 30, tbr: 3500 }),
  format({ id: '720-120', height: 720, fps: 120, ext: 'webm', vcodec: 'vp9', tbr: 3000 }),
  format({ id: '2160-30', height: 2160, fps: 30, ext: 'webm', vcodec: 'vp9', tbr: 9000 }),
  format({ id: '1080-5994', height: 1080, fps: 59.94, tbr: 6000 }),
  format({ id: '1080-60-duplicate', height: 1080, fps: 60, ext: 'webm', vcodec: 'vp9', tbr: 5500 }),
  format({ id: 'audio', height: null, fps: null, ext: 'm4a', vcodec: 'none', acodec: 'mp4a', tbr: 128 }),
];

check('按分辨率和高帧率降序排列并去重', () => {
  assert.deepEqual(buildAvailableResolutions(availableFormats), [
    'best',
    '2160p',
    '1080p60',
    '1080p',
    '720p120',
    '720p',
    'audio only',
  ]);
  assert.equal(selectVideoFormat(availableFormats, '1080p60', 'mp4')?.formatId, '1080-5994');
});

check('前端文件格式只显示当前画质实际存在的封装并保留元数据降级', () => {
  const mixedContainerFormats = [
    format({ id: '2160-webm', height: 2160, fps: 30, ext: 'webm', vcodec: 'vp9' }),
    format({ id: '1080-mp4', height: 1080, fps: 30, ext: 'mp4' }),
    format({ id: 'audio-m4a', height: null, fps: null, ext: 'm4a', vcodec: 'none', acodec: 'mp4a' }),
  ];
  const declared = ['mp4', 'webm', 'm4a', 'mp3'];

  assert.deepEqual(availableWebFormatsForResolution(mixedContainerFormats, declared, '2160p'), ['webm']);
  assert.deepEqual(availableWebFormatsForResolution(mixedContainerFormats, declared, '1080p'), ['mp4']);
  assert.deepEqual(availableWebFormatsForResolution(mixedContainerFormats, declared, 'best'), ['mp4', 'webm']);
  assert.deepEqual(availableWebFormatsForResolution(mixedContainerFormats, declared, 'audio only'), ['m4a']);
  assert.deepEqual(availableWebFormatsForResolution([], ['webm'], '720p'), ['webm']);
});

check('前端只为真实抖音网页格式提交稳定格式锁', () => {
  const realFormat = format({ id: 'douyin-web-2160-h264-source', height: 2160, fps: 30 });
  const simulatedFormat = format({ id: '2160-30-mp4', height: 2160, fps: 30 });

  assert.equal(
    sourceFormatIdForSelection(
      { platform: 'douyin', simulated: false, source: 'ytdlp', formats: [realFormat] },
      '2160p',
      'mp4',
    ),
    realFormat.formatId,
  );
  assert.equal(
    sourceFormatIdForSelection(
      { platform: 'douyin', simulated: true, source: 'simulator', formats: [simulatedFormat] },
      '2160p',
      'mp4',
    ),
    undefined,
  );
  assert.equal(
    sourceFormatIdForSelection(
      { platform: 'youtube', simulated: false, source: 'ytdlp', formats: [realFormat] },
      '2160p',
      'mp4',
    ),
    undefined,
  );
});

check('抖音五档原生画质不会因 raw fps 派生额外选项', () => {
  const douyinFormats = [
    format({ id: 'douyin-2160', width: 2160, height: 3840, fps: 60, resolution: '2160p' }),
    format({ id: 'douyin-1440', width: 1440, height: 2560, fps: 60, resolution: '1440p' }),
    format({ id: 'douyin-1080', width: 1080, height: 1920, fps: 60, resolution: '1080p' }),
    format({ id: 'douyin-720', width: 720, height: 1280, fps: 60, resolution: '720p' }),
    format({ id: 'douyin-540', width: 576, height: 1024, fps: 60, resolution: '540p' }),
  ];

  assert.deepEqual(buildAvailableResolutions(douyinFormats), [
    'best',
    '2160p',
    '1440p',
    '1080p',
    '720p',
    '540p',
  ]);
  assert.equal(selectVideoFormat(douyinFormats, '1080p60', 'mp4'), undefined);
  assert.equal(selectVideoFormat(douyinFormats, '1080p', 'mp4')?.formatId, 'douyin-1080');
});

check('同分辨率的原画与转码流聚合为一档并选最高码率', () => {
  const sameResolutionFormats = [
    format({
      id: '2160-hevc-rendition',
      width: 2160,
      height: 3840,
      fps: 30,
      resolution: '2160p',
      vcodec: 'h265',
      tbr: 4718.755,
    }),
    format({
      id: '2160-h264-original',
      width: 2160,
      height: 3840,
      fps: 30,
      resolution: '2160p',
      vcodec: 'h264',
      tbr: 35_400,
    }),
  ];

  assert.deepEqual(buildAvailableResolutions(sameResolutionFormats), ['best', '2160p']);
  assert.equal(
    selectVideoFormat(sameResolutionFormats, '2160p', 'mp4')?.formatId,
    '2160-h264-original',
  );
  assert.equal(
    selectVideoFormat(sameResolutionFormats, 'best', 'mp4')?.formatId,
    '2160-h264-original',
  );

  const missingOriginalBitrate = [
    {
      ...sameResolutionFormats[0],
      filesize: 12_407_967,
      filesizeApprox: 12_407_967,
    },
    {
      ...sameResolutionFormats[1],
      tbr: null,
      filesize: 93_668_149,
      filesizeApprox: 93_668_149,
    },
  ];
  assert.equal(
    selectVideoFormat(missingOriginalBitrate, '2160p', 'mp4')?.formatId,
    '2160-h264-original',
    '原画缺少码率时应使用同视频文件大小比较，不能把未知码率当作零',
  );
  assert.equal(
    selectVideoFormat(missingOriginalBitrate, 'best', 'mp4')?.formatId,
    '2160-h264-original',
  );
  for (const resolution of ['2160p', 'best']) {
    assert.equal(
      selectWebVideoFormat(missingOriginalBitrate, resolution, 'mp4')?.formatId,
      selectVideoFormat(missingOriginalBitrate, resolution, 'mp4')?.formatId,
      `前后端必须为 ${resolution} 选择同一候选`,
    );
  }
});

check('预览格式锁按稳定 ID 找回候选并重新校验画质约束', () => {
  const formats = [
    format({
      id: 'douyin-web-2160-h265-rendition',
      width: 2160,
      height: 3840,
      fps: 30,
      resolution: '2160p',
      vcodec: 'h265',
      tbr: 4718.755,
      filesize: 12_407_967,
    }),
    format({
      id: 'douyin-web-2160-h264-source',
      width: 2160,
      height: 3840,
      fps: 30,
      resolution: '2160p',
      vcodec: 'h264',
      tbr: null,
      filesize: 93_668_149,
    }),
  ];
  const selectedId = 'douyin-web-2160-h264-source';
  assert.equal(requireSourceFormatId(selectedId), selectedId);
  assert.equal(resolveLockedVideoFormat(formats, '2160p', 'mp4', null)?.formatId, selectedId);
  assert.equal(resolveLockedVideoFormat(formats, '2160p', 'mp4', selectedId)?.formatId, selectedId);
  assert.equal(
    resolveLockedVideoFormat(formats, '2160p', 'mp4', 'douyin-web-2160-h265-rendition')?.formatId,
    'douyin-web-2160-h265-rendition',
  );
  assert.throws(
    () => resolveLockedVideoFormat(formats, '1080p', 'mp4', selectedId),
    (error) => error?.code === 'FORMAT_UNAVAILABLE',
  );
  assert.throws(
    () => resolveLockedVideoFormat(formats, '2160p', 'webm', selectedId),
    (error) => error?.code === 'FORMAT_UNAVAILABLE',
  );
  assert.throws(
    () => resolveLockedVideoFormat(formats, '2160p60', 'mp4', selectedId),
    (error) => error?.code === 'FORMAT_UNAVAILABLE',
  );
  assert.throws(
    () => resolveLockedVideoFormat(formats, '2160p', 'mp4', 'douyin-web-2160-missing'),
    (error) => error?.code === 'FORMAT_UNAVAILABLE',
  );
  for (const invalid of ['', '../source', 'source+audio', 'x'.repeat(257)]) {
    assert.throws(() => requireSourceFormatId(invalid), (error) => error?.code === 'BAD_REQUEST');
  }
});

check('竖屏视频按短边生成画质并能选中对应格式', () => {
  const portraitFormats = [
    format({ id: 'portrait-720', width: 720, height: 1280, fps: 30, tbr: 2200 }),
    format({ id: 'portrait-576', width: 576, height: 1024, fps: 30, tbr: 1200 }),
    format({ id: 'portrait-720-duplicate', width: 720, height: 1280, fps: 30, tbr: 1800 }),
    format({ id: 'landscape-404', width: 720, height: 404, fps: 30, tbr: 900 }),
  ];

  assert.equal(qualityDimension(portraitFormats[0]), 720);
  assert.equal(qualityDimension({ width: 1920, height: 1080 }), 1080);
  assert.equal(qualityDimension({ width: null, height: 540 }), 540);
  assert.equal(qualityDimension({ width: 576, height: 1024, resolution: '540p' }), 540);
  assert.deepEqual(buildAvailableResolutions(portraitFormats), ['best', '720p', '576p', '404p']);
  assert.equal(selectVideoFormat(portraitFormats, '720p', 'mp4')?.formatId, 'portrait-720');
  assert.equal(selectVideoFormat(portraitFormats, '1280p', 'mp4'), undefined);
});

check('抖音竖屏元数据统一映射为短边清晰度', () => {
  const meta = mapYtdlpInfo(
    {
      title: 'douyin portrait fixture',
      webpage_url: 'https://www.douyin.com/video/7605167134959865094',
      formats: [
        { format_id: '720x1280', url: 'https://media.invalid/720x1280', ext: 'mp4', width: 720, height: 1280, vcodec: 'h264', acodec: 'aac', fps: 30, tbr: 2200 },
        { format_id: '576x1024', url: 'https://media.invalid/576x1024', ext: 'mp4', width: 576, height: 1024, vcodec: 'h265', acodec: 'aac', fps: 30, tbr: 1200 },
      ],
    },
    'https://www.douyin.com/video/7605167134959865094',
  );

  assert.deepEqual(meta.availableResolutions, ['best', '720p', '576p']);
  assert.equal(meta.formats[0].resolution, '720p');
  assert.equal(meta.formats[1].resolution, '576p');
  assert.equal(meta.bestFormat.resolution, '720p');
});

check('抖音原生 540P/2K/4K 档位优先于编码像素短边', () => {
  assert.equal(douyinFormatQualityHint('h264_540p_2670691-0'), 540);
  assert.equal(douyinFormatQualityHint('bytevc1_1440p_2686730-0'), 1440);
  assert.equal(douyinFormatQualityHint('bytevc1_4k_4718755-0'), 2160);
  assert.equal(douyinFormatQualityHint('download_addr-0'), null);

  const meta = mapYtdlpInfo(
    {
      title: 'douyin native quality fixture',
      webpage_url: 'https://www.douyin.com/video/7655693510775720923',
      formats: [
        { format_id: 'h264_540p_2670691-0', url: 'https://media.invalid/540', ext: 'mp4', width: 576, height: 1024, vcodec: 'h264', acodec: 'aac', fps: 30, tbr: 2670 },
        { format_id: 'bytevc1_720p_2134676-0', url: 'https://media.invalid/720', ext: 'mp4', width: 720, height: 1280, vcodec: 'h265', acodec: 'aac', fps: 30, tbr: 2134 },
      ],
    },
    'https://www.douyin.com/video/7655693510775720923',
  );

  assert.deepEqual(meta.availableResolutions, ['best', '720p', '540p']);
  assert.equal(meta.formats[0].resolution, '540p');
});

check('yt-dlp 元数据映射保留 59.94fps 并生成 1080p60 选项', () => {
  const meta = mapYtdlpInfo(
    {
      title: 'quality fixture',
      webpage_url: 'https://www.bilibili.com/video/BV1QualityTest/',
      formats: [
        { format_id: '2160', url: 'https://media.invalid/2160', ext: 'webm', height: 2160, width: 3840, vcodec: 'vp9', acodec: 'none', fps: 30, tbr: 9000 },
        { format_id: '1080-60', url: 'https://media.invalid/1080-60', ext: 'mp4', height: 1080, width: 1920, vcodec: 'avc1', acodec: 'none', fps: 59.94, tbr: 6000 },
        { format_id: '1080-30', url: 'https://media.invalid/1080-30', ext: 'mp4', height: 1080, width: 1920, vcodec: 'avc1', acodec: 'none', fps: 30, tbr: 3500 },
        { format_id: 'audio', url: 'https://media.invalid/audio', ext: 'm4a', height: null, width: null, vcodec: 'none', acodec: 'mp4a', fps: null, tbr: 128 },
      ],
    },
    'https://www.bilibili.com/video/BV1QualityTest/',
  );

  assert.deepEqual(meta.availableResolutions, ['best', '2160p', '1080p60', '1080p', 'audio only']);
  assert.equal(meta.formats.find((item) => item.formatId === '1080-60')?.resolution, '1080p60');
  assert.equal(meta.formats.find((item) => item.formatId === '1080-60')?.fps, 59.94);
  assert.equal(meta.bestFormat.resolution, '2160p');
});

check('抖音不可播放的 bytevc2/VVC 格式不会进入画质和容器选项', () => {
  assert.equal(isPlayableYtdlpFormat({ vcodec: 'bytevc2', format_note: '2160p' }), false);
  assert.equal(isPlayableYtdlpFormat({ vcodec: 'h266', format_note: '(UNPLAYABLE)' }), false);
  assert.equal(isPlayableYtdlpFormat({ vcodec: 'h265', format_note: 'Direct video' }), true);

  const meta = mapYtdlpInfo(
    {
      title: 'douyin codec fixture',
      webpage_url: 'https://www.douyin.com/video/7512345678901234567',
      formats: [
        { format_id: 'bytevc2-2160', url: 'https://media.invalid/vvc', ext: 'mp4', format_note: '(UNPLAYABLE)', preference: -100, height: 2160, width: 3840, vcodec: 'bytevc2', acodec: 'aac', fps: 60 },
        { format_id: 'h265-1080', url: 'https://media.invalid/hevc', ext: 'mp4', format_note: 'Direct video', preference: -1, height: 1080, width: 1920, vcodec: 'h265', acodec: 'aac', fps: 60 },
      ],
    },
    'https://www.douyin.com/video/7512345678901234567',
  );

  assert.deepEqual(meta.formats.map((item) => item.formatId), ['h265-1080']);
  assert.deepEqual(meta.availableResolutions, ['best', '1080p60', '1080p']);
  assert.deepEqual(meta.availableFormats, ['mp4']);
  assert.equal(meta.bestFormat.resolution, '1080p60');
});

console.log('\n== yt-dlp format selector ==');

const selector1080p60 = buildFormatSelector('1080p60', 'mp4');
const selectorBest =
  'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best';

check('2160p 使用精确短边且没有无约束 best', () => {
  const selector = buildFormatSelector('2160p', 'mp4');
  assertEveryBranchHasDimension(selector, 2160);
  assert.ok(selector.includes('[height=2160][width>=2160]'));
  assert.ok(selector.includes('[width=2160][height>=2160]'));
  assert.ok(!selector.includes('height<='));
  assert.ok(!selector.split('/').includes('best'));
});

check('1080p60 使用精确短边和 59-61fps 容差', () => {
  const selector = buildFormatSelector('1080p60', 'mp4');
  assertEveryBranchHasDimension(selector, 1080);
  assertEveryBranchHas(selector, '[fps>=59][fps<=61]');
  assert.ok(!selector.split('/').includes('best'));
});

check('其他显式画质的所有分支也保持约束', () => {
  const selector = buildFormatSelector('720p', 'webm');
  assertEveryBranchHasDimension(selector, 720);
  assert.ok(selector.includes('[width=720][height>=720]'));
  assert.ok(!selector.includes('height<='));
  assert.ok(!selector.split('/').includes('best'));
});

check('best 保留无约束降级分支', () => {
  const selector = buildFormatSelector('best', 'mp4');
  assert.equal(selector, selectorBest);
  assert.equal(selector.split('/').at(-1), 'best');
  assert.ok(!selector.includes('[height='));
  assert.ok(!selector.includes('[fps'));
});

check('下载参数把 selector 原样放在 -f 后', () => {
  const args = buildYtdlpArgs({
    url: 'https://www.bilibili.com/video/BV1QualityTest/',
    selector: selector1080p60,
    outputTemplate: 'quality-test.%(ext)s',
    resolution: '1080p60',
    format: 'mp4',
    resume: false,
    requestTimeoutSec: 30,
    retryCount: 2,
    maxSpeedBytesPerSec: 0,
    ffmpegPath: 'ffmpeg',
  });
  const formatIndex = args.indexOf('-f');
  assert.ok(formatIndex >= 0);
  assert.equal(args[formatIndex + 1], selector1080p60);
  assert.equal(args.filter((arg) => arg === '-f').length, 1);
});

console.log('\n== yt-dlp Cookie 认证参数与会话 ==');

check('浏览器 Cookie 导出只执行本地信息动作', () => {
  const args = buildYtdlpBrowserCookieExportArgs(
    { command: 'fixture-ytdlp', argsPrefix: ['-m', 'yt_dlp'] },
    'edge:Profile 1',
    'private-cookie-jar.txt',
  );
  assert.deepEqual(args, [
    '-m',
    'yt_dlp',
    '--ignore-config',
    '--quiet',
    '--cookies-from-browser',
    'edge:Profile 1',
    '--cookies',
    'private-cookie-jar.txt',
    '--list-impersonate-targets',
  ]);
  assert.ok(!args.some((arg) => /^https?:\/\//iu.test(arg)));
});

await checkAsync('浏览器 Cookie 导出生成私有临时 jar 并幂等清理', async () => {
  const exportRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-browser-cookie-export-'));
  let spawnedArgs = null;
  try {
    const exported = await exportYtdlpBrowserCookies(
      exportRoot,
      { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: 'edge:Profile 1' },
      {
        dependencies: {
          resolveYtdlp: () => ({ command: 'fixture-ytdlp', argsPrefix: [] }),
          secureDirectory: () => undefined,
          secureFile: () => undefined,
          readTail: () => '',
          spawnToFiles: (_command, options) => {
            spawnedArgs = options.args;
            const cookiePath = options.args[options.args.indexOf('--cookies') + 1];
            fs.writeFileSync(
              cookiePath,
              '# Netscape HTTP Cookie File\n.douyin.com\tTRUE\t/\tTRUE\t0\tsid_tt\tfictional-export-value\n',
            );
            return {
              child: {},
              done: Promise.resolve({ code: 0, error: null, signal: null }),
              terminate: async () => undefined,
            };
          },
        },
      },
    );

    assert.ok(fs.existsSync(exported.cookieFile));
    assert.ok(spawnedArgs.includes('--list-impersonate-targets'));
    assert.ok(!spawnedArgs.some((arg) => /^https?:\/\//iu.test(arg)));
    assert.ok(!fs.existsSync(path.join(exportRoot, 'yt-dlp.browser-cookie-export.stdout')));
    assert.ok(!fs.existsSync(path.join(exportRoot, 'yt-dlp.browser-cookie-export.stderr')));
    exported.cleanup();
    exported.cleanup();
    assert.ok(!fs.existsSync(exported.cookieFile));
  } finally {
    fs.rmSync(exportRoot, { recursive: true, force: true });
  }
});

await checkAsync('浏览器 Cookie 导出失败只返回脱敏诊断', async () => {
  const exportRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-browser-cookie-failure-'));
  const browserSpec = 'edge:Private Profile';
  try {
    let captured = null;
    try {
      await exportYtdlpBrowserCookies(
        exportRoot,
        { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: browserSpec },
        {
          dependencies: {
            resolveYtdlp: () => ({ command: 'fixture-ytdlp', argsPrefix: [] }),
            secureDirectory: () => undefined,
            secureFile: () => undefined,
            readTail: () => 'ERROR: Could not copy Chrome cookie database because it is locked',
            spawnToFiles: () => ({
              child: {},
              done: Promise.resolve({ code: 1, error: null, signal: null }),
              terminate: async () => undefined,
            }),
          },
        },
      );
    } catch (error) {
      captured = error;
    }
    assert.equal(captured?.code, 'BROWSER_COOKIE_LOCKED');
    assert.ok(!captured.message.includes(browserSpec));
    assert.ok(!captured.message.includes(exportRoot));
    assert.ok(!fs.existsSync(path.join(exportRoot, 'yt-dlp.browser-cookies.txt')));
  } finally {
    fs.rmSync(exportRoot, { recursive: true, force: true });
  }
});

await checkAsync('浏览器 Cookie 导出不接受非零退出留下的残缺 jar', async () => {
  const exportRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-browser-cookie-partial-'));
  try {
    let captured = null;
    try {
      await exportYtdlpBrowserCookies(
        exportRoot,
        { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: 'edge' },
        {
          dependencies: {
            resolveYtdlp: () => ({ command: 'fixture-ytdlp', argsPrefix: [] }),
            secureDirectory: () => undefined,
            secureFile: () => undefined,
            readTail: () => 'ERROR: unsupported browser specified for cookies',
            spawnToFiles: (_command, options) => {
              const cookiePath = options.args[options.args.indexOf('--cookies') + 1];
              fs.writeFileSync(
                cookiePath,
                '# Netscape HTTP Cookie File\n.douyin.com\tTRUE\t/\tTRUE\t0\tsid_tt\tpartial-value\n',
              );
              return {
                child: {},
                done: Promise.resolve({ code: 1, error: null, signal: null }),
                terminate: async () => undefined,
              };
            },
          },
        },
      );
    } catch (error) {
      captured = error;
    }
    assert.equal(captured?.code, 'BROWSER_NOT_SUPPORTED');
    assert.ok(!fs.existsSync(path.join(exportRoot, 'yt-dlp.browser-cookies.txt')));
  } finally {
    fs.rmSync(exportRoot, { recursive: true, force: true });
  }
});

check('Bilibili premium quality gate reads the current web auth status', () => {
  const guardStart = queueSource.indexOf('function assertRequestedQualityAvailable');
  const guardEnd = queueSource.indexOf('export class DownloadQueue', guardStart);
  assert.ok(guardStart >= 0 && guardEnd > guardStart, 'quality availability guard must exist');
  const guardSource = queueSource.slice(guardStart, guardEnd);
  assert.match(guardSource, /getBilibiliAuthStatus\(\)\.configured/u);
  assert.doesNotMatch(guardSource, /config\.ytdlpCookies(?:File|FromBrowser)/u);
});

check('yt-dlp auth scope passes platform through every runtime call site', () => {
  const douyinBranch = platformAuthServiceSource.indexOf("platform === 'douyin'");
  const environmentBranch = platformAuthServiceSource.indexOf(
    'config.ytdlpCookiesFile || config.ytdlpCookiesFromBrowser',
  );
  const bilibiliBranch = platformAuthServiceSource.indexOf("platform === 'bilibili'");
  const instagramBranch = platformAuthServiceSource.indexOf("platform === 'instagram'");
  assert.ok(douyinBranch >= 0, 'Douyin-specific environment auth branch must exist');
  assert.ok(environmentBranch > douyinBranch, 'Douyin-specific auth must resolve before global auth');
  assert.ok(
    bilibiliBranch > environmentBranch && instagramBranch > bilibiliBranch,
    'environment auth must resolve before isolated Bilibili and Instagram web auth',
  );
  assert.match(platformAuthServiceSource, /getBilibiliWebYtdlpAuthConfig\(\)/u);
  assert.match(platformAuthServiceSource, /getInstagramWebYtdlpAuthConfig\(\)/u);
  assert.match(authServiceSource, /export function getBilibiliWebYtdlpAuthConfig\(\)/u);
  assert.match(instagramAuthServiceSource, /export function getInstagramWebYtdlpAuthConfig\(\)/u);
  assert.match(
    extractorSource,
    /const platform = detectPlatform\(url\);[\s\S]*?getYtdlpAuthConfig\(platform\)/u,
    'metadata extraction must resolve the platform from its URL',
  );
  assert.match(
    extractorSource,
    /targetPlatform === 'douyin'\s*&&\s*\(targetAuth\.ytdlpCookiesFile \|\| targetAuth\.ytdlpCookiesFromBrowser\)/u,
    'Douyin Web extraction must accept both file and browser Cookie sources',
  );
  assert.match(
    ytdlpEngineSource,
    /getYtdlpAuthConfig\(req\.platform\)/u,
    'download execution must pass the request platform',
  );
});

const authScopeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-quality-auth-scope-'));
try {
  check('web auth is isolated by platform while environment auth remains cross-platform', () => {
    const probeScript = [
      "const db = require('./server/dist/lib/db.js');",
      'db.initDb();',
      "const bilibili = require('./server/dist/services/bilibiliAuthService.js');",
      "const instagram = require('./server/dist/services/instagramAuthService.js');",
      "const auth = require('./server/dist/services/platformAuthService.js');",
      "if (process.env.PROBE_SET_WEB === 'browser') {",
      "  bilibili.setBilibiliBrowserAuth({ browser: 'chrome:Bilibili Scope Probe' });",
      "  instagram.setInstagramBrowserAuth({ browser: 'firefox:Instagram Scope Probe' });",
      '}',
      "if (process.env.PROBE_SET_WEB === 'text') {",
      "  bilibili.setBilibiliCookieText({ cookie: 'SESSDATA=bilibili-scope-probe-secret' });",
      "  instagram.setInstagramCookieText({ cookie: 'sessionid=instagram-scope-probe-secret' });",
      '}',
      'const result = {',
      '  bilibiliStatus: bilibili.getBilibiliAuthStatus(),',
      '  instagramStatus: instagram.getInstagramAuthStatus(),',
      "  bilibili: auth.getYtdlpAuthConfig('bilibili'),",
      "  instagram: auth.getYtdlpAuthConfig('instagram'),",
      "  douyin: auth.getYtdlpAuthConfig('douyin'),",
      "  youtube: auth.getYtdlpAuthConfig('youtube'),",
      '};',
      'db.getDb().close();',
      'process.stdout.write(JSON.stringify(result));',
    ].join('\n');
    const runProbe = (name, overrides) =>
      spawnSync(process.execPath, ['-e', probeScript], {
        cwd: projectRoot,
        env: {
          ...process.env,
          HOST: '127.0.0.1',
          API_TOKEN: '',
          DATABASE_PATH: path.join(authScopeRoot, name, 'probe.db'),
          DOWNLOAD_DIR: path.join(authScopeRoot, `${name}-downloads`),
          DOWNLOADER_MODE: 'simulator',
          YTDLP_COOKIES_FILE: '',
          YTDLP_COOKIES_FROM_BROWSER: '',
          YTDLP_PROXY: '',
          DOUYIN_COOKIES_FILE: '',
          DOUYIN_COOKIES_FROM_BROWSER: '',
          DOUYIN_PROXY: '',
          ...overrides,
        },
        encoding: 'utf8',
        windowsHide: true,
      });

    const webProbe = runProbe('web', { PROBE_SET_WEB: 'browser' });
    assert.equal(webProbe.status, 0, webProbe.stderr);
    const web = JSON.parse(webProbe.stdout);
    assert.deepEqual(web.bilibili, {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: 'chrome:Bilibili Scope Probe',
    });
    assert.deepEqual(web.instagram, {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: 'firefox:Instagram Scope Probe',
    });
    assert.deepEqual(web.douyin, { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' });
    assert.deepEqual(web.youtube, { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' });

    const textProbe = runProbe('text', { PROBE_SET_WEB: 'text' });
    assert.equal(textProbe.status, 0, textProbe.stderr);
    const textAuth = JSON.parse(textProbe.stdout);
    assert.equal(textAuth.bilibiliStatus.mode, 'text');
    assert.equal(textAuth.bilibiliStatus.configured, true);
    assert.equal(textAuth.instagramStatus.mode, 'text');
    assert.equal(textAuth.instagramStatus.configured, true);
    assert.equal(textAuth.bilibili.ytdlpCookiesFromBrowser, '');
    assert.equal(path.basename(textAuth.bilibili.ytdlpCookiesFile), 'bilibili.cookies.txt');
    assert.equal(textAuth.instagram.ytdlpCookiesFromBrowser, '');
    assert.equal(path.basename(textAuth.instagram.ytdlpCookiesFile), 'instagram.cookies.txt');
    assert.deepEqual(textAuth.douyin, { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' });
    assert.deepEqual(textAuth.youtube, { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' });

    const environmentSpec = 'firefox:scope-probe';
    const environmentProbe = runProbe('environment', {
      PROBE_SET_WEB: 'none',
      YTDLP_COOKIES_FROM_BROWSER: environmentSpec,
    });
    assert.equal(environmentProbe.status, 0, environmentProbe.stderr);
    const environment = JSON.parse(environmentProbe.stdout);
    const expectedEnvironment = {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: environmentSpec,
    };
    assert.deepEqual(environment.bilibili, expectedEnvironment);
    assert.deepEqual(environment.instagram, expectedEnvironment);
    assert.deepEqual(environment.douyin, expectedEnvironment);
    assert.deepEqual(environment.youtube, expectedEnvironment);

    const dedicatedSpec = 'edge:Douyin Scope Probe';
    const dedicatedProbe = runProbe('douyin-dedicated', {
      PROBE_SET_WEB: 'browser',
      DOUYIN_COOKIES_FROM_BROWSER: dedicatedSpec,
    });
    assert.equal(dedicatedProbe.status, 0, dedicatedProbe.stderr);
    const dedicated = JSON.parse(dedicatedProbe.stdout);
    assert.deepEqual(dedicated.douyin, {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: dedicatedSpec,
    });
    assert.deepEqual(dedicated.bilibili, {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: 'chrome:Bilibili Scope Probe',
    });
    assert.deepEqual(dedicated.instagram, {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: 'firefox:Instagram Scope Probe',
    });
    assert.deepEqual(dedicated.youtube, { ytdlpCookiesFile: '', ytdlpCookiesFromBrowser: '' });

    const globalSpec = 'firefox:Global Scope Probe';
    const bothProbe = runProbe('douyin-and-global', {
      PROBE_SET_WEB: 'none',
      YTDLP_COOKIES_FROM_BROWSER: globalSpec,
      DOUYIN_COOKIES_FROM_BROWSER: dedicatedSpec,
    });
    assert.equal(bothProbe.status, 0, bothProbe.stderr);
    const both = JSON.parse(bothProbe.stdout);
    assert.deepEqual(both.douyin, {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: dedicatedSpec,
    });
    const expectedGlobal = {
      ytdlpCookiesFile: '',
      ytdlpCookiesFromBrowser: globalSpec,
    };
    assert.deepEqual(both.bilibili, expectedGlobal);
    assert.deepEqual(both.instagram, expectedGlobal);
    assert.deepEqual(both.youtube, expectedGlobal);
  });

  check('抖音专属 Cookie 环境配置在启动时执行严格校验', () => {
    const configProbeScript = "require('./server/dist/config.js'); process.stdout.write('ok');";
    const runConfigProbe = (overrides) =>
      spawnSync(process.execPath, ['-e', configProbeScript], {
        cwd: projectRoot,
        env: {
          ...process.env,
          HOST: '127.0.0.1',
          API_TOKEN: '',
          DATABASE_PATH: path.join(authScopeRoot, 'config-probe.db'),
          DOWNLOAD_DIR: path.join(authScopeRoot, 'config-probe-downloads'),
          DOWNLOADER_MODE: 'simulator',
          YTDLP_COOKIES_FILE: '',
          YTDLP_COOKIES_FROM_BROWSER: '',
          YTDLP_PROXY: '',
          DOUYIN_COOKIES_FILE: '',
          DOUYIN_COOKIES_FROM_BROWSER: '',
          DOUYIN_PROXY: '',
          ...overrides,
        },
        encoding: 'utf8',
        windowsHide: true,
      });

    const mutuallyExclusive = runConfigProbe({
      DOUYIN_COOKIES_FILE: './secrets/douyin.cookies.txt',
      DOUYIN_COOKIES_FROM_BROWSER: 'edge',
    });
    assert.notEqual(mutuallyExclusive.status, 0);
    assert.match(mutuallyExclusive.stderr, /DOUYIN_COOKIES_FILE/u);
    assert.match(mutuallyExclusive.stderr, /DOUYIN_COOKIES_FROM_BROWSER/u);

    const missingPath = path.join(authScopeRoot, 'private-missing-douyin.cookies.txt');
    const missingFile = runConfigProbe({ DOUYIN_COOKIES_FILE: missingPath });
    assert.notEqual(missingFile.status, 0);
    assert.match(missingFile.stderr, /DOUYIN_COOKIES_FILE/u);
    assert.ok(!missingFile.stderr.includes(missingPath));

    const directoryInsteadOfFile = runConfigProbe({ DOUYIN_COOKIES_FILE: authScopeRoot });
    assert.notEqual(directoryInsteadOfFile.status, 0);
    assert.match(directoryInsteadOfFile.stderr, /DOUYIN_COOKIES_FILE/u);

    for (const invalidBrowserSpec of ['x'.repeat(257), `edge\u0001private-profile`]) {
      const invalidBrowser = runConfigProbe({
        DOUYIN_COOKIES_FROM_BROWSER: invalidBrowserSpec,
      });
      assert.notEqual(invalidBrowser.status, 0);
      assert.match(invalidBrowser.stderr, /DOUYIN_COOKIES_FROM_BROWSER/u);
      assert.ok(!invalidBrowser.stderr.includes(invalidBrowserSpec));
    }
  });
} finally {
  fs.rmSync(authScopeRoot, { recursive: true, force: true });
}

const authTestRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-quality-auth-'));
const secretContent = '# Netscape HTTP Cookie File\n.example.invalid\tTRUE\t/\tTRUE\t0\tsession\tfictional-secret-value\n';

try {
  const sourceDir = path.join(authTestRoot, 'source cookies');
  const sourceCookie = path.join(sourceDir, 'account cookies.txt');
  const missingCookie = path.join(sourceDir, 'missing cookies.txt');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(sourceCookie, secretContent, { mode: 0o600 });

  check('含空格 Cookie 路径保持为独立 argv', () => {
    const args = buildYtdlpAuthArgs({
      ytdlpCookiesFile: sourceCookie,
      ytdlpCookiesFromBrowser: '',
    });
    assert.ok(args.length === 2 && args[0] === '--cookies' && args[1] === sourceCookie);
  });

  check('Cookie 会话使用私有临时副本并同时传入解析和下载参数', () => {
    const sessionDir = path.join(authTestRoot, 'download invocation');
    fs.mkdirSync(sessionDir);
    const originalChmodSync = fs.chmodSync;
    let requestedMode = null;
    let session = null;
    fs.chmodSync = (filePath, mode) => {
      if (path.dirname(String(filePath)) === sessionDir) requestedMode = mode;
      return originalChmodSync(filePath, mode);
    };
    try {
      session = createYtdlpAuthSession(sessionDir, {
        ytdlpCookiesFile: sourceCookie,
        ytdlpCookiesFromBrowser: '',
      });
      const sessionCookie = session.args[1];
      assert.ok(
        session.args.length === 2 &&
          session.args[0] === '--cookies' &&
          typeof sessionCookie === 'string' &&
          sessionCookie !== sourceCookie,
      );
      assert.ok(fs.existsSync(sessionCookie));
      assert.ok(fs.readFileSync(sessionCookie).equals(Buffer.from(secretContent)));
      if (process.platform === 'win32') {
        // Windows does not expose POSIX read bits through stat.mode.
        assert.equal(requestedMode, 0o600);
      } else {
        assert.equal(fs.statSync(sessionCookie).mode & 0o777, 0o600);
      }

      const parseArgs = buildExtractMetaArgs({
        authArgs: session.args,
        url: 'https://www.bilibili.com/video/BV1AuthTest/',
        requestTimeoutSec: 30,
        retryCount: 2,
      });
      const parseCookieIndex = parseArgs.indexOf('--cookies');
      assert.ok(parseCookieIndex >= 0 && parseArgs[parseCookieIndex + 1] === sessionCookie);

      const args = buildYtdlpArgs({
        argsPrefix: session.args,
        url: 'https://www.bilibili.com/video/BV1AuthTest/',
        selector: selectorBest,
        outputTemplate: 'auth-test.%(ext)s',
        resolution: 'best',
        format: 'mp4',
        resume: false,
        requestTimeoutSec: 30,
        retryCount: 2,
        maxSpeedBytesPerSec: 0,
        ffmpegPath: 'ffmpeg',
      });
      const cookieIndex = args.indexOf('--cookies');
      assert.ok(cookieIndex >= 0 && args[cookieIndex + 1] === sessionCookie);
    } finally {
      fs.chmodSync = originalChmodSync;
      session?.cleanup();
    }

    const sessionCookie = path.join(sessionDir, 'yt-dlp.cookies.txt');
    assert.ok(!fs.existsSync(sessionCookie));
    assert.ok(fs.existsSync(sourceCookie));
  });

  check('浏览器 Cookie Profile 保持为单独 argv', () => {
    assert.deepEqual(
      buildYtdlpAuthArgs({
        ytdlpCookiesFile: '',
        ytdlpCookiesFromBrowser: 'chrome:Profile 1',
      }),
      ['--cookies-from-browser', 'chrome:Profile 1'],
    );
  });

  check('同时配置两种 Cookie 来源时明确拒绝且不泄露', () => {
    const error = captureError(() =>
      buildYtdlpAuthArgs({
        ytdlpCookiesFile: sourceCookie,
        ytdlpCookiesFromBrowser: 'chrome:Profile 1',
      }),
    );
    assert.match(error.message, /mutually exclusive/i);
    assertErrorDoesNotLeak(error, [secretContent, sourceCookie]);
  });

  check('Cookie 文件不存在时明确拒绝且不泄露', () => {
    const sessionDir = path.join(authTestRoot, 'missing source invocation');
    fs.mkdirSync(sessionDir);
    const error = captureError(() =>
      createYtdlpAuthSession(sessionDir, {
        ytdlpCookiesFile: missingCookie,
        ytdlpCookiesFromBrowser: '',
      }),
    );
    assert.match(error.message, /unable to prepare/i);
    assertErrorDoesNotLeak(error, [secretContent, sourceCookie, missingCookie]);
  });
} finally {
  fs.rmSync(authTestRoot, { recursive: true, force: true });
}

console.log(`\n结果：${checks.length} 通过 / 0 失败（共 ${checks.length} 项）`);
