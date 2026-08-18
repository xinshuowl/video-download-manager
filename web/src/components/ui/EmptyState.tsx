import type { ReactNode } from 'react';

export function EmptyState({ icon = '📭', title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center animate-fade-in">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-3xl dark:bg-slate-800">{icon}</div>
      <div className="text-base font-semibold text-slate-700 dark:text-slate-200">{title}</div>
      {description && <div className="max-w-sm text-sm text-slate-500 dark:text-slate-400">{description}</div>}
      {action}
    </div>
  );
}
