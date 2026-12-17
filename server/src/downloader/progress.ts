import { open } from 'node:fs/promises';
import type { ProgressUpdate } from './downloadEngine';

export const DOWNLOAD_PROGRESS_TEMPLATE = 'download:VDM_PROGRESS:{"formatId":%(info.format_id)j,"progress":%(progress)j}';
export const PROCESSING_PROGRESS_TEMPLATE = 'postprocess:VDM_PROCESSING:%(progress.status)j';

function nonnegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
}

export class DownloadProgressTracker {
  private readonly streams = new Map<string, { downloaded: number; total: number | null }>();
  private current: ProgressUpdate | null = null;

  constructor(private readonly expectedBytes: number | null, private readonly initialBytes = 0) {}

  accept(line: string): boolean {
    if (line.startsWith('VDM_PROCESSING:')) {
      if (!this.current) {
        this.current = { downloadedBytes: this.initialBytes, totalBytes: this.expectedBytes, speedBytesPerSec: 0, etaSeconds: null, progressPercent: null };
      }
      this.current = { ...this.current, phase: 'processing', speedBytesPerSec: 0, etaSeconds: null };
      return true;
    }
    if (!line.startsWith('VDM_PROGRESS:') || line.length > 16384) return false;
    try {
      const message = JSON.parse(line.slice('VDM_PROGRESS:'.length)) as Record<string, unknown>;
      if (!message || typeof message !== 'object') return false;
      const progress = message.progress as Record<string, unknown> | null;
      if (!progress || typeof progress !== 'object') return false;
      if (progress.status !== 'downloading' && progress.status !== 'finished') return false;
      const downloaded = nonnegative(progress.downloaded_bytes);
      if (downloaded === null) return false;
      const formatId = typeof message.formatId === 'string' ? message.formatId : 'default';
      if (formatId.length > 256 || (!this.streams.has(formatId) && this.streams.size >= 16)) return false;
      const total = nonnegative(progress.total_bytes) ?? nonnegative(progress.total_bytes_estimate);
      this.streams.set(formatId, { downloaded, total });
      const streams = [...this.streams.values()];
      const downloadedBytes = Math.max(this.initialBytes, streams.reduce((sum, stream) => sum + stream.downloaded, 0));
      const knownTotal = streams.reduce((sum, stream) => sum + (stream.total ?? 0), 0);
      const totalBytes = Math.max(this.expectedBytes ?? 0, knownTotal) || null;
      const speed = progress.status === 'finished' ? 0 : nonnegative(progress.speed) ?? 0;
      this.current = {
        downloadedBytes,
        totalBytes,
        speedBytesPerSec: speed,
        etaSeconds: totalBytes && speed > 0 ? Math.max(0, totalBytes - downloadedBytes) / speed : null,
        progressPercent: totalBytes ? Math.min(99.9, downloadedBytes / totalBytes * 100) : null,
        phase: 'downloading',
      };
      return true;
    } catch {
      return false;
    }
  }

  snapshot(): ProgressUpdate | null {
    return this.current ? { ...this.current } : null;
  }
}

export class ProgressFileReader {
  private offset = 0;
  private remainder = '';

  constructor(private readonly filePath: string) {}

  async read(): Promise<{ lines: string[]; signature: string }> {
    const file = await open(this.filePath, 'r');
    try {
      const stat = await file.stat();
      const limit = 64 * 1024;
      if (stat.size < this.offset) {
        this.offset = 0;
        this.remainder = '';
      }
      let skipped = false;
      if (stat.size - this.offset > limit) {
        this.offset = stat.size - limit;
        this.remainder = '';
        skipped = true;
      }
      const buffer = Buffer.alloc(Math.min(limit, Math.max(0, stat.size - this.offset)));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, this.offset);
      this.offset += bytesRead;
      const lines = (this.remainder + buffer.subarray(0, bytesRead).toString('utf8')).split(/\r?\n/);
      this.remainder = lines.pop() ?? '';
      if (this.remainder.length > 16384) this.remainder = '';
      if (skipped) lines.shift();
      return { lines, signature: `${stat.size}:${stat.mtimeMs}` };
    } finally {
      await file.close();
    }
  }
}
