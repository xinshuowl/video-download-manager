import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../lib/errors';
import { assertDiskSpace, ensureDir, removeFileQuietly } from '../lib/disk';
import { logger } from '../lib/logger';
import type { DownloadEngine, DownloadRequest, EngineOutcome } from './downloadEngine';
import { TaskController } from './downloadEngine';
import { simulatedSize, simulatedSpeed, simulatedFailure } from './simulator';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function interruptibleSleep(ms: number, controller: TaskController): Promise<void> {
  const deadline = Date.now() + ms;
  while (!controller.interrupted) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return;
    await sleep(Math.min(100, remaining));
  }
}

export class SimulatorEngine implements DownloadEngine {
  download(req: DownloadRequest, controller: TaskController): Promise<EngineOutcome> {
    return this.run(req, controller);
  }

  private async run(req: DownloadRequest, controller: TaskController): Promise<EngineOutcome> {
    ensureDir(req.saveDir);

    const isAudio = /^(audio only|mp3|m4a)$/.test(req.format) || req.resolution === 'audio only';
    const ext = isAudio ? (req.format === 'mp3' ? 'mp3' : 'm4a') : req.format || 'mp4';
    const total = req.totalBytes ?? simulatedSize(req.url, req.resolution, req.format);
    const finalPath = path.join(req.saveDir, `${req.baseName}.${ext}`);
    const partPath = `${finalPath}.part`;
    const naturalSpeed = simulatedSpeed(req.url);
    const speed = req.maxSpeedBytesPerSec > 0 ? Math.max(1, Math.min(naturalSpeed, req.maxSpeedBytesPerSec)) : naturalSpeed;

    if (req.resume && fs.existsSync(finalPath)) {
      const existingSize = fs.statSync(finalPath).size;
      if (existingSize === total) {
        return { status: 'completed', filePath: finalPath, fileSizeBytes: existingSize };
      }
      removeFileQuietly(finalPath);
    }

    let downloaded = req.resume && fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    if (!req.resume && downloaded === 0 && fs.existsSync(partPath)) {
      removeFileQuietly(partPath);
    }
    assertDiskSpace(req.saveDir, Math.max(0, total - downloaded) + 1024 * 1024);

    // 模拟失败注入（仅测试用）
    const failType = simulatedFailure(req.url);
    const failAt = failType ? Math.round(total * 0.3) : Infinity;

    logger.info(`[simulate] start task=${req.taskId} size=${total} speed=${speed} resume=${req.resume} downloaded=${downloaded}`);

    const fd = fs.openSync(partPath, downloaded > 0 ? 'a' : 'w');
    let fdClosed = false;
    const closeFd = () => {
      if (fdClosed) return;
      fdClosed = true;
      fs.closeSync(fd);
    };
    const chunk = 256 * 1024;
    const buffer = Buffer.alloc(chunk);
    let lastTick = Date.now();

    try {
      while (downloaded < total) {
        if (controller.cancelRequested) {
          closeFd();
          removeFileQuietly(partPath);
          return { status: 'cancelled' };
        }
        if (controller.stopRequested) {
          closeFd();
          return { status: 'paused', downloadedBytes: downloaded };
        }

        const n = Math.min(chunk, total - downloaded);
        fs.writeSync(fd, buffer, 0, n);
        downloaded += n;

        // 按目标速度节流
        const elapsed = Date.now() - lastTick;
        const target = (n / speed) * 1000;
        if (target > elapsed) await interruptibleSleep(target - elapsed, controller);
        lastTick = Date.now();

        if (controller.cancelRequested) {
          closeFd();
          removeFileQuietly(partPath);
          return { status: 'cancelled' };
        }
        if (controller.stopRequested) {
          closeFd();
          return { status: 'paused', downloadedBytes: downloaded };
        }

        req.onProgress({
          downloadedBytes: downloaded,
          totalBytes: total,
          speedBytesPerSec: speed,
          etaSeconds: (total - downloaded) / speed,
          progressPercent: (downloaded / total) * 100,
        });

        if (downloaded >= failAt) {
          closeFd();
          removeFileQuietly(partPath);
          throw failureError(failType);
        }
      }
      closeFd();
      fs.renameSync(partPath, finalPath);
      logger.info(`[simulate] completed task=${req.taskId} path=${finalPath}`);
      return { status: 'completed', filePath: finalPath, fileSizeBytes: total };
    } catch (err) {
      try {
        closeFd();
      } catch {
        /* ignore */
      }
      throw err;
    }
  }
}

function failureError(type: 'network' | 'disk' | 'timeout' | 'notfound' | null): Error {
  switch (type) {
    case 'network':
      return new AppError('NETWORK_ERROR', 502);
    case 'disk':
      return new AppError('DISK_FULL', 507);
    case 'timeout':
      return new AppError('DOWNLOAD_TIMEOUT', 504);
    case 'notfound':
      return new AppError('VIDEO_NOT_FOUND', 404);
    default:
      return new AppError('DOWNLOAD_FAILED', 502);
  }
}
