import { logger } from '../lib/logger';
import { AppError, mapErrorToCode, type ErrorCode } from '../lib/errors';
import { sanitizeFileName } from '../lib/format';
import { ensureDir, removeTaskArtifacts } from '../lib/disk';
import { parseQuality, selectVideoFormat } from '../lib/quality';
import { parseConcurrencyLimiter } from '../lib/parseConcurrency';
import { extractMeta } from '../downloader/extractor';
import { YtdlpEngine, buildFormatSelector } from '../downloader/ytdlpEngine';
import { SimulatorEngine } from '../downloader/simulatorEngine';
import { TaskController, type ProgressUpdate } from '../downloader/downloadEngine';
import { taskService } from '../services/taskService';
import { getSettings } from '../services/settingsService';
import { getBilibiliAuthStatus } from '../services/bilibiliAuthService';
import type { Task, VideoMeta } from '../types';

const RETRYABLE_CODES = new Set<ErrorCode>([
  'NETWORK_ERROR',
  'DOWNLOAD_TIMEOUT',
  'DOWNLOAD_FAILED',
  'RATE_LIMITED',
]);

function needsMetadata(task: Task): boolean {
  return task.status === 'parsing' || (
    task.title === task.url &&
    task.thumbnail === '' &&
    task.author === '未知作者'
  );
}

function retryBackoffMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1));
}

function assertRequestedQualityAvailable(meta: VideoMeta, { resolution, format, wechatCompatible }: Task): void {
  const quality = parseQuality(resolution);
  if (!quality) throw new AppError('FORMAT_UNAVAILABLE', 400);

  if (quality.kind === 'audio') {
    const hasAudio = meta.formats.some(
      (format) => format.height === null && Boolean(format.acodec) && format.acodec !== 'none',
    );
    if (!hasAudio) throw new AppError('FORMAT_UNAVAILABLE', 400);
    return;
  }

  if (selectVideoFormat(meta.formats, resolution, format, wechatCompatible)) return;
  if (quality.kind === 'best') throw new AppError('FORMAT_UNAVAILABLE', 400);
  const authConfigured = getBilibiliAuthStatus().configured;
  const bilibiliPremiumQuality =
    !meta.simulated &&
    meta.platform === 'bilibili' &&
    (quality.height >= 1080 || (quality.fps ?? 0) >= 50);
  if (bilibiliPremiumQuality && !authConfigured) throw new AppError('AUTH_REQUIRED', 401);
  throw new AppError('FORMAT_UNAVAILABLE', 400);
}

export class DownloadQueue {
  private readonly running = new Map<string, TaskController>();
  private readonly workers = new Map<string, Promise<void>>();
  private readonly parseRequired = new Set<string>();
  private readonly retryReadyAt = new Map<string, number>();
  private tickHandle: NodeJS.Immediate | null = null;
  private retryWake: NodeJS.Timeout | null = null;
  private retryWakeAt = Number.POSITIVE_INFINITY;
  private stopping = false;
  private shutdownPromise: Promise<void> | null = null;
  private readonly ytdlpEngine = new YtdlpEngine();
  private readonly simulatorEngine = new SimulatorEngine();

  /** 服务启动时恢复任务状态，同时保留“尚未解析”的持久语义。 */
  async recover(): Promise<void> {
    if (this.stopping) return;
    const interrupted = taskService.listByStatuses(['downloading', 'parsing']);
    for (const task of interrupted) {
      logger.info(`[recover] requeue interrupted task=${task.id} (${task.status})`);
      if (task.status === 'parsing') {
        this.parseRequired.add(task.id);
        // getWaitingTasks 本身会调度 parsing，无需改成会丢语义的 waiting。
      } else {
        taskService.setStatus(task.id, 'waiting');
      }
    }

    // Retry deadlines are derived from persisted state so a restart cannot bypass backoff.
    for (const task of taskService.listByStatuses(['waiting'])) {
      if (task.retryCount <= 0 || !task.error) continue;
      const updatedAt = Date.parse(task.updatedAt);
      if (!Number.isFinite(updatedAt)) continue;
      const readyAt = updatedAt + retryBackoffMs(task.retryCount);
      if (readyAt > Date.now()) this.retryReadyAt.set(task.id, readyAt);
    }
    this.scheduleTick();
  }

