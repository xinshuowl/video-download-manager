import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Link2, Search } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import {
  availableFormatsForResolution,
  formatQualityLabel,
  selectVideoFormat,
  sourceFormatIdForSelection,
} from '@/lib/quality';
import type { FormatOption, Settings, VideoMeta } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Spinner } from '@/components/ui/Spinner';
import { Thumbnail } from '@/components/ui/Thumbnail';
import { PlatformBadge } from '@/components/PlatformBadge';
import { WechatMode } from '@/components/WechatMode';

const AUDIO_EXTS = ['m4a', 'mp3', 'opus', 'aac'];

function estimateSize(meta: VideoMeta, resolution: string, format: string, wechatCompatible: boolean): number | null {
  const isAudio = resolution === 'audio only' || AUDIO_EXTS.includes(format);
  const formats = meta.formats ?? [];
  const sizeOf = (f: FormatOption | undefined) => (f ? f.filesize ?? f.filesizeApprox ?? null : null);
  if (isAudio) {
    const audio = formats
      .filter((f) => f.height === null && f.acodec && (f.ext === format || !AUDIO_EXTS.includes(format)))
      .sort((a, b) => (b.tbr ?? 0) - (a.tbr ?? 0))[0];
    return sizeOf(audio);
  }

  const video = selectVideoFormat(formats, resolution, format, wechatCompatible);
  if (!video) return null;

  const audio = formats.filter((f) => f.height === null && f.acodec).sort((a, b) => (b.tbr ?? 0) - (a.tbr ?? 0))[0];
  const v = sizeOf(video);
  if (video.acodec && video.acodec !== 'none') return v;
  const a = sizeOf(audio);
  if (v && a) return v + a;
  return v ?? a ?? null;
}

function formatValues(meta: VideoMeta, resolution: string): string[] {
  return availableFormatsForResolution(meta.formats ?? [], meta.availableFormats ?? [], resolution);
}

function pickDefaultResolution(resolutions: string[], preferred?: string): string {
  if (preferred && resolutions.includes(preferred)) return preferred;
  if (resolutions.includes('1080p')) return '1080p';
  if (resolutions.includes('best')) return 'best';
  return resolutions[0] ?? 'best';
}

function pickDefaultFormat(meta: VideoMeta, resolution: string, preferred?: string): string {
  const values = formatValues(meta, resolution);
  if (preferred && values.includes(preferred)) return preferred;
  const fallback = resolution === 'audio only' ? 'm4a' : 'mp4';
  return values.includes(fallback) ? fallback : values[0];
}

