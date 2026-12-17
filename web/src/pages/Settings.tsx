import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { useTheme, type Theme } from '@/hooks/useTheme';
import { cn } from '@/lib/cn';
import type { Settings as SettingsType, SystemStatus } from '@/lib/types';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { WechatMode } from '@/components/WechatMode';
import { Spinner } from '@/components/ui/Spinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { BilibiliAuthSettings } from '@/features/settings/BilibiliAuthSettings';
import { DouyinAuthSettings } from '@/features/settings/DouyinAuthSettings';
import { InstagramAuthSettings } from '@/features/settings/InstagramAuthSettings';
import { SystemSettings } from '@/features/settings/SystemSettings';
import { Section, Field } from '@/features/settings/fields';

const QUALITY_OPTIONS = [
  { value: 'best', label: '最佳画质' },
  { value: '2160p60', label: '2160p 60fps (4K)' },
  { value: '2160p', label: '2160p (4K)' },
  { value: '1440p60', label: '1440p 60fps (2K)' },
  { value: '1440p', label: '1440p (2K)' },
  { value: '1080p60', label: '1080p 60fps' },
  { value: '1080p', label: '1080p' },
  { value: '720p60', label: '720p 60fps' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
  { value: 'audio only', label: '仅音频' },
];

const FORMAT_OPTIONS = [
  { value: 'mp4', label: 'MP4' },
  { value: 'webm', label: 'WebM' },
  { value: 'm4a', label: 'M4A (音频)' },
  { value: 'mp3', label: 'MP3 (音频)' },
];

const AUDIO_FORMATS = new Set(['m4a', 'mp3']);

const CONCURRENT_OPTIONS = [1, 2, 3, 5, 10].map((n) => ({ value: String(n), label: `${n} 个任务` }));

const RETRY_OPTIONS = [0, 1, 2, 3, 5].map((n) => ({ value: String(n), label: `${n} 次` }));

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
];

