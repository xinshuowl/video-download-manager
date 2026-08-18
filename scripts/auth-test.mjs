/** 认证、来源限制与非回环启动保护的隔离测试。 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4000';
const TOKEN = process.env.TEST_API_TOKEN;
const ROOT = path.resolve(import.meta.dirname, '..');

if (process.env.VDM_TEST_INSTANCE !== '1' || !TOKEN) {
  console.error('拒绝运行：请使用 pnpm test:api 启动隔离认证测试。');
  process.exit(2);
}

const results = [];
function check(name, condition, detail = '') {
  results.push({ name, pass: Boolean(condition) });
  console.log(`${condition ? '  PASS' : '  FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
}

function bearer(token = TOKEN) {
  return { Authorization: `Bearer ${token}` };
}

function configProbe(overrides = {}, expression = "require('./server/dist/config.js')") {
  return spawnSync(process.execPath, ['-e', expression], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      API_TOKEN: '',
      PORT: '4000',
      CORS_ORIGINS: '',
      MAX_PARSE_CONCURRENT: '3',
      MAX_CONCURRENT: '3',
      MAX_SPEED: '0',
      REQUEST_TIMEOUT: '30',
      AUTO_RETRY: '2',
      YTDLP_COOKIES_FILE: '',
      YTDLP_COOKIES_FROM_BROWSER: '',
      DOUYIN_COOKIES_FILE: '',
      DOUYIN_COOKIES_FROM_BROWSER: '',
      ...overrides,
    },
    encoding: 'utf8',
    windowsHide: true,
  });
}

async function main() {
  console.log('\n== 认证与来源限制 ==');

  const health = await fetch(`${BASE}/api/health`);
  check('健康检查无需认证', health.status === 200, `status=${health.status}`);

  const anonymous = await fetch(`${BASE}/api/settings`);
  check(
    '受保护 API 拒绝匿名访问',
    anonymous.status === 401 && /^Basic\b/i.test(anonymous.headers.get('www-authenticate') ?? ''),
    `status=${anonymous.status}`,
  );

  const anonymousBilibiliAuth = await fetch(`${BASE}/api/settings/bilibili-auth`);
  check(
    'Bilibili 认证端点的未认证 401 禁止缓存',
    anonymousBilibiliAuth.status === 401 &&
      anonymousBilibiliAuth.headers.get('cache-control')?.includes('no-store') === true,
    `status=${anonymousBilibiliAuth.status}`,
  );

  const badToken = await fetch(`${BASE}/api/settings`, { headers: bearer('wrong-token') });
  check('错误 Bearer 令牌被拒绝', badToken.status === 401, `status=${badToken.status}`);

  const bearerResponse = await fetch(`${BASE}/api/settings`, { headers: bearer() });
  check('正确 Bearer 令牌可访问', bearerResponse.status === 200, `status=${bearerResponse.status}`);

  const basicValue = Buffer.from(`vdm:${TOKEN}`, 'utf8').toString('base64');
  const basicResponse = await fetch(`${BASE}/api/settings`, {
    headers: { Authorization: `Basic ${basicValue}` },
  });
  check('正确 Basic 凭据可访问', basicResponse.status === 200, `status=${basicResponse.status}`);

  const failedAttempts = [];
  for (let attempt = 0; attempt < 8; attempt += 1) {
    failedAttempts.push(await fetch(`${BASE}/api/settings`, { headers: bearer(`wrong-token-${attempt}`) }));
  }
  const limitedAttempt = failedAttempts.at(-1);
  const limitedBody = await limitedAttempt.json().catch(() => ({}));
  check(
    '连续认证失败触发带重试时间且禁止缓存的 429',
    failedAttempts.slice(0, -1).every((response) => response.status === 401) &&
      limitedAttempt.status === 429 &&
      limitedBody?.error?.code === 'AUTH_RATE_LIMITED' &&
      Number(limitedAttempt.headers.get('retry-after')) >= 1 &&
      limitedAttempt.headers.get('cache-control')?.includes('no-store') === true,
    `status=${limitedAttempt.status}`,
  );
  const anonymousWhileLimited = await fetch(`${BASE}/api/settings`);
  check(
    '限流期间无凭据浏览器仍收到 Basic challenge',
    anonymousWhileLimited.status === 401 &&
      /^Basic\b/i.test(anonymousWhileLimited.headers.get('www-authenticate') ?? ''),
    `status=${anonymousWhileLimited.status}`,
  );
  const validAfterLimit = await fetch(`${BASE}/api/settings`, { headers: bearer() });
  const invalidAfterReset = await fetch(`${BASE}/api/settings`, { headers: bearer('wrong-after-reset') });
  check(
    '正确凭据可绕过并清除失败限流状态',
    validAfterLimit.status === 200 && invalidAfterReset.status === 401,
    `valid=${validAfterLimit.status}, invalid=${invalidAfterReset.status}`,
  );

  const hostileOrigin = await fetch(`${BASE}/api/settings`, {
    headers: { ...bearer(), Origin: 'https://attacker.invalid' },
  });
  check('恶意 Origin 被拒绝', hostileOrigin.status === 403, `status=${hostileOrigin.status}`);

  const allowedOrigin = 'http://127.0.0.1:5173';
  const preflight = await fetch(`${BASE}/api/settings`, {
    method: 'OPTIONS',
    headers: {
      Origin: allowedOrigin,
      'Access-Control-Request-Method': 'GET',
    },
  });
  check(
    '本机开发来源预检通过',
    preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === allowedOrigin,
    `status=${preflight.status}`,
  );

  const guardedStartup = configProbe({ HOST: '0.0.0.0', API_TOKEN: '' });
  check('非回环监听缺少令牌时拒绝启动', guardedStartup.status !== 0, `status=${guardedStartup.status}`);

  const rejectedRemoteTokens = [
    configProbe({ HOST: '0.0.0.0', API_TOKEN: 'short-token' }),
    configProbe({ HOST: '0.0.0.0', API_TOKEN: 'replace-with-a-long-random-secret' }),
    configProbe({ HOST: '0.0.0.0', API_TOKEN: 'valid-looking-token-with\ncontrol' }),
  ];
  const acceptedRemoteToken = configProbe({
    HOST: '0.0.0.0',
    API_TOKEN: 'vdm-random-remote-token-0123456789',
  });
  check(
    '非回环 API_TOKEN 拒绝短值、示例值和控制字符并接受足够长的值',
    rejectedRemoteTokens.every((result) => result.status !== 0) && acceptedRemoteToken.status === 0,
  );

  const invalidPorts = ['0', '65536', '4000junk', '1.5', '-1'].map((PORT) => configProbe({ PORT }));
  const validPorts = ['1', '65535'].map((PORT) => configProbe({ PORT }));
  check(
    'PORT 仅接受 1..65535 的严格整数',
    invalidPorts.every((result) => result.status !== 0) && validPorts.every((result) => result.status === 0),
  );

  const invalidParseLimits = ['0', '11', '3junk', '1.5', '-1'].map((MAX_PARSE_CONCURRENT) =>
    configProbe({ MAX_PARSE_CONCURRENT }),
  );
  const validParseLimits = ['1', '10'].map((MAX_PARSE_CONCURRENT) =>
    configProbe({ MAX_PARSE_CONCURRENT }),
  );
  check(
    'MAX_PARSE_CONCURRENT 仅接受 1..10 的严格整数',
    invalidParseLimits.every((result) => result.status !== 0) &&
      validParseLimits.every((result) => result.status === 0),
  );

  const invalidHosts = ['127.999.999.999', 'bad host', '-invalid.example'].map((HOST) =>
    configProbe({ HOST, API_TOKEN: 'vdm-random-remote-token-0123456789' }),
  );
  const validHosts = ['127.0.0.1', '[::1]', '0.0.0.0', 'vdm.internal'].map((HOST) =>
    configProbe({ HOST, API_TOKEN: 'vdm-random-remote-token-0123456789' }),
  );
  check(
    'HOST 拒绝非法地址并接受规范 IP、IPv6 与 DNS 主机名',
    invalidHosts.every((result) => result.status !== 0) &&
      validHosts.every((result) => result.status === 0),
  );

  const boundedRuntimeIntegers = [
    { name: 'MAX_CONCURRENT', invalid: ['0', '11', '3junk', '1.5', '-1'], valid: ['1', '10'] },
    {
      name: 'MAX_SPEED',
      invalid: ['-1', '1.5', '10mb', String(Number.MAX_SAFE_INTEGER + 1)],
      valid: ['0', String(Number.MAX_SAFE_INTEGER)],
    },
    { name: 'REQUEST_TIMEOUT', invalid: ['4', '601', '30junk', '1.5', '-1'], valid: ['5', '600'] },
    { name: 'AUTO_RETRY', invalid: ['-1', '11', '2junk', '1.5'], valid: ['0', '10'] },
  ];
  const strictRuntimeIntegers = boundedRuntimeIntegers.every(({ name, invalid, valid }) =>
    invalid.every((value) => configProbe({ [name]: value }).status !== 0) &&
    valid.every((value) => configProbe({ [name]: value }).status === 0),
  );
  check('下载运行环境整数采用与设置页一致的严格范围', strictRuntimeIntegers);

  const invalidNamedConfig = [
    configProbe({ LOG_LEVEL: 'verbose' }),
    configProbe({ ALLOWED_PLATFORMS: 'youtube,typo' }),
    configProbe({ DEFAULT_QUALITY: 'not-a-quality' }),
    configProbe({ DEFAULT_FORMAT: 'avi' }),
    configProbe({ DEFAULT_QUALITY: 'audio only', DEFAULT_FORMAT: 'mp4' }),
  ];
  const normalizedPlatforms = configProbe(
    { ALLOWED_PLATFORMS: 'youtube,bilibili,youtube' },
    "process.stdout.write(JSON.stringify(require('./server/dist/config.js').config.allowedPlatforms))",
  );
  const validAudioDefaults = configProbe({
    LOG_LEVEL: 'debug',
    DEFAULT_QUALITY: 'audio only',
    DEFAULT_FORMAT: 'm4a',
  });
  check(
    '平台、日志级别和默认画质格式在启动时严格校验并去重',
    invalidNamedConfig.every((result) => result.status !== 0) &&
      normalizedPlatforms.status === 0 &&
      normalizedPlatforms.stdout === '["youtube","bilibili"]' &&
      validAudioDefaults.status === 0,
  );

  const invalidCorsOrigins = [
    'not-an-origin',
    'ftp://example.com',
    'https://example.com/',
    'https://example.com/path',
    'https://user@example.com',
    'http://example.com:80',
  ].map((CORS_ORIGINS) => configProbe({ CORS_ORIGINS }));
  const validCorsOrigins = configProbe({
    CORS_ORIGINS: 'https://example.com,http://localhost:5173,https://example.com',
  });
  check(
    '显式 CORS_ORIGINS 拒绝非法或非规范 origin',
    invalidCorsOrigins.every((result) => result.status !== 0) && validCorsOrigins.status === 0,
  );

  const defaultMode = spawnSync(
    process.execPath,
    ['-e', "process.stdout.write(require('./server/dist/config.js').config.downloaderMode)"],
    {
      cwd: ROOT,
      env: { ...process.env, HOST: '127.0.0.1', API_TOKEN: '', DOWNLOADER_MODE: '' },
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  check('未配置下载模式时默认真实下载', defaultMode.status === 0 && defaultMode.stdout === 'ytdlp');

  const invalidMode = spawnSync(process.execPath, ['-e', "require('./server/dist/config.js')"], {
    cwd: ROOT,
    env: { ...process.env, HOST: '127.0.0.1', API_TOKEN: '', DOWNLOADER_MODE: 'invalid-mode' },
    encoding: 'utf8',
    windowsHide: true,
  });
  check('未知下载模式被拒绝', invalidMode.status !== 0, `status=${invalidMode.status}`);

  const failed = results.filter((result) => !result.pass);
  console.log(`\n结果：${results.length - failed.length} 通过 / ${failed.length} 失败（共 ${results.length} 项）`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('\n认证测试异常:', error);
  process.exitCode = 2;
});
