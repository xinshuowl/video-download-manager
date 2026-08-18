import { Router } from 'express';
import parseRouter from './parse';
import tasksRouter from './tasks';
import historyRouter from './history';
import statsRouter from './stats';
import settingsRouter from './settings';
import filesRouter from './files';

const router = Router();

router.use('/parse', parseRouter);
router.use('/tasks', tasksRouter);
router.use('/history', historyRouter);
router.use('/stats', statsRouter);
router.use('/settings', settingsRouter);
router.use('/files', filesRouter);

export default router;
