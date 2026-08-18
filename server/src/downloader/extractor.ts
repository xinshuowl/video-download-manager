import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FormatOption, Platform, VideoMeta } from '../types';
import { PLATFORM_NAMES } from '../types';
import { detectPlatform } from '../platforms/platforms';
import { config } from '../config';
import { AppError, httpStatusForErrorCode, mapErrorToCode } from '../lib/errors';
import { formatDuration } from '../lib/format';
import { logger } from '../lib/logger';
import {
  buildAvailableResolutions,
  compareVideoFormats,
  formatQualityValue,
  qualityDimension,
} from '../lib/quality';
import { resolveYtdlp, spawnToFiles, readTail, type YtdlpLocation } from './ytdlp';
import { createYtdlpAuthSession } from './ytdlpAuth';
import { generateSimulatedMeta } from './simulator';
import { getSettings } from '../services/settingsService';
import { getYtdlpAuthConfig, getYtdlpProxy } from '../services/platformAuthService';
import type { TaskController } from './downloadEngine';
import {
  canonicalizeDouyinVideoUrl,
  extractCanonicalDouyinVideoId,
  isDouyinShortUrl,
  resolveDouyinShortUrl,
} from './douyinShortUrl';
import {
  extractDouyinWebInfo,
  type DouyinWebInfo,
} from './douyinWebExtractor';
import {
  runYtdlpProcessWithRetries,
  ytdlpErrorDiagnostics,
  type YtdlpProcessAttempt,
} from './tiktokRetry';

export interface YtdlpFormat {
  format_id?: string;
  url?: string;
  ext?: string;
  format_note?: string | null;
  preference?: number | null;
  height?: number | null;
  width?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  tbr?: number | null;
  fps?: number | null;
}

export function isPlayableYtdlpFormat(format: YtdlpFormat): boolean {
  const codec = format.vcodec?.trim().toLowerCase();
  const note = format.format_note?.trim() ?? '';
  return codec !== 'bytevc2' && !/(?:^|\W)unplayable(?:\W|$)/iu.test(note);
}

export interface YtdlpInfo {
  title?: string;
  thumbnail?: string;
  thumbnails?: { url?: string }[];
  uploader?: string;
  channel?: string;
  creator?: string;
  duration?: number | null;
  description?: string | null;
  webpage_url?: string;
  formats?: YtdlpFormat[];
  ext?: string;
  format_id?: string;
}

export function douyinFormatQualityHint(formatId: string | undefined): number | null {
  const match = /(?:^|[_-])(?:(\d{3,4})p|([248])k)(?=[_-]|$)/iu.exec(formatId ?? '');
  if (!match) return null;
  if (match[1]) {
    const value = Number.parseInt(match[1], 10);
    return value >= 16 && value <= 8640 ? value : null;
  }
  switch (match[2]?.toLowerCase()) {
    case '2':
      return 1440;
    case '4':
      return 2160;
    case '8':
      return 4320;
    default:
      return null;
  }
}

function mapFormat(f: YtdlpFormat, platform: Platform): FormatOption {
  const height = typeof f.height === 'number' ? f.height : null;
  const width = typeof f.width === 'number' ? f.width : null;
  const isAudio = !f.vcodec || f.vcodec === 'none';
  const frameDimension = qualityDimension({ height, width });
  const dimension =
    platform === 'douyin' ? douyinFormatQualityHint(f.format_id) ?? frameDimension : frameDimension;
  return {
    formatId: f.format_id ?? '',
    ext: f.ext ?? 'mp4',
    resolution: isAudio
      ? 'audio only'
      : formatQualityValue(dimension ?? 0, typeof f.fps === 'number' ? f.fps : null),
    height,
    width,
    vcodec: f.vcodec ?? null,
    acodec: f.acodec ?? null,
    filesize: typeof f.filesize === 'number' ? f.filesize : null,
    filesizeApprox: typeof f.filesize_approx === 'number' ? f.filesize_approx : null,
    tbr: typeof f.tbr === 'number' ? f.tbr : null,
    fps: typeof f.fps === 'number' ? f.fps : null,
  };
}