export default function Home() {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [url, setUrl] = useState('');
  const [parsing, setParsing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsReady, setSettingsReady] = useState(false);
  const [resolution, setResolution] = useState('best');
  const [format, setFormat] = useState('mp4');
  const [wechatMode, setWechatMode] = useState(false);
  const [saveDir, setSaveDir] = useState('');
  const parseSequence = useRef(0);
  const activeParse = useRef<{ sequence: number; url: string; controller: AbortController } | null>(null);
  const addInFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    api
      .getSettings(controller.signal)
      .then((s) => {
        if (!active) return;
        setSettings(s);
        setSaveDir(s.saveDir);
      })
      .catch((err) => {
        if (active && (!(err instanceof Error) || err.name !== 'AbortError')) {
          const reason = err instanceof ApiError ? err.message : '默认设置读取失败';
          toast('error', `${reason}，将使用内置默认值`);
        }
      })
      .finally(() => {
        if (active) setSettingsReady(true);
      });
    return () => {
      active = false;
      controller.abort();
      activeParse.current?.controller.abort();
    };
  }, [toast]);

  const formatOptions = useMemo(() => {
    return meta ? formatValues(meta, resolution).map((ext) => ({ value: ext, label: ext.toUpperCase() })) : [];
  }, [meta, resolution]);

  const resolutionOptions = useMemo(() => {
    const res = meta?.availableResolutions ?? [];
    return res.map((r) => ({ value: r, label: formatQualityLabel(r) }));
  }, [meta]);

  const wechatCompatible = wechatMode && resolution !== 'audio only';
  const outputFormat = wechatCompatible ? 'mp4' : format;
  const selectedSize = meta ? estimateSize(meta, resolution, outputFormat, wechatCompatible) : null;

  async function handleParse(inputUrl?: string) {
    const target = (inputUrl ?? url).trim();
    if (!target) {
      toast('error', '请输入视频链接');
      return;
    }
    if (!settingsReady) return;
    if (activeParse.current?.url === target) return;

    activeParse.current?.controller.abort();
    const controller = new AbortController();
    const sequence = ++parseSequence.current;
    activeParse.current = { sequence, url: target, controller };
    setParsing(true);
    setMeta(null);
    try {
      const m = await api.parse(target, controller.signal);
      if (activeParse.current?.sequence !== sequence) return;
      const r = pickDefaultResolution(m.availableResolutions, settings?.downloadQuality);
      const fmt = pickDefaultFormat(m, r, settings?.downloadFormat);
      const canonicalUrl = m.webpageUrl || target;
      setResolution(r);
      setFormat(fmt);
      setWechatMode(settings?.wechatCompatible ?? false);
      setUrl(canonicalUrl);
      setMeta(m.webpageUrl ? m : { ...m, webpageUrl: canonicalUrl });
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        toast('error', err instanceof ApiError ? err.message : '解析失败，请稍后重试');
      }
    } finally {
      if (activeParse.current?.sequence === sequence) {
        activeParse.current = null;
        setParsing(false);
      }
    }
  }

  function handleResolutionChange(v: string) {
    setResolution(v);
    if (!meta) return;
    const validFormats = formatValues(meta, v);
    if (!validFormats.includes(format)) {
      setFormat(pickDefaultFormat(meta, v, settings?.downloadFormat));
    }
  }

  function handleUrlChange(next: string) {
    setUrl(next);
    const trimmed = next.trim();
    if (activeParse.current && activeParse.current.url !== trimmed) {
      activeParse.current.controller.abort();
      activeParse.current = null;
      parseSequence.current += 1;
      setParsing(false);
    }
    if (meta && trimmed !== meta.webpageUrl.trim()) setMeta(null);
  }

  async function handleAdd() {
    if (!meta || addInFlight.current) return;
    if (url.trim() !== meta.webpageUrl.trim()) {
      setMeta(null);
      toast('error', '链接已更改，请重新解析');
      return;
    }
    addInFlight.current = true;
    setAdding(true);
    try {
      await api.createTask({
        url: meta.webpageUrl,
        resolution,
        format: outputFormat,
        wechatCompatible,
        saveDir,
        sourceFormatId: sourceFormatIdForSelection(meta, resolution, outputFormat, wechatCompatible),
      });
      toast('success', '已加入下载队列');
      navigate('/downloads');
    } catch (err) {
      toast('error', err instanceof ApiError ? err.message : '加入队列失败');
    } finally {
      addInFlight.current = false;
      setAdding(false);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const text = e.dataTransfer.getData('text/plain') || e.dataTransfer.getData('text/uri-list');
    const sharedText = text.trim();
    if (sharedText) {
      handleUrlChange(sharedText);
      void handleParse(sharedText);
    }
  }

  return (
    <div className="mx-auto min-w-0 max-w-5xl animate-fade-in">
      <section aria-labelledby="home-workspace-title">
        <div className="flex flex-col gap-3 border-b border-zinc-200 pb-5 dark:border-zinc-800 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 id="home-workspace-title" className="text-2xl font-semibold text-zinc-950 dark:text-zinc-50">
              在线视频下载管理器
            </h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">统一管理你的在线视频下载任务</p>
          </div>
          <div className="flex max-w-full items-start gap-2 text-xs text-zinc-500 dark:text-zinc-400 sm:max-w-md sm:justify-end sm:text-right">
            <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
            <span className="leading-5">支持 YouTube · Bilibili · Vimeo · X · TikTok · 抖音 · Instagram</span>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'mt-5 rounded-lg border bg-white p-3 shadow-sm transition-colors focus-within:ring-2 focus-within:ring-brand-500/15 dark:bg-zinc-900',
            dragging
              ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/20'
              : 'border-zinc-200 focus-within:border-brand-400 dark:border-zinc-800 dark:focus-within:border-brand-600',
          )}
        >
          <label htmlFor="video-url" className="mb-2 flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
            <Link2 aria-hidden="true" className="h-4 w-4 text-brand-600 dark:text-brand-400" />
            视频链接或分享文案
          </label>
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Link2 aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                id="video-url"
                value={url}
                onChange={(e) => handleUrlChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleParse();
                }}
                placeholder="粘贴视频链接"
                className="input h-11 min-w-0 py-0 pl-9"
                aria-label="视频链接"
              />
            </div>
            <Button
              size="lg"
              loading={parsing}
              disabled={!settingsReady}
              aria-busy={parsing}
              onClick={() => void handleParse()}
              className="h-11 w-full shrink-0 px-5 sm:w-auto"
            >
              <Search aria-hidden="true" className="h-4 w-4" />
              {parsing ? '解析中…' : '解析视频'}
            </Button>
          </div>
          {dragging && (
            <div role="status" className="mt-2 rounded-md bg-brand-50 px-3 py-2 text-center text-xs font-medium text-brand-700 dark:bg-brand-950/50 dark:text-brand-300">
              松开以解析链接
            </div>
          )}
        </div>

        {parsing && (
          <div role="status" aria-live="polite" className="mt-3 flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
            <Spinner className="h-4 w-4" />
            <span>正在获取视频信息…</span>
          </div>
        )}
      </section>

      {/* 预览卡片 */}
      {meta && (
        <div className="card mt-5 overflow-hidden rounded-lg animate-slide-up">
          <div className="grid gap-4 p-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <div className="min-w-0">
              <Thumbnail src={meta.thumbnail} platform={meta.platform} title={meta.title} className="aspect-video w-full rounded-md" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <PlatformBadge platform={meta.platform} name={meta.platformName} />
                <span className="text-xs text-zinc-400">{meta.durationText}</span>
                {meta.simulated && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                    演示模式
                  </span>
                )}
              </div>
              <h2 className="break-words text-base font-semibold leading-6 text-zinc-900 [overflow-wrap:anywhere] dark:text-zinc-100">{meta.title}</h2>
              <p className="mt-1 break-words text-sm text-zinc-500 [overflow-wrap:anywhere] dark:text-zinc-400">作者：{meta.author}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {(meta.availableResolutions ?? []).slice(0, 8).map((r) => (
                  <span
                    key={r}
                    className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                  >
                    {r === 'best' ? '最佳' : formatQualityLabel(r)}
                  </span>
                ))}
              </div>
              {meta.qualityNotice && (
                <p
                  role="status"
                  className="mt-3 break-words rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-left text-xs leading-5 text-amber-800 [overflow-wrap:anywhere] dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  {meta.qualityNotice}
                </p>
              )}
              <div className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-200">
                {selectedSize !== null ? (
                  <>
                    {formatQualityLabel(resolution)} · {outputFormat.toUpperCase()} ·{' '}
                    {wechatCompatible && '源文件约 '}
                    <span className="text-emerald-700 dark:text-emerald-400">{formatBytes(selectedSize)}</span>
                  </>
                ) : (
                  '文件大小未知'
                )}
              </div>
            </div>
          </div>

          <div className="border-t border-zinc-200 bg-zinc-50/80 p-4 dark:border-zinc-800 dark:bg-zinc-950/40">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Select id="download-quality" label="视频质量" value={resolution} onChange={handleResolutionChange} options={resolutionOptions} />
              <Select
                id="download-format"
                label="文件格式"
                value={outputFormat}
                onChange={setFormat}
                disabled={wechatCompatible}
                options={wechatCompatible ? [{ value: 'mp4', label: 'MP4' }] : formatOptions}
              />
              <div className="min-w-0">
                <label htmlFor="download-save-dir" className="mb-1.5 block text-sm font-medium text-zinc-600 dark:text-zinc-300">
                  保存位置
                </label>
                <input
                  id="download-save-dir"
                  value={saveDir}
                  onChange={(e) => setSaveDir(e.target.value)}
                  className="input"
                  placeholder="保存目录"
                />
              </div>
            </div>
            {resolution !== 'audio only' && (
              <div className="mt-4 border-b border-zinc-200 pb-3 dark:border-zinc-800">
                <WechatMode
                  id="download-wechat-compatible"
                  checked={wechatCompatible}
                  onChange={setWechatMode}
                  disabled={adding}
                  hint={meta.simulated ? '演示模式仅预览设置，不执行转码。' : wechatCompatible
                    ? '保存为 MP4（H.264 + AAC）。仅在需要时转码，耗时和文件大小可能增加。'
                    : '输出适合微信分享的 MP4（H.264 + AAC）。'}
                />
              </div>
            )}
            <div className="mt-3 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 break-all text-xs text-zinc-400">
                {settings ? `默认保存目录：${settings.saveDir}` : ''}
              </div>
              <Button loading={adding} onClick={() => void handleAdd()} className="w-full shrink-0 sm:w-auto">
                <Download aria-hidden="true" className="h-4 w-4" />
                加入下载队列
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