  scheduleTick(): void {
    if (this.stopping || this.tickHandle) return;
    this.tickHandle = setImmediate(() => {
      this.tickHandle = null;
      this.tick();
    });
  }

  /** 并发调度：到达 retryReadyAt 后才允许重试占用运行槽位。 */
  private tick(): void {
    if (this.stopping) return;
    const max = Math.max(1, getSettings().maxConcurrent);
    const availableSlots = max - this.running.size;
    if (availableSlots <= 0) return;

    const now = Date.now();
    const waiting = taskService
      .getWaitingTasks()
      .filter((task) => !this.running.has(task.id))
      .filter((task) => (this.retryReadyAt.get(task.id) ?? 0) <= now)
      .slice(0, availableSlots);

    for (const task of waiting) {
      this.retryReadyAt.delete(task.id);
      this.startWorker(task.id);
    }
    this.armRetryWake();
  }

  private armRetryWake(): void {
    if (this.stopping || this.retryReadyAt.size === 0) return;
    const earliest = Math.min(...this.retryReadyAt.values());
    if (this.retryWake && this.retryWakeAt <= earliest) return;
    if (this.retryWake) clearTimeout(this.retryWake);
    this.retryWakeAt = earliest;
    this.retryWake = setTimeout(() => {
      this.retryWake = null;
      this.retryWakeAt = Number.POSITIVE_INFINITY;
      this.scheduleTick();
    }, Math.max(0, earliest - Date.now()));
  }

  private startWorker(taskId: string): void {
    const controller = new TaskController();
    this.running.set(taskId, controller);
    const worker = this.runWorker(taskId, controller)
      .catch((err) => {
        logger.error(`[queue] worker crashed task=${taskId}:`, err);
      })
      .finally(() => {
        if (controller.cancelRequested) this.cleanupCancelledTask(taskId);
        this.running.delete(taskId);
        this.workers.delete(taskId);
        this.scheduleTick();
      });
    this.workers.set(taskId, worker);
  }

