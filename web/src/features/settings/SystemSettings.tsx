import { formatBytes } from '@/lib/format';
import type { SystemStatus } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { Section, Row } from './fields';

export function SystemSettings({ system, systemError, loadSystem }: { system: SystemStatus | null; systemError: string | null; loadSystem: () => Promise<void> }) {
  return (
    <Section title="系统">
      <div className="flex flex-col gap-3 text-sm">
        <Row label="当前版本" value={system ? `v${system.version}` : '…'} />
        <Row
          label="数据库状态"
          value={system ? (system.dbStatus === 'ok' ? '正常' : '异常') : '…'}
          valueClass={system?.dbStatus === 'ok' ? 'text-emerald-500' : 'text-rose-500'}
        />
        <Row label="数据库路径" value={system?.dbPath ?? '…'} mono />
        <Row
          label="下载目录状态"
          value={system ? (system.downloadDirStatus === 'ok' ? '可写' : '异常') : '…'}
          valueClass={system?.downloadDirStatus === 'ok' ? 'text-emerald-500' : 'text-rose-500'}
        />
        <Row label="磁盘剩余空间" value={system ? formatBytes(system.diskFreeBytes) : '…'} />
        <Row label="磁盘总空间" value={system ? formatBytes(system.diskTotalBytes) : '…'} />
        <Row label="任务总数" value={system ? String(system.taskCount) : '…'} />
        <Row label="打开文件夹" value={system ? (system.canOpenFileManager ? '可用' : '不可用') : '…'} />
        <Row
          label="yt-dlp"
          value={system ? (system.ytdlpAvailable ? '可用' : '不可用') : '…'}
          valueClass={system ? (system.ytdlpAvailable ? 'text-emerald-500' : 'text-rose-500') : undefined}
        />
        <Row
          label="FFmpeg"
          value={system ? (system.ffmpegAvailable ? '可用' : '不可用') : '…'}
          valueClass={system ? (system.ffmpegAvailable ? 'text-emerald-500' : 'text-rose-500') : undefined}
        />
        <Row
          label="平台访问代理（YTDLP_PROXY）"
          value={system ? (system.proxyConfigured ? '已配置' : '未配置') : '…'}
          valueClass={system ? (system.proxyConfigured ? 'text-emerald-500' : 'text-slate-500') : undefined}
        />
        <Row
          label="Bilibili 登录配置"
          value={system ? (system.bilibiliAuthConfigured ? '已保存（解析时验证）' : '未配置') : '…'}
          valueClass={system ? 'text-amber-500' : undefined}
        />
        <Row
          label="Instagram 登录配置"
          value={system ? (system.instagramAuthConfigured ? '已保存（解析时验证）' : '未配置') : '…'}
          valueClass={system ? 'text-amber-500' : undefined}
        />
        <Row
          label="抖音登录配置"
          value={system ? (system.douyinAuthConfigured ? '已保存（解析时验证）' : '未配置') : '…'}
          valueClass={system ? 'text-amber-500' : undefined}
        />
        {systemError && (
          <div role="alert" className="flex items-center justify-between gap-3 text-rose-500">
            <span>{systemError}</span>
            <Button size="sm" variant="outline" onClick={() => void loadSystem()}>重试</Button>
          </div>
        )}
      </div>
    </Section>
  );
}
