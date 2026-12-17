import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createRuntime, require } from '../test-support/runtime.mjs';

const runtime = createRuntime();
const settings = require('../../server/dist/services/settingsService.js');
after(() => runtime.cleanup());

test('failed settings save preserves both the cache and persisted settings', () => {
  settings.updateSettings({ theme: 'light' });
  const before = settings.getSettings();
  runtime.db.getDb().exec('PRAGMA query_only = ON');
  try {
    assert.throws(() => settings.updateSettings({ theme: 'dark' }));
    assert.deepEqual(settings.getSettings(), before);
    assert.equal(JSON.parse(runtime.db.getSetting('app.settings')).theme, 'light');
  } finally {
    runtime.db.getDb().exec('PRAGMA query_only = OFF');
  }
});

test('failed reset preserves settings and a later successful save still works', () => {
  settings.updateSettings({ theme: 'dark' });
  const before = settings.getSettings();
  runtime.db.getDb().exec('PRAGMA query_only = ON');
  try {
    assert.throws(() => settings.resetSettings());
    assert.deepEqual(settings.getSettings(), before);
  } finally {
    runtime.db.getDb().exec('PRAGMA query_only = OFF');
  }
  settings.updateSettings({ theme: 'light' });
  assert.equal(JSON.parse(runtime.db.getSetting('app.settings')).theme, 'light');
});
