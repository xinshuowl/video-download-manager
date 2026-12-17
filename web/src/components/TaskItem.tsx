import type { Task } from '@/lib/types';
import { formatBytes, formatEta, formatSpeed, formatDateTime } from '@/lib/format';
import { Thumbnail } from '@/components/ui/Thumbnail';
import { PlatformBadge } from '@/components/PlatformBadge';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';

interface TaskItemProps {
  task: Task;
  onPause: (t: Task) => void;
  onResume: (t: Task) => void;
  onCancel: (t: Task) => void;
  onRetry: (t: Task) => void;
  onDelete: (t: Task) => void;
}

export function TaskItem({ task, onPause, onResume, onCancel, onRetry, onDelete }: TaskItemProps) {
  const isDownloading = task.status === 'downloading';
  const isParsing = task.status === 'parsing';
  const isPaused = task.status === 'paused';
  const isWaiting = task.status === 'waiting';
  const isFailed = task.status === 'failed';

  const downloadedText = `${formatBytes(task.downloadedBytes)}${task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : ''}`;

  return (
    <div className="card p-4">
      <div className="flex gap-3 sm:gap-4">
        <Thumbnail
          src={task.thumbnail}
          platform={task.platform}
          title={task.title}
          className="h-16 w-28 shrink-0 rounded-lg sm:h-20 sm:w-36"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={task.status} />
                {task.retryCount > 0 && isFailed === false && (
                  <span className="text-xs text-slate-400">第 {task.retryCount + 1} 次尝试</span>
                )}
              </div>
              <h3 className="mt-1.5 truncate text-sm font-semibold sm:text-base" title={task.title}>
                {task.title}
              </h3>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {isDownloading && (
                <>
                  <Button size="sm" variant="outline" onClick={() => onPause(task)}>
                    暂停
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onCancel(task)}>
                    取消
                  </Button>
                </>
              )}
              {isPaused && (
                <>
                  <Button size="sm" onClick={() => onResume(task)}>
                    继续
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onCancel(task)}>
                    取消
                  </Button>
                </>
              )}
              {(isWaiting || isParsing) && (
                <Button size="sm" variant="ghost" onClick={() => onCancel(task)}>
                  取消
                </Button>
              )}
              {isFailed && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => onRetry(task)}>
                    重试
                  </Button>
                </>
              )}
              {(isPaused || isWaiting || isParsing || isFailed) && (
                <Button size="sm" variant="ghost" className="text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => onDelete(task)}>
                  删除
                </Button>
              )}
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <PlatformBadge platform={task.platform} name={task.platformName} />
            <span>{task.qualityLabel}</span>
            {task.wechatCompatible && !task.simulated && <span>微信兼容</span>}
            {task.fileSizeText && task.fileSizeText !== '未知' && <span>{task.fileSizeText}</span>}
            <span className="hidden sm:inline">创建于 {formatDateTime(task.createdAt)}</span>
          </div>

          {/* 进度区 */}
          <div className="mt-3">
            {isParsing && (
              <div className="flex items-center gap-2 text-sm text-blue-500">
                <Spinner className="h-4 w-4" /> 正在解析视频信息…
              </div>
            )}
            {isWaiting && <div className="text-sm text-slate-400">等待下载中…</div>}
            {isFailed && (
              <div className="text-sm text-rose-500">失败原因：{task.error ?? '下载失败'}</div>
            )}
            {(isDownloading || isPaused) && (
              <>
                <div className="mb-1.5 flex items-center justify-between text-sm">
                  <span className="font-semibold tabular-nums text-brand-600 dark:text-brand-400">
                    {task.progress !== null ? `${Math.floor(task.progress)}%` : '…'}
                  </span>
                  <span className="text-xs text-slate-400">{downloadedText}</span>
                </div>
                <ProgressBar value={task.progress} indeterminate={isDownloading && task.progress <= 0} />
                <div className="mt-1.5 flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                  {isDownloading ? (
                    <>
                      {task.phase === 'processing' ? (
                        <span>{task.wechatCompatible ? '正在准备微信兼容视频…' : '正在合并或转换格式…'}</span>
                      ) : <>
                        <span>速度：<span className="font-medium text-slate-700 dark:text-slate-200">{formatSpeed(task.speedBytesPerSec)}</span></span>
                        <span>剩余时间：<span className="font-medium text-slate-700 dark:text-slate-200">{formatEta(task.etaSeconds)}</span></span>
                      </>}
                    </>
                  ) : (
                    <span>已暂停 · 已下载 {formatBytes(task.downloadedBytes)}</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
