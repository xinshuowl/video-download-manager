import { all, run, type SqlValue } from '../lib/db';
import type { HistoryResult } from '../types';
import { COLUMNS, rowToTask, type TaskRow } from './taskRepository';
export type { HistoryResult } from '../types';

export interface HistoryQuery {
  search?: string;
  platform?: string;
  status?: string;
  sort?: 'createdAt' | 'fileSize' | 'completedAt';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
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

    const rows = all<TaskRow>(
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
