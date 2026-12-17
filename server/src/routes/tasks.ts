import { Router } from 'express';
import fs from 'node:fs';
import { asyncHandler } from '../middleware/errorHandler';
import { taskService } from '../services/taskService';
import { downloadQueue } from '../queue/queue';
import { AppError } from '../lib/errors';
import { requireSourceFormatId } from '../lib/formatLock';
import { config } from '../config';
import { positiveInteger } from '../lib/pagination';
import {
  assertKnownKeys,
  isPlainRecord,
  requireDownloadFormat,
  requireResolution,
  requireTaskFile,
  resolvePathWithinRoots,
} from '../lib/validation';

const router = Router();

/** 创建下载任务（可携带解析好的元数据）。 */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    if (!isPlainRecord(req.body)) throw new AppError('BAD_REQUEST', 400);
    assertKnownKeys(req.body, ['url', 'resolution', 'format', 'saveDir', 'sourceFormatId', 'wechatCompatible', 'meta']);
    const body = req.body;
    if (typeof body.url !== 'string') {
      throw new AppError('INVALID_URL', 400);
    }
    if (body.meta !== undefined && !isPlainRecord(body.meta)) throw new AppError('BAD_REQUEST', 400);
    if (body.wechatCompatible !== undefined && typeof body.wechatCompatible !== 'boolean') {
      throw new AppError('BAD_REQUEST', 400);
    }

    const resolution = body.resolution === undefined ? undefined : requireResolution(body.resolution);
    const format = body.format === undefined ? undefined : requireDownloadFormat(body.format);
    const sourceFormatId = body.sourceFormatId === undefined
      ? undefined
      : requireSourceFormatId(body.sourceFormatId);
    if (body.saveDir !== undefined && typeof body.saveDir !== 'string') throw new AppError('BAD_REQUEST', 400);
    const saveDir =
      body.saveDir === undefined
        ? undefined
        : resolvePathWithinRoots(body.saveDir, config.allowedDownloadRoots, config.downloadDir);

    // Preview metadata comes from the browser and is not authoritative. The worker reparses the URL server-side.
    const task = taskService.createTask(
      {
        url: body.url,
        wechatCompatible: body.wechatCompatible,
        resolution,
        format,
        saveDir,
        sourceFormatId,
      },
    );
    downloadQueue.scheduleTick();
    res.status(201).json(task);
  }),
);

/** 活动任务列表。 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(taskService.listActive({
      page: positiveInteger(req.query.page, 1, 1_000_000),
      pageSize: positiveInteger(req.query.pageSize, 50, 100),
    }));
  }),
);

/** 单个任务详情。 */
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const task = taskService.getTask(req.params.id);
    if (!task) throw new AppError('TASK_NOT_FOUND', 404);
    res.json(task);
  }),
);

router.post('/:id/pause', asyncHandler(async (req, res) => res.json(downloadQueue.pause(req.params.id))));
router.post('/:id/resume', asyncHandler(async (req, res) => res.json(downloadQueue.resume(req.params.id))));
router.post('/:id/cancel', asyncHandler(async (req, res) => res.json(downloadQueue.cancel(req.params.id))));
router.post('/:id/retry', asyncHandler(async (req, res) => res.json(downloadQueue.retry(req.params.id))));

/** 删除任务记录（不删除实际文件）。 */
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    downloadQueue.deleteTask(req.params.id);
    res.status(204).end();
  }),
);

/** 删除任务对应的实际文件（保留任务记录）。 */
router.delete(
  '/:id/file',
  asyncHandler(async (req, res) => {
    const task = taskService.getTask(req.params.id);
    if (!task) throw new AppError('TASK_NOT_FOUND', 404);
    if (!task.filePath) throw new AppError('BAD_REQUEST', 400, '任务没有关联文件');
    const safeFilePath = requireTaskFile(
      task.filePath,
      task.saveDir,
      config.allowedDownloadRoots,
      config.downloadDir,
    );
    try {
      fs.unlinkSync(safeFilePath);
    } catch {
      throw new AppError('WRITE_FAILED', 500);
    }
    taskService.clearFilePath(req.params.id);
    res.json(taskService.getTask(req.params.id));
  }),
);

export default router;
