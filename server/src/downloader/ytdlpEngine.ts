import fs from 'node:fs';
import { DownloadProgressTracker, ProgressFileReader, DOWNLOAD_PROGRESS_TEMPLATE, PROCESSING_PROGRESS_TEMPLATE } from './progress';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config';
import { AppError, httpStatusForErrorCode, mapErrorToCode } from '../lib/errors';
import {
  assertDiskSpace,
  ensureDir,
  listFinalFiles,
  removeTaskArtifacts,
  taskArtifactsSnapshot,
  taskArtifactsSnapshotAsync,
} from '../lib/disk';
import { logger } from '../lib/logger';
import { parseQuality } from '../lib/quality';
import { resolveYtdlp, spawnToFiles, readTail, parseFinalPath, type YtdlpLocation } from './ytdlp';
import { createYtdlpAuthSession } from './ytdlpAuth';
import { getYtdlpAuthConfig, getYtdlpProxy } from '../services/platformAuthService';
import type { Platform } from '../types';
import type { DownloadEngine, DownloadRequest, EngineOutcome } from './downloadEngine';
import { TaskController } from './downloadEngine';
import { prepareWechatVideo, requireWechatTools } from './wechatVideo';
import { canonicalizeDouyinVideoUrl } from './douyinShortUrl';
import {
  DOUYIN_WEB_USER_AGENT,
  extractDouyinWebInfo,
  invalidateDouyinWebInfo,
  isTrustedDouyinMediaUrl,
  selectBestDouyinWebFormat,
  type DouyinNativeQuality,
  type DouyinWebFormat,
} from './douyinWebExtractor';
import {
  runYtdlpProcessWithRetries,
  ytdlpErrorDiagnostics,
  type YtdlpProcessAttempt,
} from './tiktokRetry';

const MIB = 1024 * 1024;

/** 依据分辨率/格式构造 yt-dlp 格式选择器。 */
export function buildFormatSelector(resolution: string, format: string, wechatCompatible = false): string {
  const isAudio = format === 'audio only' || format === 'mp3' || format === 'm4a' || resolution === 'audio only';
  if (isAudio) return 'bestaudio/best';

  const quality = parseQuality(resolution);
  const ext = format || 'mp4';
  const audioExt = ext === 'webm' ? 'webm' : 'm4a';
  // Sort across containers, including progressively muxed H.264 sources. Keep
  // the same dimension/FPS restrictions for every fallback, even silent video.
  const compatibleBranches = (filter: string) => [
    `bestvideo*${filter}+bestaudio`, `best${filter}`, `bestvideo${filter}`,
  ];

  if (!quality || quality.kind === 'best') {
    if (wechatCompatible) return compatibleBranches('').join('/');
    return ext === 'mp4'
      ? `bestvideo[ext=mp4]+bestaudio[ext=${audioExt}]/bestvideo+bestaudio/best[ext=mp4]/best`
      : `bestvideo[ext=${ext}]+bestaudio/bestvideo+bestaudio/best[ext=${ext}]/best`;
  }
  if (quality.kind === 'audio') return 'bestaudio/best';

  const fpsFilter =
    quality.fps === null
      ? ''
      : `[fps>=${Math.max(1, quality.fps - 1)}][fps<=${Math.min(240, quality.fps + 1)}]`;
  const dimension = quality.height;
  const dimensionFilters = [
    `[height=${dimension}][width>=${dimension}]${fpsFilter}`,
    `[width=${dimension}][height>=${dimension}]${fpsFilter}`,
    // Some extractors omit width. Keep an exact-height fallback after the
    // orientation-aware branches so those legacy formats remain selectable.
    `[height=${dimension}]${fpsFilter}`,
  ];
  if (wechatCompatible) return dimensionFilters.flatMap(compatibleBranches).join('/');
  const branches = dimensionFilters.flatMap((qualityFilter) =>
    ext === 'mp4'
      ? [
          `bestvideo${qualityFilter}[ext=mp4]+bestaudio[ext=${audioExt}]`,
          `bestvideo${qualityFilter}+bestaudio`,
          `best${qualityFilter}[ext=mp4]`,
          `best${qualityFilter}`,
        ]
      : [
          `bestvideo${qualityFilter}[ext=${ext}]+bestaudio`,
          `bestvideo${qualityFilter}+bestaudio`,
          `best${qualityFilter}[ext=${ext}]`,
          `best${qualityFilter}`,
        ],
  );
  return branches.join('/');
}

