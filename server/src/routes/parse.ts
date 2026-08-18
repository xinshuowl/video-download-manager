import { Router } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { extractMeta } from '../downloader/extractor';
import { validateAndNormalize, detectPlatform } from '../platforms/platforms';
import { config } from '../config';
import { PLATFORM_NAMES, type Platform } from '../types';
import { assertKnownKeys, isPlainRecord } from '../lib/validation';
import { AppError } from '../lib/errors';
import { TaskController } from '../downloader/downloadEngine';
import { parseConcurrencyLimiter } from '../lib/parseConcurrency';
import { bindClientDisconnect } from '../lib/clientDisconnect';

const router = Router();

/** 支持平台列表。 */
router.get(
  '/platforms',
  asyncHandler(async (_req, res) => {
    const platforms = config.allowedPlatforms.map((p) => ({
      id: p as Platform,
      name: PLATFORM_NAMES[p as Platform] ?? p,
    }));
    res.json({ platforms, mode: config.downloaderMode });
  }),
);

/** 解析视频 URL，返回元数据。 */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    if (!isPlainRecord(req.body)) throw new AppError('BAD_REQUEST', 400);
    assertKnownKeys(req.body, ['url']);
    const raw = req.body.url;
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096) throw new AppError('INVALID_URL', 400);
    const url = validateAndNormalize(raw, config.allowedPlatforms);
    const platform = detectPlatform(url);
    const release = parseConcurrencyLimiter.tryAcquire();
    if (!release) {
      res.setHeader('Retry-After', '1');
      throw new AppError('PARSE_BUSY', 429);
    }

    const controller = new TaskController();
    const unbindDisconnect = bindClientDisconnect(req, res, () => controller.requestCancel());
    try {
      const meta = await extractMeta(url, { controller });
      if (!controller.interrupted && !res.headersSent) {
        res.json({ ...meta, platform, platformName: PLATFORM_NAMES[platform] });
      }
    } finally {
      unbindDisconnect();
      release();
    }
  }),
);

export default router;
