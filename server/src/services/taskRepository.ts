import type { Task, TaskStatus } from '../types';
import { config } from '../config';
import { normalizeDownloadFormat, normalizeResolution, resolvePathWithinRoots } from '../lib/validation';
import { formatQualityLabel } from '../lib/quality';

export interface TaskRow {
  phase: string | null;
  wechat_compatible: number;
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

export const COLUMNS = `
  phase, wechat_compatible,
  id, url, platform, platform_name, title, thumbnail, author, duration_seconds,
  duration_text, resolution, format, quality_label, file_size_bytes, file_size_text,
  save_dir, file_path, status, error, progress, downloaded_bytes, total_bytes,
  speed_bytes_per_sec, eta_seconds, retry_count, simulated, selected_format_id,
  created_at, updated_at, started_at, completed_at
`;

export function rowToTask(row: TaskRow): Task {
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
    wechatCompatible: row.wechat_compatible === 1,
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
    phase: row.phase === 'processing' || row.phase === 'downloading' ? row.phase : null,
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
