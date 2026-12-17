import express, { Router } from 'express';
import fs from 'node:fs';
import { asyncHandler } from '../middleware/errorHandler';
import { getSettings, updateSettings } from '../services/settingsService';
import { downloadQueue } from '../queue/queue';
import { config } from '../config';
import { diskUsage, checkDirWritable, ensureDir } from '../lib/disk';
import { all } from '../lib/db';
import type { SystemStatus } from '../types';
import { ffmpegAvailable, resolveFfprobe, ytdlpAvailable } from '../downloader/ytdlp';
import {
  clearBilibiliAuth,
  getBilibiliAuthStatus,
  setBilibiliBrowserAuth,
  setBilibiliCookieFile,
  setBilibiliCookieText,
} from '../services/bilibiliAuthService';
import {
  cancelBilibiliQrLogin,
  pollBilibiliQrLogin,
  startBilibiliQrLogin,
} from '../services/bilibiliQrLoginService';
import {
  clearInstagramAuth,
  getInstagramAuthStatus,
  setInstagramBrowserAuth,
  setInstagramCookieFile,
  setInstagramCookieText,
} from '../services/instagramAuthService';
import {
  cancelInstagramBrowserLogin,
  getInstagramBrowserLoginStatus,
  startInstagramBrowserLogin,
} from '../services/instagramBrowserLoginService';
import {
  cancelDouyinQrLogin,
  getDouyinQrLoginStatus,
  startDouyinQrLogin,
} from '../services/douyinQrLoginService';
import { clearDouyinAuth, getDouyinAuthStatus, setDouyinCookieFile } from '../services/douyinAuthService';
import { AppError } from '../lib/errors';
import { isPlainRecord } from '../lib/validation';

const router = Router();

function assertEmptyQrStartBody(value: unknown): void {
  if (value === undefined) return;
  if (!isPlainRecord(value) || Object.keys(value).length !== 0) {
    throw new AppError('BAD_REQUEST', 400);
  }
}

/** 获取设置。 */
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(getSettings());
  }),
);

/** 更新设置。 */
router.put(
  '/',
  asyncHandler(async (req, res) => {
    const next = updateSettings(req.body);
    downloadQueue.refresh();
    res.json(next);
  }),
);

router.get(
  '/bilibili-auth',
  asyncHandler(async (_req, res) => {
    res.json(getBilibiliAuthStatus());
  }),
);

router.get(
  '/instagram-auth',
  asyncHandler(async (_req, res) => {
    res.json(getInstagramAuthStatus());
  }),
);

router.get(
  '/douyin-auth',
  asyncHandler(async (_req, res) => {
    res.json(getDouyinAuthStatus());
  }),
);

router.post(
  '/instagram-auth/login/start',
  asyncHandler(async (req, res) => {
    assertEmptyQrStartBody(req.body);
    let requestClosed = false;
    let sessionId: string | null = null;
    const handleClose = (): void => {
      if (!res.writableEnded) requestClosed = true;
      if (requestClosed && sessionId) {
        void cancelInstagramBrowserLogin({ sessionId });
      }
    };
    res.once('close', handleClose);
    const result = await startInstagramBrowserLogin();
    sessionId = result.sessionId;
    if (requestClosed) {
      await cancelInstagramBrowserLogin({ sessionId });
      return;
    }
    res.json(result);
  }),
);

router.post(
  '/instagram-auth/login/status',
  asyncHandler(async (req, res) => {
    res.json(await getInstagramBrowserLoginStatus(req.body));
  }),
);

router.post(
  '/instagram-auth/login/cancel',
  asyncHandler(async (req, res) => {
    await cancelInstagramBrowserLogin(req.body);
    res.status(204).end();
  }),
);

router.post(
  ['/douyin-auth/qr/start', '/douyin-auth/login/start'],
  asyncHandler(async (req, res) => {
    assertEmptyQrStartBody(req.body);
    let requestClosed = false;
    let sessionId: string | null = null;
    const handleClose = (): void => {
      if (!res.writableEnded) requestClosed = true;
      if (requestClosed && sessionId) void cancelDouyinQrLogin({ sessionId });
    };
    res.once('close', handleClose);
    const result = await startDouyinQrLogin();
    sessionId = result.sessionId;
    if (requestClosed) {
      await cancelDouyinQrLogin({ sessionId });
      return;
    }
    res.json(result);
  }),
);

router.post(
  ['/douyin-auth/qr/status', '/douyin-auth/login/status'],
  asyncHandler(async (req, res) => {
    res.json(await getDouyinQrLoginStatus(req.body));
  }),
);

