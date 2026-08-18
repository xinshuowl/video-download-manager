import assert from 'node:assert/strict';

const {
  DouyinQrLoginManager,
  douyinBrowserCookiesToNetscape,
} = await import('../server/dist/services/douyinQrLoginService.js');
const { AppError } = await import('../server/dist/lib/errors.js');

const cookie = (name, value, domain = '.douyin.com') => ({
  name,
  value,
  domain,
  path: '/',
  expires: -1,
  httpOnly: true,
  secure: true,
});

class FakeBrowser {
  constructor() {
    this.cookiesValue = [];
    this.ready = true;
    this.closed = false;
    this.closeCount = 0;
    this.closeCallbacks = [];
  }

  async cookies() {
    return this.cookiesValue;
  }

  authenticationReady() {
    return this.ready;
  }

  async close() {
    this.closeCount += 1;
    this.closed = true;
    for (const callback of this.closeCallbacks) callback();
  }

  onClose(callback) {
    this.closeCallbacks.push(callback);
  }
}

function createFixture(options = {}) {
  let now = 1000;
  let revision = 7;
  const browsers = [];
  const removedProfiles = [];
  const saves = [];
  const dependencies = {
    assertWebManaged() {},
    getAuthRevision: () => revision,
    saveCookies(value, expectedRevision) {
      saves.push({ value, expectedRevision });
      if (options.saveError) throw options.saveError;
      return { mode: 'login', configured: true, managedBy: 'web', browser: null };
    },
    findBrowserExecutable: () => 'fake-chromium',
    createProfileDirectory: () => 'C:\\Temp\\vdm-douyin-qr-test',
    removeProfileDirectory: async (value) => removedProfiles.push(value),
    launchBrowser: async () => {
      const browser = new FakeBrowser();
      browsers.push(browser);
      return browser;
    },
    now: () => now,
  };
  const manager = new DouyinQrLoginManager(dependencies, {
    sessionTtlMs: options.sessionTtlMs ?? 100,
    terminalTtlMs: 100,
    monitorIntervalMs: 1000,
  });
  return {
    manager,
    browsers,
    removedProfiles,
    saves,
    advance: (amount) => { now += amount; },
    changeRevision: () => { revision += 1; },
  };
}

