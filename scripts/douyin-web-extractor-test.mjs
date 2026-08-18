import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const load = (relativePath) =>
  require(fileURLToPath(new URL(`../server/dist/${relativePath}`, import.meta.url)));

const douyin = load('downloader/douyinWebExtractor.js');
const extractor = load('downloader/extractor.js');
const quality = load('lib/quality.js');
const ytdlpEngine = load('downloader/ytdlpEngine.js');
const ytdlpRuntime = load('downloader/ytdlp.js');
const { TaskController } = load('downloader/downloadEngine.js');

const VIDEO_ID = '7655693510775720923';
const PAGE_URL = `https://www.douyin.com/video/${VIDEO_ID}`;
const SIGNATURES = ['fixture-sign-2160', 'fixture-sign-1440', 'fixture-sign-1080', 'fixture-sign-720', 'fixture-sign-540'];
const TIERS = [
  { quality: 2160, width: 2160, height: 3840, gear: 'bytevc1_4k', tbr: 18_000_000 },
  { quality: 1440, width: 1440, height: 2560, gear: 'bytevc1_2k', tbr: 10_000_000 },
  { quality: 1080, width: 1080, height: 1920, gear: 'h264_1080p', tbr: 6_000_000 },
  { quality: 720, width: 720, height: 1280, gear: 'h264_720p', tbr: 3_000_000 },
  { quality: 540, width: 576, height: 1024, gear: 'h264_540p', tbr: 1_500_000 },
];

function fixture(signatures = SIGNATURES) {
  return {
    aweme_detail: {
      aweme_id: VIDEO_ID,
      desc: 'five native quality fixture',
      author: { nickname: 'fixture author' },
      video: {
        duration: 42_000,
        bit_rate: TIERS.map((tier, index) => ({
          gear_name: tier.gear,
          bit_rate: tier.tbr,
          FPS: 60,
          is_bytevc1: tier.gear.startsWith('bytevc1') ? 1 : 0,
          play_addr: {
            width: tier.width,
            height: tier.height,
            data_size: 1_000_000 + index,
            url_key: `${tier.gear}_stable`,
            url_list: [
              `https://www.douyin.com/aweme/v1/play/?video_id=fixture-${tier.quality}&sign=${signatures[index]}`,
            ],
          },
        })),
      },
    },
  };
}

const info = douyin.parseDouyinAwemeDetailPayload(fixture(), VIDEO_ID);
assert.deepEqual([...new Set(info.formats.map((format) => format.quality))], [2160, 1440, 1080, 720, 540]);
assert.ok(info.formats.every((format) => douyin.isTrustedDouyinMediaUrl(format.url)));

const refreshed = douyin.parseDouyinAwemeDetailPayload(
  fixture(SIGNATURES.map((value) => `${value}-refreshed`)),
  VIDEO_ID,
);
assert.deepEqual(
  refreshed.formats.map((format) => format.formatId),
  info.formats.map((format) => format.formatId),
  'format IDs must remain stable when only signed URLs change',
);

const publicMeta = extractor.mapDouyinWebInfo(info);
assert.deepEqual(publicMeta.availableResolutions, ['best', '2160p', '1440p', '1080p', '720p', '540p']);
assert.deepEqual(publicMeta.availableFormats, ['mp4']);
assert.equal(publicMeta.bestFormat.resolution, '2160p');
const serializedMeta = JSON.stringify(publicMeta);
for (const signature of SIGNATURES) assert.ok(!serializedMeta.includes(signature));
assert.ok(!serializedMeta.includes('/aweme/v1/play/'));
assert.ok(publicMeta.formats.every((format) => !Object.hasOwn(format, 'url')));
assert.match(publicMeta.qualityNotice, /4K/u);
assert.match(publicMeta.qualityNotice, /不代表原始上传文件/u);

