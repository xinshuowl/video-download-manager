import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-doctor-test-'));
const missingBinary = path.join(testRoot, 'missing-binary');

function runDoctor(mode, { brokenYtdlp = false } = {}) {
  return spawnSync(process.execPath, ['scripts/doctor.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '4000',
      API_TOKEN: '',
      CORS_ORIGINS: '',
      DATABASE_PATH: path.join(testRoot, `${mode}.db`),
      DOWNLOAD_DIR: path.join(testRoot, `${mode}-downloads`),
      ALLOWED_DOWNLOAD_ROOTS: '',
      ENABLE_FILE_MANAGER: 'false',
      LOG_LEVEL: 'error',
      DOWNLOADER_MODE: mode,
      YTDLP_PATH: missingBinary,
      YTDLP_PYTHON: brokenYtdlp ? process.execPath : '',
      YTDLP_PYTHONPATH: '',
      YTDLP_COOKIES_FILE: '',
      YTDLP_COOKIES_FROM_BROWSER: '',
      YTDLP_PROXY: '',
      DOUYIN_COOKIES_FILE: '',
      DOUYIN_COOKIES_FROM_BROWSER: '',
      DOUYIN_PROXY: '',
      FFMPEG_PATH: missingBinary,
      MAX_CONCURRENT: '3',
      MAX_PARSE_CONCURRENT: '3',
      MAX_SPEED: '0',
      REQUEST_TIMEOUT: '30',
      AUTO_RETRY: '2',
      DEFAULT_QUALITY: 'best',
      DEFAULT_FORMAT: 'mp4',
      ALLOWED_PLATFORMS: 'youtube,bilibili,vimeo,x,tiktok,douyin,instagram',
      PATH: '',
    },
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
}

try {
  const autoFallback = runDoctor('auto');
  assert.equal(autoFallback.status, 0, autoFallback.stderr || autoFallback.stdout);

  const autoBroken = runDoctor('auto', { brokenYtdlp: true });
  assert.notEqual(autoBroken.status, 0, 'auto mode must reject a discovered but broken yt-dlp');

  const requiredMissing = runDoctor('ytdlp');
  assert.notEqual(requiredMissing.status, 0, 'ytdlp mode must reject a missing engine');

  const simulatorIgnoresBroken = runDoctor('simulator', { brokenYtdlp: true });
  assert.equal(simulatorIgnoresBroken.status, 0, simulatorIgnoresBroken.stderr || simulatorIgnoresBroken.stdout);

  console.log('PASS  Doctor mode and broken-engine diagnostics');
} finally {
  fs.rmSync(testRoot, { recursive: true, force: true });
}
