import { Router } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { statsService } from '../services/statsService';

const router = Router();

/** Dashboard 统计数据。 */
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(statsService.dashboard());
  }),
);

export default router;