export function mapYtdlpInfo(
  info: YtdlpInfo,
  url: string,
  diagnostics = '',
  authConfigured = false,
): VideoMeta {
  const platform = detectPlatform(info.webpage_url || url);
  const platformName = PLATFORM_NAMES[platform];
  const formats = (info.formats ?? [])
    .filter(isPlayableYtdlpFormat)
    .filter((f) => f.url !== undefined || f.filesize !== undefined || f.format_id)
    .map((format) => mapFormat(format, platform));

  const videoFormats = formats.filter((format) => qualityDimension(format) !== null);
  const exts = Array.from(new Set(formats.map((f) => f.ext).filter((e) => e && /^(mp4|webm|mkv|m4a|mp3|mov|flv)$/i.test(e))));
  const availableResolutions = buildAvailableResolutions(formats);

  // 估算最佳质量（最高分辨率的视频格式）
  const best = videoFormats.sort(compareVideoFormats)[0];
  const bestFormat = {
    resolution: best
      ? formatQualityValue(qualityDimension(best) ?? 0, best.fps)
      : 'audio only',
    ext: best?.ext ?? 'mp4',
    filesize: best ? (best.filesize ?? best.filesizeApprox) : null,
  };

  const thumbnail =
    info.thumbnail ||
    (info.thumbnails && info.thumbnails.length > 0 ? info.thumbnails[info.thumbnails.length - 1].url : undefined) ||
    '';
  const premiumRestrictionReported = /(?:4\s*k|2160p?|1080p?\s*60|premium|大会员)/iu.test(diagnostics);
  const qualityNotice =
    platform !== 'bilibili'
      ? null
      : !authConfigured
        ? 'Bilibili 的 4K、1080p 60fps 等高画质通常需要登录，部分画质还需要大会员。请配置 Cookie 后重新解析。'
        : premiumRestrictionReported
          ? '当前 Bilibili 登录账号未返回部分高画质；4K、1080p 60fps 可能需要大会员或视频本身未提供。'
          : null;

  return {
    title: info.title?.trim() || '未命名视频',
    thumbnail: thumbnail || '',
    platform,
    platformName,
    author: info.uploader || info.channel || info.creator || '未知作者',
    durationSeconds: typeof info.duration === 'number' ? info.duration : null,
    durationText: formatDuration(typeof info.duration === 'number' ? info.duration : null),
    description: info.description ? info.description.slice(0, 600) : null,
    webpageUrl: info.webpage_url || url,
    formats,
    availableResolutions: availableResolutions.length > 1 ? availableResolutions : ['best', 'audio only'],
    availableFormats: exts.length > 0 ? exts : ['mp4'],
    bestFormat,
    source: 'ytdlp',
    simulated: false,
    simulatedBytes: null,
    qualityNotice,
  };
}

/** Convert private signed Douyin data into API-safe metadata. */
export function mapDouyinWebInfo(info: DouyinWebInfo): VideoMeta {
  const formats: FormatOption[] = info.formats.map((format) => ({
    formatId: format.formatId,
    ext: format.ext,
    // Douyin's native tier is authoritative. In particular, its 540P H.264
    // rendition can have a physical short edge of 576 pixels.
    resolution: `${format.quality}p`,
    height: format.height,
    width: format.width,
    vcodec: format.vcodec,
    acodec: format.acodec,
    filesize: format.filesize,
    filesizeApprox: format.filesizeApprox,
    tbr: format.tbr,
    fps: format.fps,
  }));
  const best = [...formats].sort(compareVideoFormats)[0];
  return {
    title: info.title.trim() || '未命名视频',
    thumbnail: info.thumbnail,
    platform: 'douyin',
    platformName: PLATFORM_NAMES.douyin,
    author: info.author || '未知作者',
    durationSeconds: info.durationSeconds,
    durationText: formatDuration(info.durationSeconds),
    description: info.description ? info.description.slice(0, 600) : null,
    webpageUrl: info.webpageUrl,
    formats,
    availableResolutions: buildAvailableResolutions(formats),
    availableFormats: ['mp4'],
    bestFormat: {
      resolution: best?.resolution ?? 'best',
      ext: 'mp4',
      filesize: best ? (best.filesize ?? best.filesizeApprox) : null,
    },
    source: 'ytdlp',
    simulated: false,
    simulatedBytes: null,
    qualityNotice:
      '抖音网页端提供的是平台播放流；4K、2K、1080P 表示分辨率档位，不代表原始上传文件。文件大小会因编码和码率不同而变化。',
  };
}

export interface ExtractMetaOptions {
  controller?: TaskController;
  requestTimeoutSec?: number;
  retryCount?: number;
}

