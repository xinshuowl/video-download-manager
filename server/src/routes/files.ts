import { Router } from 'express';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { asyncHandler } from '../middleware/errorHandler';
import { AppError } from '../lib/errors';
import { taskService } from '../services/taskService';
import { config } from '../config';
import { assertKnownKeys, isPlainRecord, requireTaskFile } from '../lib/validation';

const router = Router();

function resolveTaskFile(taskId: unknown): string {
  if (typeof taskId !== 'string' || !taskId || taskId.length > 128) {
    throw new AppError('BAD_REQUEST', 400);
  }
  const task = taskService.getTask(taskId);
  if (!task) throw new AppError('TASK_NOT_FOUND', 404);
  if (!task.filePath) throw new AppError('BAD_REQUEST', 404);
  return requireTaskFile(
    task.filePath,
    task.saveDir,
    config.allowedDownloadRoots,
    config.downloadDir,
  );
}

export function fileManagerCommand(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
  const platformPath = platform === 'win32' ? path.win32 : path.posix;
  const dir = platformPath.dirname(filePath);
  if (platform === 'win32') {
    const windowsDir = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    return { command: path.win32.join(windowsDir, 'explorer.exe'), args: [dir] };
  }
  if (platform === 'darwin') return { command: 'open', args: ['-R', filePath] };
  return { command: 'xdg-open', args: [dir] };
}

async function openInFileManager(filePath: string): Promise<void> {
  const { command, args } = fileManagerCommand(filePath);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/** 在系统文件管理器中打开文件所在目录。 */
router.post(
  '/open',
  asyncHandler(async (req, res) => {
    if (!isPlainRecord(req.body)) throw new AppError('BAD_REQUEST', 400);
    assertKnownKeys(req.body, ['taskId']);
    if (!config.fileManagerEnabled) throw new AppError('INVALID_STATE', 409);
    const filePath = resolveTaskFile(req.body.taskId);

    try {
      await openInFileManager(filePath);
      res.json({ ok: true });
    } catch (err) {
      throw new AppError('INTERNAL_ERROR', 500, err);
    }
  }),
);

/** 下载数据库任务关联的文件，适用于 Docker 或远程浏览器。 */
router.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const filePath = resolveTaskFile(req.params.id);
    res.setHeader('Cache-Control', 'private, no-store');
    res.download(filePath, path.basename(filePath));
  }),
);

export default router;
