import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { TaskStatus } from '@/lib/types';
import { TASK_STATUS_LABELS } from '@/lib/types';

type Tone = 'slate' | 'blue' | 'green' | 'amber' | 'rose' | 'violet' | 'cyan';

const tones: Record<Tone, string> = {
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  blue: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  green: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  rose: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  violet: 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
  cyan: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300',
};

const STATUS_TONE: Record<TaskStatus, Tone> = {
  waiting: 'slate',
  parsing: 'blue',
  downloading: 'cyan',
  paused: 'amber',
  completed: 'green',
  failed: 'rose',
  cancelled: 'slate',
};

const STATUS_DOT: Record<TaskStatus, string> = {
  waiting: 'bg-slate-400',
  parsing: 'bg-blue-500',
  downloading: 'bg-cyan-500 animate-pulse-soft',
  paused: 'bg-amber-500',
  completed: 'bg-emerald-500',
  failed: 'bg-rose-500',
  cancelled: 'bg-slate-400',
};

export function Badge({ tone = 'slate', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium', tones[tone], className)}>
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]}>
      <span className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[status])} />
      {TASK_STATUS_LABELS[status]}
    </Badge>
  );
}