  private async runWorker(taskId: string, controller: TaskController): Promise<void> {
    let task = taskService.getTask(taskId);
    if (!task) return;
    let phase: 'parsing' | 'downloading' = 'downloading';

    try {
      const shouldParse = this.parseRequired.has(taskId) || needsMetadata(task);
      if (shouldParse) {
        phase = 'parsing';
        this.parseRequired.add(taskId);
        taskService.markParsing(taskId);
        const releaseParseSlot = await parseConcurrencyLimiter.acquire(controller.signal);
        if (!releaseParseSlot) {
          if (controller.cancelRequested) {
            this.parseRequired.delete(taskId);
            taskService.markCancelled(taskId);
          } else if (controller.pauseRequested) {
            taskService.setStatus(taskId, 'paused');
          } else if (controller.shutdownRequested) {
            taskService.setStatus(taskId, 'parsing');
          }
          return;
        }
        const parseSettings = getSettings();
        let meta: VideoMeta;
        try {
          meta = await extractMeta(task.url, {
            controller,
            requestTimeoutSec: parseSettings.requestTimeoutSec,
            // TikTok WAF/TLS failures need a fresh yt-dlp process before task-level retry.
            retryCount: task.platform === 'tiktok' ? parseSettings.autoRetry : 0,
          });
        } finally {
          releaseParseSlot();
        }
        if (controller.cancelRequested) {
          this.parseRequired.delete(taskId);
          taskService.markCancelled(taskId);
          return;
        }
        if (controller.pauseRequested) {
          taskService.setStatus(taskId, 'paused');
          return;
        }
        if (controller.shutdownRequested) {
          taskService.setStatus(taskId, 'parsing');
          return;
        }
        taskService.applyMeta(taskId, meta, task.resolution, task.format);
        this.parseRequired.delete(taskId);
        task = taskService.getTask(taskId)!;
        assertRequestedQualityAvailable(meta, task);
      }

      phase = 'downloading';
      if (controller.cancelRequested) {
        taskService.markCancelled(taskId);
        return;
      }
      if (controller.pauseRequested) {
        taskService.setStatus(taskId, 'paused');
        return;
      }
      if (controller.shutdownRequested) {
        taskService.setStatus(taskId, 'waiting');
        return;
      }

      ensureDir(task.saveDir);
      const runSettings = getSettings();
      taskService.markDownloading(taskId);
      task = taskService.getTask(taskId)!;

      const engine = task.simulated ? this.simulatorEngine : this.ytdlpEngine;
      const selector = buildFormatSelector(task.resolution, task.format, task.wechatCompatible);
      const baseName = `${sanitizeFileName(task.title)}-${task.id}`;
      const resume = task.downloadedBytes > 0 || task.retryCount > 0;
      let lastProgress: ProgressUpdate | null = null;
      let lastDbWrite = 0;

      const outcome = await engine.download(
        {
          taskId,
          url: task.url,
          platform: task.platform,
          resolution: task.resolution,
          format: task.format,
          wechatCompatible: task.wechatCompatible,
          qualityLabel: task.qualityLabel,
          saveDir: task.saveDir,
          baseName,
          resume,
          selector,
          sourceFormatId: taskService.getSelectedFormatId(taskId),
          totalBytes: task.totalBytes,
          maxSpeedBytesPerSec: runSettings.maxSpeedBytesPerSec,
          requestTimeoutSec: runSettings.requestTimeoutSec,
          autoRetry: task.platform === 'tiktok' ? runSettings.autoRetry : 0,
          onProgress: (progress) => {
            const phaseChanged = lastProgress?.phase !== progress.phase;
            lastProgress = progress;
            const now = Date.now();
            if (phaseChanged || now - lastDbWrite >= 900) {
              lastDbWrite = now;
              taskService.updateProgress(taskId, progress);
            }
          },
          onLog: (line) => logger.debug(`[${taskId}] ${line}`),
          onSourceFormatSelected: (formatId) => taskService.setSelectedFormatId(taskId, formatId),
        },
        controller,
      );

      if (outcome.status === 'completed') {
        taskService.markCompleted(taskId, outcome.filePath, outcome.fileSizeBytes);
        logger.info(`[queue] completed task=${taskId}`);
      } else if (outcome.status === 'paused') {
        if (lastProgress) taskService.updateProgress(taskId, lastProgress);
        taskService.markPaused(taskId, outcome.downloadedBytes);
        if (controller.shutdownRequested) {
          taskService.setStatus(taskId, 'waiting');
          logger.info(`[queue] stopped for shutdown task=${taskId}`);
        } else {
          logger.info(`[queue] paused task=${taskId}`);
        }
      } else {
        taskService.markCancelled(taskId);
        logger.info(`[queue] cancelled task=${taskId}`);
      }
    } catch (err) {
      const current = taskService.getTask(taskId);
      if (!current) return;

      if (controller.cancelRequested) {
        this.parseRequired.delete(taskId);
        taskService.markCancelled(taskId);
        return;
      }
      if (controller.pauseRequested) {
        if (phase === 'parsing') this.parseRequired.add(taskId);
        taskService.setStatus(taskId, 'paused');
        return;
      }
      if (controller.shutdownRequested) {
        if (phase === 'parsing') {
          this.parseRequired.add(taskId);
          taskService.setStatus(taskId, 'parsing');
        } else {
          taskService.setStatus(taskId, 'waiting');
        }
        return;
      }

      const { code, message } = mapErrorToCode(err);
      const maxRetry = getSettings().autoRetry;
      if (phase === 'parsing') this.parseRequired.add(taskId);
      if (RETRYABLE_CODES.has(code) && current.retryCount < maxRetry) {
        const attempt = current.retryCount + 1;
        const delayMs = retryBackoffMs(attempt);
        taskService.markWaitingForRetry(taskId, message);
        this.retryReadyAt.set(taskId, Date.now() + delayMs);
        logger.warn(`[queue] retry task=${taskId} (${attempt}/${maxRetry}) in ${delayMs}ms: ${message}`);
        this.armRetryWake();
      } else {
        this.parseRequired.delete(taskId);
        taskService.markFailed(taskId, message);
        logger.error(`[queue] failed task=${taskId}: ${message}`);
      }
    }
  }

