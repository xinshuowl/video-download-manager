import fs from 'node:fs';
import path from 'node:path';
import { AppError } from './errors';

/** 确保目录存在（递归创建）。 */
export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export interface DiskUsage {
  freeBytes: number;
  totalBytes: number;
}

/** 获取指定目录所在磁盘的可用/总空间。 */
export function diskUsage(dirPath: string): DiskUsage {
  try {
    const stat = fs.statfsSync(dirPath);
    const bsize = typeof stat.bsize === 'number' ? stat.bsize : 4096;
    return {
      freeBytes: stat.bavail * bsize,
      totalBytes: stat.blocks * bsize,
    };
  } catch {
    // 某些平台 statfs 不可用，返回未知
    return { freeBytes: -1, totalBytes: -1 };
  }
}

/** 检查磁盘剩余空间是否足够（thresholdBytes 不足则抛 DISK_FULL）。 */
export function assertDiskSpace(dirPath: string, neededBytes: number): void {
  const { freeBytes } = diskUsage(dirPath);
  if (freeBytes >= 0 && neededBytes > 0 && freeBytes < neededBytes) {
    throw new AppError('DISK_FULL');
  }
}

export interface TaskArtifactsSnapshot {
  bytes: number;
  signature: string;
}

function belongsToTask(entry: string, baseName: string): boolean {
  return entry === baseName || entry.startsWith(`${baseName}.`);
}

function isPartialArtifact(entry: string): boolean {
  return /(?:\.part(?:-Frag\d+)?|\.ytdl|\.temp|\.tmp)$/i.test(entry);
}

/** 汇总任务相关产物；signature 同时包含大小和 mtime，用于可靠判断是否停滞。 */
export function taskArtifactsSnapshot(dir: string, baseName: string): TaskArtifactsSnapshot {
  try {
    let bytes = 0;
    const parts: string[] = [];
    for (const entry of fs.readdirSync(dir).filter((name) => belongsToTask(name, baseName)).sort()) {
      try {
        const stat = fs.statSync(path.join(dir, entry));
        if (!stat.isFile()) continue;
        bytes += stat.size;
        parts.push(`${entry}:${stat.size}:${Math.trunc(stat.mtimeMs)}`);
      } catch {
        /* file may be atomically renamed by yt-dlp */
      }
    }
    return { bytes, signature: parts.join('|') };
  } catch {
    return { bytes: 0, signature: '' };
  }
}

export async function taskArtifactsSnapshotAsync(dir: string, baseName: string): Promise<TaskArtifactsSnapshot> {
  try {
    const entries = (await fs.promises.readdir(dir)).filter((entry) => belongsToTask(entry, baseName)).sort();
    const files = await Promise.all(entries.map(async (entry) => {
      try {
        const stat = await fs.promises.stat(path.join(dir, entry));
        return stat.isFile() ? { bytes: stat.size, signature: `${entry}:${stat.size}:${Math.trunc(stat.mtimeMs)}` } : null;
      } catch {
        return null;
      }
    }));
    return {
      bytes: files.reduce((total, file) => total + (file?.bytes ?? 0), 0),
      signature: files.flatMap((file) => file ? [file.signature] : []).join('|'),
    };
  } catch {
    return { bytes: 0, signature: '' };
  }
}

/** 取消任务时删除该任务专属前缀下的所有中间产物。 */
export function removeTaskArtifacts(dir: string, baseName: string): void {
  try {
    for (const entry of fs.readdirSync(dir)) {
      if (belongsToTask(entry, baseName)) removeFileQuietly(path.join(dir, entry));
    }
  } catch {
    /* ignore missing/unreadable directory */
  }
}

/** 检查目录是否可写（写入并删除一个临时文件）。 */
export function checkDirWritable(dir: string): { ok: boolean; error?: string } {
  try {
    ensureDir(dir);
    const probe = path.join(dir, `.vdm-probe-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 删除文件（忽略不存在的情况）。 */
export function removeFileQuietly(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    /* ignore */
  }
}

/** 返回目录下与 basename 前缀匹配的临时分片文件总大小。 */
export function partialFilesSize(dir: string, baseName: string): number {
  try {
    const entries = fs.readdirSync(dir);
    let total = 0;
    for (const entry of entries) {
      if (belongsToTask(entry, baseName) && isPartialArtifact(entry)) {
        try {
          total += fs.statSync(path.join(dir, entry)).size;
        } catch {
          /* ignore */
        }
      }
    }
    return total;
  } catch {
    return 0;
  }
}

/** 列出目录下与 basename 前缀匹配的最终文件。 */
export function listFinalFiles(dir: string, baseName: string): string[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((entry) => belongsToTask(entry, baseName) && !isPartialArtifact(entry))
      .map((entry) => {
        const filePath = path.join(dir, entry);
        const component = new RegExp(`^${escapeRegExp(baseName)}\\.f\\d+\\.`, 'i').test(entry);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(filePath).mtimeMs;
        } catch {
          /* ignore */
        }
        return { filePath, component, mtimeMs };
      })
      .sort((a, b) => Number(a.component) - Number(b.component) || b.mtimeMs - a.mtimeMs)
      .map(({ filePath }) => filePath);
  } catch {
    return [];
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