export default function Settings() {
  const { toast } = useToast();
  const { theme: localTheme, setTheme } = useTheme();
  const [settings, setSettings] = useState<SettingsType | null>(null);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [maxSpeedMB, setMaxSpeedMB] = useState('0');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [systemError, setSystemError] = useState<string | null>(null);

  const loadSettings = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    try {
      const s = await api.getSettings(signal);
      setSettings(s);
      setMaxSpeedMB(s.maxSpeedBytesPerSec > 0 ? String(s.maxSpeedBytesPerSec / 1024 / 1024) : '0');
      setTheme(s.theme);
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        setLoadError(err instanceof Error ? err.message : '设置加载失败');
      }
    }
  }, [setTheme]);

  const loadSystem = useCallback(async (signal?: AbortSignal) => {
    setSystemError(null);
    try {
      setSystem(await api.system(signal));
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        setSystemError(err instanceof Error ? err.message : '系统状态加载失败');
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSettings(controller.signal);
    void loadSystem(controller.signal);
    return () => controller.abort();
  }, [loadSettings, loadSystem]);

  function patch(p: Partial<SettingsType>) {
    setSettings((prev) => (prev ? { ...prev, ...p } : prev));
  }

  function changeQuality(value: string) {
    if (!settings) return;
    const audioOnly = value === 'audio only';
    const compatibleFormat = audioOnly
      ? (AUDIO_FORMATS.has(settings.downloadFormat) ? settings.downloadFormat : 'm4a')
      : (AUDIO_FORMATS.has(settings.downloadFormat) ? 'mp4' : settings.downloadFormat);
    patch({ downloadQuality: value, downloadFormat: compatibleFormat });
  }

  async function save() {
    if (!settings) return;
    setSaving(true);
    try {
      const mb = parseFloat(maxSpeedMB);
      const bytes = Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1024 * 1024) : 0;
      const next = await api.updateSettings({ ...settings, maxSpeedBytesPerSec: bytes, theme: localTheme });
      setSettings(next);
      setTheme(next.theme);
      void loadSystem();
      toast('success', '设置已保存');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  if (!settings) {
    if (loadError) {
      return (
        <EmptyState
          icon="!"
          title="设置加载失败"
          description={loadError}
          action={<Button size="sm" onClick={() => void loadSettings()}>重新加载</Button>}
        />
      );
    }
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }

  const forceMp4 = settings.wechatCompatible && settings.downloadQuality !== 'audio only';
  return (
    <div className="animate-fade-in">
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="下载设置">
          <Field label="默认下载质量" htmlFor="settings-download-quality">
            <Select id="settings-download-quality" value={settings.downloadQuality} onChange={changeQuality} options={QUALITY_OPTIONS} />
          </Field>
          <Field label="默认文件格式" htmlFor="settings-download-format">
            <Select
              id="settings-download-format"
              value={forceMp4 ? 'mp4' : settings.downloadFormat}
              disabled={forceMp4}
              onChange={(v) => patch({ downloadFormat: v })}
              options={FORMAT_OPTIONS.filter((option) =>
                settings.downloadQuality === 'audio only'
                  ? AUDIO_FORMATS.has(option.value)
                  : !AUDIO_FORMATS.has(option.value),
              )}
            />
          </Field>
          <WechatMode
            id="settings-wechat-compatible"
            checked={settings.wechatCompatible}
            onChange={(wechatCompatible) => patch({ wechatCompatible })}
            disabled={saving}
            hint="新视频默认保存为 MP4（H.264 + AAC），可在下载时单独更改。仅音频不受影响。"
          />
          {settings.wechatCompatible && system && (!system.ffmpegAvailable || !system.ffprobeAvailable) && (
            <p role="alert" className="-mt-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
              未检测到 {system.ffmpegAvailable ? 'FFprobe' : 'FFmpeg'}，请安装完整的 FFmpeg 工具包后再下载。
            </p>
          )}
          <Field label="最大并发任务" htmlFor="settings-max-concurrent" hint="超过并发限制的任务将进入等待队列">
            <Select
              id="settings-max-concurrent"
              value={String(settings.maxConcurrent)}
              onChange={(v) => patch({ maxConcurrent: parseInt(v, 10) })}
              options={CONCURRENT_OPTIONS}
            />
          </Field>
          <Field label="默认保存目录" htmlFor="settings-save-dir">
            <input id="settings-save-dir" className="input" value={settings.saveDir} onChange={(e) => patch({ saveDir: e.target.value })} />
          </Field>
        </Section>

        <div className="flex flex-col gap-4">
          <Section title="网络设置">
            <Field label="最大下载速度（MB/s）" htmlFor="settings-max-speed" hint="0 表示不限速">
              <input
                id="settings-max-speed"
                type="number"
                min="0"
                step="0.5"
                className="input"
                value={maxSpeedMB}
                onChange={(e) => setMaxSpeedMB(e.target.value)}
              />
            </Field>
            <Field label="请求超时时间（秒）" htmlFor="settings-request-timeout">
              <input
                id="settings-request-timeout"
                type="number"
                min="5"
                className="input"
                value={settings.requestTimeoutSec}
                onChange={(e) => patch({ requestTimeoutSec: parseInt(e.target.value, 10) || 30 })}
              />
            </Field>
            <Field label="自动重试次数" htmlFor="settings-auto-retry">
              <Select id="settings-auto-retry" value={String(settings.autoRetry)} onChange={(v) => patch({ autoRetry: parseInt(v, 10) })} options={RETRY_OPTIONS} />
            </Field>
          </Section>

          <Section title="外观">
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="主题">
              {THEMES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTheme(t.value)}
                  aria-pressed={localTheme === t.value}
                  className={cn(
                    'rounded-xl border px-3 py-2.5 text-sm font-medium transition',
                    localTheme === t.value
                      ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/50 dark:text-brand-300'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </Section>
        </div>

        <BilibiliAuthSettings loadSystem={loadSystem} />

        <DouyinAuthSettings loadSystem={loadSystem} />

        <InstagramAuthSettings loadSystem={loadSystem} system={system} />

        <SystemSettings system={system} systemError={systemError} loadSystem={loadSystem} />
      </div>

      <div className="mt-4 flex justify-end">
        <Button loading={saving} onClick={() => void save()} size="lg">
          保存设置
        </Button>
      </div>
    </div>
  );
}
