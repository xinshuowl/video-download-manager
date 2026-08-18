/** Secure Douyin short URL resolver tests. Requires server/dist to be built. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DOUYIN_SHORT_URL_MAX_HOPS,
  DouyinShortUrlError,
  PlaywrightDouyinShortUrlTransport,
  buildDouyinShortUrlRequestContextOptions,
  canonicalizeDouyinRedirectTarget,
  canonicalizeDouyinShortUrl,
  canonicalizeDouyinVideoUrl,
  extractCanonicalDouyinVideoId,
  isDouyinShortUrl,
  resolveDouyinShortUrl,
} = require('../server/dist/downloader/douyinShortUrl.js');

const VIDEO_ID = '7512345678901234567';
const VIDEO_URL = `https://www.douyin.com/video/${VIDEO_ID}`;
const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, pass: true });
    console.log(`  PASS  ${name}`);
  } catch (error) {
    results.push({ name, pass: false, error });
    console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function expectReason(promise, reason) {
  await assert.rejects(
    promise,
    (error) => error instanceof DouyinShortUrlError && error.reason === reason,
  );
}

function sequenceTransport(responses, options = {}) {
  const calls = [];
  let closeCount = 0;
  return {
    calls,
    get closeCount() {
      return closeCount;
    },
    transport: {
      async head(url, requestOptions) {
        calls.push({ url, options: requestOptions });
        const next = responses[calls.length - 1];
        if (next instanceof Error) throw next;
        if (typeof next === 'function') return next(url, requestOptions);
        if (!next) throw new Error('unexpected fake transport call');
        return next;
      },
      async close() {
        closeCount += 1;
        if (options.closeError) throw options.closeError;
      },
    },
  };
}

console.log('\n== Douyin 安全短链解析 ==');

await check('官方长链、modal_id 与 iesdouyin 旧链在联网前规范化', async () => {
  let factoryCalls = 0;
  const factory = async () => {
    factoryCalls += 1;
    throw new Error('transport must not be created');
  };
  assert.equal(await resolveDouyinShortUrl(`${VIDEO_URL}?from=share#detail`, { transportFactory: factory }), VIDEO_URL);
  assert.equal(
    await resolveDouyinShortUrl(
      `https://www.douyin.com/user/example?modal_id=${VIDEO_ID}&previous_page=web_code_link`,
      { transportFactory: factory },
    ),
    VIDEO_URL,
  );
  assert.equal(
    await resolveDouyinShortUrl(`https://www.iesdouyin.com/share/video/${VIDEO_ID}/?region=CN`, {
      transportFactory: factory,
    }),
    VIDEO_URL,
  );
  assert.equal(factoryCalls, 0);
});

await check('规范化辅助接口与 platforms.ts 的 ID/短码范围一致', async () => {
  assert.equal(canonicalizeDouyinVideoUrl(VIDEO_URL), VIDEO_URL);
  assert.equal(canonicalizeDouyinRedirectTarget(VIDEO_URL), VIDEO_URL);
  assert.equal(extractCanonicalDouyinVideoId(VIDEO_URL), VIDEO_ID);
  assert.equal(canonicalizeDouyinVideoUrl('https://www.douyin.com/video/123456789'), null);
  assert.equal(canonicalizeDouyinVideoUrl(`https://www.douyin.com/video/${'1'.repeat(25)}`), null);
  assert.equal(canonicalizeDouyinShortUrl('https://v.douyin.com/Ab_1/'), 'https://v.douyin.com/Ab_1/');
  assert.equal(canonicalizeDouyinShortUrl('https://v.douyin.com/Ab1/'), null);
  assert.equal(canonicalizeDouyinShortUrl(`https://v.douyin.com/${'A'.repeat(33)}/`), null);
  assert.equal(isDouyinShortUrl('https://v.douyin.com/Ab_1/?tracking=1'), true);
  assert.equal(isDouyinShortUrl(VIDEO_URL), false);
});

await check('逐跳检查相对短链并在长链终点前停止联网', async () => {
  const fake = sequenceTransport([
    { status: 302, location: '/Next_5678/?tracking=1' },
    { status: 301, location: `${VIDEO_URL}?previous_page=share` },
  ]);
  const result = await resolveDouyinShortUrl('https://v.douyin.com/Start_1234/?utm_source=share', {
    transport: fake.transport,
  });
  assert.equal(result, VIDEO_URL);
  assert.deepEqual(fake.calls.map((call) => call.url), [
    'https://v.douyin.com/Start_1234/',
    'https://v.douyin.com/Next_5678/',
  ]);
  assert.equal(fake.closeCount, 1);
  assert.ok(fake.calls.every((call) => call.options.timeoutMs > 0));
});

await check('Location 中的 modal_id 和 iesdouyin 终点只做本地转换', async () => {
  for (const location of [
    `https://www.douyin.com/user/example?modal_id=${VIDEO_ID}`,
    `https://iesdouyin.com/share/video/${VIDEO_ID}/?region=CN`,
  ]) {
    const fake = sequenceTransport([{ status: 302, location }]);
    assert.equal(
      await resolveDouyinShortUrl('https://v.douyin.com/Local_1234/', { transport: fake.transport }),
      VIDEO_URL,
    );
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.closeCount, 1);
  }
});

await check('最多允许三次安全短链请求', async () => {
  assert.equal(DOUYIN_SHORT_URL_MAX_HOPS, 3);
  const success = sequenceTransport([
    { status: 302, location: 'https://v.douyin.com/Hop2_1234/' },
    { status: 307, location: 'https://v.douyin.com/Hop3_1234/' },
    { status: 308, location: VIDEO_URL },
  ]);
  assert.equal(
    await resolveDouyinShortUrl('https://v.douyin.com/Hop1_1234/', { transport: success.transport }),
    VIDEO_URL,
  );
  assert.equal(success.calls.length, 3);

  const excessive = sequenceTransport([
    { status: 302, location: 'https://v.douyin.com/Hop2_1234/' },
    { status: 302, location: 'https://v.douyin.com/Hop3_1234/' },
    { status: 302, location: 'https://v.douyin.com/Hop4_1234/' },
  ]);
  await expectReason(
    resolveDouyinShortUrl('https://v.douyin.com/Hop1_1234/', { transport: excessive.transport }),
    'too_many_redirects',
  );
  assert.equal(excessive.calls.length, 3);
  assert.equal(excessive.calls.some((call) => call.url.includes('Hop4')), false);
  assert.equal(excessive.closeCount, 1);
});

await check('循环在重复目标发起请求前终止', async () => {
  const fake = sequenceTransport([
    { status: 302, location: 'https://v.douyin.com/Loop2_1234/' },
    { status: 302, location: 'https://v.douyin.com/Loop1_1234/' },
  ]);
  await expectReason(
    resolveDouyinShortUrl('https://v.douyin.com/Loop1_1234/', { transport: fake.transport }),
    'redirect_loop',
  );
  assert.deepEqual(fake.calls.map((call) => call.url), [
    'https://v.douyin.com/Loop1_1234/',
    'https://v.douyin.com/Loop2_1234/',
  ]);
  assert.equal(fake.closeCount, 1);
});

await check('外部、内网、协议降级及非视频 Location 均不会被请求', async () => {
  const unsafeLocations = [
    'http://v.douyin.com/Next_1234/',
    'https://v.douyin.com:444/Next_1234/',
    'https://user@v.douyin.com/Next_1234/',
    'https://127.0.0.1/private',
    'https://[::1]/private',
    'http://169.254.169.254/latest/meta-data/',
    'https://10.0.0.1/private',
    'https://attacker.invalid/private',
    'https://v.douyin.com.attacker.invalid/Next_1234/',
    'https://live.douyin.com/123456',
    'https://www.douyin.com/user/example',
    'file:///etc/passwd',
    'https://www.iesdouyin.com/share/user/7512345678901234567',
    `https://www.douyin.com/video/${VIDEO_ID}?modal_id=7599999999999999999`,
  ];
  for (const location of unsafeLocations) {
    const fake = sequenceTransport([{ status: 302, location }]);
    await expectReason(
      resolveDouyinShortUrl('https://v.douyin.com/Safe_1234/', { transport: fake.transport }),
      'unsafe_redirect',
    );
    assert.equal(fake.calls.length, 1, location);
    assert.equal(fake.closeCount, 1, location);
  }
});

await check('无 Location、非跳转状态和畸形 Location 返回稳定错误', async () => {
  for (const response of [
    { status: 200, location: VIDEO_URL },
    { status: 204, location: null },
    { status: 302, location: null },
    { status: 304, location: VIDEO_URL },
  ]) {
    const fake = sequenceTransport([response]);
    await expectReason(
      resolveDouyinShortUrl('https://v.douyin.com/Status_1234/', { transport: fake.transport }),
      'unexpected_response',
    );
    assert.equal(fake.closeCount, 1);
  }
  for (const location of ['not a URL', `https://v.douyin.com/Next_1234/\nX-Test: yes`]) {
    const fake = sequenceTransport([{ status: 302, location }]);
    await expectReason(
      resolveDouyinShortUrl('https://v.douyin.com/Invalid_1234/', { transport: fake.transport }),
      'unsafe_redirect',
    );
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.closeCount, 1);
  }
});

await check('网络错误、取消与清理失败不泄露内部诊断', async () => {
  const sensitive = 'private-upstream-target.invalid';
  const network = sequenceTransport([new Error(sensitive)]);
  let networkError;
  try {
    await resolveDouyinShortUrl('https://v.douyin.com/Error_1234/', { transport: network.transport });
  } catch (error) {
    networkError = error;
  }
  assert.ok(networkError instanceof DouyinShortUrlError);
  assert.equal(networkError.reason, 'network_error');
  assert.equal(String(networkError).includes(sensitive), false);
  assert.equal(network.closeCount, 1);

  const controller = new AbortController();
  const cancelled = sequenceTransport([
    (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('cancelled detail')), { once: true });
      controller.abort();
    }),
  ]);
  await expectReason(
    resolveDouyinShortUrl('https://v.douyin.com/Abort_1234/', {
      transport: cancelled.transport,
      signal: controller.signal,
    }),
    'aborted',
  );
  assert.equal(cancelled.closeCount, 1);

  const cleanup = sequenceTransport([{ status: 302, location: VIDEO_URL }], {
    closeError: new Error('private cleanup detail'),
  });
  await expectReason(
    resolveDouyinShortUrl('https://v.douyin.com/Cleanup_1234/', { transport: cleanup.transport }),
    'cleanup_failed',
  );
  assert.equal(cleanup.closeCount, 1);

  const primary = sequenceTransport([{ status: 200, location: null }], {
    closeError: new Error('must not replace primary'),
  });
  await expectReason(
    resolveDouyinShortUrl('https://v.douyin.com/Primary_1234/', { transport: primary.transport }),
    'unexpected_response',
  );
});

await check('代理矩阵原样进入 Playwright context 和注入 factory', async () => {
  const proxies = [
    '',
    'http://127.0.0.1:7890',
    'https://proxy.example:8443',
    'socks4://127.0.0.1:1080',
    'socks4a://proxy.example:1080',
    'socks5://127.0.0.1:1080',
    'socks5h://proxy.example:1080',
  ];
  for (const proxy of proxies) {
    const contextOptions = buildDouyinShortUrlRequestContextOptions(proxy, 4321);
    assert.equal(contextOptions.maxRedirects, 0);
    assert.equal(contextOptions.timeout, 4321);
    assert.equal(contextOptions.ignoreHTTPSErrors, false);
    assert.equal(contextOptions.proxy?.server ?? '', proxy);

    let receivedSettings;
    const fake = sequenceTransport([{ status: 302, location: VIDEO_URL }]);
    const result = await resolveDouyinShortUrl('https://v.douyin.com/Proxy_1234/', {
      proxy,
      timeoutMs: 4321,
      transportFactory: async (settings) => {
        receivedSettings = settings;
        return fake.transport;
      },
    });
    assert.equal(result, VIDEO_URL);
    assert.equal(receivedSettings.proxy, proxy);
    assert.equal(receivedSettings.timeoutMs, 4321);
    assert.equal(fake.closeCount, 1);
  }
});

await check('非法初始 URL 与代理在发起请求前拒绝', async () => {
  let factoryCalls = 0;
  const factory = async () => {
    factoryCalls += 1;
    return sequenceTransport([]).transport;
  };
  for (const url of [
    'http://v.douyin.com/Code_1234/',
    'https://v.douyin.com/abc/',
    'https://v.douyin.com.evil.example/Code_1234/',
    `https://www.douyin.com/video/${VIDEO_ID}?modal_id=7599999999999999999`,
  ]) {
    await expectReason(resolveDouyinShortUrl(url, { transportFactory: factory }), 'invalid_url');
  }
  await expectReason(
    resolveDouyinShortUrl('https://v.douyin.com/ProxyBad_1234/', {
      proxy: 'http://user:secret@proxy.example:8080',
      transportFactory: factory,
    }),
    'invalid_proxy',
  );
  assert.equal(factoryCalls, 0);
});

await check('Playwright transport 强制 HEAD/maxRedirects=0 并释放 response/context', async () => {
  let headCall;
  let responseDisposals = 0;
  let contextDisposals = 0;
  const context = {
    async head(url, options) {
      headCall = { url, options };
      return {
        status: () => 302,
        headers: () => ({ location: VIDEO_URL }),
        async dispose() {
          responseDisposals += 1;
        },
      };
    },
    async dispose() {
      contextDisposals += 1;
    },
  };
  const transport = new PlaywrightDouyinShortUrlTransport(context);
  assert.deepEqual(
    await transport.head('https://v.douyin.com/Playwright_1234/', { timeoutMs: 1234 }),
    { status: 302, location: VIDEO_URL },
  );
  assert.equal(headCall.options.maxRedirects, 0);
  assert.equal(headCall.options.failOnStatusCode, false);
  assert.equal(headCall.options.timeout, 1234);
  assert.equal(responseDisposals, 1);
  await transport.close();
  await transport.close();
  assert.equal(contextDisposals, 1);
});

const failures = results.filter((result) => !result.pass);
console.log(`\n结果：${results.length - failures.length} 通过 / ${failures.length} 失败（共 ${results.length} 项）`);
if (failures.length > 0) {
  for (const failure of failures) console.error(`  - ${failure.name}:`, failure.error);
  process.exitCode = 1;
}
