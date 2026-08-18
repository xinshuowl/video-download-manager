import { all, run, type SqlValue } from '../lib/db';
import type { Task, TaskStatus } from '../types';

interface HistoryRow {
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
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

const COLUMNS = `
  id, url, platform, platform_name, title, thumbnail, author, duration_seconds,
  duration_text, resolution, format, quality_label, file_size_bytes, file_size_text,
  save_dir, file_path, status, error, progress, downloaded_bytes, total_bytes,
  speed_bytes_per_sec, eta_seconds, retry_count, simulated, created_at, updated_at,
  started_at, completed_at
`;

function rowToTask(row: HistoryRow): Task {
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
    resolution: row.resolution || 'best',
    format: row.format || 'mp4',
    qualityLabel: row.quality_label || '最佳画质',
    fileSizeBytes: row.file_size_bytes,
    fileSizeText: row.file_size_text || '未知',
    saveDir: row.save_dir || '',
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

export interface HistoryQuery {
  search?: string;
  platform?: string;
  status?: string;
  sort?: 'createdAt' | 'fileSize' | 'completedAt';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface HistoryResult {
  items: Task[];
  total: number;
  page: number;
  pageSize: number;
}

export const historyService = {
  query(q: HistoryQuery): HistoryResult {
    const conditions: string[] = ["status IN ('completed','failed','cancelled')"];
    const params: SqlValue[] = [];

    if (q.search && q.search.trim()) {
      conditions.push('(title LIKE ? OR url LIKE ?)');
      const like = `%${q.search.trim()}%`;
      params.push(like, like);
    }
    if (q.platform && q.platform !== 'all') {
      conditions.push('platform = ?');
      params.push(q.platform);
    }
    if (q.status && q.status !== 'all') {
      conditions.push('status = ?');
      params.push(q.status);
    }

    const sortColumn = q.sort === 'fileSize' ? 'file_size_bytes' : q.sort === 'completedAt' ? 'completed_at' : 'created_at';
    const order = q.order === 'asc' ? 'ASC' : 'DESC';

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const totalRow = all<{ c: number }>(`SELECT COUNT(*) AS c FROM tasks ${where}`, ...params);
    const total = totalRow[0]?.c ?? 0;

    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 20));
    const offset = (page - 1) * pageSize;

    const rows = all<HistoryRow>(
      `SELECT ${COLUMNS} FROM tasks ${where} ORDER BY ${sortColumn} ${order}, created_at DESC LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      offset,
    );

    return { items: rows.map(rowToTask), total, page, pageSize };
  },

  deleteRecord(id: string): void {
    run(`DELETE FROM tasks WHERE id = ? AND status IN ('completed','failed','cancelled')`, id);
  },

  clear(): void {
    run(`DELETE FROM tasks WHERE status IN ('completed','failed','cancelled')`);
  },
};
