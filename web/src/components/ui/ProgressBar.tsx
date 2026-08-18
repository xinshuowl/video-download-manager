import { cn } from '@/lib/cn';

interface ProgressBarProps {
  /** 0..100，null 表示未知进度 */
  value: number | null;
  className?: string;
  indeterminate?: boolean;
}

export function ProgressBar({ value, className, indeterminate = false }: ProgressBarProps) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-label="下载进度"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null || indeterminate ? undefined : pct}
      aria-busy={indeterminate || value === null}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800', className)}
    >
      {indeterminate || value === null ? (
        <div
          className="h-full w-1/2 rounded-full bg-gradient-to-r from-brand-500 to-violet-500 animate-shimmer"
          style={{ backgroundSize: '200% 100%' }}
        />
      ) : (
        <div
          className="h-full rounded-full bg-gradient-to-r from-brand-500 to-violet-500 transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      )}
    </div>
  );
}