assert.equal(douyin.selectBestDouyinWebFormat(info.formats, { quality: 2160 })?.quality, 2160);
assert.equal(
  douyin.selectBestDouyinWebFormat(info.formats.filter((format) => format.quality !== 2160), { quality: 2160 }),
  null,
  'an explicit quality must never fall back',
);
assert.equal(douyin.selectBestDouyinWebFormat(info.formats, { quality: 'best' })?.quality, 2160);

const originalFormat = {
  ...info.formats.find((format) => format.quality === 2160),
  formatId: 'douyin-web-2160-h264-original0001',
  vcodec: 'h264',
  tbr: null,
  filesize: Math.round(89.3 * 1024 * 1024),
  filesizeApprox: Math.round(89.3 * 1024 * 1024),
};
const originalInfo = { ...info, formats: [...info.formats, originalFormat] };
const originalMeta = extractor.mapDouyinWebInfo(originalInfo);
for (const resolution of ['best', '2160p']) {
  assert.equal(
    quality.selectVideoFormat(originalMeta.formats, resolution, 'mp4')?.formatId,
    originalFormat.formatId,
    `${resolution} metadata selection must lock the larger original when its bitrate is absent`,
  );
  assert.equal(
    douyin.selectBestDouyinWebFormat(originalInfo.formats, {
      quality: resolution === 'best' ? 'best' : 2160,
    })?.formatId,
    originalFormat.formatId,
    `${resolution} signed-URL refresh must select the same larger original rendition`,
  );
}

for (const url of [
  'http://www.douyin.com/aweme/v1/play/?video_id=x&sign=y',
  'https://www.douyin.com.evil.invalid/aweme/v1/play/?video_id=x&sign=y',
  'https://user@www.douyin.com/aweme/v1/play/?video_id=x&sign=y',
  'https://127.0.0.1/aweme/v1/play/?video_id=x&sign=y',
]) {
  assert.equal(douyin.isTrustedDouyinMediaUrl(url), false);
}

const directUrl = info.formats[0].url;
const directArgs = ytdlpEngine.buildYtdlpArgs({
  url: directUrl,
  selector: 'this-selector-must-not-be-used',
  outputTemplate: 'douyin-direct.%(ext)s',
  resolution: '2160p',
  format: 'mp4',
  resume: false,
  requestTimeoutSec: 30,
  retryCount: 2,
  maxSpeedBytesPerSec: 0,
  platform: 'douyin',
  directMedia: true,
  httpHeaders: {
    'User-Agent': douyin.DOUYIN_WEB_USER_AGENT,
    Referer: PAGE_URL,
  },
});
assert.ok(directArgs.includes('--ignore-config'));
assert.ok(directArgs.includes('--no-continue'));
assert.ok(!directArgs.includes('-f'));
assert.ok(!directArgs.includes('--check-formats'));
assert.equal(directArgs[directArgs.indexOf('--user-agent') + 1], douyin.DOUYIN_WEB_USER_AGENT);
assert.equal(directArgs[directArgs.indexOf('--referer') + 1], PAGE_URL);
assert.equal(directArgs.at(-1), directUrl);

assert.throws(
  () => ytdlpEngine.buildYtdlpArgs({
    url: directUrl,
    selector: 'best',
    outputTemplate: 'invalid.%(ext)s',
    resolution: 'best',
    format: 'mp4',
    resume: false,
    requestTimeoutSec: 30,
    retryCount: 0,
    maxSpeedBytesPerSec: 0,
    directMedia: true,
    httpHeaders: { 'X-Untrusted': 'value' },
  }),
  /服务器内部错误/u,
);

