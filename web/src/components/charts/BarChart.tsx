import { formatBytes } from '@/lib/format';

export interface BarDatum {
  label: string;
  value: number;
  color: string;
}

/** 水平条形图（用于各平台下载数量）。 */
export function BarChart({ data, unit = 'count' }: { data: BarDatum[]; unit?: 'count' | 'bytes' }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  if (data.length === 0) {
    return <div className="py-8 text-center text-sm text-slate-400">暂无数据</div>;
  }
  return (
    <div className="flex flex-col gap-3">
      {data.map((d) => (
        <div key={d.label} className="flex items-center gap-3">
          <span className="w-20 shrink-0 truncate text-sm text-slate-600 dark:text-slate-300">{d.label}</span>
          <div className="h-6 flex-1 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800">
            <div
              className="flex h-full items-center justify-end rounded-lg pr-2 text-xs font-medium text-white transition-[width] duration-700"
              style={{ width: `${Math.max(4, (d.value / max) * 100)}%`, backgroundColor: d.color }}
            >
              {d.value > 0 && <span>{unit === 'bytes' ? formatBytes(d.value) : d.value}</span>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