export interface YtdlpArgsOptions {
  argsPrefix?: string[];
  impersonateTarget?: string;
  platform?: Platform;
  proxy?: string;
  url: string;
  selector: string;
  outputTemplate: string;
  resolution: string;
  format: string;
  resume: boolean;
  requestTimeoutSec: number;
  retryCount: number;
  maxSpeedBytesPerSec: number;
  ffmpegPath?: string;
  wechatCompatible?: boolean;
  /** The URL is already one exact media rendition, so yt-dlp must not select again. */
  directMedia?: boolean;
  httpHeaders?: Readonly<Record<string, string>>;
}

function explicitFfmpegLocation(value: string | undefined): string | null {
  const location = value?.trim();
  if (!location) return null;

  const hasPathSeparator = location.includes('/') || location.includes('\\');
  const hasWindowsDrive = /^[A-Za-z]:/.test(location);
  return hasPathSeparator || hasWindowsDrive ? location : null;
}

function buildSafeHttpHeaderArgs(headers: Readonly<Record<string, string>> | undefined): string[] {
  const args: string[] = [];
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (!value || value.length > 2_048 || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
      throw new AppError('INTERNAL_ERROR', 500);
    }
    switch (name.toLowerCase()) {
      case 'user-agent':
        args.push('--user-agent', value);
        break;
      case 'referer':
        args.push('--referer', value);
        break;
      default:
        throw new AppError('INTERNAL_ERROR', 500);
    }
  }
  return args;
}

/** 纯参数构造函数，便于在不启动 yt-dlp 的情况下验证格式转换契约。 */
export function buildYtdlpArgs(options: YtdlpArgsOptions): string[] {
  const retryCount = Math.max(0, Math.trunc(options.retryCount));
  const directMedia = options.directMedia === true;
  const args: string[] = [
    ...(options.argsPrefix ?? []),
    '--ignore-config',
    ...(options.proxy ? ['--proxy', options.proxy] : []),
    ...(options.impersonateTarget ? ['--impersonate', options.impersonateTarget] : []),
    ...buildSafeHttpHeaderArgs(options.httpHeaders),
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--progress',
    '--progress-delta',
    '0.6',
    '--progress-template',
    DOWNLOAD_PROGRESS_TEMPLATE,
    '--progress-template',
    PROCESSING_PROGRESS_TEMPLATE,
    '--socket-timeout',
    String(Math.max(1, Math.trunc(options.requestTimeoutSec))),
    '--retries',
    String(retryCount),
    '--fragment-retries',
    String(retryCount),
    ...(!directMedia ? ['-f', options.selector] : []),
    '-o',
    options.outputTemplate,
    '--print',
    'after_move:filepath',
  ];

  const ffmpegLocation = explicitFfmpegLocation(options.ffmpegPath);
  if (ffmpegLocation) args.push('--ffmpeg-location', ffmpegLocation);
  if (options.resume) args.push('--continue');
  else if (directMedia) args.push('--no-continue');

  const isAudio = /^(audio only|mp3|m4a)$/.test(options.format) || options.resolution === 'audio only';
  if (isAudio) {
    const audioFormat = options.format === 'mp3' ? 'mp3' : 'm4a';
    args.push('-x', '--audio-format', audioFormat);
    if (audioFormat === 'mp3') args.push('--audio-quality', '0');
  } else if (options.wechatCompatible) {
    if (!directMedia) args.push('-S', 'res,fps,vcodec:h264,lang,acodec:aac');
    args.push('--merge-output-format', 'mp4/mkv');
  } else {
    args.push('--merge-output-format', options.format || 'mp4');
  }

  if (options.maxSpeedBytesPerSec > 0) {
    args.push('--limit-rate', String(Math.trunc(options.maxSpeedBytesPerSec)));
  }
  if (!directMedia && (options.platform === 'tiktok' || options.platform === 'douyin')) {
    args.push('--check-formats');
  }
  args.push(options.url);
  return args;
}