router.post(
  ['/douyin-auth/qr/poll', '/douyin-auth/login/poll'],
  asyncHandler(async (req, res) => {
    res.json(await getDouyinQrLoginStatus(req.body));
  }),
);

router.post(
  ['/douyin-auth/qr/cancel', '/douyin-auth/login/cancel'],
  asyncHandler(async (req, res) => {
    await cancelDouyinQrLogin(req.body);
    res.status(204).end();
  }),
);

router.post(
  '/bilibili-auth/qr/start',
  asyncHandler(async (req, res) => {
    assertEmptyQrStartBody(req.body);
    res.json(await startBilibiliQrLogin());
  }),
);

router.post(
  '/bilibili-auth/qr/poll',
  asyncHandler(async (req, res) => {
    res.json(await pollBilibiliQrLogin(req.body));
  }),
);

router.post(
  '/bilibili-auth/qr/cancel',
  asyncHandler(async (req, res) => {
    cancelBilibiliQrLogin(req.body);
    res.status(204).end();
  }),
);

router.put(
  '/bilibili-auth/browser',
  asyncHandler(async (req, res) => {
    res.json(setBilibiliBrowserAuth(req.body));
  }),
);

router.put(
  '/instagram-auth/browser',
  asyncHandler(async (req, res) => {
    res.json(setInstagramBrowserAuth(req.body));
  }),
);

router.put(
  '/bilibili-auth/text',
  asyncHandler(async (req, res) => {
    res.json(setBilibiliCookieText(req.body));
  }),
);

router.put(
  '/instagram-auth/text',
  asyncHandler(async (req, res) => {
    res.json(setInstagramCookieText(req.body));
  }),
);

const cookieFileBody = express.raw({ type: 'application/octet-stream', limit: '5mb' });

router.put(
  ['/douyin-auth/file', '/douyin-auth/cookies'],
  cookieFileBody,
  asyncHandler(async (req, res) => {
    res.json(setDouyinCookieFile(req.body));
  }),
);

router.put(
  ['/bilibili-auth/file', '/bilibili-auth/cookies'],
  cookieFileBody,
  asyncHandler(async (req, res) => {
    res.json(setBilibiliCookieFile(req.body));
  }),
);

router.put(
  ['/instagram-auth/file', '/instagram-auth/cookies'],
  cookieFileBody,
  asyncHandler(async (req, res) => {
    res.json(setInstagramCookieFile(req.body));
  }),
);

router.delete(
  '/bilibili-auth',
  asyncHandler(async (_req, res) => {
    res.json(clearBilibiliAuth());
  }),
);

router.delete(
  '/instagram-auth',
  asyncHandler(async (_req, res) => {
    res.json(clearInstagramAuth());
  }),
);

router.delete(
  '/douyin-auth',
  asyncHandler(async (_req, res) => {
    res.json(clearDouyinAuth());
  }),
);

/** 系统状态。 */
router.get(
  '/system',
  asyncHandler(async (_req, res) => {
    const downloadDir = getSettings().saveDir;
    ensureDir(downloadDir);
    const writable = checkDirWritable(downloadDir);
    const disk = diskUsage(downloadDir);
    let dbSizeBytes = 0;
    let dbStatus: SystemStatus['dbStatus'] = 'ok';
    try {
      dbSizeBytes = fs.statSync(config.databasePath).size;
    } catch {
      dbStatus = 'error';
    }
    const tasksCount = all<{ c: number }>('SELECT COUNT(*) AS c FROM tasks')[0]?.c ?? 0;

    const status: SystemStatus = {
      version: config.version,
      dbStatus,
      dbPath: config.databasePath,
      dbSizeBytes,
      downloadDir,
      downloadDirStatus: writable.ok ? 'ok' : 'error',
      diskFreeBytes: disk.freeBytes,
      diskTotalBytes: disk.totalBytes,
      taskCount: tasksCount,
      canOpenFileManager: config.fileManagerEnabled,
      ytdlpAvailable: ytdlpAvailable(),
      ffmpegAvailable: ffmpegAvailable(),
      ffprobeAvailable: resolveFfprobe() !== null,
      bilibiliAuthConfigured: getBilibiliAuthStatus().configured,
      instagramAuthConfigured: getInstagramAuthStatus().configured,
      douyinAuthConfigured: getDouyinAuthStatus().configured,
      proxyConfigured: Boolean(config.ytdlpProxy),
    };
    res.json(status);
  }),
);

export default router;