export interface ExtractMetaArgsOptions {
  argsPrefix?: string[];
  authArgs?: string[];
  impersonateTarget?: string;
  proxy?: string;
  url: string;
  requestTimeoutSec: number;
  retryCount: number;
}

const VIMEO_PLAYER_FALLBACK_DIAGNOSTIC =
  /(?:failed to fetch macos oauth token:[^\r\n]*http error 401|the vimeo extractor only works when logged[- ]?in)/iu;
const VIMEO_TRACKING_PARAMS = new Set(['share', 'fl', 'fe']);

/**
 * Resolve the official player URL only for the known anonymous Vimeo API failure.
 * Private hashes, channels, showcases, and functional query parameters are not rewritten.
 */
export function resolveVimeoPlayerFallbackUrl(url: string, diagnostics: string): string | null {
  if (!VIMEO_PLAYER_FALLBACK_DIAGNOSTIC.test(diagnostics)) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    (parsed.hostname !== 'vimeo.com' && parsed.hostname !== 'www.vimeo.com') ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.hash
  ) {
    return null;
  }

  const match = /^\/(\d+)\/?$/u.exec(parsed.pathname);
  if (!match) return null;
  for (const key of parsed.searchParams.keys()) {
    const normalizedKey = key.toLowerCase();
    if (!VIMEO_TRACKING_PARAMS.has(normalizedKey) && !normalizedKey.startsWith('utm_')) {
      return null;
    }
  }
  return `https://player.vimeo.com/video/${match[1]}`;
}

/** 纯解析参数构造函数，用于保证元数据解析与下载使用相同认证来源。 */
export function buildExtractMetaArgs(options: ExtractMetaArgsOptions): string[] {
  return [
    ...(options.argsPrefix ?? []),
    ...(options.proxy ? ['--proxy', options.proxy] : []),
    ...(options.impersonateTarget ? ['--impersonate', options.impersonateTarget] : []),
    '--dump-single-json',
    '--no-playlist',
    '--skip-download',
    '--socket-timeout',
    String(Math.max(1, Math.trunc(options.requestTimeoutSec))),
    '--retries',
    String(Math.max(0, Math.trunc(options.retryCount))),
    ...(options.authArgs ?? []),
    options.url,
  ];
}

/** 提取视频元数据；失败时依据模式回退到模拟器或抛出中文错误。 */
export async function extractMeta(url: string, options: ExtractMetaOptions = {}): Promise<VideoMeta> {
  // 模拟模式：直接生成模拟元数据，不发起任何真实网络请求
  if (config.downloaderMode === 'simulator') {
    return generateSimulatedMeta(url);
  }

  const ytdlp = resolveYtdlp();
  if (!ytdlp) {
    if (config.downloaderMode === 'ytdlp') {
      throw new AppError('EXTRACTOR_NOT_FOUND', 500);
    }
    return generateSimulatedMeta(url);
  }

  const settings = getSettings();
  const requestTimeoutSec = Math.max(1, Math.trunc(options.requestTimeoutSec ?? settings.requestTimeoutSec));
  const retryCount = Math.max(0, Math.trunc(options.retryCount ?? settings.autoRetry));
  let targetUrl = url;
  if (isDouyinShortUrl(url)) {
    const resolverAbort = new AbortController();
    const unbindAbort = options.controller?.bindAbortHandler(() => resolverAbort.abort()) ?? (() => undefined);
    try {
      targetUrl = await resolveDouyinShortUrl(url, {
        proxy: getYtdlpProxy('douyin'),
        timeoutMs: requestTimeoutSec * 1000,
        signal: resolverAbort.signal,
      });
    } finally {
      unbindAbort();
    }
  }
  const targetPlatform = detectPlatform(targetUrl);
  const targetAuth = getYtdlpAuthConfig(targetPlatform);
  if (
    targetPlatform === 'douyin' &&
    (targetAuth.ytdlpCookiesFile || targetAuth.ytdlpCookiesFromBrowser)
  ) {
    const browserAbort = new AbortController();
    const unbindAbort = options.controller?.bindAbortHandler(() => browserAbort.abort()) ?? (() => undefined);
    try {
      const webInfo = await extractDouyinWebInfo(targetUrl, {
        timeoutMs: requestTimeoutSec * 1000,
        signal: browserAbort.signal,
      });
      return mapDouyinWebInfo(webInfo);
    } finally {
      unbindAbort();
    }
  }
  const extractWithRetries = (targetUrl: string) =>
    runYtdlpProcessWithRetries({
      platform: detectPlatform(targetUrl),
      retryCount,
      interrupted: () => options.controller?.interrupted ?? false,
      run: (attempt) =>
        extractMetaOnce(targetUrl, options, ytdlp, requestTimeoutSec, retryCount, attempt),
      onRetry: (_err, nextAttempt, delayMs) => {
        logger.warn(
          `[extract] retry transient TikTok process attempt=${nextAttempt.attempt + 1}/${retryCount + 1} ` +
            `in ${delayMs}ms impersonate=${nextAttempt.impersonateTarget ?? 'auto'}`,
        );
      },
    });

  try {
    return await extractWithRetries(targetUrl);
  } catch (err) {
    if (options.controller?.interrupted) throw err;
    const fallbackUrl = resolveVimeoPlayerFallbackUrl(targetUrl, ytdlpErrorDiagnostics(err));
    if (!fallbackUrl) throw err;
    return extractWithRetries(fallbackUrl);
  }
}

