import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, after } from 'node:test';
import { createRuntime, require } from '../test-support/runtime.mjs';

const runtime = createRuntime();
const { DownloadProgressTracker, ProgressFileReader } = require('../../server/dist/downloader/progress.js');
after(() => runtime.cleanup());
const line = (formatId, downloaded, total, speed = 10) => 'VDM_PROGRESS:' + JSON.stringify({ formatId, progress: { status: 'downloading', downloaded_bytes: downloaded, total_bytes: total, speed } });

test('structured progress combines audio/video without counting duplicate records twice', () => {
  const tracker = new DownloadProgressTracker(120);
  tracker.accept(line('video', 80, 100));
  tracker.accept(line('video', 100, 100));
  tracker.accept(line('audio', 10, 20));
  assert.equal(tracker.snapshot().downloadedBytes, 110);
  assert.equal(tracker.snapshot().totalBytes, 120);
  assert.equal(tracker.snapshot().etaSeconds, 1);
  tracker.accept(line('audio', 20, 20));
  assert.equal(tracker.snapshot().progressPercent, 99.9);
  tracker.accept('VDM_PROCESSING:"started"');
  assert.equal(tracker.snapshot().phase, 'processing');
  assert.equal(tracker.snapshot().downloadedBytes, 120);
  assert.equal(tracker.snapshot().speedBytesPerSec, 0);
});

test('progress accepts unknown totals and rejects malformed/oversized records', () => {
  const tracker = new DownloadProgressTracker(null, 30);
  assert.equal(tracker.accept(line('video', 20, null)), true);
  assert.equal(tracker.snapshot().downloadedBytes, 30);
  assert.equal(tracker.snapshot().totalBytes, null);
  for (const input of ['ordinary log', 'VDM_PROGRESS:null', 'VDM_PROGRESS:{', line('video', -1, 50), line('video', 1e300, 1e300), 'VDM_PROGRESS:' + 'x'.repeat(20000)]) {
    assert.equal(tracker.accept(input), false);
  }
});

test('file reader handles incremental lines, bounded logs and truncation', async () => {
  const file = path.join(runtime.root, 'progress.log');
  fs.writeFileSync(file, line('video', 10, 100).slice(0, 20));
  const reader = new ProgressFileReader(file);
  assert.deepEqual((await reader.read()).lines, []);
  fs.appendFileSync(file, line('video', 10, 100).slice(20) + '\n');
  assert.deepEqual((await reader.read()).lines, [line('video', 10, 100)]);
  assert.deepEqual((await reader.read()).lines, []);
  fs.appendFileSync(file, 'x'.repeat(256 * 1024) + '\n' + line('video', 20, 100) + '\n');
  assert.deepEqual((await reader.read()).lines, [line('video', 20, 100)]);
  fs.writeFileSync(file, 'reset\n');
  assert.deepEqual((await reader.read()).lines, ['reset']);
});

test('download engine reports structured and processing phases from an isolated child', async () => {
  const ytdlp = require('../../server/dist/downloader/ytdlp.js');
  const { YtdlpEngine } = require('../../server/dist/downloader/ytdlpEngine.js');
  const { TaskController } = require('../../server/dist/downloader/downloadEngine.js');
  const original = ytdlp.resolveYtdlp;
  ytdlp.resolveYtdlp = () => ({ command: process.execPath, argsPrefix: [fileURLToPath(new URL('../test-support/fake-downloader.cjs', import.meta.url))] });
  const updates = [];
  try {
    const result = await new YtdlpEngine().download({
      taskId: 'progress-fixture', url: 'https://www.youtube.com/watch?v=fixture', platform: 'youtube',
      resolution: 'best', format: 'mp4', qualityLabel: 'best', saveDir: runtime.downloadDir,
      baseName: 'progress-fixture', resume: false, selector: 'best', sourceFormatId: null,
      totalBytes: 256, maxSpeedBytesPerSec: 0, requestTimeoutSec: 5, autoRetry: 0,
      onProgress: update => updates.push(update), onLog() {}, onSourceFormatSelected() {},
    }, new TaskController());
    assert.equal(result.status, 'completed');
    assert.equal(result.fileSizeBytes, 256);
    assert.ok(updates.some(update => update.phase === 'downloading' && update.downloadedBytes === 128));
    assert.ok(updates.some(update => update.phase === 'processing'));
  } finally {
    ytdlp.resolveYtdlp = original;
  }
});
