import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-db-migration-'));
const databasePath = path.join(testRoot, 'legacy.db');
const legacyDb = new DatabaseSync(databasePath);

try {
  legacyDb.exec(`
    CREATE TABLE settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE tasks (
      id                  TEXT PRIMARY KEY,
      url                 TEXT NOT NULL,
      platform            TEXT NOT NULL DEFAULT 'unknown',
      platform_name       TEXT NOT NULL DEFAULT '未知平台',
      title               TEXT NOT NULL DEFAULT '',
      thumbnail           TEXT,
      author              TEXT,
      duration_seconds    REAL,
      duration_text       TEXT,
      resolution          TEXT,
      format              TEXT,
      quality_label       TEXT,
      file_size_bytes     INTEGER,
      file_size_text      TEXT,
      save_dir            TEXT,
      file_path           TEXT,
      status              TEXT NOT NULL DEFAULT 'waiting',
      error               TEXT,
      progress            REAL NOT NULL DEFAULT 0,
      downloaded_bytes    INTEGER NOT NULL DEFAULT 0,
      total_bytes         INTEGER,
      speed_bytes_per_sec REAL NOT NULL DEFAULT 0,
      eta_seconds         INTEGER,
      retry_count         INTEGER NOT NULL DEFAULT 0,
      simulated           INTEGER NOT NULL DEFAULT 0,
      meta_json           TEXT,
      created_at          TEXT NOT NULL,
      updated_at          TEXT NOT NULL,
      started_at          TEXT,
      completed_at        TEXT
    );
  `);
  legacyDb.prepare(
    'INSERT INTO tasks (id, url, created_at, updated_at) VALUES (?, ?, ?, ?)',
  ).run('legacy-task', 'https://www.douyin.com/video/7655693510775720923', '2026-01-01', '2026-01-01');
} finally {
  legacyDb.close();
}

process.env.DATABASE_PATH = databasePath;
process.env.DOWNLOAD_DIR = path.join(testRoot, 'downloads');
process.env.ALLOWED_DOWNLOAD_ROOTS = path.join(testRoot, 'downloads');
process.env.DOUYIN_COOKIES_FILE = '';
process.env.DOUYIN_COOKIES_FROM_BROWSER = '';
process.env.YTDLP_COOKIES_FILE = '';
process.env.YTDLP_COOKIES_FROM_BROWSER = '';

const require = createRequire(import.meta.url);
const dbModule = require('../server/dist/lib/db.js');

try {
  dbModule.initDb();
  const migratedDb = dbModule.getDb();
  dbModule.initDb();
  assert.equal(dbModule.getDb(), migratedDb);
  const columns = migratedDb.prepare('PRAGMA table_info(tasks)').all();
  assert.ok(columns.some((column) => column.name === 'selected_format_id'));
  assert.ok(columns.some((column) => column.name === 'phase'));
  assert.ok(columns.some((column) => column.name === 'wechat_compatible'));
  assert.ok(migratedDb.prepare('PRAGMA index_list(tasks)').all().some(index => index.name === 'idx_tasks_updated_at'));
  const row = migratedDb.prepare(
    'SELECT id, url, selected_format_id, wechat_compatible FROM tasks WHERE id = ?',
  ).get('legacy-task');
  assert.equal(row?.id, 'legacy-task');
  assert.equal(row?.url, 'https://www.douyin.com/video/7655693510775720923');
  assert.equal(row?.selected_format_id, null);
  assert.equal(row?.wechat_compatible, 0);
  dbModule.closeDb();
  dbModule.closeDb();
  assert.throws(() => migratedDb.exec('SELECT 1'));
  console.log('PASS  Legacy task database gains selected_format_id without losing existing rows');
} finally {
  dbModule.closeDb();
  const dir = fs.realpathSync.native(testRoot);
  assert.equal(path.dirname(dir), fs.realpathSync.native(os.tmpdir()));
  assert.ok(path.basename(dir).startsWith('vdm-db-migration-'));
  fs.rmSync(dir, { recursive: true, force: true });
}