async function assertRefreshInterruptionArtifacts(action, expectedToExist) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-douyin-cancel-test-'));
  const baseName = 'douyin-refresh-task';
  const partFile = path.join(root, `${baseName}.mp4.part`);
  const stateFile = path.join(root, `${baseName}.mp4.ytdl`);
  const originalResolveYtdlp = ytdlpRuntime.resolveYtdlp;
  try {
    fs.writeFileSync(partFile, 'partial');
    fs.writeFileSync(stateFile, 'state');
    ytdlpRuntime.resolveYtdlp = () => ({ command: 'not-started', argsPrefix: [] });

    const controller = new TaskController();
    action(controller);
    await assert.rejects(
      new ytdlpEngine.YtdlpEngine().download({
        taskId: 'douyin-refresh-task',
        url: PAGE_URL,
        platform: 'douyin',
        resolution: '2160p',
        format: 'mp4',
        qualityLabel: '超清 4K · MP4',
        saveDir: root,
        baseName,
        resume: true,
        totalBytes: null,
        selector: 'unused-for-direct-media',
        sourceFormatId: 'douyin-web-2160-h265-0123456789ab',
        maxSpeedBytesPerSec: 0,
        requestTimeoutSec: 30,
        autoRetry: 0,
        onProgress: () => undefined,
        onLog: () => undefined,
        onSourceFormatSelected: () => undefined,
      }, controller),
    );
    assert.equal(fs.existsSync(partFile), expectedToExist);
    assert.equal(fs.existsSync(stateFile), expectedToExist);
  } finally {
    ytdlpRuntime.resolveYtdlp = originalResolveYtdlp;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

await assertRefreshInterruptionArtifacts((controller) => controller.requestCancel(), false);
await assertRefreshInterruptionArtifacts((controller) => controller.requestPause(), true);
await assertRefreshInterruptionArtifacts((controller) => controller.requestShutdown(), true);

async function assertLockedOriginalNeverFallsBack(resolution) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-douyin-lock-test-'));
  const baseName = 'douyin-locked-original';
  const partFile = path.join(root, `${baseName}.mp4.part`);
  const stateFile = path.join(root, `${baseName}.mp4.ytdl`);
  const originalExtract = douyin.extractDouyinWebInfo;
  const originalResolveYtdlp = ytdlpRuntime.resolveYtdlp;
  const selectedIds = [];
  try {
    fs.writeFileSync(partFile, 'partial-original-rendition');
    fs.writeFileSync(stateFile, 'resume-state');
    douyin.extractDouyinWebInfo = async () => info;
    ytdlpRuntime.resolveYtdlp = () => ({ command: 'must-not-start', argsPrefix: [] });

    await assert.rejects(
      new ytdlpEngine.YtdlpEngine().download({
        taskId: `douyin-locked-${resolution}`,
        url: PAGE_URL,
        platform: 'douyin',
        resolution,
        format: 'mp4',
        qualityLabel: '原画 · MP4',
        saveDir: root,
        baseName,
        resume: true,
        totalBytes: originalFormat.filesize,
        selector: 'unused-for-direct-media',
        sourceFormatId: originalFormat.formatId,
        maxSpeedBytesPerSec: 0,
        requestTimeoutSec: 30,
        autoRetry: 0,
        onProgress: () => undefined,
        onLog: () => undefined,
        onSourceFormatSelected: (formatId) => selectedIds.push(formatId),
      }, new TaskController()),
      (error) => error?.code === 'FORMAT_UNAVAILABLE',
      `${resolution} must fail instead of selecting a different refreshed rendition`,
    );
    assert.equal(fs.existsSync(partFile), true, 'locked original partial must be preserved');
    assert.equal(fs.existsSync(stateFile), true, 'locked original resume state must be preserved');
    assert.deepEqual(selectedIds, [], 'a missing locked rendition must never overwrite sourceFormatId');
  } finally {
    douyin.extractDouyinWebInfo = originalExtract;
    ytdlpRuntime.resolveYtdlp = originalResolveYtdlp;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

await assertLockedOriginalNeverFallsBack('best');
await assertLockedOriginalNeverFallsBack('2160p');

assert.deepEqual(
  douyin.buildDouyinChromiumProxySettings('socks4://127.0.0.1:1080'),
  { args: ['--proxy-server=socks4://127.0.0.1:1080'] },
);
assert.deepEqual(
  douyin.buildDouyinChromiumProxySettings('socks5h://127.0.0.1:1080'),
  { args: [], proxy: { server: 'socks5://127.0.0.1:1080' } },
);

function fixtureForVideoId(videoId) {
  const value = fixture();
  value.aweme_detail.aweme_id = videoId;
  for (const bitrate of value.aweme_detail.video.bit_rate) {
    const playback = new URL(bitrate.play_addr.url_list[0]);
    playback.searchParams.set('video_id', videoId);
    bitrate.play_addr.url_list[0] = playback.href;
  }
  return value;
}

function createBrowserHarness(responseDelayMs = 1) {
  const metrics = { launches: 0, closes: 0, removals: 0, readPaths: [], events: [] };
  let profileSequence = 0;
  class FakePage {
    listeners = new Set();

    on(event, listener) {
      if (event === 'response') this.listeners.add(listener);
    }

    off(event, listener) {
      if (event === 'response') this.listeners.delete(listener);
    }

    async setExtraHTTPHeaders() {}

    async goto(url) {
      const videoId = new URL(url).pathname.split('/').at(-1);
      setTimeout(() => {
        const body = Buffer.from(JSON.stringify(fixtureForVideoId(videoId)));
        const responseUrl = `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${videoId}&a_bogus=fake`;
        for (const listener of [...this.listeners]) {
          listener({
            url: () => responseUrl,
            status: () => 200,
            body: async () => body,
          });
        }
      }, responseDelayMs);
    }
  }

  const dependencies = {
    getAuthConfig: () => ({ ytdlpCookiesFile: 'fixture.cookies.txt', ytdlpCookiesFromBrowser: '' }),
    getProxy: () => '',
    findBrowserExecutable: () => 'fixture-chromium',
    readCookieFile: async (cookiePath) => {
      metrics.readPaths.push(cookiePath);
      return Buffer.from(
        '# Netscape HTTP Cookie File\n.douyin.com\tTRUE\t/\tTRUE\t0\tsid_tt\tfixture-cookie\n',
      );
    },
    createProfileDirectory: () => `fixture-profile-${++profileSequence}`,
    removeProfileDirectory: async () => {
      metrics.removals += 1;
      metrics.events.push('profile-remove');
    },
    launchContext: async () => {
      metrics.launches += 1;
      metrics.events.push('launch');
      const page = new FakePage();
      return {
        addCookies: async () => undefined,
        pages: () => [page],
        newPage: async () => page,
        close: async () => {
          metrics.closes += 1;
          metrics.events.push('close');
        },
      };
    },
    nowSeconds: () => 1_000,
  };
  return { metrics, dependencies };
}

const sharedOptions = (harness, signal) => ({
  dependencies: harness.dependencies,
  sharedCache: true,
  timeoutMs: 1_000,
  ...(signal ? { signal } : {}),
});

const browserCookieHarness = createBrowserHarness();
browserCookieHarness.dependencies.getAuthConfig = () => ({
  ytdlpCookiesFile: '',
  ytdlpCookiesFromBrowser: 'edge:Default',
});
browserCookieHarness.dependencies.exportBrowserCookies = async (profileDirectory, auth, options) => {
  assert.equal(auth.ytdlpCookiesFromBrowser, 'edge:Default');
  assert.equal(options.timeoutMs, 1_000);
  assert.equal(options.signal, undefined);
  browserCookieHarness.metrics.events.push('cookie-export');
  return {
    cookieFile: path.join(profileDirectory, 'exported.cookies.txt'),
    cleanup: () => browserCookieHarness.metrics.events.push('cookie-cleanup'),
  };
};
await douyin.extractDouyinWebInfo(PAGE_URL, {
  dependencies: browserCookieHarness.dependencies,
  timeoutMs: 1_000,
});
assert.match(browserCookieHarness.metrics.readPaths[0], /exported\.cookies\.txt$/u);
assert.deepEqual(browserCookieHarness.metrics.events, [
  'cookie-export',
  'launch',
  'close',
  'cookie-cleanup',
  'profile-remove',
]);

// Cache entries must disappear on their timer even when no later read occurs.
douyin.invalidateDouyinWebInfo(PAGE_URL);
const ttlHarness = createBrowserHarness();
const originalSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, delay, ...args) =>
  originalSetTimeout(callback, delay === douyin.DOUYIN_WEB_INFO_CACHE_TTL_MS ? 10 : delay, ...args);
try {
  await douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(ttlHarness));
  await douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(ttlHarness));
  assert.equal(ttlHarness.metrics.launches, 1, 'a live cache entry should avoid another browser');
  await new Promise((resolve) => originalSetTimeout(resolve, 25));
  await douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(ttlHarness));
  assert.equal(ttlHarness.metrics.launches, 2, 'the TTL timer should evict without a cache read');
} finally {
  globalThis.setTimeout = originalSetTimeout;
  douyin.invalidateDouyinWebInfo(PAGE_URL);
}

