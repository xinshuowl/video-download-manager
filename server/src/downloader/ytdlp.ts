import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';

/** 在 PATH 中查找可执行文件。 */
function findOnPath(name: string): string | null {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, name + ext);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {
        /* continue */
      }
    }
  }
  return null;
}

/** 兼容 FFMPEG_PATH 指向命令、可执行文件或工具目录三种配置。 */
export function resolveFfmpeg(): string | null {
  const location = config.ffmpegPath.trim();
  if (!location) return null;
  const explicit = path.isAbsolute(location) || location.includes('/') || location.includes('\\');
  if (!explicit) return findOnPath(location);

  const candidates = [location];
  if (process.platform === 'win32' && !/\.exe$/i.test(location)) candidates.push(`${location}.exe`);
  candidates.push(path.join(location, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
  return candidates.map((candidate) => path.resolve(candidate)).find((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  }) ?? null;
}

export function ffmpegAvailable(): boolean {
  return resolveFfmpeg() !== null;
}

export function resolveFfprobe(ffmpeg = resolveFfmpeg()): string | null {
  if (ffmpeg) {
    const sibling = path.join(path.dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    if (fs.statSync(sibling, { throwIfNoEntry: false })?.isFile()) return sibling;
  }
  return findOnPath('ffprobe');
}

export interface YtdlpLocation {
  command: string;
  /** 命令前缀参数（如 ['-m', 'yt_dlp']）。 */
  argsPrefix: string[];
  /** 追加到子进程的环境变量。 */
  env?: Record<string, string>;
}

/** 解析 yt-dlp：优先配置路径 → PATH → Python 模块方式。 */
export function resolveYtdlp(): YtdlpLocation | null {
  if (config.ytdlpPath && fs.existsSync(config.ytdlpPath)) {
    return { command: config.ytdlpPath, argsPrefix: [] };
  }
  const onPath = findOnPath('yt-dlp');
  if (onPath) return { command: onPath, argsPrefix: [] };
  if (config.ytdlpPython && fs.existsSync(config.ytdlpPython)) {
    const env: Record<string, string> = {};
    if (config.ytdlpPythonPath) env.PYTHONPATH = config.ytdlpPythonPath;
    return { command: config.ytdlpPython, argsPrefix: ['-m', 'yt_dlp'], env };
  }
  return null;
}

/** 判断当前环境是否具备真实下载能力。 */
export function ytdlpAvailable(): boolean {
  return resolveYtdlp() !== null;
}

export interface FileSpawnOptions {
  args: string[];
  cwd?: string;
  stdoutFile: string;
  stderrFile: string;
  env?: Record<string, string>;
}

export interface FileSpawnResult {
  code: number | null;
  error: Error | null;
  signal: string | null;
}

export interface FileSpawnHandle {
  child: ChildProcess;
  done: Promise<FileSpawnResult>;
  /** 终止 yt-dlp 及其派生的 ffmpeg/Python 子进程，并等待退出。 */
  terminate: () => Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

async function waitForDone(done: Promise<FileSpawnResult>, timeoutMs: number): Promise<boolean> {
  return Promise.race([
    done.then(() => true),
    sleep(timeoutMs).then(() => false),
  ]);
}

async function runTaskkill(pid: number): Promise<void> {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const taskkill = path.join(systemRoot, 'System32', 'taskkill.exe');
  await new Promise<void>((resolve) => {
    let killer: ChildProcess;
    try {
      killer = spawn(taskkill, ['/pid', String(pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      resolve();
      return;
    }
    killer.once('error', () => resolve());
    killer.once('close', () => resolve());
  });
}

/** 终止完整进程树；Unix 依赖 spawn 时创建的独立进程组。 */
async function terminateProcessTree(child: ChildProcess, done: Promise<FileSpawnResult>): Promise<void> {
  if (!isRunning(child) || !child.pid) {
    await waitForDone(done, 200);
    return;
  }

  if (process.platform === 'win32') {
    await runTaskkill(child.pid);
    if (isRunning(child)) {
      try {
        child.kill();
      } catch {
        /* process already exited */
      }
    }
    await waitForDone(done, 2000);
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      /* process already exited */
    }
  }

  if (await waitForDone(done, 1200)) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* process already exited */
    }
  }
  await waitForDone(done, 1200);
}

/**
 * 以「文件重定向」方式启动子进程。
 * 在受限沙箱环境中捕获管道 stdio 会触发 EPERM，因此将 stdout/stderr
 * 直接写入文件，而非使用管道。
 */
export function spawnToFiles(command: string, opts: FileSpawnOptions): FileSpawnHandle {
  const stdoutFd = fs.openSync(opts.stdoutFile, 'w');
  const stderrFd = fs.openSync(opts.stderrFile, 'w');
  const closed = { done: false };
  const closeFds = () => {
    if (closed.done) return;
    closed.done = true;
    try {
      fs.closeSync(stdoutFd);
    } catch {
      /* ignore */
    }
    try {
      fs.closeSync(stderrFd);
    } catch {
      /* ignore */
    }
  };

  let child: ChildProcess;
  try {
    child = spawn(command, opts.args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.env ?? {}) },
      stdio: ['ignore', stdoutFd, stderrFd],
      windowsHide: true,
      // 独立进程组使 Unix 能一次终止 yt-dlp 及其 ffmpeg 子进程。
      detached: process.platform !== 'win32',
    });
  } catch (err) {
    closeFds();
    throw err;
  }

  const done = new Promise<FileSpawnResult>((resolve) => {
    let settled = false;
    const finish = (result: FileSpawnResult) => {
      if (settled) return;
      settled = true;
      closeFds();
      resolve(result);
    };
    child.on('error', (error) => {
      finish({ code: null, error, signal: null });
    });
    child.on('close', (code, signal) => {
      finish({ code, error: null, signal });
    });
  });

  let termination: Promise<void> | null = null;
  const terminate = () => {
    termination ??= terminateProcessTree(child, done);
    return termination;
  };

  return { child, done, terminate };
}

/** 读取文件末尾最多 n 个字符（用于错误诊断）。 */
export function readTail(file: string, n = 8000): string {
  let descriptor: number | null = null;
  try {
    const maxChars = Math.max(0, Math.min(1024 * 1024, Math.trunc(Number.isFinite(n) ? n : 8000)));
    if (maxChars === 0) return '';
    const size = fs.statSync(file).size;
    const bytesToRead = Math.min(size, maxChars * 4);
    const buffer = Buffer.allocUnsafe(bytesToRead);
    descriptor = fs.openSync(file, 'r');
    const bytesRead = fs.readSync(descriptor, buffer, 0, bytesToRead, Math.max(0, size - bytesToRead));
    return buffer.subarray(0, bytesRead).toString('utf8').slice(-maxChars);
  } catch {
    return '';
  } finally {
    if (descriptor !== null) {
      try {
        fs.closeSync(descriptor);
      } catch {
        /* ignore */
      }
    }
  }
}

/** 从 stdout 文件中解析最终文件路径。 */
export function parseFinalPath(stdoutFile: string): string | null {
  try {
    // after_move:filepath is the final stdout record; a bounded tail avoids
    // loading a long newline-progress log into memory after large downloads.
    const content = readTail(stdoutFile, 64 * 1024);
    const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      // 忽略明显不是路径的行（进度/警告等）
      if (/^(error|warn|info|download|\[)/i.test(line)) continue;
      if (line.length > 3 && fs.existsSync(line)) return line;
    }
    return null;
  } catch {
    return null;
  }
}
