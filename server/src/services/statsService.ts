import { all, get, type SqlValue } from '../lib/db';
import type { DashboardStats, Platform, Task } from '../types';
import { PLATFORM_NAMES } from '../types';

interface CountRow {
  c: number;
}

interface PlatformRow {
  platform: string;
  platform_name: string;
  c: number;
}

interface DailyRow {
  d: string;
  c: number;
  b: number | null;
}

interface RecentRow {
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

const RECENT_COLUMNS = `
  id, url, platform, platform_name, title, thumbnail, author, duration_seconds,
  duration_text, resolution, format, quality_label, file_size_bytes, file_size_text,
  save_dir, file_path, status, error, progress, downloaded_bytes, total_bytes,
  speed_bytes_per_sec, eta_seconds, retry_count, simulated, created_at, updated_at,
  started_at, completed_at
`;

function rowToTask(row: RecentRow): Task {
  return {
    id: row.id,
    url: row.url,
    platform: (row.platform as Platform) || 'unknown',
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
    status: row.status as Task['status'],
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

function localDateString(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const statsService = {
  dashboard(): DashboardStats {
    const count = (sql: string, ...params: SqlValue[]): number => {
      const row = get<CountRow>(sql, ...params);
      return row?.c ?? 0;
    };

    const todayTasks = count(
      `SELECT COUNT(*) AS c FROM tasks WHERE date(created_at, 'localtime') = date('now', 'localtime')`,
    );
    const completed = count(`SELECT COUNT(*) AS c FROM tasks WHERE status = 'completed'`);
    const downloading = count(`SELECT COUNT(*) AS c FROM tasks WHERE status = 'downloading'`);
    const failed = count(`SELECT COUNT(*) AS c FROM tasks WHERE status = 'failed'`);
    const totalTasks = count(`SELECT COUNT(*) AS c FROM tasks`);
    const totalBytesRow = get<{ b: number | null }>(
      `SELECT SUM(file_size_bytes) AS b FROM tasks WHERE status = 'completed'`,
    );
    const totalBytes = totalBytesRow?.b ?? 0;

    const successRate = completed + failed === 0 ? 0 : Math.round((completed / (completed + failed)) * 1000) / 10;

    const platformRows = all<PlatformRow>(
      `SELECT platform, platform_name, COUNT(*) AS c FROM tasks GROUP BY platform, platform_name ORDER BY c DESC`,
    );
    const byPlatform = platformRows.map((r) => ({
      platform: (r.platform as Platform) || 'unknown',
      platformName: r.platform_name || PLATFORM_NAMES[(r.platform as Platform) || 'unknown'],
      count: r.c,
    }));

    // 最近 14 天每日下载量
    const startDate = localDateString(13);
    const dailyRows = all<DailyRow>(
      `SELECT date(completed_at, 'localtime') AS d, COUNT(*) AS c, SUM(file_size_bytes) AS b
       FROM tasks
       WHERE status = 'completed' AND completed_at IS NOT NULL
         AND date(completed_at, 'localtime') >= ?
       GROUP BY d ORDER BY d ASC`,
      startDate,
    );
    const dailyMap = new Map<string, { count: number; bytes: number }>();
    for (const row of dailyRows) {
      dailyMap.set(row.d, { count: row.c, bytes: row.b ?? 0 });
    }
    const dailyDownloads: { date: string; count: number; bytes: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = localDateString(i);
      const entry = dailyMap.get(d);
      dailyDownloads.push({ date: d, count: entry?.count ?? 0, bytes: entry?.bytes ?? 0 });
    }

    const recentRows = all<RecentRow>(
      `SELECT ${RECENT_COLUMNS} FROM tasks ORDER BY updated_at DESC LIMIT 8`,
    );
    const recentTasks = recentRows.map(rowToTask);

    return {
      todayTasks,
      completed,
      downloading,
      failed,
      totalBytes,
      totalTasks,
      successRate,
      byPlatform,
      dailyDownloads,
      recentTasks,
    };
  },
};