// Capacity eviction is deterministic (oldest insertion first).
const capacityHarness = createBrowserHarness();
const capacityUrls = Array.from(
  { length: douyin.DOUYIN_WEB_INFO_CACHE_MAX_ENTRIES + 1 },
  (_, index) => `https://www.douyin.com/video/76556935107757${String(index).padStart(5, '0')}`,
);
for (const url of capacityUrls) {
  await douyin.extractDouyinWebInfo(url, sharedOptions(capacityHarness));
}
const launchesAtCapacity = capacityHarness.metrics.launches;
await douyin.extractDouyinWebInfo(capacityUrls[0], sharedOptions(capacityHarness));
assert.equal(capacityHarness.metrics.launches, launchesAtCapacity + 1, 'oldest cache entry must be evicted');
for (const url of capacityUrls) douyin.invalidateDouyinWebInfo(url);

// Cancelling one subscriber must leave the shared Chromium extraction alive.
const oneCancelledHarness = createBrowserHarness(30);
const firstAbort = new AbortController();
const secondAbort = new AbortController();
const firstWait = douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(oneCancelledHarness, firstAbort.signal));
const secondWait = douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(oneCancelledHarness, secondAbort.signal));
firstAbort.abort();
await assert.rejects(firstWait, (error) => error?.httpStatus === 499);
await secondWait;
assert.equal(oneCancelledHarness.metrics.launches, 1);
assert.equal(oneCancelledHarness.metrics.closes, 1);
douyin.invalidateDouyinWebInfo(PAGE_URL);