async function extractMetaOnce(
  url: string,
  options: ExtractMetaOptions,
  ytdlp: YtdlpLocation,
  requestTimeoutSec: number,
  retryCount: number,
  attempt: YtdlpProcessAttempt,
): Promise<VideoMeta> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-meta-'));
  const stdoutFile = path.join(tmpDir, 'stdout.json');
  const stderrFile = path.join(tmpDir, 'stderr.log');
  let authSession: ReturnType<typeof createYtdlpAuthSession>;
  const platform = detectPlatform(url);
  try {
    authSession = createYtdlpAuthSession(tmpDir, getYtdlpAuthConfig(platform));
  } catch {
    cleanup(tmpDir);
    throw new AppError(platform === 'douyin' ? 'DOUYIN_COOKIE_REQUIRED' : 'AUTH_REQUIRED', 401);
  }
  const args = buildExtractMetaArgs({
    argsPrefix: ytdlp.argsPrefix,
    authArgs: authSession.args,
    impersonateTarget: attempt.impersonateTarget,
    proxy: getYtdlpProxy(platform),
    requestTimeoutSec,
    retryCount,
    url,
  });

  let handle;
  try {
    handle = spawnToFiles(ytdlp.command, { args, stdoutFile, stderrFile, env: ytdlp.env });
  } catch (err) {
    authSession.cleanup();
    cleanup(tmpDir);
    throw err;
  }
  const unbindAbort = options.controller?.bindAbortHandler(handle.terminate) ?? (() => undefined);

  // 解析阶段超时控制
  const timeoutMs = (requestTimeoutSec + 15) * 1000;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void handle.terminate();
  }, timeoutMs);

  try {
    const res = await handle.done;
    if (options.controller?.interrupted) throw new AppError('DOWNLOAD_FAILED', 499);
    if (timedOut) throw new AppError('DOWNLOAD_TIMEOUT', 504);
    if (res.error || res.code !== 0) {
      const stderr = readTail(stderrFile);
      const mapped = mapErrorToCode(new Error(stderr || res.error?.message || `yt-dlp exit ${res.code}`));
      throw new AppError(mapped.code, httpStatusForErrorCode(mapped.code), stderr || res.error);
    }

    const raw = fs.readFileSync(stdoutFile, 'utf8');
    const info = JSON.parse(raw) as YtdlpInfo;
    const meta = mapYtdlpInfo(info, url, readTail(stderrFile), authSession.args.length > 0);
    if (platform === 'douyin') {
      const canonicalUrl = canonicalizeDouyinVideoUrl(url);
      const requestedId = extractCanonicalDouyinVideoId(url);
      const returnedId = extractCanonicalDouyinVideoId(meta.webpageUrl);
      if (!canonicalUrl || meta.platform !== 'douyin' || !requestedId || returnedId !== requestedId) {
        throw new AppError('VIDEO_UNAVAILABLE', 403);
      }
      meta.webpageUrl = canonicalUrl;
    }
    return meta;
  } catch (err) {
    if (err instanceof AppError) throw err;
    const mapped = mapErrorToCode(err);
    throw new AppError(mapped.code, httpStatusForErrorCode(mapped.code), err);
  } finally {
    clearTimeout(timer);
    unbindAbort();
    authSession.cleanup();
    cleanup(tmpDir);
  }
}

function cleanup(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export type { Platform };
