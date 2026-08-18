import { randomUUID } from 'node:crypto';
import type { CreateTaskInput, FormatOption, Task, TaskStatus, VideoMeta } from '../types';
import { PLATFORM_NAMES } from '../types';
import { all, get, run } from '../lib/db';
import { AppError } from '../lib/errors';
import { formatBytes } from '../lib/format';
import { requireSourceFormatId, resolveLockedVideoFormat } from '../lib/formatLock';
import { formatQualityLabel, selectVideoFormat } from '../lib/quality';
import { detectPlatform, validateAndNormalize } from '../platforms/platforms';
import { config } from '../config';
import { simulatedSize } from '../downloader/simulator';
import { getSettings } from './settingsService';
import {
  normalizeDownloadFormat,
  normalizeResolution,
  requireDownloadFormat,
  requireCompatibleSelection,
  requireResolution,
  requireTaskFile,
  resolvePathWithinRoots,
} from '../lib/validation';

interface TaskRow {
  id: string;
  url: string;
  platform: string;
  platform_name: string;
  title: string;
  thumbnail: string | null;
  author: string | null;
  duration_seconds: number | null;
  duration_text: string | null;
  resolution: string | null;
  format: string | null;
  quality_label: string | null;
  file_size_bytes: number | null;
  file_size_text: string | null;
  save_dir: string | null;
  file_path: string | null;
  status: string;
  error: string | null;
  progress: number;
  downloaded_bytes: number;
  total_bytes: number | null;
  speed_bytes_per_sec: number;
  eta_seconds: number | null;
  retry_count: number;
  simulated: number;
  selected_format_id: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

const COLUMNS = `
  id, url, platform, platform_name, title, thumbnail, author, duration_seconds,
  duration_text, resolution, format, quality_label, file_size_bytes, file_size_text,
  save_dir, file_path, status, error, progress, downloaded_bytes, total_bytes,
  speed_bytes_per_sec, eta_seconds, retry_count, simulated, selected_format_id,
  created_at, updated_at, started_at, completed_at
`;

function rowToTask(row: TaskRow): Task {
  const resolution = normalizeResolution(row.resolution) ?? 'best';
  const format = normalizeDownloadFormat(row.format) ?? 'mp4';
  let saveDir = config.downloadDir;
  if (row.save_dir) {
    try {
      saveDir = resolvePathWithinRoots(row.save_dir, config.allowedDownloadRoots, config.downloadDir);
    } catch {
      saveDir = config.downloadDir;
    }
  }
  return {
    id: row.id,
    url: row.url,
    platform: (row.platform as Task['platform']) || 'unknown',
    platformName: row.platform_name || '未知平台',
    title: row.title || '未命名视频',
    thumbnail: row.thumbnail || '',
    author: row.author || '未知作者',
    durationSeconds: row.duration_seconds,
    durationText: row.duration_text || '未知',
    resolution,
    format,
    qualityLabel: qualityLabel(resolution, format),
    fileSizeBytes: row.file_size_bytes,
    fileSizeText: row.file_size_text || '未知',
    saveDir,
    filePath: row.file_path,
    status: row.status as TaskStatus,
    error: row.error,
    progress: row.progress,
    downloadedBytes: row.downloaded_bytes,
    totalBytes: row.total_bytes,
    speedBytesPerSec: row.speed_bytes_per_sec,
    etaSeconds: row.eta_seconds,
    retryCount: row.retry_count,
    simulated: row.simulated === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

export function qualityLabel(resolution: string, format: string): string {
  return `${formatQualityLabel(resolution)} · ${format.toUpperCase()}`;
}

/** 依据解析出的元数据估算所选质量/格式的期望大小。 */
function estimateTotalBytes(
  meta: VideoMeta,
  url: string,
  resolution: string,
  format: string,
  selectedVideo?: FormatOption,
): number | null {
  if (meta.simulated) return simulatedSize(url, resolution, format);
  const isAudio = format === 'audio only' || format === 'mp3' || format === 'm4a' || resolution === 'audio only';
  const formats = meta.formats ?? [];
  const sizeOf = (f: FormatOption | undefined) => (f ? f.filesize ?? f.filesizeApprox ?? null : null);

  if (isAudio) {
    const audio = formats
      .filter((f) => f.height === null && f.acodec && f.acodec !== 'none' && f.ext === format)
      .sort((a, b) => (b.tbr ?? 0) - (a.tbr ?? 0))[0];
    return sizeOf(audio);
  }

  const video = selectedVideo ?? selectVideoFormat(formats, resolution, format);
  if (!video) return null;

  const audio = formats
    .filter((f) => f.height === null && f.acodec && f.acodec !== 'none')
    .sort((a, b) => (b.tbr ?? 0) - (a.tbr ?? 0))[0];

  const v = sizeOf(video);
  if (video.acodec && video.acodec !== 'none') return v;
  const a = sizeOf(audio);
  if (v && a) return v + a;
  return v ?? a ?? null;
}

function resolveSaveDir(input: string | undefined): string {
  const settings = getSettings();
  const dir = input && input.trim() ? input : settings.saveDir;
  return resolvePathWithinRoots(dir, config.allowedDownloadRoots, config.downloadDir);
}

function now(): string {
  return new Date().toISOString();
}

function resolveMetadataTaskUrl(currentUrl: string, meta: VideoMeta): string {
  const currentPlatform = detectPlatform(currentUrl);
  if (currentPlatform === 'unknown' || meta.platform !== currentPlatform) return currentUrl;
  try {
    const candidate = validateAndNormalize(meta.webpageUrl, config.allowedPlatforms);
    return detectPlatform(candidate) === currentPlatform ? candidate : currentUrl;
  } catch {
    return currentUrl;
  }
}

function isActiveStatus(status: TaskStatus): boolean {
  return status === 'waiting' || status === 'parsing' || status === 'downloading' || status === 'paused';
}

export const taskService = {
  getTask(id: string): Task | undefined {
    const row = get<TaskRow>(`SELECT ${COLUMNS} FROM tasks WHERE id = ?`, id);
    return row ? rowToTask(row) : undefined;
  },

  getSelectedFormatId(id: string): string | null {
    return get<{ selected_format_id: string | null }>(
      'SELECT selected_format_id FROM tasks WHERE id = ?',
      id,
    )?.selected_format_id ?? null;
  },

  listActive(): Task[] {
    const rows = all<TaskRow>(
      `SELECT ${COLUMNS} FROM tasks WHERE status IN ('waiting','parsing','downloading','paused','failed') ORDER BY created_at DESC`,
    );
    return rows.map(rowToTask);
  },

  getWaitingTasks(): Task[] {
    const rows = all<TaskRow>(
      `SELECT ${COLUMNS} FROM tasks WHERE status IN ('waiting','parsing') ORDER BY created_at ASC`,
    );
    return rows.map(rowToTask);
  },

  listByStatuses(statuses: TaskStatus[]): Task[] {
    const placeholders = statuses.map(() => '?').join(',');
    const rows = all<TaskRow>(
      `SELECT ${COLUMNS} FROM tasks WHERE status IN (${placeholders}) ORDER BY created_at ASC`,
      ...statuses,
    );
    return rows.map(rowToTask);
  },

  createTask(input: CreateTaskInput): Task {
    if (typeof input.url !== 'string' || input.url.length > 4096) throw new AppError('INVALID_URL', 400);
    const url = validateAndNormalize(input.url, config.allowedPlatforms);
    const platform = detectPlatform(url);
    const sourceFormatId = input.sourceFormatId === undefined
      ? null
      : requireSourceFormatId(input.sourceFormatId);
    if (
      sourceFormatId !== null &&
      (platform !== 'douyin' || !sourceFormatId.startsWith('douyin-web-'))
    ) {
      throw new AppError('BAD_REQUEST', 400);
    }

    // 重复下载校验：同一 URL 且处于活动状态
    const dup = get<TaskRow>(
      "SELECT id FROM tasks WHERE url = ? AND status IN ('waiting','parsing','downloading','paused') LIMIT 1",
      url,
    );
    if (dup) throw new AppError('DUPLICATE_TASK', 409);

    const id = randomUUID();
    const createdAt = now();
    const settings = getSettings();
    const resolution = requireResolution(input.resolution ?? settings.downloadQuality);
    const format = requireDownloadFormat(input.format ?? settings.downloadFormat);
    requireCompatibleSelection(resolution, format);
    const saveDir = resolveSaveDir(input.saveDir);
    const label = qualityLabel(resolution, format);
    const totalBytes = null;

    const base: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'error' | 'progress' | 'downloadedBytes' | 'speedBytesPerSec' | 'etaSeconds' | 'retryCount' | 'startedAt' | 'completedAt'> = {
      url,
      platform,
      platformName: PLATFORM_NAMES[platform],
      title: url,
      thumbnail: '',
      author: '未知作者',
      durationSeconds: null,
      durationText: '未知',
      resolution,
      format,
      qualityLabel: label,
      fileSizeBytes: totalBytes,
      fileSizeText: totalBytes !== null ? formatBytes(totalBytes) : '未知',
      saveDir,
      filePath: null,
      totalBytes,
      simulated: false,
    };

    run(
      `INSERT INTO tasks (
        id, url, platform, platform_name, title, thumbnail, author, duration_seconds,
        duration_text, resolution, format, quality_label, file_size_bytes, file_size_text,
        save_dir, file_path, status, error, progress, downloaded_bytes, total_bytes,
        speed_bytes_per_sec, eta_seconds, retry_count, simulated, meta_json, selected_format_id,
        created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, base.url, base.platform, base.platformName, base.title, base.thumbnail, base.author,
      base.durationSeconds, base.durationText, base.resolution, base.format, base.qualityLabel,
      base.fileSizeBytes, base.fileSizeText, base.saveDir, base.filePath,
      'parsing', null, 0, 0, base.totalBytes, 0, null, 0,
      0, null, sourceFormatId, createdAt, createdAt,
    );

    return this.getTask(id)!;
  },

  applyMeta(id: string, meta: VideoMeta, resolution: string, format: string): void {
    const requestedFormatId = this.getSelectedFormatId(id);
    const selectedVideo = resolveLockedVideoFormat(
      meta.formats,
      resolution,
      format,
      requestedFormatId,
    );
    const total = estimateTotalBytes(meta, meta.webpageUrl, resolution, format, selectedVideo);
    const selectedFormatId = selectedVideo?.formatId ?? null;
    const currentUrl = this.getTask(id)?.url ?? meta.webpageUrl;
    const canonicalUrl = resolveMetadataTaskUrl(currentUrl, meta);
    run(
      `UPDATE tasks SET
        url = ?, platform = ?, platform_name = ?, title = ?, thumbnail = ?, author = ?,
        duration_seconds = ?, duration_text = ?, file_size_bytes = ?, file_size_text = ?,
        total_bytes = ?, simulated = ?, meta_json = NULL, selected_format_id = ?, updated_at = ?
       WHERE id = ?`,
      canonicalUrl, meta.platform, meta.platformName, meta.title, meta.thumbnail, meta.author,
      meta.durationSeconds, meta.durationText, total, formatBytes(total), total,
      meta.simulated ? 1 : 0, selectedFormatId, now(), id,
    );
  },

  setSelectedFormatId(id: string, formatId: string): void {
    if (!/^[A-Za-z0-9._-]{1,256}$/u.test(formatId)) throw new AppError('INTERNAL_ERROR', 500);
    run('UPDATE tasks SET selected_format_id = ?, updated_at = ? WHERE id = ?', formatId, now(), id);
  },

  markParsing(id: string): void {
    run(`UPDATE tasks SET status = 'parsing', updated_at = ? WHERE id = ?`, now(), id);
  },

  markDownloading(id: string): void {
    run(
      `UPDATE tasks SET status = 'downloading', error = NULL, speed_bytes_per_sec = 0, eta_seconds = NULL,
       started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?`,
      now(), now(), id,
    );
  },

  updateProgress(
    id: string,
    p: { downloadedBytes: number; totalBytes: number | null; speedBytesPerSec: number; etaSeconds: number | null; progressPercent: number | null },
  ): void {
    run(
      `UPDATE tasks SET downloaded_bytes = ?, total_bytes = COALESCE(?, total_bytes), speed_bytes_per_sec = ?,
       eta_seconds = ?, progress = ?, updated_at = ? WHERE id = ?`,
      p.downloadedBytes, p.totalBytes, p.speedBytesPerSec, p.etaSeconds,
      p.progressPercent ?? 0, now(), id,
    );
  },

  markPaused(id: string, downloadedBytes: number): void {
    run(
      `UPDATE tasks SET status = 'paused', downloaded_bytes = ?, speed_bytes_per_sec = 0, eta_seconds = NULL, updated_at = ? WHERE id = ?`,
      downloadedBytes, now(), id,
    );
  },

  markCancelled(id: string): void {
    run(
      `UPDATE tasks SET status = 'cancelled', speed_bytes_per_sec = 0, eta_seconds = NULL, completed_at = ?, updated_at = ? WHERE id = ?`,
      now(), now(), id,
    );
  },

  markCompleted(id: string, filePath: string, fileSizeBytes: number): void {
    const task = this.getTask(id);
    if (!task) return;
    const safeFilePath = requireTaskFile(
      filePath,
      task.saveDir,
      config.allowedDownloadRoots,
      config.downloadDir,
    );
    run(
      `UPDATE tasks SET status = 'completed', file_path = ?, file_size_bytes = ?, file_size_text = ?,
       progress = 100, downloaded_bytes = ?, total_bytes = COALESCE(NULLIF(total_bytes, 0), ?),
       speed_bytes_per_sec = 0, eta_seconds = NULL, completed_at = ?, updated_at = ? WHERE id = ?`,
      safeFilePath, fileSizeBytes, formatBytes(fileSizeBytes), fileSizeBytes, fileSizeBytes,
      now(), now(), id,
    );
  },

  markFailed(id: string, message: string): void {
    run(
      `UPDATE tasks SET status = 'failed', error = ?, speed_bytes_per_sec = 0, eta_seconds = NULL,
       completed_at = ?, updated_at = ? WHERE id = ?`,
      message, now(), now(), id,
    );
  },

  markWaitingForRetry(id: string, message: string): void {
    run(
      `UPDATE tasks SET status = 'waiting', error = ?, retry_count = retry_count + 1,
       progress = 0, downloaded_bytes = 0, speed_bytes_per_sec = 0, eta_seconds = NULL,
       updated_at = ? WHERE id = ?`,
      message, now(), id,
    );
  },

  resetForRetry(id: string): void {
    run(
      `UPDATE tasks SET status = 'waiting', error = NULL, progress = 0, downloaded_bytes = 0,
       retry_count = 0, speed_bytes_per_sec = 0, eta_seconds = NULL, started_at = NULL,
       completed_at = NULL, updated_at = ? WHERE id = ?`,
      now(), id,
    );
  },

  resumePaused(id: string): void {
    run(`UPDATE tasks SET status = 'waiting', error = NULL, updated_at = ? WHERE id = ?`, now(), id);
  },

  setStatus(id: string, status: TaskStatus): void {
    run(`UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?`, status, now(), id);
  },

  deleteTask(id: string): void {
    run(`DELETE FROM tasks WHERE id = ?`, id);
  },

  updateSaveDir(id: string, saveDir: string): void {
    const safeSaveDir = resolvePathWithinRoots(saveDir, config.allowedDownloadRoots, config.downloadDir);
    run(`UPDATE tasks SET save_dir = ?, updated_at = ? WHERE id = ?`, safeSaveDir, now(), id);
  },

  clearFilePath(id: string): void {
    run(`UPDATE tasks SET file_path = NULL, file_size_bytes = NULL, file_size_text = NULL, updated_at = ? WHERE id = ?`, now(), id);
  },
};

export { isActiveStatus };