// The last subscriber cancellation must abort the underlying capture and clean resources.
const allCancelledHarness = createBrowserHarness(100);
const abortA = new AbortController();
const abortB = new AbortController();
const waitA = douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(allCancelledHarness, abortA.signal));
const waitB = douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(allCancelledHarness, abortB.signal));
while (allCancelledHarness.metrics.launches === 0) {
  await new Promise((resolve) => originalSetTimeout(resolve, 1));
}
abortA.abort();
abortB.abort();
await Promise.all([
  assert.rejects(waitA, (error) => error?.httpStatus === 499),
  assert.rejects(waitB, (error) => error?.httpStatus === 499),
]);
await new Promise((resolve) => originalSetTimeout(resolve, 20));
assert.equal(allCancelledHarness.metrics.closes, 1);
assert.equal(allCancelledHarness.metrics.removals, 1);

// Shutdown aborts every active extraction, clears timers, and rejects new work.
const shutdownHarness = createBrowserHarness(100);
const activeAtShutdown = douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(shutdownHarness));
while (shutdownHarness.metrics.launches === 0) {
  await new Promise((resolve) => originalSetTimeout(resolve, 1));
}
await douyin.shutdownDouyinWebExtractor();
await assert.rejects(activeAtShutdown, (error) => error?.httpStatus === 499);
assert.equal(shutdownHarness.metrics.closes, 1);
assert.equal(shutdownHarness.metrics.removals, 1);
await assert.rejects(
  douyin.extractDouyinWebInfo(PAGE_URL, sharedOptions(shutdownHarness)),
  (error) => error?.httpStatus === 499,
);

console.log('PASS  Douyin metadata, direct-download arguments, and refresh interruption cleanup');
