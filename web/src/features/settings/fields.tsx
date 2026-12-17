import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card min-w-0 p-5">
      <h3 className="mb-4 text-sm font-semibold">{title}</h3>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-slate-300">{label}</label>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </div>
  );
}

export function Row({ label, value, valueClass, mono }: { label: string; value: string; valueClass?: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-slate-500 dark:text-slate-400">{label}</span>
      <span className={cn('truncate text-right font-medium', mono && 'font-mono text-xs', valueClass)}>{value}</span>
    </div>
  );
}
