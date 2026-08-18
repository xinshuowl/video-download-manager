import type { Platform } from '@/lib/types';
import { cn } from '@/lib/cn';

const STYLES: Record<Platform, { dot: string; badge: string }> = {
  youtube: { dot: 'bg-red-600', badge: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300' },
  bilibili: { dot: 'bg-pink-500', badge: 'bg-pink-50 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300' },
  vimeo: { dot: 'bg-sky-500', badge: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
  x: { dot: 'bg-slate-800', badge: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
  tiktok: { dot: 'bg-cyan-500', badge: 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300' },
  douyin: { dot: 'bg-rose-500', badge: 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200' },
  instagram: { dot: 'bg-fuchsia-500', badge: 'bg-fuchsia-50 text-fuchsia-700 dark:bg-fuchsia-950/60 dark:text-fuchsia-300' },
  unknown: { dot: 'bg-slate-500', badge: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
};

export function PlatformBadge({ platform, name, className }: { platform: Platform; name: string; className?: string }) {
  const style = STYLES[platform] ?? STYLES.unknown;
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium', style.badge, className)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', style.dot)} />
      {name}
    </span>
  );
}
