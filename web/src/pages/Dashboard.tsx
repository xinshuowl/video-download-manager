import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { usePolling } from '@/hooks/usePolling';
import type { DashboardStats, Platform } from '@/lib/types';
import { formatBytes, timeAgo } from '@/lib/format';
import { BarChart, type BarDatum } from '@/components/charts/BarChart';
import { AreaChart } from '@/components/charts/AreaChart';
import { DonutChart } from '@/components/charts/DonutChart';
import { Thumbnail } from '@/components/ui/Thumbnail';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Spinner } from '@/components/ui/Spinner';
import { Button } from '@/components/ui/Button';

const PLATFORM_COLORS: Record<Platform, string> = {
  youtube: '#ef4444',
  bilibili: '#ec4899',
  vimeo: '#0ea5e9',
  x: '#334155',
  tiktok: '#06b6d4',
  douyin: '#f43f5e',
  instagram: '#d946ef',
  unknown: '#94a3b8',
};

function StatCard({ label, value, accent, sub }: { label: string; value: string; accent: string; sub?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold ${accent}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-400">{sub}</div>}
    </div>
  );
}

export default function Dashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    try {
      const next = await api.dashboard(controller.signal);
      if (activeRequest.current !== controller) return;
      setStats(next);
      setLoadError(null);
    } catch (err) {
      if (activeRequest.current === controller && (!(err instanceof Error) || err.name !== 'AbortError')) {
        setLoadError(err instanceof Error ? err.message : '统计数据加载失败');
      }
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }, []);

  usePolling(load, 5000);
  useEffect(() => () => activeRequest.current?.abort(), []);

  if (!stats) {
    if (loadError) {
      return (
        <EmptyState
          icon="!"
          title="统计数据加载失败"
          description={loadError}
          action={<Button size="sm" onClick={() => void load()}>重新加载</Button>}
        />
      );
    }
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }

  const platformData: BarDatum[] = stats.byPlatform.map((p) => ({
    label: p.platformName,
    value: p.count,
    color: PLATFORM_COLORS[p.platform] ?? PLATFORM_COLORS.unknown,
  }));

  const dailyData = stats.dailyDownloads.map((d) => ({ label: d.date.slice(5).replace('-', '/'), value: d.count }));

  const cards: { label: string; value: string; accent: string; sub?: string }[] = [
    { label: '今日任务', value: String(stats.todayTasks), accent: 'text-brand-600 dark:text-brand-400' },
    { label: '已完成', value: String(stats.completed), accent: 'text-emerald-600 dark:text-emerald-400' },
    { label: '下载中', value: String(stats.downloading), accent: 'text-cyan-600 dark:text-cyan-400' },
    { label: '失败', value: String(stats.failed), accent: 'text-rose-600 dark:text-rose-400' },
    { label: '累计下载', value: formatBytes(stats.totalBytes), accent: 'text-violet-600 dark:text-violet-400' },
    { label: '累计任务', value: String(stats.totalTasks), accent: 'text-slate-800 dark:text-slate-100' },
  ];

  return (
    <div className="animate-fade-in">
      {loadError && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <span>刷新失败：{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>重试</Button>
        </div>
      )}
      {/* 统计卡片 */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {cards.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {/* 每日下载量 */}
        <div className="card p-5 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold">每日下载量</h3>
            <span className="text-xs text-slate-400">近 14 天</span>
          </div>
          <AreaChart data={dailyData} />
        </div>

        {/* 成功率 */}
        <div className="card flex flex-col items-center justify-center p-5">
          <h3 className="mb-4 self-start text-sm font-semibold">成功率</h3>
          <DonutChart
            value={stats.successRate}
            label="任务成功率"
            sublabel={`${stats.completed} 成功 / ${stats.failed} 失败`}
          />
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {/* 各平台下载数量 */}
        <div className="card p-5">
          <h3 className="mb-4 text-sm font-semibold">各平台下载数量</h3>
          <BarChart data={platformData} />
        </div>

        {/* 最近下载任务 */}
        <div className="card p-5">
          <h3 className="mb-4 text-sm font-semibold">最近下载任务</h3>
          {stats.recentTasks.length === 0 ? (
            <EmptyState icon="🕑" title="暂无任务" />
          ) : (
            <div className="flex flex-col gap-2">
              {stats.recentTasks.map((t) => (
                <div key={t.id} className="flex items-center gap-3 rounded-xl p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <Thumbnail src={t.thumbnail} platform={t.platform} title={t.title} className="h-10 w-16 shrink-0 rounded-md" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium" title={t.title}>
                      {t.title}
                    </div>
                    <div className="text-xs text-slate-400">{timeAgo(t.updatedAt)}</div>
                  </div>
                  <StatusBadge status={t.status} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
