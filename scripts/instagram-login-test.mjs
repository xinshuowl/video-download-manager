/** Instagram app-owned browser login lifecycle tests. Requires server/dist to be built. */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const {
  InstagramBrowserLoginManager,
  buildPersistentContextLaunchSettings,
  classifyInstagramDocumentResponse,
  classifyPersistentBrowserLaunchError,
  instagramBrowserCookiesToNetscape,
  isRestrictedInteractiveBrowserEnvironment,
  ytdlpProxyToChromiumProxyServer,
} = require('../server/dist/services/instagramBrowserLoginService.js');
const { httpStatusForErrorCode } = require('../server/dist/lib/errors.js');

const results = [];
function check(name, condition, detail = '') {
  results.push({ name, pass: Boolean(condition) });
  console.log(`${condition ? '  PASS' : '  FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
}

async function rejectsWithCode(promise, expectedCode) {
  try {
    await promise;
    return false;
  } catch (error) {
    return error?.code === expectedCode;
  }
}

class FakeBrowser {
  cookiesValue = [];
  detectedFailureReason = null;
  currentInstagramDocumentIsSuccessful = true;
  currentPageUrl = 'https://www.instagram.com/';
  failureOnCookieRead = null;
  closeCount = 0;
  closeFailures = 0;
  callbacks = [];
  closed = false;

  async cookies() {
    if (this.failureOnCookieRead) this.detectedFailureReason = this.failureOnCookieRead;
    return this.cookiesValue;
  }

  failureReason() {
    return this.detectedFailureReason;
  }

  authenticationReady() {
    return this.currentInstagramDocumentIsSuccessful &&
      classifyInstagramDocumentResponse(this.currentPageUrl, 200) === 'authenticated';
  }

  observeDocument(url, status) {
    this.currentPageUrl = url;
    const classification = classifyInstagramDocumentResponse(url, status);
    if (classification === 'rate_limited') {
      this.detectedFailureReason = 'rate_limited';
    } else if (classification === 'authenticated' || classification === 'login_incomplete') {
      this.currentInstagramDocumentIsSuccessful = true;
    } else if (classification === 'unavailable') {
      this.currentInstagramDocumentIsSuccessful = false;
    }
  }

  async close() {
    if (this.closed) return;
    this.closeCount += 1;
    if (this.closeFailures > 0) {
      this.closeFailures -= 1;
      throw new Error('synthetic close failure');
    }
    this.closed = true;
    const callbacks = this.callbacks.splice(0);
    for (const callback of callbacks) callback();
  }

  onClose(callback) {
    if (this.closed) {
      queueMicrotask(callback);
      return;
    }
    this.callbacks.push(callback);
  }

  disconnect() {
    if (this.closed) return;
    this.closed = true;
    const callbacks = this.callbacks.splice(0);
    for (const callback of callbacks) callback();
  }
}

function sessionCookie(secret, extra = {}) {
  return {
    name: 'sessionid',
    value: secret,
    domain: '.instagram.com',
    path: '/',
    expires: 2_000_000_000,
    httpOnly: true,
    secure: true,
    ...extra,
  };
}

function createFixture(options = {}) {
  let now = 1_800_000_000_000;
  let revision = 7;
  let profileCounter = 0;
  const browsers = [];
  const removedProfiles = [];
  const saveCalls = [];
  const removeFailures = new Map();
  let executable = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  let launchError = null;
  let customLaunch = null;
  let internalLaunchMarker = '';
  let removeProfileObserver = null;

  const dependencies = {
    assertWebManaged() {},
    getAuthRevision: () => revision,
    saveCookies(cookies, expectedRevision) {
      if (expectedRevision !== revision) {
        const error = new Error('revision changed');
        error.code = 'INVALID_STATE';
        throw error;
      }
      saveCalls.push({ cookies, expectedRevision });
      revision += 1;
      return { mode: 'login', configured: true, managedBy: 'web', browser: null };
    },
    findBrowserExecutable: () => executable,
    createProfileDirectory() {
      profileCounter += 1;
      return `C:\\Temp\\vdm-instagram-login-test-${profileCounter}`;
    },
    async removeProfileDirectory(profile) {
      const failures = removeFailures.get(profile) ?? 0;
      if (failures > 0) {
        removeFailures.set(profile, failures - 1);
        throw new Error('synthetic remove failure');
      }
      removeProfileObserver?.(profile);
      removedProfiles.push(profile);
    },
    async launchBrowser(_executable, _profile, signal, registerLaunchCleanup) {
      if (customLaunch) return customLaunch(signal, registerLaunchCleanup);
      if (launchError) throw launchError;
      const browser = new FakeBrowser();
      browser.internalLaunchMarker = internalLaunchMarker;
      browsers.push(browser);
      return browser;
    },
    now: () => now,
  };
  const manager = new InstagramBrowserLoginManager(dependencies, {
    sessionTtlMs: options.sessionTtlMs ?? 60_000,
    terminalTtlMs: 10_000,
    monitorIntervalMs: 60_000,
    maxActiveSessions: 1,
  });
  return {
    manager,
    browsers,
    removedProfiles,
    removeFailures,
    saveCalls,
    advance(milliseconds) { now += milliseconds; },
    changeRevision() { revision += 1; },
    setExecutable(value) { executable = value; },
    setLaunchError(value) { launchError = value; },
    setCustomLaunch(value) { customLaunch = value; },
    setInternalLaunchMarker(value) { internalLaunchMarker = value; },
    setRemoveProfileObserver(value) { removeProfileObserver = value; },
  };
}

async function main() {
  console.log('\n== Instagram 交互式浏览器登录 ==');

  const runtimeRequire = createRequire(path.join(ROOT, 'server', 'dist', 'index.js'));
  let runtimeDependencyAvailable = false;
  try {
    runtimeDependencyAvailable = Boolean(runtimeRequire.resolve('playwright-core'));
  } catch {
    // Assertion below reports the missing production dependency.
  }
  check('server 运行时可解析 playwright-core', runtimeDependencyAvailable);

  const serviceSource = fs.readFileSync(
    path.join(ROOT, 'server', 'src', 'services', 'instagramBrowserLoginService.ts'),
    'utf8',
  );
  check(
    'Playwright 使用私有 wrapper 下唯一 user-data 托管 persistent context',
    serviceSource.includes('chromium.launchPersistentContext(userDataDirectory') &&
      serviceSource.includes('const userDataDirectory = path.join(profileDirectory, PROFILE_USER_DATA_DIRECTORY);') &&
      serviceSource.includes('chromiumSandbox: true') &&
      serviceSource.includes("context.on('response'") &&
      !serviceSource.includes("context.on('page'") &&
      serviceSource.includes('if (this.closed) {') &&
      serviceSource.includes('queueMicrotask(callback);') &&
      serviceSource.includes('this.closeOperation') &&
      serviceSource.includes('delay(BROWSER_CLOSE_TIMEOUT_MS)') &&
      serviceSource.indexOf('if (isRestrictedInteractiveBrowserEnvironment())') >= 0 &&
      serviceSource.indexOf('if (isRestrictedInteractiveBrowserEnvironment())') <
        serviceSource.indexOf('chromium.launchPersistentContext(userDataDirectory') &&
      serviceSource.includes("throw new AppError('INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE', 503);") &&
      !serviceSource.includes('chromiumSandbox: false') &&
      !serviceSource.includes('connectOverCDP') &&
      !serviceSource.includes('DevToolsActivePort') &&
      !serviceSource.includes('about:blank') &&
      !serviceSource.includes('ignoreDefaultArgs'),
  );
  check(
    '过期 profile wrapper 周期复扫、防重入并在 shutdown 清除 timer',
    serviceSource.includes('const STALE_PROFILE_AGE_MS = 60 * 60 * 1000;') &&
      serviceSource.includes('staleProfileCleanupPromise') &&
      serviceSource.includes('staleProfileCleanupTimer.unref()') &&
      serviceSource.includes('clearInterval(staleProfileCleanupTimer)') &&
      serviceSource.includes('path.dirname(resolvedProfile) !== resolvedTemp') &&
      serviceSource.includes("!path.basename(resolvedProfile).startsWith(PROFILE_PREFIX)"),
  );

  const proxyEndpoint = 'proxy-login-test.invalid:18443';
  check(
    '登录浏览器继承 HTTP/HTTPS/SOCKS 代理并正确映射 socks5h',
    ytdlpProxyToChromiumProxyServer(`http://${proxyEndpoint}`) === `http://${proxyEndpoint}` &&
      ytdlpProxyToChromiumProxyServer(`https://${proxyEndpoint}`) === `https://${proxyEndpoint}` &&
      ytdlpProxyToChromiumProxyServer(`socks4://${proxyEndpoint}`) === `socks4://${proxyEndpoint}` &&
      ytdlpProxyToChromiumProxyServer(`socks5://${proxyEndpoint}`) === `socks5://${proxyEndpoint}` &&
      ytdlpProxyToChromiumProxyServer(`socks5h://${proxyEndpoint}`) === `socks5://${proxyEndpoint}`,
  );
  const httpProxySettings = buildPersistentContextLaunchSettings(`http://${proxyEndpoint}`);
  const socks4ProxySettings = buildPersistentContextLaunchSettings(`socks4://${proxyEndpoint}`);
  const noProxySettings = buildPersistentContextLaunchSettings('');
  check(
    'persistent context 保留沙箱、窗口与各协议代理且不注入启动页',
    httpProxySettings.headless === false &&
      httpProxySettings.viewport === null &&
      httpProxySettings.chromiumSandbox === true &&
      JSON.stringify(httpProxySettings.args) === JSON.stringify(['--start-maximized']) &&
      httpProxySettings.proxy?.server === `http://${proxyEndpoint}` &&
      socks4ProxySettings.proxy === undefined &&
      socks4ProxySettings.args.includes(`--proxy-server=socks4://${proxyEndpoint}`) &&
      noProxySettings.proxy === undefined &&
      !noProxySettings.args.some((value) => value.startsWith('--proxy-server=')) &&
      !httpProxySettings.args.includes('about:blank') &&
      serviceSource.includes('page.goto(INSTAGRAM_LOGIN_URL'),
  );
  check(
    '顶层文档分类区分首次 429、登录挑战页和已登录落地页',
    classifyInstagramDocumentResponse('https://www.instagram.com/accounts/login/', 429) === 'rate_limited' &&
      classifyInstagramDocumentResponse('https://www.instagram.com/accounts/login/two_factor/', 200) === 'login_incomplete' &&
      classifyInstagramDocumentResponse('https://www.instagram.com/challenge/123/', 200) === 'login_incomplete' &&
      classifyInstagramDocumentResponse('https://www.instagram.com/', 200) === 'authenticated' &&
      classifyInstagramDocumentResponse('https://www.instagram.com/', 403) === 'unavailable' &&
      classifyInstagramDocumentResponse('https://www.instagram.com/', 500) === 'unavailable' &&
      classifyInstagramDocumentResponse('https://attacker.invalid/', 429) === null &&
      classifyInstagramDocumentResponse('http://www.instagram.com/', 429) === null,
  );

  const launchSensitiveMarker = 'launch-command-sensitive-marker';
  const launchClassifications = [
    classifyPersistentBrowserLaunchError(
      new Error(`Chromium sandboxing failed! ${launchSensitiveMarker}`),
    ),
    classifyPersistentBrowserLaunchError(
      new Error(`[123:456:ERROR:FATAL:sandbox_win.cc] sandbox fatal ${launchSensitiveMarker}`),
    ),
    classifyPersistentBrowserLaunchError(
      new Error(
        `[123:456:ERROR:gpu_process_host.cc] GPU process exited unexpectedly: ` +
        `exit_code=-1073741790\n[123:456:FATAL:gpu_data_manager_impl_private.cc] ` +
        `GPU process isn't usable. Goodbye. ${launchSensitiveMarker}`,
      ),
      'win32',
    ),
    classifyPersistentBrowserLaunchError(
      new Error(`browserType.launchPersistentContext: Timeout 20000ms exceeded ${launchSensitiveMarker}`),
    ),
    classifyPersistentBrowserLaunchError(
      Object.assign(new Error(launchSensitiveMarker), { code: 'ETIMEDOUT' }),
    ),
    classifyPersistentBrowserLaunchError(
      new Error(`Target page, context or browser has been closed ${launchSensitiveMarker}`),
    ),
    classifyPersistentBrowserLaunchError(
      new Error(`Browser process exited unexpectedly ${launchSensitiveMarker}`),
    ),
    classifyPersistentBrowserLaunchError(new Error(`unknown launch failure ${launchSensitiveMarker}`)),
    classifyPersistentBrowserLaunchError(new Error(`sandbox initialization warning ${launchSensitiveMarker}`)),
  ];
  check(
    'persistent context 启动错误稳定分类且不泄露启动命令',
    JSON.stringify(launchClassifications) === JSON.stringify([
      'sandbox_unavailable',
      'sandbox_unavailable',
      'sandbox_unavailable',
      'timeout',
      'timeout',
      'browser_exited',
      'browser_exited',
      'failed',
      'failed',
    ]) &&
      isRestrictedInteractiveBrowserEnvironment({ CODEX_SANDBOX_NETWORK_DISABLED: '1' }) &&
      !isRestrictedInteractiveBrowserEnvironment({ CODEX_SANDBOX_NETWORK_DISABLED: '0' }) &&
      !isRestrictedInteractiveBrowserEnvironment({ CODEX_CI: '1' }) &&
      httpStatusForErrorCode('INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE') === 503 &&
      httpStatusForErrorCode('INSTAGRAM_LOGIN_CDP_TIMEOUT') === 504 &&
      httpStatusForErrorCode('INSTAGRAM_LOGIN_BROWSER_EXITED') === 502 &&
      httpStatusForErrorCode('INSTAGRAM_LOGIN_FAILED') === 502 &&
      !JSON.stringify(launchClassifications).includes(launchSensitiveMarker),
  );
  check(
    '空代理不显式覆盖 Chromium 代理，且代理规范化覆盖 IPv4、主机名、IPv6 和默认端口',
    ytdlpProxyToChromiumProxyServer('') === null &&
      !noProxySettings.args.some((value) => value.startsWith('--proxy-server=')) &&
      ytdlpProxyToChromiumProxyServer('http://127.0.0.1:7890') === 'http://127.0.0.1:7890' &&
      ytdlpProxyToChromiumProxyServer('http://proxy-login-test.invalid:8080') === 'http://proxy-login-test.invalid:8080' &&
      ytdlpProxyToChromiumProxyServer('socks5://[::1]:1080') === 'socks5://[::1]:1080' &&
      ytdlpProxyToChromiumProxyServer('http://proxy-login-test.invalid:80') === 'http://proxy-login-test.invalid',
  );
  const proxySensitiveMarker = 'proxy-sensitive-marker';
  let invalidProxyError = '';
  try {
    ytdlpProxyToChromiumProxyServer(`http://user:${proxySensitiveMarker}@proxy-login-test.invalid:8080`);
  } catch (error) {
    invalidProxyError = String(error);
  }
  check(
    '登录浏览器拒绝凭据、路径、查询、片段、控制字符及 socks4a 且错误不泄密',
    await rejectsWithCode(
      Promise.resolve().then(() => ytdlpProxyToChromiumProxyServer(`socks4a://${proxyEndpoint}`)),
      'BROWSER_PROXY_NOT_SUPPORTED',
    ) &&
      invalidProxyError.length > 0 &&
      !invalidProxyError.includes(proxySensitiveMarker) &&
      (() => {
        try {
          ytdlpProxyToChromiumProxyServer('http://proxy-login-test.invalid:8080/private');
          return false;
        } catch {
          return true;
        }
      })() &&
      (() => {
        try {
          ytdlpProxyToChromiumProxyServer('http://proxy-login-test.invalid:8080/?probe=1');
          return false;
        } catch {
          return true;
        }
      })() &&
      (() => {
        try {
          ytdlpProxyToChromiumProxyServer('http://proxy-login-test.invalid:8080/#probe');
          return false;
        } catch {
          return true;
        }
      })() &&
      (() => {
        try {
          ytdlpProxyToChromiumProxyServer('http://proxy-login-test.invalid:8080\n--hostile');
          return false;
        } catch {
          return true;
        }
      })(),
  );

  const proxyResponseSafety = createFixture();
  proxyResponseSafety.setInternalLaunchMarker(proxySensitiveMarker);
  const proxySafeStart = await proxyResponseSafety.manager.start();
  const proxySafeStatus = await proxyResponseSafety.manager.status({ sessionId: proxySafeStart.sessionId });
  await proxyResponseSafety.manager.cancel({ sessionId: proxySafeStart.sessionId });
  const proxyErrorSafety = createFixture();
  proxyErrorSafety.setLaunchError(new Error(proxySensitiveMarker));
  let proxyLaunchErrorResponse = '';
  try {
    await proxyErrorSafety.manager.start();
  } catch (error) {
    proxyLaunchErrorResponse = JSON.stringify({ code: error?.code, message: error?.message });
  }
  check(
    '登录 start/status/错误结果不包含代理敏感 marker',
    proxySafeStart.status === 'waiting' &&
      proxySafeStatus.status === 'waiting' &&
      !JSON.stringify(proxySafeStart).includes(proxySensitiveMarker) &&
      !JSON.stringify(proxySafeStatus).includes(proxySensitiveMarker) &&
      proxyLaunchErrorResponse.length > 0 &&
      !proxyLaunchErrorResponse.includes(proxySensitiveMarker),
  );
  await proxyResponseSafety.manager.shutdown();
  await proxyErrorSafety.manager.shutdown();

  const conversionSecret = 'instagram-conversion-session-secret';
  const hostileSecret = 'attacker-cookie-must-not-be-copied';
  const converted = instagramBrowserCookiesToNetscape([
    sessionCookie(conversionSecret),
    sessionCookie(hostileSecret, { domain: '.attacker.invalid' }),
    {
      name: 'csrftoken',
      value: 'csrf-test-value',
      domain: 'www.instagram.com',
      path: '/',
      expires: -1,
      httpOnly: false,
      secure: true,
    },
  ]).toString('utf8');
  check(
    '浏览器 Cookie 仅转换 Instagram 域且保留 HttpOnly/会话期限',
    converted.includes(`#HttpOnly_.instagram.com\tTRUE\t/\tTRUE\t2000000000\tsessionid\t${conversionSecret}`) &&
      converted.includes('www.instagram.com\tFALSE\t/\tTRUE\t0\tcsrftoken\tcsrf-test-value') &&
      !converted.includes(hostileSecret),
  );
  check(
    '浏览器 Cookie 拒绝缺失 sessionid 与控制字符',
    await rejectsWithCode(
      Promise.resolve().then(() => instagramBrowserCookiesToNetscape([])),
      'INSTAGRAM_LOGIN_FAILED',
    ) &&
      await rejectsWithCode(
        Promise.resolve().then(() => instagramBrowserCookiesToNetscape([
          sessionCookie('bad\tsecret'),
        ])),
        'INSTAGRAM_LOGIN_FAILED',
      ),
  );

  const success = createFixture();
  const successSecret = 'instagram-interactive-session-secret';
  const started = await success.manager.start();
  check(
    '启动响应仅含安全会话字段',
    started.status === 'waiting' &&
      /^[A-Za-z0-9_-]{43}$/.test(started.sessionId) &&
      typeof started.expiresAt === 'string' &&
      !JSON.stringify(started).includes(successSecret) &&
      !JSON.stringify(started).includes('vdm-instagram-login-test'),
  );
  const pending = await success.manager.status({ sessionId: started.sessionId });
  success.browsers[0].cookiesValue = [sessionCookie(successSecret)];
  const authenticated = await success.manager.status({ sessionId: started.sessionId });
  check(
    '检测到 sessionid 后保存 login 模式且响应不回显 Cookie',
    pending.status === 'waiting' &&
      authenticated.status === 'authenticated' &&
      authenticated.auth?.mode === 'login' &&
      authenticated.auth?.configured === true &&
      success.saveCalls.length === 1 &&
      success.saveCalls[0].expectedRevision === 7 &&
      success.saveCalls[0].cookies.toString('utf8').includes(successSecret) &&
      !JSON.stringify(authenticated).includes(successSecret) &&
      success.browsers[0].closeCount === 1 &&
      success.removedProfiles.length === 1,
  );
  await success.manager.cancel({ sessionId: started.sessionId });
  check('认证成功后 cancel 不删除已保存认证', success.saveCalls.length === 1);
  await success.manager.shutdown();

  const race = createFixture();
  const raceStart = await race.manager.start();
  race.browsers[0].cookiesValue = [sessionCookie('stale-cookie-must-not-save')];
  race.changeRevision();
  const raceStatus = await race.manager.status({ sessionId: raceStart.sessionId });
  check(
    '手工配置变化后旧登录会话不能覆盖新配置',
    raceStatus.status === 'cancelled' &&
      race.saveCalls.length === 0 &&
      race.browsers[0].closeCount === 1 &&
      race.removedProfiles.length === 1,
  );
  await race.manager.shutdown();

  const replacement = createFixture();
  const first = await replacement.manager.start();
  const second = await replacement.manager.start();
  const replacedStatus = await replacement.manager.status({ sessionId: first.sessionId });
  check(
    '重复 start 原子替换旧窗口并保持最多一个活动会话',
    first.sessionId !== second.sessionId &&
      replacedStatus.status === 'cancelled' &&
      replacement.browsers[0].closeCount === 1 &&
      replacement.removedProfiles.includes('C:\\Temp\\vdm-instagram-login-test-1') &&
      replacement.browsers[1].closeCount === 0,
  );
  await replacement.manager.cancel({ sessionId: second.sessionId });
  await replacement.manager.shutdown();

  const expiry = createFixture({ sessionTtlMs: 50 });
  const expiryStart = await expiry.manager.start();
  expiry.advance(51);
  const expired = await expiry.manager.status({ sessionId: expiryStart.sessionId });
  check(
    '会话过期后关闭浏览器并删除 profile',
    expired.status === 'expired' && expiry.browsers[0].closeCount === 1 && expiry.removedProfiles.length === 1,
  );
  await expiry.manager.shutdown();

  const disconnected = createFixture();
  const disconnectedStart = await disconnected.manager.start();
  disconnected.browsers[0].disconnect();
  await new Promise((resolve) => setImmediate(resolve));
  const failed = await disconnected.manager.status({ sessionId: disconnectedStart.sessionId });
  check(
    '用户关闭登录窗口后返回 failed 并清理 profile',
    failed.status === 'failed' && disconnected.removedProfiles.length === 1,
  );
  await disconnected.manager.shutdown();

  const closedBeforeRegistration = createFixture();
  const earlyClosedBrowser = new FakeBrowser();
  earlyClosedBrowser.disconnect();
  closedBeforeRegistration.setCustomLaunch(async () => earlyClosedBrowser);
  const earlyClosedStart = await closedBeforeRegistration.manager.start();
  await new Promise((resolve) => setImmediate(resolve));
  const earlyClosedStatus = await closedBeforeRegistration.manager.status({
    sessionId: earlyClosedStart.sessionId,
  });
  check(
    '窗口在 onClose 注册前关闭时仍通过缓存状态转为 failed',
    earlyClosedStart.status === 'waiting' &&
      earlyClosedStatus.status === 'failed' &&
      earlyClosedBrowser.closeCount === 0 &&
      closedBeforeRegistration.removedProfiles.length === 1,
  );
  await closedBeforeRegistration.manager.shutdown();

  const rateLimited = createFixture();
  const rateLimitedStart = await rateLimited.manager.start();
  rateLimited.browsers[0].cookiesValue = [sessionCookie('challenge-cookie-must-not-save')];
  rateLimited.browsers[0].failureOnCookieRead = 'rate_limited';
  const rateLimitedStatus = await rateLimited.manager.status({ sessionId: rateLimitedStart.sessionId });
  check(
    '主框架 429 优先于 challenge sessionid 并立即清理',
    rateLimitedStatus.status === 'failed' &&
      rateLimitedStatus.reason === 'rate_limited' &&
      rateLimited.saveCalls.length === 0 &&
      rateLimited.browsers[0].closeCount === 1 &&
      rateLimited.removedProfiles.length === 1,
  );
  await rateLimited.manager.shutdown();

  const challenge = createFixture();
  const challengeStart = await challenge.manager.start();
  challenge.browsers[0].cookiesValue = [sessionCookie('incomplete-login-cookie-must-wait')];
  challenge.browsers[0].currentPageUrl = 'https://www.instagram.com/challenge/123/';
  const challengeStatus = await challenge.manager.status({ sessionId: challengeStart.sessionId });
  challenge.browsers[0].currentPageUrl = 'https://www.instagram.com/';
  const completedChallengeStatus = await challenge.manager.status({ sessionId: challengeStart.sessionId });
  check(
    '当前 challenge URL 覆盖旧成功状态，SPA 同文档切到首页后允许保存',
    challengeStatus.status === 'waiting' &&
      completedChallengeStatus.status === 'authenticated' &&
      challenge.saveCalls.length === 1,
  );
  await challenge.manager.shutdown();

  const failedDocument = createFixture();
  const failedDocumentStart = await failedDocument.manager.start();
  failedDocument.browsers[0].cookiesValue = [sessionCookie('failed-document-cookie-must-not-save')];
  failedDocument.browsers[0].observeDocument('https://www.instagram.com/accounts/login/', 200);
  failedDocument.browsers[0].observeDocument('https://www.instagram.com/', 403);
  const forbiddenDocumentStatus = await failedDocument.manager.status({ sessionId: failedDocumentStart.sessionId });
  failedDocument.browsers[0].observeDocument('https://www.instagram.com/', 500);
  const failedDocumentStatus = await failedDocument.manager.status({ sessionId: failedDocumentStart.sessionId });
  failedDocument.browsers[0].observeDocument('https://www.instagram.com/', 200);
  const recoveredDocumentStatus = await failedDocument.manager.status({ sessionId: failedDocumentStart.sessionId });
  check(
    '登录后的 Instagram 403/500 文档不会提交 Cookie，后续成功文档可恢复认证',
    forbiddenDocumentStatus.status === 'waiting' &&
      failedDocumentStatus.status === 'waiting' &&
      recoveredDocumentStatus.status === 'authenticated' &&
      failedDocument.saveCalls.length === 1,
  );
  await failedDocument.manager.shutdown();

  const retry = createFixture();
  const retryStart = await retry.manager.start();
  const retryProfile = 'C:\\Temp\\vdm-instagram-login-test-1';
  retry.removeFailures.set(retryProfile, 1);
  await retry.manager.cancel({ sessionId: retryStart.sessionId });
  await retry.manager.cancel({ sessionId: retryStart.sessionId });
  check(
    'profile 删除失败时保留目标并在后续清理中重试',
    retry.removedProfiles.filter((value) => value === retryProfile).length === 1,
  );
  await retry.manager.shutdown();

  const closeRetry = createFixture();
  const closeRetryStart = await closeRetry.manager.start();
  closeRetry.browsers[0].closeFailures = 1;
  await closeRetry.manager.cancel({ sessionId: closeRetryStart.sessionId });
  const profileWasRetained = closeRetry.removedProfiles.length === 0;
  await closeRetry.manager.cancel({ sessionId: closeRetryStart.sessionId });
  check(
    '浏览器关闭失败时保留句柄并在后续清理中重试',
    profileWasRetained &&
      closeRetry.browsers[0].closeCount === 2 &&
      closeRetry.removedProfiles.length === 1,
  );
  await closeRetry.manager.shutdown();

  const launchFailure = createFixture();
  launchFailure.setLaunchError(new Error('synthetic launch failure with private path'));
  check(
    '浏览器启动失败返回稳定错误并清理已创建 profile',
    await rejectsWithCode(launchFailure.manager.start(), 'INSTAGRAM_LOGIN_FAILED') &&
      launchFailure.removedProfiles.length === 1,
  );
  await launchFailure.manager.shutdown();

  const launchCleanupRetry = createFixture();
  const launchCleanupProfile = 'C:\\Temp\\vdm-instagram-login-test-1';
  launchCleanupRetry.removeFailures.set(launchCleanupProfile, 1);
  launchCleanupRetry.setLaunchError(new Error('synthetic launch failure'));
  const launchCleanupFailed = await rejectsWithCode(
    launchCleanupRetry.manager.start(),
    'INSTAGRAM_LOGIN_FAILED',
  );
  const launchProfileWasRetained = launchCleanupRetry.removedProfiles.length === 0;
  await launchCleanupRetry.manager.shutdown();
  check(
    '启动失败后的 profile 删除失败会在 shutdown 中重试',
    launchCleanupFailed &&
      launchProfileWasRetained &&
      launchCleanupRetry.removedProfiles.filter((value) => value === launchCleanupProfile).length === 1,
  );

  const launchResourceCleanupRetry = createFixture();
  let launchResourceCleanupAttempts = 0;
  launchResourceCleanupRetry.setCustomLaunch((_signal, registerLaunchCleanup) => {
    registerLaunchCleanup(async () => {
      launchResourceCleanupAttempts += 1;
      if (launchResourceCleanupAttempts < 3) throw new Error('synthetic launch resource cleanup failure');
    });
    return Promise.reject(new Error('synthetic launch failure after resource acquisition'));
  });
  const resourceOwnedAfterLaunchFailure = await rejectsWithCode(
    launchResourceCleanupRetry.manager.start(),
    'INSTAGRAM_LOGIN_FAILED',
  );
  const resourceCleanupWasRetained = launchResourceCleanupAttempts === 1 &&
    launchResourceCleanupRetry.removedProfiles.length === 0;
  await launchResourceCleanupRetry.manager.shutdown();
  check(
    'manager 从启动起持有资源 cleanup 并在启动失败后持续重试',
    resourceOwnedAfterLaunchFailure &&
      resourceCleanupWasRetained &&
      launchResourceCleanupAttempts === 3 &&
      launchResourceCleanupRetry.removedProfiles.length === 1,
  );

  const missingBrowser = createFixture();
  missingBrowser.setExecutable(null);
  check(
    '未安装 Chrome/Edge 时返回明确错误且不创建 profile',
    await rejectsWithCode(missingBrowser.manager.start(), 'BROWSER_EXECUTABLE_NOT_FOUND') &&
      missingBrowser.removedProfiles.length === 0,
  );
  await missingBrowser.manager.shutdown();

  const invalidRequest = createFixture();
  check(
    'status/cancel 严格校验 43 字符 sessionId 且忽略不存在的合法会话',
    await rejectsWithCode(invalidRequest.manager.status({ sessionId: 'short' }), 'BAD_REQUEST') &&
      await rejectsWithCode(
        invalidRequest.manager.cancel({ sessionId: `${'A'.repeat(43)}`, extra: true }),
        'BAD_REQUEST',
      ) &&
      (await invalidRequest.manager.status({ sessionId: 'A'.repeat(43) })).status === 'expired',
  );
  await invalidRequest.manager.shutdown();

  const shutdown = createFixture();
  const shutdownStart = await shutdown.manager.start();
  await shutdown.manager.shutdown();
  check(
    '服务 shutdown 清理所有活动浏览器与 profile',
    shutdownStart.status === 'waiting' &&
      shutdown.browsers[0].closeCount === 1 &&
      shutdown.removedProfiles.length === 1,
  );

  const delayedLaunch = createFixture();
  const delayedBrowser = new FakeBrowser();
  let launchSignal = null;
  let resolveDelayedLaunch = null;
  let profileRemovedAfterBrowserClosed = false;
  delayedLaunch.setRemoveProfileObserver(() => {
    profileRemovedAfterBrowserClosed = delayedBrowser.closed && delayedBrowser.closeCount === 1;
  });
  delayedLaunch.setCustomLaunch((signal, registerLaunchCleanup) => {
    launchSignal = signal;
    registerLaunchCleanup(() => delayedBrowser.close());
    return new Promise((resolve) => {
      resolveDelayedLaunch = () => resolve(delayedBrowser);
    });
  });
  const pendingStart = delayedLaunch.manager.start();
  await new Promise((resolve) => setImmediate(resolve));
  const shutdownPendingLaunch = delayedLaunch.manager.shutdown();
  await new Promise((resolve) => setImmediate(resolve));
  resolveDelayedLaunch?.();
  await shutdownPendingLaunch;
  check(
    'shutdown 中止 pending launch 后关闭延迟返回的句柄再删除 profile',
    launchSignal?.aborted === true &&
      await rejectsWithCode(pendingStart, 'INVALID_STATE') &&
      delayedBrowser.closeCount === 1 &&
      profileRemovedAfterBrowserClosed &&
      delayedLaunch.removedProfiles.length === 1,
  );

  const failures = results.filter((result) => !result.pass);
  console.log(`\n结果：${results.length - failures.length} 通过 / ${failures.length} 失败（共 ${results.length} 项）`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('\nInstagram 登录测试异常:', error);
  process.exitCode = 2;
});
