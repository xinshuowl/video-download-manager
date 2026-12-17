import assert from 'node:assert/strict';
import { test, after, beforeEach } from 'node:test';
import { createRuntime, require } from '../test-support/runtime.mjs';

const runtime = createRuntime();
const { taskService } = require('../../server/dist/services/taskService.js');
const { historyService } = require('../../server/dist/services/historyService.js');
const { statsService } = require('../../server/dist/services/statsService.js');
const { positiveInteger } = require('../../server/dist/lib/pagination.js');
after(() => runtime.cleanup());
beforeEach(() => runtime.db.run('DELETE FROM tasks'));

function insert(id, status, createdAt, completedAt = null) {
  runtime.db.run('INSERT INTO tasks(id,url,title,status,created_at,updated_at,completed_at,file_size_bytes) VALUES (?,?,?,?,?,?,?,?)', id, 'https://www.youtube.com/watch?v=' + id, id, status, createdAt, createdAt, completedAt, 10);
}

test('pagination stays bounded, deterministic and includes global counts', () => {
  const createdAt = new Date().toISOString();
  for (let index = 0; index < 121; index++) insert('task-' + String(index).padStart(3, '0'), index === 0 ? 'downloading' : index === 1 ? 'waiting' : 'failed', createdAt);
  insert('hidden-completed', 'completed', createdAt, createdAt);
  const first = taskService.listActive();
  const second = taskService.listActive({ page: 2 });
  const last = taskService.listActive({ page: 999 });
  assert.equal(first.items.length, 50);
  assert.equal(first.total, 121);
  assert.deepEqual(first.counts, { downloading: 1, queued: 1 });
  assert.equal(new Set([...first.items, ...second.items].map(task => task.id)).size, 100);
  assert.equal(last.page, 3);
  assert.equal(last.items.length, 21);
  assert.equal(taskService.listActive({ pageSize: 1000 }).items.length, 100);
});

test('pagination rejects malformed, unsafe and oversized HTTP parameters', () => {
  assert.equal(positiveInteger(undefined, 50, 100), 50);
  for (const value of ['0', '-1', '1.5', '101', 'Infinity', '9007199254740993', ['1']]) {
    assert.throws(() => positiveInteger(value, 50, 100));
  }
});

test('statistics use local day boundaries and share normalized task mapping', () => {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const today = new Date(midnight.getTime() + 1000).toISOString();
  const yesterday = new Date(midnight.getTime() - 1).toISOString();
  insert('today', 'completed', today, today);
  insert('yesterday', 'completed', yesterday, yesterday);
  runtime.db.run("UPDATE tasks SET resolution = '1080P', format = 'MP4', quality_label = 'legacy' WHERE id = ?", 'today');
  const dashboard = statsService.dashboard();
  assert.equal(dashboard.todayTasks, 1);
  assert.equal(dashboard.completed, 2);
  assert.equal(dashboard.totalBytes, 20);
  assert.equal(dashboard.dailyDownloads.at(-1).count, 1);
  const task = taskService.getTask('today');
  assert.deepEqual(dashboard.recentTasks.find(item => item.id === 'today'), task);
  assert.deepEqual(historyService.query({}).items.find(item => item.id === 'today'), task);
});

test('recent and range queries use their intended indexes', () => {
  const recent = runtime.db.all('EXPLAIN QUERY PLAN SELECT id FROM tasks ORDER BY updated_at DESC LIMIT 8');
  assert.ok(recent.some(row => row.detail.includes('idx_tasks_updated_at')));
  assert.ok(recent.every(row => !row.detail.includes('TEMP B-TREE')));
  const range = runtime.db.all('EXPLAIN QUERY PLAN SELECT COUNT(*) FROM tasks WHERE created_at >= ? AND created_at < ?', '2026-01-01', '2026-01-02');
  assert.ok(range.some(row => row.detail.includes('SEARCH') && row.detail.includes('idx_tasks_created_at')));
});
