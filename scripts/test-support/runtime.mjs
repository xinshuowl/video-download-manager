import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

export const require = createRequire(import.meta.url);

export function createRuntime() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-unit-'));
  Object.assign(process.env, {
    VDM_ENV_FILE: path.join(root, 'isolated.env'),
    DATABASE_PATH: path.join(root, 'vdm.db'), DOWNLOAD_DIR: path.join(root, 'downloads'),
    ALLOWED_DOWNLOAD_ROOTS: '', DOWNLOADER_MODE: 'simulator', HOST: '127.0.0.1', API_TOKEN: '',
    ALLOWED_PLATFORMS: 'youtube,bilibili,vimeo,x,tiktok,douyin,instagram',
    DEFAULT_QUALITY: 'best', DEFAULT_FORMAT: 'mp4', MAX_CONCURRENT: '1', AUTO_RETRY: '0',
    YTDLP_COOKIES_FILE: '', YTDLP_COOKIES_FROM_BROWSER: '', YTDLP_PROXY: '',
    DOUYIN_COOKIES_FILE: '', DOUYIN_COOKIES_FROM_BROWSER: '', DOUYIN_PROXY: '',
    VDM_TEST_INSTANCE: '1', ENABLE_FILE_MANAGER: 'false',
  });
  const db = require('../../server/dist/lib/db.js');
  db.initDb();
  fs.mkdirSync(process.env.DOWNLOAD_DIR, { recursive: true });
  return {
    root, db, downloadDir: process.env.DOWNLOAD_DIR,
    cleanup() {
      db.closeDb();
      if (path.dirname(root) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('vdm-unit-')) throw new Error('Unsafe fixture path');
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

export async function waitFor(check, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error('Timed out waiting for regression condition');
}