function main() {
  const converted = douyinBrowserCookiesToNetscape([
    cookie('sessionid', 'douyin-secret'),
    cookie('sessionid_ss', 'login-subdomain-secret', 'login.douyin.com'),
    cookie('sid_tt', 'sid-tt-secret'),
    cookie('device-cookie', 'cannot\nbe-stored'),
    { ...cookie('experiment-cookie', 'invalid-path'), path: 'relative' },
    { ...cookie('expiry-cookie', 'invalid-expiry'), expires: Number.POSITIVE_INFINITY },
    cookie('bad name', 'invalid-name'),
    cookie('foreign', 'must-not-copy', '.attacker.invalid'),
  ]).toString('utf8');
  assert.match(converted, /sessionid\tdouyin-secret/u);
  assert.match(converted, /sessionid_ss\tlogin-subdomain-secret/u);
  assert.match(converted, /sid_tt\tsid-tt-secret/u);
  assert.doesNotMatch(converted, /must-not-copy/u);
  assert.doesNotMatch(converted, /cannot|invalid-path|invalid-expiry|invalid-name/u);
  const manyForeignCookies = Array.from(
    { length: 600 },
    (_, index) => cookie(`foreign-${index}`, `foreign-value-${index}`, `.tracker-${index}.invalid`),
  );
  const convertedAfterForeignCookies = douyinBrowserCookiesToNetscape([
    ...manyForeignCookies,
    cookie('sid_tt', 'account-cookie-after-foreign-state'),
  ]).toString('utf8');
  assert.match(convertedAfterForeignCookies, /sid_tt\taccount-cookie-after-foreign-state/u);
  assert.doesNotMatch(convertedAfterForeignCookies, /foreign-value/u);
  assert.throws(
    () => douyinBrowserCookiesToNetscape([
      cookie('sessionid', 'invalid\naccount-cookie'),
      cookie('ttwid', 'valid-device-cookie'),
    ]),
    (error) => error?.code === 'DOUYIN_LOGIN_FAILED',
  );
  assert.throws(
    () => douyinBrowserCookiesToNetscape([cookie('ttwid', 'guest-only')]),
    (error) => error?.code === 'DOUYIN_LOGIN_FAILED',
  );
  assert.throws(
    () => douyinBrowserCookiesToNetscape([cookie('s_v_web_id', 'guest-device-id')]),
    (error) => error?.code === 'DOUYIN_LOGIN_FAILED',
  );

  const fixture = createFixture();
  return fixture.manager.start().then(async (started) => {
    assert.equal(started.status, 'waiting');
    assert.match(started.sessionId, /^[A-Za-z0-9_-]{43}$/u);
    assert.deepEqual(await fixture.manager.status({ sessionId: started.sessionId }), { status: 'waiting' });

    fixture.browsers[0].cookiesValue = [
      cookie('sid_tt', 'logged-in-sid-tt-secret'),
      cookie('evil', 'not-copied', '.attacker.invalid'),
    ];
    const authenticated = await fixture.manager.status({ sessionId: started.sessionId });
    assert.equal(authenticated.status, 'authenticated');
    assert.equal(fixture.saves.length, 1);
    assert.match(fixture.saves[0].value.toString('utf8'), /logged-in-sid-tt-secret/u);
    assert.doesNotMatch(fixture.saves[0].value.toString('utf8'), /not-copied/u);
    assert.equal(fixture.browsers[0].closeCount, 1);
    assert.equal(fixture.removedProfiles.length, 1);

    return fixture.manager.status({ sessionId: started.sessionId });
  }).then((terminal) => {
    assert.equal(terminal.status, 'authenticated');
    return fixture.manager.status({ sessionId: 'short' }).then(
      () => { throw new Error('short session id was accepted'); },
      (error) => assert.equal(error.code, 'BAD_REQUEST'),
    );
  }).then(() => {
    const xhrCompletion = createFixture();
    return xhrCompletion.manager.start().then(async (started) => {
      // A QR callback can set the session cookie through XHR without a final
      // document navigation. Cookie state alone must be enough to authenticate.
      xhrCompletion.browsers[0].ready = false;
      xhrCompletion.browsers[0].cookiesValue = [cookie('sid_tt', 'xhr-login')];
      const result = await xhrCompletion.manager.status({ sessionId: started.sessionId });
      assert.equal(result.status, 'authenticated');
      await xhrCompletion.manager.shutdown();
    });
  }).then(() => {
    const race = createFixture();
    return race.manager.start().then(async (started) => {
      race.changeRevision();
      assert.deepEqual(await race.manager.status({ sessionId: started.sessionId }), { status: 'cancelled' });
      assert.equal(race.saves.length, 0);
      await race.manager.shutdown();
    });
  }).then(async () => {
    const cases = [
      [new AppError('DOUYIN_LOGIN_FAILED', 502), 'cookie_invalid'],
      [new AppError('INVALID_DOUYIN_COOKIE_FILE', 400), 'cookie_invalid'],
      [new AppError('WRITE_FAILED', 500), 'cookie_save_failed'],
      [new Error('unexpected save failure'), 'cookie_capture_failed'],
      [new AppError('INVALID_STATE', 409), undefined],
    ];
    for (const [saveError, expectedReason] of cases) {
      const failure = createFixture({ saveError });
      const started = await failure.manager.start();
      failure.browsers[0].cookiesValue = [cookie('sid_tt', 'classification-secret')];
      const result = await failure.manager.status({ sessionId: started.sessionId });
      if (saveError.code === 'INVALID_STATE') {
        assert.deepEqual(result, { status: 'cancelled' });
      } else {
        assert.deepEqual(result, { status: 'failed', reason: expectedReason });
      }
      assert.equal(failure.saves.length, 1);
      await failure.manager.shutdown();
    }
  });
}

main().then(() => {
  console.log('Douyin QR login tests passed');
}).catch((error) => {
  console.error('Douyin QR login tests failed:', error);
  process.exitCode = 1;
});
