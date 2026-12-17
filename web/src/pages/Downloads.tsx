import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { usePolling } from '@/hooks/usePolling';
import type { Task } from '@/lib/types';
import { TaskItem } from '@/components/TaskItem';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';

export default function Downloads() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ downloading: 0, queued: 0 });
  const pageSize = 50;
  const requestSequence = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    activeRequest.current = controller;
    try {
      const res = await api.listTasks(controller.signal, { page, pageSize });
      if (requestSequence.current !== sequence) return;
      setPage(res.page);
      setTotal(res.total);
      setCounts(res.counts);
      setTasks(res.items);
      setLoadError(null);
    } catch (err) {
      if (requestSequence.current === sequence && (!(err instanceof Error) || err.name !== 'AbortError')) {
        setLoadError(err instanceof Error ? err.message : '下载任务加载失败');
      }
    } finally {
      if (requestSequence.current === sequence) {
        activeRequest.current = null;
        setLoaded(true);
      }
    }
  }, [page]);

  usePolling(load, !loaded || counts.downloading + counts.queued > 0 ? 1500 : 10000, true, page);
  useEffect(() => () => activeRequest.current?.abort(), []);

  async function act(fn: () => Promise<unknown>, successMsg: string) {
    try {
      await fn();
      toast('success', successMsg);
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : '操作失败');
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await act(() => api.deleteTask(deleteTarget.id), '任务已删除');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const activeCount = counts.downloading;
  const queuedCount = counts.queued;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            下载中 <span className="font-semibold text-slate-800 dark:text-slate-100">{activeCount}</span> · 排队中{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-100">{queuedCount}</span>
          </p>
        </div>
        <Button size="sm" onClick={() => navigate('/')}>+ 新建下载</Button>
      </div>

      {loadError && tasks.length > 0 && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <span>刷新失败：{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>重试</Button>
        </div>
      )}

      {!loaded ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : loadError && tasks.length === 0 ? (
        <EmptyState
          icon="!"
          title="下载任务加载失败"
          description={loadError}
          action={<Button size="sm" onClick={() => void load()}>重新加载</Button>}
        />
      ) : tasks.length === 0 ? (
        <EmptyState
          icon="📥"
          title="暂无下载任务"
          description="粘贴一个视频链接开始你的第一个下载"
          action={<Button size="sm" onClick={() => navigate('/')}>前往首页</Button>}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {tasks.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              onPause={(task) => void act(() => api.pauseTask(task.id), '已暂停')}
              onResume={(task) => void act(() => api.resumeTask(task.id), '已继续下载')}
              onCancel={(task) => void act(() => api.cancelTask(task.id), '已取消')}
              onRetry={(task) => void act(() => api.retryTask(task.id), '已重新加入队列')}
              onDelete={setDeleteTarget}
            />
          ))}
        </div>
      )}

      {pages > 1 && (
        <nav aria-label="下载任务分页" className="mt-5 flex items-center justify-between gap-3">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>上一页</Button>
          <span className="text-sm text-slate-500">第 {page} / {pages} 页 · 共 {total} 个任务</span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>下一页</Button>
        </nav>
      )}

      <Modal open={deleteTarget !== null} onClose={() => setDeleteTarget(null)} title="删除任务">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          确定删除任务「{deleteTarget?.title}」吗？此操作仅删除任务记录，不会删除已下载的文件。
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
            取消
          </Button>
          <Button variant="danger" loading={deleting} onClick={() => void confirmDelete()}>
            删除任务
          </Button>
        </div>
      </Modal>
    </div>
  );
}
