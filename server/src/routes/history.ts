import { Router } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { historyService } from '../services/historyService';
import { taskService } from '../services/taskService';
import { AppError } from '../lib/errors';

const router = Router();

function positiveInteger(value: unknown, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new AppError('BAD_REQUEST', 400);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) throw new AppError('BAD_REQUEST', 400);
  return parsed;
}

/** 历史记录查询（支持搜索/平台/状态筛选/排序/分页）。 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = req.query;
    if (q.search !== undefined && (typeof q.search !== 'string' || q.search.length > 500)) {
      throw new AppError('BAD_REQUEST', 400);
    }
    if (q.sort !== undefined && q.sort !== 'createdAt' && q.sort !== 'fileSize' && q.sort !== 'completedAt') {
      throw new AppError('BAD_REQUEST', 400);
    }
    if (q.order !== undefined && q.order !== 'asc' && q.order !== 'desc') {
      throw new AppError('BAD_REQUEST', 400);
    }
    const result = historyService.query({
      search: typeof q.search === 'string' ? q.search : undefined,
      platform: typeof q.platform === 'string' ? q.platform : undefined,
      status: typeof q.status === 'string' ? q.status : undefined,
      sort: (q.sort as 'createdAt' | 'fileSize' | 'completedAt') || 'createdAt',
      order: (q.order as 'asc' | 'desc') || 'desc',
      page: positiveInteger(q.page, 1, 1_000_000),
      pageSize: positiveInteger(q.pageSize, 20, 100),
    });
    res.json(result);
  }),
);

/** 删除单条历史记录（仅记录，不删除文件）。 */
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = req.params.id;
    const task = taskService.getTask(id);
    if (!task || (task.status !== 'completed' && task.status !== 'failed' && task.status !== 'cancelled')) {
      throw new AppError('TASK_NOT_FOUND', 404);
    }
    historyService.deleteRecord(id);
    res.status(204).end();
  }),
);

/** 清空历史记录（仅记录，不删除文件）。 */
router.delete(
  '/',
  asyncHandler(async (_req, res) => {
    historyService.clear();
    res.status(204).end();
  }),
);

export default router;
