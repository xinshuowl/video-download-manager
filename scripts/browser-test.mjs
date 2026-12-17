/**
 * 浏览器自动化测试（真实无头浏览器）。
 * 前置：后端已启动（http://127.0.0.1:4000），前端已构建（web/dist）。
 * 用法：node scripts/browser-test.mjs
 */
import { chromium } from 'playwright-core';
import { runUiResilienceChecks } from './browser/ui-resilience.mjs';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4000';
const TOKEN = process.env.TEST_API_TOKEN || '';

if (process.env.VDM_TEST_INSTANCE !== '1') {
  console.error('拒绝运行：请使用 pnpm test:browser 启动隔离测试实例。');
  process.exit(2);
}

const results = [];
let expectedTransient502ConsoleErrors = 0;
let expectedInstagramLoginStartConsoleErrors = 0;
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
};

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  for (const c of candidates) if (c && fs.existsSync(c)) return c;
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function authHeaders(extra = {}) {
  if (!TOKEN) return extra;
  const value = Buffer.from(`vdm:${TOKEN}`, 'utf8').toString('base64');
  return { ...extra, Authorization: `Basic ${value}` };
}

function apiFetch(pathname, options = {}) {
  return fetch(BASE + pathname, {
    ...options,
    headers: authHeaders(options.headers ?? {}),
  });
}

async function waitForTask(taskId, status, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await apiFetch(`/api/tasks/${taskId}`);
    const task = await response.json();
    if (task.status === status) return task;
    await sleep(250);
  }
  throw new Error(`等待任务 ${taskId} 进入 ${status} 超时`);
}

