import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPureTypeScript } from '../test-support/typescript.mjs';

const { startPolling } = loadPureTypeScript(new URL('../../web/src/lib/polling.ts', import.meta.url));
const flush = () => new Promise(resolve => setImmediate(resolve));

function environment() {
  let visible = true;
  let listener;
  const timers = new Map();
  return {
    timers,
    isVisible: () => visible,
    subscribe(callback) { listener = callback; return () => { listener = undefined; }; },
    schedule(callback, delay) { timers.set(callback, delay); return () => timers.delete(callback); },
    setVisible(value) { visible = value; listener?.(); },
    fire() { const callback = timers.keys().next().value; timers.delete(callback); callback(); },
  };
}

test('hidden tabs stop polling and visibility resumes immediately', async () => {
  const env = environment();
  let calls = 0;
  const stop = startPolling(() => { calls++; }, () => 1500, env);
  await flush();
  assert.equal(calls, 1);
  env.setVisible(false);
  assert.equal(env.timers.size, 0);
  env.setVisible(true);
  await flush();
  assert.equal(calls, 2);
  stop();
  env.setVisible(false);
  env.setVisible(true);
  assert.equal(calls, 2);
  assert.equal(env.timers.size, 0);
});

test('polling never overlaps and uses the latest idle interval', async () => {
  const env = environment();
  let resolveRequest;
  let calls = 0;
  let interval = 1500;
  const stop = startPolling(() => { calls++; return new Promise(resolve => { resolveRequest = resolve; }); }, () => interval, env);
  env.setVisible(false);
  env.setVisible(true);
  assert.equal(calls, 1);
  resolveRequest();
  await flush();
  assert.deepEqual([...env.timers.values()], [0]);
  env.fire();
  interval = 10000;
  resolveRequest();
  await flush();
  assert.deepEqual([...env.timers.values()], [10000]);
  stop();
});

test('callback failures keep polling but unmount prevents future timers', async () => {
  const env = environment();
  const stop = startPolling(() => Promise.reject(new Error('offline')), () => 5000, env);
  await flush();
  assert.equal(env.timers.size, 1);
  env.fire();
  stop();
  await flush();
  assert.equal(env.timers.size, 0);
});
