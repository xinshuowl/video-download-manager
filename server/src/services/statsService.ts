import { all, get, type SqlValue } from '../lib/db';
import type { DashboardStats, Platform } from '../types';
import { PLATFORM_NAMES } from '../types';
import { COLUMNS as RECENT_COLUMNS, rowToTask, type TaskRow } from './taskRepository';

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

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const todayTasks = count(
      'SELECT COUNT(*) AS c FROM tasks WHERE created_at >= ? AND created_at < ?',
      today.toISOString(), tomorrow.toISOString(),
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
    const startTime = new Date(today);
    startTime.setDate(startTime.getDate() - 13);
    const dailyRows = all<DailyRow>(
      `SELECT date(completed_at, 'localtime') AS d, COUNT(*) AS c, SUM(file_size_bytes) AS b
       FROM tasks
       WHERE status = 'completed' AND completed_at IS NOT NULL
          AND completed_at >= ? AND completed_at < ?
       GROUP BY d ORDER BY d ASC`,
      startTime.toISOString(), tomorrow.toISOString(),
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

    const recentRows = all<TaskRow>(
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