function monitorPage(page, label, runtimeErrors) {
  page.on('pageerror', (error) => runtimeErrors.push(`${label} pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (
      expectedTransient502ConsoleErrors > 0 &&
      message.text() === 'Failed to load resource: the server responded with a status of 502 (Bad Gateway)'
    ) {
      expectedTransient502ConsoleErrors -= 1;
      return;
    }
    if (
      expectedInstagramLoginStartConsoleErrors > 0 &&
      /^Failed to load resource: the server responded with a status of (?:500|502|503|504) \(/u.test(message.text())
    ) {
      expectedInstagramLoginStartConsoleErrors -= 1;
      return;
    }
    runtimeErrors.push(`${label} console: ${message.text()}`);
  });
}

async function main() {
  const exe = findBrowser();
  if (!exe) throw new Error('未找到 Chrome/Edge');
  console.log('使用浏览器:', exe);

  const browser = await chromium.launch({ executablePath: exe, headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    httpCredentials: TOKEN ? { username: 'vdm', password: TOKEN } : undefined,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const runtimeErrors = [];
  monitorPage(page, 'desktop', runtimeErrors);

  try {
    if (TOKEN) {
      const anonymous = await fetch(BASE + '/api/settings');
      const authorized = await apiFetch('/api/settings');
      ok('浏览器测试服务启用认证', anonymous.status === 401 && authorized.status === 200);
    }

    // ---------- 1. 首页打开 ----------
    const settingsRequestPromise = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === '/api/settings' && request.method() === 'GET';
    });
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    const settingsRequest = await settingsRequestPromise;
    ok('首页设置 GET 不发送 Content-Type', !settingsRequest.headers()['content-type']);
    ok('首页标题正确', (await page.title()).includes('在线视频下载管理器'), await page.title());
    const heroH1 = await page.locator('h1', { hasText: '在线视频' }).first().textContent();
    ok('首页主标题渲染', heroH1?.includes('在线视频') && heroH1?.includes('下载管理器'), heroH1?.trim());
    ok('副标题渲染', (await page.locator('body').textContent()).includes('统一管理你的在线视频下载任务'));
    const cssLoaded = await page.evaluate(() => {
      const bg = getComputedStyle(document.body).backgroundColor;
      return bg && bg !== 'rgba(0, 0, 0, 0)';
    });
    ok('CSS 已加载', cssLoaded);

    // ---------- 2. URL 输入 ----------
    const input = page.locator('input[placeholder="粘贴视频链接"]');
    ok('URL 输入框存在', (await input.count()) === 1);
    ok('首页支持平台列表包含抖音', (await page.locator('body').textContent()).includes('抖音'));
    const douyinShortUrl = 'https://v.douyin.com/Browser_123/';
    await input.fill(`复制打开抖音，看看【创作者的作品】 ${douyinShortUrl}?from_ssr=copy&utm_source=share。`);
    await page.getByRole('button', { name: '解析视频' }).click();
    await page.waitForFunction(
      ({ selector, expected }) => document.querySelector(selector)?.value === expected,
      { selector: 'input[aria-label="视频链接"]', expected: douyinShortUrl },
    );
    const douyinPreviewCard = page.locator('.card').filter({
      has: page.getByRole('button', { name: '加入下载队列', exact: true }),
    });
    const douyinPreviewBadge = douyinPreviewCard.getByText('抖音', { exact: true });
    await douyinPreviewBadge.waitFor({ state: 'visible' });
    ok(
      '首页从抖音分享文案提取短链且预览徽标识别为抖音',
      (await input.inputValue()) === douyinShortUrl && (await douyinPreviewBadge.count()) === 1,
    );
    const simulatedDouyinCreateRequest = page.waitForRequest((request) => {
      const requestUrl = new URL(request.url());
      return request.method() === 'POST' && requestUrl.pathname === '/api/tasks';
    });
    const simulatedDouyinCreateResponse = page.waitForResponse((response) => {
      const responseUrl = new URL(response.url());
      return response.request().method() === 'POST' && responseUrl.pathname === '/api/tasks';
    });
    await page.getByRole('button', { name: '加入下载队列', exact: true }).click();
    const [douyinRequest, douyinResponse] = await Promise.all([
      simulatedDouyinCreateRequest,
      simulatedDouyinCreateResponse,
    ]);
    const douyinPayload = douyinRequest.postDataJSON();
    const simulatedDouyinTask = await douyinResponse.json();
    ok(
      '模拟抖音预览加入队列时不提交真实网页格式锁',
      douyinResponse.status() === 201 && !Object.hasOwn(douyinPayload, 'sourceFormatId'),
    );
    await page.waitForURL('**/downloads', { timeout: 10000 });
    if (simulatedDouyinTask?.id) {
      const cleanupResponse = await apiFetch(`/api/tasks/${simulatedDouyinTask.id}`, { method: 'DELETE' });
      ok('模拟抖音回归任务清理成功', cleanupResponse.status === 204);
    }
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });

    const bilibiliUrl = 'https://www.bilibili.com/video/BV1VwgM6gE5J/';
    await input.fill(
      `【【牢猫TV】来感受下"弱势干员"的推进力】 ${bilibiliUrl}?share_source=copy_web&vd_source=browser-test`,
    );
    await page.getByRole('button', { name: '解析视频' }).click();
    await page.waitForFunction(
      ({ selector, expected }) => document.querySelector(selector)?.value === expected,
      { selector: 'input[aria-label="视频链接"]', expected: bilibiliUrl },
    );
    ok('首页可从 Bilibili 分享文案提取视频链接', (await input.inputValue()) === bilibiliUrl);
    const bilibiliBody = await page.locator('body').textContent();
    ok('Bilibili 分享文案平台识别', bilibiliBody.includes('Bilibili'));
    ok(
      '首页显示 4K60 与 1080p60 质量档',
      bilibiliBody.includes('超清 4K 60fps') && bilibiliBody.includes('高清 1080P 60fps'),
    );
    await input.fill('https://www.youtube.com/watch?v=browser-test-1');

    // ---------- 3/4. URL 校验 & 平台识别 ----------
    await page.getByRole('button', { name: '解析视频' }).click();
    await page.waitForSelector('text=作者', { timeout: 15000 });
    const bodyText = await page.locator('body').textContent();
    ok('预览卡片出现(作者)', bodyText.includes('作者'));
    ok('平台识别 YouTube', bodyText.includes('YouTube'));
    ok('显示可用分辨率', bodyText.includes('高清 1080P'));
    const selectAppearances = await page.locator('select').evaluateAll((selects) =>
      selects.map((select) => getComputedStyle(select).appearance),
    );
    ok(
      '下拉框隐藏浏览器原生箭头且仅保留一个自定义箭头',
      selectAppearances.length >= 2 &&
        selectAppearances.every((appearance) => appearance === 'none') &&
        (await page.locator('select + svg').count()) === selectAppearances.length,
      `selects=${selectAppearances.length} appearances=${selectAppearances.join(',')}`,
    );
    ok('加入下载队列按钮', (await page.getByRole('button', { name: '加入下载队列' }).count()) === 1);

    const wechatMode = page.getByRole('switch', { name: '微信兼容模式' });
    const fileFormat = page.locator('#download-format');
    ok('微信兼容模式默认关闭', !(await wechatMode.isChecked()));
    await fileFormat.selectOption('webm');
    await wechatMode.click();
    ok('开启微信兼容固定输出 MP4', await fileFormat.isDisabled() && await fileFormat.inputValue() === 'mp4');
    await wechatMode.click();
    ok('关闭微信兼容恢复原格式', await fileFormat.isEnabled() && await fileFormat.inputValue() === 'webm');
    await wechatMode.click();
    await page.locator('#download-quality').selectOption('audio only');
    ok('仅音频不应用微信兼容', await wechatMode.count() === 0 && await fileFormat.inputValue() === 'm4a');
    await page.locator('#download-quality').selectOption('1080p');

    // ---------- 5. 任务创建 ----------
    await page.getByRole('button', { name: '加入下载队列' }).click();
    await page.waitForURL('**/downloads', { timeout: 10000 });
    ok('创建后跳转下载页', page.url().includes('/downloads'));

    // ---------- 6/7. 下载队列 & 进度 ----------
    await page.waitForSelector('text=%', { timeout: 20000 });
    const dlBody = await page.locator('body').textContent();
    ok('任务出现在队列', dlBody.includes('YouTube') || dlBody.includes('browser-test'));
    ok('进度百分比显示', /\d+%/.test(dlBody));

    const taskList = await (await apiFetch('/api/tasks')).json();
    const createdTask = taskList.items.find((task) => task.url.includes('browser-test-1'));
    ok('可从 API 定位 UI 创建的任务', Boolean(createdTask?.id));
    ok('单次微信兼容选项随任务入队', createdTask?.wechatCompatible === true && createdTask?.format === 'mp4');
    if (!createdTask?.id) throw new Error('无法定位 UI 创建的任务');
    await waitForTask(createdTask.id, 'completed');

    const browserDouyinUrl = 'https://www.douyin.com/video/7523456789012345678';
    const browserDouyinResponse = await apiFetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: browserDouyinUrl, resolution: '360p', format: 'mp4' }),
    });
    const browserDouyinTask = await browserDouyinResponse.json();
    ok(
      '浏览器测试创建独立抖音历史任务',
      browserDouyinResponse.status === 201 &&
        browserDouyinTask?.platform === 'douyin' &&
        browserDouyinTask?.platformName === '抖音' &&
        !!browserDouyinTask?.id,
    );
    if (!browserDouyinTask?.id) throw new Error('无法创建浏览器抖音历史任务');
    const browserDouyinDone = await waitForTask(browserDouyinTask.id, 'completed');

    // ---------- 13/14. Dashboard & 历史 & 设置导航 ----------
    await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=今日任务', { timeout: 10000 });
    const dashText = await page.locator('body').textContent();
    ok('Dashboard 统计卡片', dashText.includes('今日任务') && dashText.includes('累计任务'));
    ok('Dashboard 图表', dashText.includes('每日下载量') && dashText.includes('成功率'));
    ok('Dashboard 渲染独立抖音平台统计', dashText.includes('抖音'));

    await page.goto(BASE + '/history', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('input[placeholder="搜索视频名称或链接…"]', { timeout: 10000 });
    const historyBody = await page.locator('body').textContent();
    ok('历史页渲染', historyBody.includes('全部平台'));
    const historyPlatformFilter = page.getByLabel('筛选平台');
    const historyPlatformOptions = await historyPlatformFilter.locator('option').evaluateAll((options) =>
      options.map((option) => ({ value: option.value, label: option.textContent?.trim() })),
    );
    ok(
      '历史平台筛选提供独立抖音选项',
      historyPlatformOptions.some((option) => option.value === 'douyin' && option.label === '抖音'),
    );
    const douyinHistoryResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' &&
        url.pathname === '/api/history' &&
        url.searchParams.get('platform') === 'douyin';
    });
    await historyPlatformFilter.selectOption('douyin');
    const douyinHistoryResponse = await douyinHistoryResponsePromise;
    const douyinHistoryResult = await douyinHistoryResponse.json();
    await page.getByText(browserDouyinDone.title, { exact: true }).waitFor();
    ok(
      '历史页选择抖音后请求并只渲染抖音结果',
      douyinHistoryResponse.ok() &&
        (await historyPlatformFilter.inputValue()) === 'douyin' &&
        douyinHistoryResult.items?.length > 0 &&
        douyinHistoryResult.items.every((task) => task.platform === 'douyin') &&
        (await page.getByText(browserDouyinDone.title, { exact: true }).count()) === 1,
    );
    const downloadButton = page.getByRole('button', { name: '下载文件' }).first();
    ok('历史页提供任务绑定下载', (await downloadButton.count()) > 0);
    const downloadEvent = page.waitForEvent('download');
    await downloadButton.click();
    const downloaded = await downloadEvent;
    ok('浏览器文件下载成功', downloaded.suggestedFilename().length > 0, downloaded.suggestedFilename());
    await downloaded.cancel();

    await page.addInitScript((clockSkewMs) => {
      const nativeDateNow = Date.now;
      Date.now = () => nativeDateNow() + clockSkewMs;
    }, 24 * 60 * 60 * 1000);
    await page.goto(BASE + '/settings', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=下载设置', { timeout: 10000 });
    await page.waitForSelector('text=当前版本', { timeout: 10000 });
    const setText = await page.locator('body').textContent();
    ok('设置页渲染', setText.includes('下载设置') && setText.includes('网络设置'));
    ok('系统状态区域', setText.includes('当前版本') && setText.includes('磁盘剩余空间'));
    const proxyConfiguredStatus = page
      .getByText('平台访问代理（YTDLP_PROXY）', { exact: true })
      .locator('..')
      .locator('span')
      .nth(1);
    await proxyConfiguredStatus.filter({ hasText: /^(未配置|已配置)$/u }).waitFor();
    ok(
      '系统状态仅显示代理是否配置且不回显代理地址',
      (await proxyConfiguredStatus.textContent())?.trim() === '未配置',
    );
    ok(
      '设置页显示高画质依赖状态',
      setText.includes('yt-dlp') && setText.includes('FFmpeg') && setText.includes('Bilibili 登录'),
    );

    // ---------- Bilibili Cookie 配置 ----------
    const bilibiliAuthSection = page.getByRole('heading', { name: 'Bilibili 登录', exact: true }).locator('..');
    const bilibiliAuthStatus = bilibiliAuthSection.getByText('当前状态', { exact: true }).locator('..').locator('span').nth(1);
    const authMode = page.locator('#settings-bilibili-auth-mode');
    await authMode.waitFor({ state: 'visible', timeout: 10000 });
    const authOptions = await authMode.locator('option').allTextContents();
    ok(
      'Bilibili 登录配置控件可见',
      authOptions.includes('扫码登录（推荐）') &&
        authOptions.includes('Cookie 文本') &&
        authOptions.includes('Cookie 文件') &&
        authOptions.includes('本机浏览器（兼容模式）'),
    );

    const douyinAuthSections = page.getByRole('heading', { name: '抖音登录', exact: true });
    const douyinAuthMode = page.locator('#settings-douyin-auth-mode');
    await douyinAuthMode.waitFor({ state: 'visible', timeout: 10000 });
    const douyinAuthOptions = await douyinAuthMode.locator('option').allTextContents();
    ok(
      '抖音扫码登录配置控件可见且无重复区块',
      (await douyinAuthSections.count()) === 1 &&
        douyinAuthOptions.includes('扫码登录（推荐）') &&
        douyinAuthOptions.includes('Cookie 文件'),
    );

    const qrCookieSecret = process.env.TEST_BILIBILI_QR_COOKIE_SECRET || 'missing-qr-cookie-secret';
    const qrCsrfSecret = process.env.TEST_BILIBILI_QR_CSRF_SECRET || 'missing-qr-csrf-secret';
    const qrRefreshSecret = process.env.TEST_BILIBILI_QR_REFRESH_SECRET || 'missing-qr-refresh-secret';
    const fakeCookieSecret = 'vdm-browser-test-fake-cookie-secret';
    const fakeTextCookieSecret = 'vdm-text-secret==%2F%3D';
    const fakeTextCookie = `SESSDATA=${fakeTextCookieSecret}; bili_jct=value-with-space-separators`;
    const fakeSwitchCookieSecret = 'vdm-switch-away-secret=%25 value';
    const fakeCookiePath = 'C:\\private\\browser-test\\bilibili.cookies.txt';
    const fakeCookieName = path.win32.basename(fakeCookiePath);
    const fakeInstagramSessionSecret = 'vdm-instagram-session-secret=%25';
    const fakeInstagramCsrfSecret = 'vdm-instagram-csrf-secret=%2B';
    const fakeInstagramCookie =
      `sessionid=${fakeInstagramSessionSecret}; csrftoken=${fakeInstagramCsrfSecret}; ds_user_id=424242`;
    const sensitiveMarkers = [
      fakeCookieSecret,
      fakeTextCookieSecret,
      'value-with-space-separators',
      fakeSwitchCookieSecret,
      fakeCookiePath,
      fakeCookieName,
      qrCookieSecret,
      qrCsrfSecret,
      qrRefreshSecret,
      fakeInstagramSessionSecret,
      fakeInstagramCsrfSecret,
      fakeInstagramCookie,
    ];
    const hidesSensitiveData = (...values) =>
      values.every((value) => sensitiveMarkers.every((marker) => !String(value ?? '').includes(marker)));
    const pageSurface = async () => {
      const inputValues = await page.locator('input, textarea').evaluateAll((controls) =>
        controls.map((control) => control.value).join('\n'),
      );
      return `${await page.content()}\n${inputValues}`;
    };

    const qrStartResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/bilibili-auth/qr/start';
    });
    await authMode.selectOption('qr');
    const qrStartResponse = await qrStartResponsePromise;
    const qrStartBody = await qrStartResponse.text();
    const qrStart = JSON.parse(qrStartBody);
    if (!qrStartResponse.ok()) {
      throw new Error(`二维码生成失败: status=${qrStartResponse.status()} code=${qrStart?.error?.code ?? 'unknown'}`);
    }
    const qrSurface = page.getByRole('img', { name: 'Bilibili 登录二维码', exact: true });
    await qrSurface.waitFor({ state: 'visible' });
    const browserClockIsPastQrExpiry = await page.evaluate(
      (expiresAt) => Date.now() > Date.parse(expiresAt),
      qrStart.expiresAt,
    );
    ok(
      '扫码登录在本地渲染官方二维码且不显示原始地址',
      qrStartResponse.ok() &&
        (await qrSurface.count()) === 1 &&
        (await qrSurface.getAttribute('width')) !== null &&
        !(await page.locator('body').innerText()).includes(qrStart.loginUrl) &&
        hidesSensitiveData(qrStartBody, await pageSurface()),
    );

    const firstQrPollResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/bilibili-auth/qr/poll';
    });
    const firstQrPollResponse = await firstQrPollResponsePromise;
    const firstQrPollBody = await firstQrPollResponse.text();
    const firstQrPollRequest = firstQrPollResponse.request();
    const firstQrPollPayload = firstQrPollRequest.postDataJSON();
    await page.getByText('已扫码，请在手机上确认登录', { exact: true }).waitFor();
    ok(
      '二维码会话标识只通过静态 POST 请求体轮询',
      firstQrPollResponse.ok() &&
        JSON.parse(firstQrPollBody).status === 'scanned' &&
        new URL(firstQrPollRequest.url()).pathname === '/api/settings/bilibili-auth/qr/poll' &&
        !firstQrPollRequest.url().includes(qrStart.sessionId) &&
      firstQrPollPayload?.sessionId === qrStart.sessionId,
    );

    expectedTransient502ConsoleErrors += 1;
    const transientQrPollResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/bilibili-auth/qr/poll' &&
        response.status() === 502;
    });
    const transientQrPollResponse = await transientQrPollResponsePromise;
    await page.getByText('网络波动，正在自动重试登录状态', { exact: true }).waitFor();
    ok(
      '客户端时钟偏快且扫码状态查询短暂失败时保留同一二维码并自动重试',
      browserClockIsPastQrExpiry &&
        !transientQrPollResponse.ok() &&
        (await qrSurface.isVisible()) &&
        (await authMode.inputValue()) === 'qr',
    );

    const confirmedQrPollResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/bilibili-auth/qr/poll';
    });
    const qrCancelResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/bilibili-auth/qr/cancel';
    });
    const confirmedQrPollResponse = await confirmedQrPollResponsePromise;
    expectedTransient502ConsoleErrors = 0;
    const confirmedQrPollBody = await confirmedQrPollResponse.text();
    const qrCancelResponse = await qrCancelResponsePromise;
    await page.getByText('Bilibili 扫码登录成功', { exact: true }).waitFor();
    await page.locator('#settings-bilibili-cookie-text').waitFor({ state: 'visible' });
    const qrStatusResponse = await apiFetch('/api/settings/bilibili-auth');
    const qrStatusBody = await qrStatusResponse.text();
    const qrStatus = JSON.parse(qrStatusBody);
    ok(
      '扫码确认后自动保存登录且清理短期服务端会话',
      confirmedQrPollResponse.ok() &&
        JSON.parse(confirmedQrPollBody).status === 'confirmed' &&
        qrCancelResponse.status() === 204 &&
        (await authMode.inputValue()) === 'text' &&
        (await page.locator('#settings-bilibili-cookie-text').inputValue()) === '' &&
        qrStatusResponse.ok &&
        qrStatus.mode === 'text' &&
        qrStatus.configured === true,
    );
    ok(
      '扫码登录响应和页面不泄露 Cookie 或刷新令牌',
      hidesSensitiveData(confirmedQrPollBody, qrStatusBody, await pageSurface()),
    );

    // 先通过文件控件写入虚构 Cookie，确保随后返回的状态和页面不会回显内容或文件名。
    await authMode.selectOption('file');
    const cookieFile = page.locator('#settings-bilibili-cookie-file');
    await cookieFile.setInputFiles({
      name: fakeCookieName,
      mimeType: 'text/plain',
      buffer: Buffer.from(
        `# Netscape HTTP Cookie File\n.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\t${fakeCookieSecret}\n`,
        'utf8',
      ),
    });
    const fileWriteResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'PUT' && new URL(response.url()).pathname === '/api/settings/bilibili-auth/file';
    });
    const fileSystemResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'GET' && new URL(response.url()).pathname === '/api/settings/system';
    });
    await bilibiliAuthSection.getByRole('button', { name: '应用配置', exact: true }).click();
    const [fileWriteResponse, fileSystemResponse] = await Promise.all([
      fileWriteResponsePromise,
      fileSystemResponsePromise,
    ]);
    const [fileWriteBody, fileSystemBody] = await Promise.all([
      fileWriteResponse.text(),
      fileSystemResponse.text(),
    ]);
    const fileStatus = JSON.parse(fileWriteBody);
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.value === '',
      '#settings-bilibili-cookie-file',
    );
    await bilibiliAuthStatus.filter({ hasText: /^配置已保存，解析时验证$/ }).waitFor();
    ok(
      'Cookie 文件配置请求成功',
      fileWriteResponse.ok() &&
        fileSystemResponse.ok() &&
        fileStatus.configured === true &&
        fileStatus.mode === 'file' &&
        fileStatus.browser === null,
    );
    ok(
      'Cookie 配置响应不泄露内容或路径',
      hidesSensitiveData(fileWriteBody, fileSystemBody),
    );
    ok('Cookie 配置页面不泄露内容或路径', hidesSensitiveData(await pageSurface()));

    await authMode.selectOption('text');
    const cookieTextInput = page.locator('#settings-bilibili-cookie-text');
    const cookieTextGuidance = '仅将本人 Cookie 提交到本机服务，保存后不会回显；远程访问本页面时必须使用 HTTPS。';
    await page.getByText(cookieTextGuidance, { exact: true }).waitFor();
    ok(
      'Cookie 文本使用敏感输入并显示安全说明',
      (await cookieTextInput.getAttribute('type')) === 'password' &&
        (await cookieTextInput.getAttribute('autocomplete')) === 'off' &&
        (await bilibiliAuthSection.textContent())?.includes(cookieTextGuidance),
    );

    await cookieTextInput.fill(fakeSwitchCookieSecret);
    await authMode.selectOption('file');
    await authMode.selectOption('text');
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.value === '',
      '#settings-bilibili-cookie-text',
    );
    ok('切离 Cookie 文本模式后清空敏感输入', (await cookieTextInput.inputValue()) === '');

    await cookieTextInput.fill(fakeTextCookie);
    const textWriteResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'PUT' && new URL(response.url()).pathname === '/api/settings/bilibili-auth/text';
    });
    const textSystemResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'GET' && new URL(response.url()).pathname === '/api/settings/system';
    });
    await bilibiliAuthSection.getByRole('button', { name: '应用配置', exact: true }).click();
    const [textWriteResponse, textSystemResponse] = await Promise.all([
      textWriteResponsePromise,
      textSystemResponsePromise,
    ]);
    const [textWriteBody, textSystemBody] = await Promise.all([
      textWriteResponse.text(),
      textSystemResponse.text(),
    ]);
    const textStatus = JSON.parse(textWriteBody);
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.value === '',
      '#settings-bilibili-cookie-text',
    );
    const [textStatusResponse, textFollowupSystemResponse] = await Promise.all([
      apiFetch('/api/settings/bilibili-auth'),
      apiFetch('/api/settings/system'),
    ]);
    const [textStatusBody, textFollowupSystemBody] = await Promise.all([
      textStatusResponse.text(),
      textFollowupSystemResponse.text(),
    ]);
    const textFollowupStatus = JSON.parse(textStatusBody);
    const safeStatusKeys = ['browser', 'configured', 'managedBy', 'mode'];
    ok(
      'Cookie 文本配置请求成功且仅返回安全状态',
      textWriteResponse.ok() &&
        textSystemResponse.ok() &&
        textStatus.configured === true &&
        textStatus.mode === 'text' &&
        textStatus.browser === null &&
        JSON.stringify(Object.keys(textStatus).sort()) === JSON.stringify(safeStatusKeys),
    );
    ok(
      'Cookie 文本不出现在响应、后续状态或页面',
      textStatusResponse.ok &&
        textFollowupSystemResponse.ok &&
        textFollowupStatus.mode === 'text' &&
        hidesSensitiveData(textWriteBody, textSystemBody, textStatusBody, textFollowupSystemBody, await pageSurface()),
    );

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#settings-bilibili-auth-mode').waitFor({ state: 'visible' });
    await page.locator('#settings-bilibili-cookie-text').waitFor({ state: 'visible' });
    ok(
      'Cookie 文本重新加载后不回显',
      (await page.locator('#settings-bilibili-auth-mode').inputValue()) === 'text' &&
        (await page.locator('#settings-bilibili-cookie-text').inputValue()) === '' &&
        hidesSensitiveData(await pageSurface()),
    );

    await authMode.selectOption('browser');
    const browserSpec = 'chrome:Profile 1';
    const browserInput = page.locator('#settings-bilibili-browser');
    const browserGuidance = '兼容模式需要完全退出 Chrome/Edge（包括后台进程）；Windows 新版 Chrome 即使退出也可能因 DPAPI/App-Bound 加密而无法读取。推荐使用 Cookie 文本或 Cookie 文件。';
    await page.getByText(browserGuidance, { exact: true }).waitFor();
    ok('浏览器 Cookie 模式显示占用与稳定性说明', (await bilibiliAuthSection.textContent())?.includes(browserGuidance));
    await browserInput.fill(browserSpec);
    const browserWriteResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'PUT' && new URL(response.url()).pathname === '/api/settings/bilibili-auth/browser';
    });
    const browserSystemResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'GET' && new URL(response.url()).pathname === '/api/settings/system';
    });
    await bilibiliAuthSection.getByRole('button', { name: '应用配置', exact: true }).click();
    const [browserWriteResponse, browserSystemResponse] = await Promise.all([
      browserWriteResponsePromise,
      browserSystemResponsePromise,
    ]);
    const [browserWriteBody, browserSystemBody] = await Promise.all([
      browserWriteResponse.text(),
      browserSystemResponse.text(),
    ]);
    const browserStatus = JSON.parse(browserWriteBody);
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll('button')].find(
        (candidate) => candidate.textContent?.trim() === '应用配置',
      );
      return button instanceof HTMLButtonElement && !button.disabled;
    });
    ok(
      '浏览器 Cookie 配置成功',
      browserWriteResponse.ok() &&
        browserSystemResponse.ok() &&
        browserStatus.configured === true &&
        browserStatus.mode === 'browser' &&
        browserStatus.browser === browserSpec,
    );
    await bilibiliAuthStatus.filter({ hasText: /^配置已保存，解析时验证$/ }).waitFor();
    ok(
      '浏览器 Cookie 配置状态明确为解析时验证',
      (await bilibiliAuthStatus.textContent())?.trim() === '配置已保存，解析时验证',
    );
    ok(
      '浏览器配置响应和页面不泄露 Cookie 内容或路径',
      hidesSensitiveData(browserWriteBody, browserSystemBody, await pageSurface()),
    );

    await authMode.selectOption('none');
    const clearResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'DELETE' && new URL(response.url()).pathname === '/api/settings/bilibili-auth';
    });
    const clearedSystemResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'GET' && new URL(response.url()).pathname === '/api/settings/system';
    });
    await bilibiliAuthSection.getByRole('button', { name: '清除配置', exact: true }).click();
    const [clearResponse, clearedSystemResponse] = await Promise.all([
      clearResponsePromise,
      clearedSystemResponsePromise,
    ]);
    const [clearBody, clearedSystemBody] = await Promise.all([
      clearResponse.text(),
      clearedSystemResponse.text(),
    ]);
    const clearedStatus = JSON.parse(clearBody);
    await bilibiliAuthStatus.filter({ hasText: /^未配置$/ }).waitFor();
    ok(
      'Bilibili Cookie 配置清除成功',
      clearResponse.ok() &&
        clearedSystemResponse.ok() &&
        clearedStatus.configured === false &&
        clearedStatus.mode === 'none' &&
        clearedStatus.browser === null &&
        (await bilibiliAuthStatus.textContent())?.trim() === '未配置',
    );
    ok(
      '清除响应和页面不泄露 Cookie 内容或路径',
      hidesSensitiveData(clearBody, clearedSystemBody, await pageSurface()),
    );

    {
    // ---------- 抖音扫码登录 ----------
    const douyinAuthSection = page.getByRole('heading', { name: '抖音登录', exact: true }).locator('..');
    const douyinAuthStatus = douyinAuthSection.getByText('当前状态', { exact: true }).locator('..').locator('span').nth(1);
    const douyinAuthMode = page.locator('#settings-douyin-auth-mode');
    await douyinAuthMode.waitFor({ state: 'visible', timeout: 10000 });
    const douyinAuthOptions = await douyinAuthMode.locator('option').allTextContents();
    ok(
      '抖音扫码登录配置控件可见',
      douyinAuthOptions.includes('未配置') &&
        douyinAuthOptions.includes('扫码登录（推荐）') &&
        douyinAuthOptions.includes('Cookie 文件'),
    );

    const douyinLoginRequests = { start: [], status: [], cancel: [] };
    let douyinLoginSequence = 0;
    await page.route('**/api/settings/douyin-auth/qr/start', async (route) => {
      const request = route.request();
      douyinLoginSequence += 1;
      const sessionId = `browser-test-douyin-login-${douyinLoginSequence}`;
      douyinLoginRequests.start.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData(), sessionId });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ sessionId, status: 'waiting', expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString() }),
      });
    });
    await page.route('**/api/settings/douyin-auth/qr/status', async (route) => {
      const request = route.request();
      const payload = request.postDataJSON();
      douyinLoginRequests.status.push({ method: request.method(), path: new URL(request.url()).pathname, payload });
      const sessionId = payload?.sessionId;
      const authenticated = sessionId === 'browser-test-douyin-login-1';
      const rateLimited = sessionId === 'browser-test-douyin-login-3';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(authenticated ? {
          status: 'authenticated',
          auth: { mode: 'login', configured: true, managedBy: 'web', browser: null },
        } : rateLimited ? { status: 'failed', reason: 'rate_limited' } : { status: 'waiting' }),
      });
    });
    await page.route('**/api/settings/douyin-auth/qr/cancel', async (route) => {
      const request = route.request();
      douyinLoginRequests.cancel.push({ method: request.method(), path: new URL(request.url()).pathname, payload: request.postDataJSON() });
      await route.fulfill({ status: 204 });
    });

    const douyinLoginStartPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/douyin-auth/qr/start';
    });
    const douyinLoginStatusPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/douyin-auth/qr/status';
    });
    const douyinLoginCancelPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/douyin-auth/qr/cancel';
    });
    await douyinAuthMode.selectOption('login');
    const douyinLoginStartResponse = await douyinLoginStartPromise;
    await douyinAuthSection.getByText('已打开抖音官方登录窗口，请使用抖音客户端扫码登录', { exact: true }).waitFor();
    const douyinLoginStatusResponse = await douyinLoginStatusPromise;
    const douyinLoginCancelResponse = await douyinLoginCancelPromise;
    await page.getByText('抖音扫码登录成功', { exact: true }).waitFor();
    await douyinAuthSection.getByRole('button', { name: '重新扫码登录', exact: true }).waitFor();
    ok(
      '抖音扫码登录成功后刷新状态并清理会话',
      douyinLoginStartResponse.ok() &&
        douyinLoginStatusResponse.ok() &&
        douyinLoginCancelResponse.status() === 204 &&
        douyinLoginRequests.start[0]?.method === 'POST' &&
        !douyinLoginRequests.start[0]?.body &&
        douyinLoginRequests.status[0]?.payload?.sessionId === 'browser-test-douyin-login-1' &&
        douyinLoginRequests.cancel[0]?.payload?.sessionId === 'browser-test-douyin-login-1' &&
        (await douyinAuthMode.inputValue()) === 'login' &&
        (await douyinAuthStatus.textContent())?.trim() === '配置已保存，解析时验证',
    );

    const douyinReloginStartPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/douyin-auth/qr/start';
    });
    await douyinAuthSection.getByRole('button', { name: '重新扫码登录', exact: true }).click();
    await douyinReloginStartPromise;
    await douyinAuthSection.getByText('已打开抖音官方登录窗口，请使用抖音客户端扫码登录', { exact: true }).waitFor();
    const douyinManualCancelPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/douyin-auth/qr/cancel';
    });
    await douyinAuthSection.getByRole('button', { name: '取消登录', exact: true }).click();
    const douyinManualCancelResponse = await douyinManualCancelPromise;
    await douyinAuthSection.getByText('抖音登录已取消', { exact: true }).waitFor();
    ok(
      '抖音扫码登录可取消且保留已保存配置',
      douyinManualCancelResponse.status() === 204 &&
        douyinLoginRequests.start.length === 2 &&
        douyinLoginRequests.cancel.some((entry) => entry.payload?.sessionId === 'browser-test-douyin-login-2') &&
        (await douyinAuthStatus.textContent())?.trim() === '配置已保存，解析时验证',
    );

    const douyinRateLimitedStartPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/douyin-auth/qr/start';
    });
    const douyinRateLimitedStatusPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && new URL(response.url()).pathname === '/api/settings/douyin-auth/qr/status';
    });
    await douyinAuthSection.getByRole('button', { name: '重试登录', exact: true }).click();
    await douyinRateLimitedStartPromise;
    await douyinAuthSection.getByText('已打开抖音官方登录窗口，请使用抖音客户端扫码登录', { exact: true }).waitFor();
    await douyinRateLimitedStatusPromise;
    const douyinRateLimitGuidance = '抖音已限制当前网络出口的登录请求（HTTP 429）：请稍后重试，或在代理/VPN 中切换节点';
    await douyinAuthSection.getByRole('alert').filter({ hasText: douyinRateLimitGuidance }).waitFor();
    ok(
      '抖音扫码登录限流显示稍后重试指引',
      douyinLoginRequests.status.some((entry) => entry.payload?.sessionId === 'browser-test-douyin-login-3') &&
        (await douyinAuthSection.textContent())?.includes('HTTP 429'),
    );
    await page.unroute('**/api/settings/douyin-auth/qr/start');
    await page.unroute('**/api/settings/douyin-auth/qr/status');
    await page.unroute('**/api/settings/douyin-auth/qr/cancel');
    }

    // ---------- Instagram Cookie 配置 ----------
    const instagramAuthSection = page.getByRole('heading', { name: 'Instagram 登录', exact: true }).locator('..');
    const instagramAuthStatus = instagramAuthSection
      .getByText('当前状态', { exact: true })
      .locator('..')
      .locator('span')
      .nth(1);
    const instagramAuthMode = page.locator('#settings-instagram-auth-mode');
    await instagramAuthMode.waitFor({ state: 'visible', timeout: 10000 });
    const instagramAuthOptions = await instagramAuthMode.locator('option').allTextContents();
    ok(
      'Instagram 登录配置控件可见',
      instagramAuthOptions.includes('未配置') &&
        instagramAuthOptions.includes('浏览器登录（推荐）') &&
        instagramAuthOptions.includes('Cookie 文本') &&
        instagramAuthOptions.includes('Cookie 文件') &&
        instagramAuthOptions.includes('本机浏览器（兼容模式）'),
    );

    const instagramLoginRequests = { start: [], status: [], cancel: [] };
    let instagramLoginSequence = 0;
    const unsafeInstagramLoginDetails = [
      'ws://127.0.0.1:49152/devtools/browser/private-session',
      'C:\\private\\vdm-instagram-login-profile',
      'http://private-proxy.example:7890',
    ];
    const instagramLoginStartFailures = new Map([
      [4, {
        status: 504,
        code: 'INSTAGRAM_LOGIN_CDP_TIMEOUT',
        message: 'Instagram 登录窗口启动超时：请关闭残留的登录窗口后重试',
      }],
      [5, {
        status: 502,
        code: 'INSTAGRAM_LOGIN_BROWSER_EXITED',
        message: 'Instagram 登录窗口在启动时意外退出：请关闭残留的 Chrome/Edge 进程后重试',
      }],
      [6, {
        status: 500,
        code: 'INSTAGRAM_LOGIN_CLEANUP_FAILED',
        message: 'Instagram 登录窗口清理失败：请关闭残留的 Chrome/Edge 登录进程后重试',
      }],
      [7, {
        status: 503,
        code: 'INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE',
        message: '当前受限环境无法启用安全浏览器沙箱，请在普通桌面 PowerShell 中启动应用后重试',
      }],
    ]);
    await page.route('**/api/settings/instagram-auth/login/start', async (route) => {
      const request = route.request();
      instagramLoginSequence += 1;
      const sessionId = `browser-test-instagram-login-${instagramLoginSequence}`;
      instagramLoginRequests.start.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        body: request.postData(),
        sessionId,
      });
      const failure = instagramLoginStartFailures.get(instagramLoginSequence);
      if (failure) {
        await route.fulfill({
          status: failure.status,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: failure.code,
              message: `${failure.message} ${unsafeInstagramLoginDetails.join(' ')}`,
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId,
          status: 'waiting',
          expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        }),
      });
    });
    await page.route('**/api/settings/instagram-auth/login/status', async (route) => {
      const request = route.request();
      const payload = request.postDataJSON();
      instagramLoginRequests.status.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        payload,
      });
      const authenticated = payload.sessionId === 'browser-test-instagram-login-1';
      const rateLimited = payload.sessionId === 'browser-test-instagram-login-3';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(authenticated ? {
          status: 'authenticated',
          auth: { mode: 'login', configured: true, managedBy: 'web', browser: null },
        } : rateLimited ? {
          status: 'failed',
          reason: 'rate_limited',
        } : { status: 'waiting' }),
      });
    });
    await page.route('**/api/settings/instagram-auth/login/cancel', async (route) => {
      const request = route.request();
      instagramLoginRequests.cancel.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        payload: request.postDataJSON(),
      });
      await route.fulfill({ status: 204 });
    });

    const instagramLoginStartPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/instagram-auth/login/start';
    });
    const instagramLoginStatusPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/instagram-auth/login/status';
    });
    const instagramLoginCleanupPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/instagram-auth/login/cancel';
    });
    await instagramAuthMode.selectOption('login');
    const instagramLoginStartResponse = await instagramLoginStartPromise;
    await page.getByText('已打开 Instagram 官方登录窗口，请在窗口中完成登录', { exact: true }).waitFor();
    const instagramLoginStatusResponse = await instagramLoginStatusPromise;
    const instagramLoginCleanupResponse = await instagramLoginCleanupPromise;
    await page.getByText('Instagram 浏览器登录成功', { exact: true }).waitFor();
    await instagramAuthSection.getByRole('button', { name: '重新登录', exact: true }).waitFor();
    ok(
      'Instagram 浏览器登录使用独立 POST 会话并在成功后刷新配置',
      instagramLoginStartResponse.ok() &&
        instagramLoginStatusResponse.ok() &&
        instagramLoginCleanupResponse.status() === 204 &&
        instagramLoginRequests.start[0]?.method === 'POST' &&
        !instagramLoginRequests.start[0]?.body &&
        instagramLoginRequests.status[0]?.method === 'POST' &&
        instagramLoginRequests.status[0]?.payload?.sessionId === 'browser-test-instagram-login-1' &&
        instagramLoginRequests.status[0]?.path === '/api/settings/instagram-auth/login/status' &&
        instagramLoginRequests.cancel[0]?.payload?.sessionId === 'browser-test-instagram-login-1' &&
        (await instagramAuthMode.inputValue()) === 'login' &&
        (await instagramAuthStatus.textContent())?.trim() === '配置已保存，解析时验证',
    );

    const instagramReloginStartPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/instagram-auth/login/start';
    });
    await instagramAuthSection.getByRole('button', { name: '重新登录', exact: true }).click();
    await instagramReloginStartPromise;
    await page.getByText('已打开 Instagram 官方登录窗口，请在窗口中完成登录', { exact: true }).waitFor();
    const instagramManualCancelPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/instagram-auth/login/cancel';
    });
    await instagramAuthSection.getByRole('button', { name: '取消登录', exact: true }).click();
    const instagramManualCancelResponse = await instagramManualCancelPromise;
    await page.getByText('登录已取消', { exact: true }).waitFor();
    ok(
      'Instagram 浏览器重新登录可取消且保留已保存配置',
      instagramManualCancelResponse.status() === 204 &&
        instagramLoginRequests.start.length === 2 &&
        instagramLoginRequests.cancel.some(
          (entry) => entry.payload?.sessionId === 'browser-test-instagram-login-2',
        ) &&
        (await instagramAuthStatus.textContent())?.trim() === '配置已保存，解析时验证',
    );

    const instagramRateLimitedStartPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/instagram-auth/login/start';
    });
    const instagramRateLimitedStatusPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' &&
        new URL(response.url()).pathname === '/api/settings/instagram-auth/login/status';
    });
    await instagramAuthSection.getByRole('button', { name: '重试登录', exact: true }).click();
    await instagramRateLimitedStartPromise;
    await page.getByText('已打开 Instagram 官方登录窗口，请在窗口中完成登录', { exact: true }).waitFor();
    await instagramRateLimitedStatusPromise;
    const instagramRateLimitGuidance =
      'Instagram 已限制当前网络出口的登录请求（HTTP 429）：请稍后重试，或在 .env 中配置 YTDLP_PROXY 后重启应用';
    await instagramAuthSection.getByRole('alert').filter({ hasText: instagramRateLimitGuidance }).waitFor();
    ok(
      'Instagram 浏览器登录 429 显示代理与稍后重试指引',
      instagramLoginRequests.status.some(
        (entry) => entry.payload?.sessionId === 'browser-test-instagram-login-3',
      ) &&
        (await instagramAuthSection.textContent())?.includes('HTTP 429') &&
        (await instagramAuthSection.textContent())?.includes('YTDLP_PROXY'),
    );

    // Register every intentional 5xx before the first click because Chromium may
    // deliver resource-error console events after a later mocked response.
    expectedInstagramLoginStartConsoleErrors += instagramLoginStartFailures.size;
    for (const [sequence, failure] of instagramLoginStartFailures) {
      const failureResponsePromise = page.waitForResponse((response) => {
        const request = response.request();
        return request.method() === 'POST' &&
          new URL(response.url()).pathname === '/api/settings/instagram-auth/login/start';
      });
      await instagramAuthSection.getByRole('button', { name: '重试登录', exact: true }).click();
      const failureResponse = await failureResponsePromise;
      const failureBody = await failureResponse.json();
      await instagramAuthSection.getByRole('alert').filter({ hasText: failure.message }).waitFor();
      const loginSectionText = await instagramAuthSection.textContent();
      ok(
        `Instagram 登录启动失败安全映射 ${failure.code}`,
        instagramLoginSequence === sequence &&
          failureResponse.status() === failure.status &&
          failureBody?.error?.code === failure.code &&
          loginSectionText?.includes(failure.message) &&
          unsafeInstagramLoginDetails.every((detail) => !loginSectionText?.includes(detail)),
      );
    }
    await page.waitForTimeout(100);
    expectedInstagramLoginStartConsoleErrors = 0;

    await page.unroute('**/api/settings/instagram-auth/login/start');
    await page.unroute('**/api/settings/instagram-auth/login/status');
    await page.unroute('**/api/settings/instagram-auth/login/cancel');

    await instagramAuthMode.selectOption('text');
    const instagramCookieText = page.locator('#settings-instagram-cookie-text');
    await instagramCookieText.waitFor({ state: 'visible' });
    ok(
      'Instagram Cookie 文本使用敏感输入且不会自动填充',
      (await instagramCookieText.getAttribute('type')) === 'password' &&
        (await instagramCookieText.getAttribute('autocomplete')) === 'off',
    );
    await instagramCookieText.fill(fakeInstagramCookie);

    const instagramTextWritePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'PUT' && new URL(response.url()).pathname === '/api/settings/instagram-auth/text';
    });
    const instagramTextSystemPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'GET' && new URL(response.url()).pathname === '/api/settings/system';
    });
    await instagramAuthSection
      .getByRole('button', { name: '应用 Instagram 配置', exact: true })
      .click();
    const [instagramTextWrite, instagramTextSystem] = await Promise.all([
      instagramTextWritePromise,
      instagramTextSystemPromise,
    ]);
    const [instagramTextBody, instagramTextSystemBody] = await Promise.all([
      instagramTextWrite.text(),
      instagramTextSystem.text(),
    ]);
    const instagramTextStatus = JSON.parse(instagramTextBody);
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.value === '',
      '#settings-instagram-cookie-text',
    );
    await instagramAuthStatus.filter({ hasText: /^配置已保存，解析时验证$/ }).waitFor();
    const [instagramFollowupResponse, bilibiliIsolationResponse] = await Promise.all([
      apiFetch('/api/settings/instagram-auth'),
      apiFetch('/api/settings/bilibili-auth'),
    ]);
    const [instagramFollowupBody, bilibiliIsolationBody] = await Promise.all([
      instagramFollowupResponse.text(),
      bilibiliIsolationResponse.text(),
    ]);
    const instagramFollowupStatus = JSON.parse(instagramFollowupBody);
    const bilibiliIsolationStatus = JSON.parse(bilibiliIsolationBody);
    ok(
      'Instagram Cookie 文本配置成功且不改变 Bilibili 登录状态',
      instagramTextWrite.ok() &&
        instagramTextSystem.ok() &&
        instagramTextStatus.configured === true &&
        instagramTextStatus.mode === 'text' &&
        instagramTextStatus.browser === null &&
        JSON.stringify(Object.keys(instagramTextStatus).sort()) === JSON.stringify(safeStatusKeys) &&
        instagramFollowupResponse.ok &&
        instagramFollowupStatus.mode === 'text' &&
        bilibiliIsolationResponse.ok &&
        bilibiliIsolationStatus.mode === 'none' &&
        bilibiliIsolationStatus.configured === false,
    );
    ok(
      'Instagram Cookie 文本不出现在响应、后续状态或页面',
      hidesSensitiveData(
        instagramTextBody,
        instagramTextSystemBody,
        instagramFollowupBody,
        bilibiliIsolationBody,
        await pageSurface(),
      ),
    );

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#settings-instagram-auth-mode').waitFor({ state: 'visible' });
    await page.locator('#settings-instagram-cookie-text').waitFor({ state: 'visible' });
    ok(
      'Instagram Cookie 文本重新加载后不回显',
      (await page.locator('#settings-instagram-auth-mode').inputValue()) === 'text' &&
        (await page.locator('#settings-instagram-cookie-text').inputValue()) === '' &&
        hidesSensitiveData(await pageSurface()),
    );

    await instagramAuthMode.selectOption('none');
    const instagramClearPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'DELETE' && new URL(response.url()).pathname === '/api/settings/instagram-auth';
    });
    const instagramClearSystemPromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'GET' && new URL(response.url()).pathname === '/api/settings/system';
    });
    await instagramAuthSection
      .getByRole('button', { name: '清除 Instagram 配置', exact: true })
      .click();
    const [instagramClear, instagramClearSystem] = await Promise.all([
      instagramClearPromise,
      instagramClearSystemPromise,
    ]);
    const [instagramClearBody, instagramClearSystemBody] = await Promise.all([
      instagramClear.text(),
      instagramClearSystem.text(),
    ]);
    const instagramClearedStatus = JSON.parse(instagramClearBody);
    await instagramAuthStatus.filter({ hasText: /^未配置$/ }).waitFor();
    ok(
      'Instagram Cookie 配置清除成功',
      instagramClear.ok() &&
        instagramClearSystem.ok() &&
        instagramClearedStatus.configured === false &&
        instagramClearedStatus.mode === 'none' &&
        instagramClearedStatus.browser === null &&
        (await instagramAuthStatus.textContent())?.trim() === '未配置',
    );
    ok(
      'Instagram 清除响应和页面不泄露 Cookie',
      hidesSensitiveData(instagramClearBody, instagramClearSystemBody, await pageSurface()),
    );

    // ---------- 15. Dark Mode ----------
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    const darkBefore = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    await page.getByRole('button', { name: '切换主题' }).click();
    const darkAfter = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    ok('Dark Mode 切换生效', darkBefore !== darkAfter, `${darkBefore} -> ${darkAfter}`);

    // ---------- 8/9. 暂停 / 继续 ----------
    // 通过 API 创建一个慢速任务，再在 UI 上暂停/继续
    const slowTask = await (await apiFetch('/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=slow-browser-1&vdm_slow=1', resolution: '1080p', format: 'mp4' }) })).json();
    await page.goto(BASE + '/downloads', { waitUntil: 'domcontentloaded' });
    const pauseBtn = page.getByRole('button', { name: '暂停' }).first();
    await pauseBtn.waitFor({ timeout: 15000 });
    const pauseRequestPromise = page.waitForRequest((request) =>
      request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/pause'),
    );
    await pauseBtn.click();
    const pauseRequest = await pauseRequestPromise;
    ok('无请求体的状态变更 POST 保留 JSON Content-Type', pauseRequest.headers()['content-type'] === 'application/json');
    await page.waitForSelector('text=已暂停', { timeout: 10000 });
    ok('UI 暂停成功', true);
    await page.getByRole('button', { name: '继续' }).first().click();
    await page.waitForSelector('text=下载中', { timeout: 10000 });
    ok('UI 继续成功', true);

    // 清理慢速任务（取消）
    await apiFetch('/api/tasks/' + slowTask.id + '/cancel', { method: 'POST' });

    // ---------- 16. 手机端布局 ----------
    await page.goto(BASE + '/settings', { waitUntil: 'domcontentloaded' });
    const defaultWechat = page.getByRole('switch', { name: '微信兼容模式' });
    ok('单次选择不改变全局设置', !(await defaultWechat.isChecked()));
    await defaultWechat.click();
    const [savedSettings] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/settings'),
      page.getByRole('button', { name: '保存设置', exact: true }).click(),
    ]);
    ok('保存微信兼容默认设置', savedSettings.ok() && (await savedSettings.json()).wechatCompatible === true);
    const mobileContext = await browser.newContext({
      viewport: { width: 320, height: 640 },
      httpCredentials: TOKEN ? { username: 'vdm', password: TOKEN } : undefined,
    });
    const mobile = await mobileContext.newPage();
    monitorPage(mobile, 'mobile', runtimeErrors);
    await mobile.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('320px 手机端空首页无横向滚动', overflow <= 1, `overflow=${overflow}px`);
    const mTitle = await mobile.locator('h1', { hasText: '在线视频' }).first().textContent();
    ok('手机端标题渲染', mTitle?.includes('在线视频'));
    // 移动端汉堡菜单
    const menuBtn = mobile.getByRole('button', { name: '打开菜单' });
    ok('移动端菜单按钮存在', (await menuBtn.count()) === 1);

    const longUnbrokenText = '超长无空格内容'.repeat(32);
    await mobile.route('**/api/parse', async (route) => {
      const response = await route.fetch();
      const parsed = await response.json();
      await route.fulfill({
        response,
        json: {
          ...parsed,
          title: longUnbrokenText,
          author: longUnbrokenText,
          qualityNotice: longUnbrokenText,
        },
      });
    });
    await mobile.locator('input[aria-label="视频链接"]').fill('https://www.youtube.com/watch?v=mobile-overflow-test');
    await mobile.getByRole('button', { name: '解析视频' }).click();
    await mobile.getByRole('button', { name: '加入下载队列', exact: true }).waitFor();
    const mobileWechat = mobile.getByRole('switch', { name: '微信兼容模式' });
    ok('手机端继承已保存的微信兼容模式', await mobileWechat.isChecked() && await mobile.locator('#download-format').isDisabled());
    await mobileWechat.click();
    ok('手机端可为本次下载关闭微信兼容模式', await mobile.locator('#download-format').isEnabled());
    await mobile.locator('#download-save-dir').fill(`C:\\${longUnbrokenText}\\video.mp4`);
    const previewOverflow320 = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('320px 手机端超长预览内容无横向滚动', previewOverflow320 <= 1, `overflow=${previewOverflow320}px`);

    await mobile.setViewportSize({ width: 360, height: 640 });
    const previewOverflow360 = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('360px 手机端超长预览内容无横向滚动', previewOverflow360 <= 1, `overflow=${previewOverflow360}px`);

    await mobile.goto(BASE + '/history', { waitUntil: 'domcontentloaded' });
    await mobile.waitForSelector('input[placeholder="搜索视频名称或链接…"]');
    const historyOverflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('手机端有数据历史页无横向滚动', historyOverflow <= 1, `overflow=${historyOverflow}px`);
    await mobileContext.close();

    ok('页面无运行时错误', runtimeErrors.length === 0, runtimeErrors.join(' | '));
    await runUiResilienceChecks(context, BASE, ok);

    // ---------- 汇总 ----------
    const pass = results.filter((r) => r.pass).length;
    const fail = results.length - pass;
    console.log(`\n结果：${pass} 通过 / ${fail} 失败（共 ${results.length} 项）`);
    if (fail > 0) {
      results.filter((r) => !r.pass).forEach((r) => console.log('  - ' + r.name));
      const error = new Error('浏览器断言失败');
      error.name = 'AssertionError';
      throw error;
    }
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((err) => {
  console.error('\n浏览器测试异常:', err);
  process.exitCode = err instanceof Error && err.name === 'AssertionError' ? 1 : 2;
});
