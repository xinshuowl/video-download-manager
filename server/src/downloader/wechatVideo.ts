import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { assertDiskSpace, removeFileQuietly } from '../lib/disk';
import { AppError, mapErrorToCode } from '../lib/errors';
import { requireTaskFile } from '../lib/validation';
import type { DownloadRequest, TaskController } from './downloadEngine';
import { readTail, resolveFfmpeg, resolveFfprobe, spawnToFiles } from './ytdlp';

interface MediaStream {
  codec_type: string;
  codec_name: string;
  pix_fmt?: string;
  profile?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
}

interface ProbeResult {
  streams: MediaStream[];
  format: { format_name: string; tags?: { major_brand?: string } };
}

export function requireWechatTools() {
  const ffmpeg = resolveFfmpeg();
  if (!ffmpeg) throw new AppError('FFMPEG_NOT_FOUND', 500);
  const ffprobe = resolveFfprobe(ffmpeg);
  if (!ffprobe) throw new AppError('FFPROBE_NOT_FOUND', 500);
  return { ffmpeg, ffprobe };
}

/** Match the same streams as FFmpeg's 0:V:0 (not cover art) and 0:a:0?. */
export function wechatPlan(info: ProbeResult) {
  const video = info.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video) throw new AppError('WECHAT_CONVERSION_FAILED', 500);
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  const copyVideo = video.codec_name === 'h264' && video.pix_fmt === 'yuv420p';
  const copyAudio = !audio || (audio.codec_name === 'aac' && audio.profile === 'LC' && (audio.channels ?? 2) <= 2);
  const mp4 = info.format.format_name.split(',').includes('mp4') && info.format.tags?.major_brand?.trim() !== 'qt';
  return { copyVideo, copyAudio, hasAudio: !!audio, compatible: mp4 && copyVideo && copyAudio };
}

/** Only called for newly downloaded task files, never for arbitrary paths from the client. */
export async function prepareWechatVideo(
  req: DownloadRequest,
  controller: TaskController,
  tools: ReturnType<typeof requireWechatTools>,
  filePath: string,
  tmpDir: string,
): Promise<string> {
  const source = requireTaskFile(filePath, req.saveDir, config.allowedDownloadRoots, config.downloadDir);
  const { dir, name, ext } = path.parse(source);
  if (name !== req.baseName) throw new AppError('PATH_NOT_ALLOWED', 400);
  const target = ext.toLowerCase() === '.mp4' ? source : path.join(dir, `${name}.mp4`);
  const staging = path.join(dir, `${name}.wechat.tmp`);
  const size = fs.statSync(source).size;
  req.onProgress({ phase: 'processing', downloadedBytes: size, totalBytes: size,
    speedBytesPerSec: 0, etaSeconds: null, progressPercent: 99.9 });

  const stdoutFile = path.join(tmpDir, 'media.stdout');
  const stderrFile = path.join(tmpDir, 'media.stderr');
  async function run(command: string, args: string[]) {
    controller.signal.throwIfAborted();
    const handle = spawnToFiles(command, { args, stdoutFile, stderrFile });
    const unbind = controller.bindAbortHandler(handle.terminate);
    try {
      const result = await handle.done;
      controller.signal.throwIfAborted();
      if (result.error || result.code !== 0) {
        const error = mapErrorToCode(result.error ?? new Error(readTail(stderrFile)));
        if (error.code === 'DISK_FULL' || error.code === 'WRITE_FAILED') throw new AppError(error.code, 500);
        throw new AppError('WECHAT_CONVERSION_FAILED', 500);
      }
    } finally {
      unbind();
    }
  }

  async function inspect(file: string) {
    await run(tools.ffprobe, [
      '-v', 'error', '-protocol_whitelist', 'file', '-of', 'json', '-show_entries',
      'stream=codec_type,codec_name,pix_fmt,profile,channels:stream_disposition=attached_pic:format=format_name:format_tags=major_brand',
      file,
    ]);
    return wechatPlan(JSON.parse(readTail(stdoutFile, 64 * 1024)) as ProbeResult);
  }

  try {
    const plan = await inspect(source);
    if (source === target && plan.compatible) return source;
    // Keep the source intact on failure/pause. Only publish a verified MP4,
    // using a same-directory rename so no half-written output is ever final.
    removeFileQuietly(staging);
    assertDiskSpace(dir, size);
    await run(tools.ffmpeg, [
      '-nostdin', '-v', 'error', '-xerror', '-n', '-protocol_whitelist', 'file', '-i', source,
      '-map', '0:V:0', '-map', '0:a:0?',
      ...(plan.copyVideo ? ['-c:v', 'copy'] : [
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-profile:v', 'main',
        '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p',
      ]),
      ...(plan.copyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-profile:a', 'aac_low', '-ac', '2', '-b:a', '160k']),
      '-movflags', '+faststart', '-f', 'mp4', staging,
    ]);
    const result = await inspect(staging);
    if (!result.compatible || result.hasAudio !== plan.hasAudio) throw new AppError('WECHAT_CONVERSION_FAILED', 500);
    controller.signal.throwIfAborted();
    if (target !== source && fs.existsSync(target)) throw new AppError('WRITE_FAILED', 500);
    fs.renameSync(staging, target);
    if (target !== source) removeFileQuietly(source);
    return target;
  } catch (error) {
    if (error instanceof AppError || controller.interrupted) throw error;
    throw new AppError('WECHAT_CONVERSION_FAILED', 500, error);
  } finally {
    removeFileQuietly(staging);
  }
}
