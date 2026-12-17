import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, after } from 'node:test';
import { createRuntime, require, waitFor } from '../test-support/runtime.mjs';

const runtime = createRuntime();
const { taskService } = require('../../server/dist/services/taskService.js');
const { DownloadQueue } = require('../../server/dist/queue/queue.js');
const { updateSettings } = require('../../server/dist/services/settingsService.js');
const queue = new DownloadQueue();
after(async () => { await queue.shutdown(); runtime.cleanup(); });

test('pause then cancel removes partial files without touching unrelated files', async () => {
  updateSettings({ maxSpeedBytesPerSec: 1024 * 1024 });
  const task = taskService.createTask({ url: 'https://www.youtube.com/watch?v=unitcancel1', resolution: '2160p' });
  queue.scheduleTick();
  await waitFor(() => taskService.getTask(task.id)?.downloadedBytes > 0);
  queue.pause(task.id);
  await waitFor(() => taskService.getTask(task.id)?.status === 'paused' && !queue.isRunning(task.id));
  const files = () => fs.readdirSync(runtime.downloadDir).filter(file => file.includes(task.id));
  assert.ok(files().length > 0);
  const unrelated = path.join(runtime.downloadDir, 'unrelated.part');
  fs.writeFileSync(unrelated, 'preserve');
  assert.equal(queue.cancel(task.id).status, 'cancelled');
  assert.deepEqual(files(), []);
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'preserve');
});

test('deleting a completed task only deletes its record', () => {
  const task = taskService.createTask({ url: 'https://www.youtube.com/watch?v=unitretain1' });
  const file = path.join(runtime.downloadDir, task.id + '.mp4');
  fs.writeFileSync(file, 'complete');
  taskService.markCompleted(task.id, file, 8);
  queue.deleteTask(task.id);
  assert.equal(taskService.getTask(task.id), undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), 'complete');
});