  // ---- 任务控制 ----

  pause(taskId: string): Task {
    const task = taskService.getTask(taskId);
    if (!task) throw new AppError('TASK_NOT_FOUND', 404);
    const controller = this.running.get(taskId);
    if (controller) {
      controller.requestPause();
      return taskService.getTask(taskId)!;
    }
    if (task.status === 'waiting' || task.status === 'parsing') {
      if (needsMetadata(task)) this.parseRequired.add(taskId);
      this.retryReadyAt.delete(taskId);
      taskService.setStatus(taskId, 'paused');
      return taskService.getTask(taskId)!;
    }
    throw new AppError('INVALID_STATE', 409);
  }

  resume(taskId: string): Task {
    const task = taskService.getTask(taskId);
    if (!task) throw new AppError('TASK_NOT_FOUND', 404);
    if (task.status !== 'paused') throw new AppError('INVALID_STATE', 409);
    if (needsMetadata(task)) this.parseRequired.add(taskId);
    this.retryReadyAt.delete(taskId);
    taskService.resumePaused(taskId);
    this.scheduleTick();
    return taskService.getTask(taskId)!;
  }

  cancel(taskId: string): Task {
    const task = taskService.getTask(taskId);
    if (!task) throw new AppError('TASK_NOT_FOUND', 404);
    this.retryReadyAt.delete(taskId);
    const controller = this.running.get(taskId);
    if (controller) {
      controller.requestCancel();
      return taskService.getTask(taskId)!;
    }
    if (task.status === 'waiting' || task.status === 'parsing' || task.status === 'paused') {
      this.parseRequired.delete(taskId);
      this.cleanupCancelledTask(taskId);
      taskService.markCancelled(taskId);
      return taskService.getTask(taskId)!;
    }
    throw new AppError('INVALID_STATE', 409);
  }

  private cleanupCancelledTask(taskId: string): void {
    const task = taskService.getTask(taskId);
    if (!task || task.status === 'completed') return;
    removeTaskArtifacts(task.saveDir, sanitizeFileName(task.title) + '-' + task.id);
  }

  retry(taskId: string): Task {
    const task = taskService.getTask(taskId);
    if (!task) throw new AppError('TASK_NOT_FOUND', 404);
    if (task.status !== 'failed' && task.status !== 'cancelled') throw new AppError('INVALID_STATE', 409);
    if (needsMetadata(task)) this.parseRequired.add(taskId);
    else this.parseRequired.delete(taskId);
    this.retryReadyAt.delete(taskId);
    taskService.resetForRetry(taskId);
    this.scheduleTick();
    return taskService.getTask(taskId)!;
  }

  deleteTask(taskId: string): void {
    const task = taskService.getTask(taskId);
    if (!task) throw new AppError('TASK_NOT_FOUND', 404);
    this.retryReadyAt.delete(taskId);
    this.parseRequired.delete(taskId);
    this.running.get(taskId)?.requestCancel();
    taskService.deleteTask(taskId);
  }

  /** 设置变更后刷新调度。 */
  refresh(): void {
    this.scheduleTick();
  }

  /** 停止接收新任务，终止所有活动进程树，并等待 worker 完成持久化。 */
  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.stopping = true;
    if (this.tickHandle) {
      clearImmediate(this.tickHandle);
      this.tickHandle = null;
    }
    if (this.retryWake) {
      clearTimeout(this.retryWake);
      this.retryWake = null;
      this.retryWakeAt = Number.POSITIVE_INFINITY;
    }
    for (const controller of this.running.values()) controller.requestShutdown();

    const pending = [...this.workers.values()];
    this.shutdownPromise = Promise.allSettled(pending).then(() => {
      logger.info(`[queue] shutdown complete workers=${pending.length}`);
    });
    return this.shutdownPromise;
  }

  activeCount(): number {
    return this.running.size;
  }

  isRunning(taskId: string): boolean {
    return this.running.has(taskId);
  }
}

export const downloadQueue = new DownloadQueue();