function cleanup(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

const DOUYIN_NATIVE_QUALITIES = [2160, 1440, 1080, 720, 540] as const;

interface ResolvedDouyinDirectSource {
  url: string;
  headers: Readonly<Record<string, string>>;
  allowResume: boolean;
}

function usesDouyinDirectSource(req: DownloadRequest): boolean {
  return req.platform === 'douyin' && Boolean(req.sourceFormatId?.startsWith('douyin-web-'));
}

function isExpiredDouyinSourceError(error: unknown): boolean {
  return /(?:http error|status(?: code)?)[^\r\n]*(?:403|410)|\b(?:403 forbidden|410 gone)\b/iu.test(
    ytdlpErrorDiagnostics(error),
  );
}

function requestedDouyinSelection(resolution: string): {
  quality: 'best' | DouyinNativeQuality;
  fps: number | null;
} {
  const parsed = parseQuality(resolution);
  if (!parsed || parsed.kind === 'audio') throw new AppError('FORMAT_UNAVAILABLE', 400);
  if (parsed.kind === 'best') return { quality: 'best', fps: null };
  if (!(DOUYIN_NATIVE_QUALITIES as readonly number[]).includes(parsed.height)) {
    throw new AppError('FORMAT_UNAVAILABLE', 400);
  }
  return {
    quality: parsed.height as DouyinNativeQuality,
    fps: parsed.fps,
  };
}

function matchesDouyinSelection(
  format: DouyinWebFormat,
  selection: ReturnType<typeof requestedDouyinSelection>,
): boolean {
  return (
    (selection.quality === 'best' || format.quality === selection.quality) &&
    (selection.fps === null || (format.fps !== null && Math.abs(format.fps - selection.fps) <= 1))
  );
}

async function resolveDouyinDirectSource(
  req: DownloadRequest,
  controller: TaskController,
  hasArtifacts: boolean,
): Promise<ResolvedDouyinDirectSource> {
  if (req.format !== 'mp4') throw new AppError('FORMAT_UNAVAILABLE', 400);
  const selection = requestedDouyinSelection(req.resolution);
  const abortController = new AbortController();
  const unbindAbort = controller.bindAbortHandler(() => abortController.abort());
  let info;
  try {
    info = await extractDouyinWebInfo(req.url, {
      timeoutMs: req.requestTimeoutSec * 1000,
      signal: abortController.signal,
    });
  } finally {
    unbindAbort();
  }

  const lockedId = req.sourceFormatId;
  let selected = lockedId ? info.formats.find((format) => format.formatId === lockedId) ?? null : null;
  let allowResume = true;
  if (selected && !matchesDouyinSelection(selected, selection)) {
    throw new AppError('FORMAT_UNAVAILABLE', 400);
  }
  if (!selected) {
    // Once metadata parsing has locked an exact rendition, every refresh must
    // resolve that same stable ID. This applies to `best` too: silently
    // replacing a paused original-quality download with a smaller rendition
    // would corrupt resume state and violate the user's original selection.
    if (lockedId?.startsWith('douyin-web-')) {
      throw new AppError('FORMAT_UNAVAILABLE', 400);
    }
    if (hasArtifacts) {
      removeTaskArtifacts(req.saveDir, req.baseName);
      allowResume = false;
    }
    selected = selectBestDouyinWebFormat(info.formats, {
      quality: selection.quality,
      fps: selection.fps,
    });
    if (!selected || !matchesDouyinSelection(selected, selection)) {
      throw new AppError('FORMAT_UNAVAILABLE', 400);
    }
    req.sourceFormatId = selected.formatId;
    req.onSourceFormatSelected(selected.formatId);
  }
  if (!isTrustedDouyinMediaUrl(selected.url)) throw new AppError('VIDEO_UNAVAILABLE', 403);

  return {
    url: selected.url,
    headers: {
      'User-Agent': DOUYIN_WEB_USER_AGENT,
      Referer: req.url,
    },
    allowResume,
  };
}

export class YtdlpEngine implements DownloadEngine {
  download(req: DownloadRequest, controller: TaskController): Promise<EngineOutcome> {
    return this.run(req, controller);
  }

  private async run(req: DownloadRequest, controller: TaskController): Promise<EngineOutcome> {
    if (req.platform === 'douyin' && canonicalizeDouyinVideoUrl(req.url) !== req.url) {
      throw new AppError('INVALID_URL', 400);
    }
    const ytdlp = resolveYtdlp();
    if (!ytdlp) throw new AppError('EXTRACTOR_NOT_FOUND', 500);

    if (usesDouyinDirectSource(req)) {
      for (let sourceAttempt = 0; ; sourceAttempt += 1) {
        try {
          return await this.runOnce(req, controller, ytdlp, { attempt: sourceAttempt });
        } catch (error) {
          if (!controller.interrupted && isExpiredDouyinSourceError(error)) {
            invalidateDouyinWebInfo(req.url);
            if (sourceAttempt === 0) {
              logger.warn(`[download] refresh expired Douyin source task=${req.taskId}`);
              continue;
            }
          }
          throw error;
        }
      }
    }

    return runYtdlpProcessWithRetries({
      platform: req.platform,
      retryCount: req.autoRetry,
      interrupted: () => controller.interrupted,
      run: (attempt) => this.runOnce(req, controller, ytdlp, attempt),
      onRetry: (_err, nextAttempt, delayMs) => {
        logger.warn(
          `[download] retry transient TikTok process task=${req.taskId} ` +
            `attempt=${nextAttempt.attempt + 1}/${req.autoRetry + 1} in ${delayMs}ms ` +
            `impersonate=${nextAttempt.impersonateTarget ?? 'auto'}`,
        );
      },
    });
  }

  private async runOnce(
    req: DownloadRequest,
    controller: TaskController,
    ytdlp: YtdlpLocation,
    attempt: YtdlpProcessAttempt,
  ): Promise<EngineOutcome> {

    ensureDir(req.saveDir);
    const wechatTools = req.wechatCompatible && req.format === 'mp4' && req.resolution !== 'audio only'
      ? requireWechatTools() : null;
    let before = taskArtifactsSnapshot(req.saveDir, req.baseName);
    let directSource: ResolvedDouyinDirectSource | null = null;
    if (usesDouyinDirectSource(req)) {
      try {
        directSource = await resolveDouyinDirectSource(req, controller, before.bytes > 0);
      } catch (error) {
        // Source refresh happens before the yt-dlp process exists, so its normal
        // cancellation branch cannot clean an earlier partial download.
        if (controller.cancelRequested) removeTaskArtifacts(req.saveDir, req.baseName);
        throw error;
      }
    }
    if (directSource && before.bytes > 0 && !directSource.allowResume) {
      before = taskArtifactsSnapshot(req.saveDir, req.baseName);
    }
    const expected = req.totalBytes ?? 64 * MIB;
    // 合并/转码阶段可能同时保留源流和最终文件，按约 2 倍空间预留。
    const workspaceBytes = Math.ceil(expected * 2.1);
    assertDiskSpace(req.saveDir, Math.max(16 * MIB, workspaceBytes - before.bytes));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-dl-'));
    let authSession: ReturnType<typeof createYtdlpAuthSession>;
    try {
      authSession = createYtdlpAuthSession(tmpDir, getYtdlpAuthConfig(req.platform));
    } catch {
      cleanup(tmpDir);
      throw new AppError(req.platform === 'douyin' ? 'DOUYIN_COOKIE_REQUIRED' : 'AUTH_REQUIRED', 401);
    }
    const outTemplate = path.join(req.saveDir, `${req.baseName}.%(ext)s`);
    let args: string[];
    try {
      args = buildYtdlpArgs({
        argsPrefix: [...ytdlp.argsPrefix, ...authSession.args],
        impersonateTarget: attempt.impersonateTarget,
        platform: req.platform,
        proxy: getYtdlpProxy(req.platform),
        url: directSource?.url ?? req.url,
        selector: req.selector,
        outputTemplate: outTemplate,
        resolution: req.resolution,
        format: req.format,
        resume: (req.resume || attempt.attempt > 0) && (directSource?.allowResume ?? true),
        requestTimeoutSec: req.requestTimeoutSec,
        retryCount: req.autoRetry,
        maxSpeedBytesPerSec: req.maxSpeedBytesPerSec,
        ffmpegPath: config.ffmpegPath,
        wechatCompatible: req.wechatCompatible,
        directMedia: Boolean(directSource),
        httpHeaders: directSource?.headers,
      });
    } catch (err) {
      authSession.cleanup();
      cleanup(tmpDir);
      throw err;
    }

    const stdoutFile = path.join(tmpDir, 'stdout.log');
    const stderrFile = path.join(tmpDir, 'stderr.log');

    logger.info(
      `[download] start task=${req.taskId} source=${directSource ? 'direct' : 'page'} ` +
        `selector=${directSource ? 'exact' : req.selector} attempt=${attempt.attempt + 1}`,
    );
    let handle;
    try {
      handle = spawnToFiles(ytdlp.command, { args, stdoutFile, stderrFile, env: ytdlp.env });
    } catch (err) {
      authSession.cleanup();
      cleanup(tmpDir);
      throw err;
    }
    const unbindAbort = controller.bindAbortHandler(handle.terminate);

    let poll: NodeJS.Timeout | null = null;
    let pollPending: Promise<void> | null = null;
    let stalled = false;
    let lastSnapshot = before;
    let lastTime = Date.now();
    let lastActivityAt = lastTime;
    let lastFallbackAt = lastTime;
    let lastStructuredAt = 0;
    let lastLogSignature = '';
    const tracker = new DownloadProgressTracker(req.totalBytes, before.bytes);
    const readers = [new ProgressFileReader(stdoutFile), new ProgressFileReader(stderrFile)];
    const stallTimeoutMs = Math.max(45, req.requestTimeoutSec * 3) * 1000;

    const pollProgress = async () => {
      const output = await Promise.all(readers.map((reader) => reader.read()));
      const now = Date.now();
      const logSignature = output.map((entry) => entry.signature).join('|');
      if (logSignature !== lastLogSignature) lastActivityAt = now;
      lastLogSignature = logSignature;
      for (const entry of output) {
        for (const line of entry.lines) {
          if (tracker.accept(line)) lastStructuredAt = now;
        }
      }
      const progress = tracker.snapshot();
      if (now - lastFallbackAt >= 5000 && (progress?.phase === 'processing' || now - lastStructuredAt >= 2000)) {
        const snapshot = await taskArtifactsSnapshotAsync(req.saveDir, req.baseName);
        if (snapshot.signature !== lastSnapshot.signature) lastActivityAt = now;
        if (!progress) {
          const speed = Math.max(0, snapshot.bytes - lastSnapshot.bytes) / Math.max(0.2, (now - lastTime) / 1000);
          const total = req.totalBytes;
          req.onProgress({
            downloadedBytes: snapshot.bytes, totalBytes: total, speedBytesPerSec: speed,
            etaSeconds: total && speed > 0 ? Math.max(0, total - snapshot.bytes) / speed : null,
            progressPercent: total ? Math.min(99.9, snapshot.bytes / total * 100) : null,
            phase: 'downloading',
          });
        }
        lastSnapshot = snapshot;
        lastTime = now;
        lastFallbackAt = now;
      }
      if (progress) {
        if (now - lastStructuredAt >= 2000) {
          progress.speedBytesPerSec = 0;
          progress.etaSeconds = null;
        }
        req.onProgress(progress);
      }
      const childRunning = handle.child.exitCode === null && handle.child.signalCode === null;
      if (childRunning && !controller.interrupted && now - lastActivityAt > stallTimeoutMs) {
        stalled = true;
        void handle.terminate();
      }
    };

    try {
      poll = setInterval(() => {
        if (pollPending) return;
        pollPending = pollProgress()
          .catch((err) => req.onLog('progress poll failed: ' + (err instanceof Error ? err.message : String(err))))
          .finally(() => { pollPending = null; });
      }, 600);

      const res = await handle.done;
      if (poll) clearInterval(poll);
      await pollPending;

      if (controller.cancelRequested) {
        removeTaskArtifacts(req.saveDir, req.baseName);
        return { status: 'cancelled' };
      }
      if (controller.stopRequested) {
        const downloaded = taskArtifactsSnapshot(req.saveDir, req.baseName).bytes;
        return { status: 'paused', downloadedBytes: downloaded };
      }
      if (stalled) throw new AppError('DOWNLOAD_TIMEOUT', 504);

      if (res.error || res.code !== 0) {
        const stderr = readTail(stderrFile);
        const mapped = mapErrorToCode(new Error(stderr || res.error?.message || `yt-dlp exit ${res.code}`));
        throw new AppError(mapped.code, httpStatusForErrorCode(mapped.code), stderr || res.error);
      }

      let finalPath = parseFinalPath(stdoutFile) || listFinalFiles(req.saveDir, req.baseName)[0];
      if (!finalPath || !fs.existsSync(finalPath)) throw new AppError('DOWNLOAD_FAILED', 502);

      if (wechatTools) {
        try {
          finalPath = await prepareWechatVideo(req, controller, wechatTools, finalPath, tmpDir);
        } catch (error) {
          if (controller.cancelRequested) {
            removeTaskArtifacts(req.saveDir, req.baseName);
            return { status: 'cancelled' };
          }
          if (controller.stopRequested) {
            return { status: 'paused', downloadedBytes: taskArtifactsSnapshot(req.saveDir, req.baseName).bytes };
          }
          throw error;
        }
      }
      const fileSizeBytes = fs.statSync(finalPath).size;
      logger.info(`[download] completed task=${req.taskId} path=${finalPath} size=${fileSizeBytes}`);
      return { status: 'completed', filePath: finalPath, fileSizeBytes };
    } finally {
      if (poll) clearInterval(poll);
      await pollPending;
      unbindAbort();
      authSession.cleanup();
      cleanup(tmpDir);
    }
  }
}
