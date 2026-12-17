import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import type { Task } from '@/lib/types';
import { PLATFORM_NAMES } from '@/lib/types';
import { formatBytes, formatDateTime } from '@/lib/format';
import { Thumbnail } from '@/components/ui/Thumbnail';
import { PlatformBadge } from '@/components/PlatformBadge';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';

const PLATFORM_OPTIONS = [
  { value: 'all', label: '全部平台' },
  ...Object.entries(PLATFORM_NAMES)
    .filter(([k]) => k !== 'unknown')
    .map(([value, label]) => ({ value, label })),
];

const STATUS_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'completed', label: '已完成' },
  { value: 'failed', label: '失败' },
  { value: 'cancelled', label: '已取消' },
];

const SORT_OPTIONS = [
  { value: 'createdAt', label: '按时间' },
  { value: 'fileSize', label: '按文件大小' },
  { value: 'completedAt', label: '按完成时间' },
];

export default function History() {
  const { toast } = useToast();
  const [items, setItems] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [platform, setPlatform] = useState('all');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('createdAt');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ type: 'record' | 'file' | 'clear'; task?: Task } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [canOpenFileManager, setCanOpenFileManager] = useState(false);
  const requestSequence = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    activeRequest.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.history({ search: debouncedSearch, platform, status, sort, order, page, pageSize }, controller.signal);
      if (requestSequence.current !== sequence) return;
      const lastPage = Math.max(1, Math.ceil(res.total / pageSize));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      if (requestSequence.current === sequence && (!(err instanceof Error) || err.name !== 'AbortError')) {
        setLoadError(err instanceof Error ? err.message : '加载历史失败');
      }
    } finally {
      if (requestSequence.current === sequence) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  }, [debouncedSearch, platform, status, sort, order, page, pageSize]);

  useEffect(() => {
    void load();
    return () => activeRequest.current?.abort();
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    api.system(controller.signal)
      .then((system) => setCanOpenFileManager(system.canOpenFileManager))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const pages = Math.max(1, Math.ceil(total / pageSize));

  async function doConfirm() {
    if (!confirm || confirming) return;
    setConfirming(true);
    try {
      if (confirm.type === 'record' && confirm.task) {
        await api.deleteHistory(confirm.task.id);
        toast('success', '历史记录已删除（文件已保留）');
      } else if (confirm.type === 'file' && confirm.task) {
        await api.deleteTaskFile(confirm.task.id);
        toast('success', '文件已删除（记录已保留）');
      } else if (confirm.type === 'clear') {
        await api.clearHistory();
        toast('success', '历史记录已清空（文件已保留）');
      }
      setConfirm(null);
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : '操作失败');
    } finally {
      setConfirming(false);
    }
  }

  function openFolder(t: Task) {
    if (!t.filePath) return;
    api
      .openFolder(t.id)
      .then(() => undefined)
      .catch(() => toast('error', '无法打开文件夹'));
  }

  return (
    <div className="animate-fade-in">
      {/* 筛选栏 */}
      <div className="card mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="搜索视频名称或链接…"
              className="input pl-9"
              aria-label="搜索"
            />
            <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path strokeLinecap="round" d="M20 20l-3-3" />
            </svg>
          </div>
          <Select
            ariaLabel="筛选平台"
            value={platform}
            onChange={(value) => {
              setPlatform(value);
              setPage(1);
            }}
            options={PLATFORM_OPTIONS}
          />
          <Select
            ariaLabel="筛选任务状态"
            value={status}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            options={STATUS_OPTIONS}
          />
          <div className="flex gap-2">
            <Select ariaLabel="排序字段" value={sort} onChange={(v) => { setSort(v); setPage(1); }} options={SORT_OPTIONS} className="flex-1" />
            <button
              type="button"
              onClick={() => {
                setOrder((o) => (o === 'desc' ? 'asc' : 'desc'));
                setPage(1);
              }}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              title={order === 'desc' ? '降序' : '升序'}
              aria-label={`当前${order === 'desc' ? '降序' : '升序'}，点击切换`}
            >
              <svg className={`h-4 w-4 transition-transform ${order === 'desc' ? '' : 'rotate-180'}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14m0 0l-5-5m5 5l5-5" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* 列表 */}
      {loadError && items.length > 0 && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <span>刷新失败：{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>重试</Button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : loadError && items.length === 0 ? (
        <EmptyState
          icon="!"
          title="历史记录加载失败"
          description={loadError}
          action={<Button size="sm" onClick={() => void load()}>重新加载</Button>}
        />
      ) : items.length === 0 ? (
        <EmptyState icon="🗂️" title="暂无历史记录" description="完成的下载任务会显示在这里" />
      ) : (
        <div className="flex flex-col gap-3">
          {items.map((t) => (
            <div key={t.id} className="card p-4">
              <div className="flex gap-3 sm:gap-4">
                <Thumbnail src={t.thumbnail} platform={t.platform} title={t.title} className="h-14 w-24 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 truncate text-sm font-semibold" title={t.title}>
                      {t.title}
                    </h3>
                    <StatusBadge status={t.status} />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <PlatformBadge platform={t.platform} name={t.platformName} />
                    {t.wechatCompatible && !t.simulated && t.status === 'completed' && <span>微信兼容 · MP4</span>}
                    <span>{formatBytes(t.fileSizeBytes) ?? '—'}</span>
                    <span>{formatDateTime(t.completedAt ?? t.createdAt)}</span>
                  </div>
                  {t.filePath && (
                    <p className="mt-1.5 truncate text-xs text-slate-400" title={t.filePath}>
                      📁 {t.filePath}
                    </p>
                  )}
                  {t.status === 'failed' && t.error && <p className="mt-1 text-xs text-rose-500">失败原因：{t.error}</p>}
                </div>
                <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row sm:items-center">
                  {t.filePath && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void api.downloadFile(t.id).then(
                          () => toast('success', '文件下载已开始'),
                          (error: unknown) => toast('error', error instanceof Error ? error.message : '下载文件失败'),
                        );
                      }}
                    >
                      下载文件
                    </Button>
                  )}
                  {t.filePath && canOpenFileManager && (
                    <Button size="sm" variant="outline" onClick={() => openFolder(t)}>
                      打开文件夹
                    </Button>
                  )}
                  {t.filePath && (
                    <Button size="sm" variant="ghost" onClick={() => setConfirm({ type: 'file', task: t })}>
                      删除文件
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" className="text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setConfirm({ type: 'record', task: t })}>
                    删除记录
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 分页 */}
      {total > 0 && (
        <div className="mt-5 flex items-center justify-between">
          <Button size="sm" variant="ghost" onClick={() => setConfirm({ type: 'clear' })}>
            清空历史
          </Button>
          {total > pageSize && (
            <div className="flex items-center gap-2 text-sm">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                上一页
              </Button>
              <span className="text-slate-500">
                {page} / {pages}
              </span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                下一页
              </Button>
            </div>
          )}
        </div>
      )}

      <Modal open={confirm !== null} onClose={() => setConfirm(null)} title="确认操作">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {confirm?.type === 'record' && `删除历史记录「${confirm.task?.title}」？此操作不会删除实际视频文件。`}
          {confirm?.type === 'file' && `删除文件「${confirm.task?.title}」？此操作会永久删除磁盘上的文件，但保留历史记录。`}
          {confirm?.type === 'clear' && '清空全部历史记录？此操作不会删除任何已下载的视频文件。'}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            取消
          </Button>
          <Button variant="danger" loading={confirming} onClick={() => void doConfirm()}>
            确认
          </Button>
        </div>
      </Modal>
    </div>
  );
}
