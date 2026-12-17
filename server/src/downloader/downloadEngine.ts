import type { Platform } from '../types';

/** 下载进度回调负载。 */
export interface ProgressUpdate {
  phase?: 'downloading' | 'processing';
  downloadedBytes: number;
  totalBytes: number | null;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  /** 0..100，未知时为 null */
  progressPercent: number | null;
}

/** 下载请求。 */
export interface DownloadRequest {
  taskId: string;
  url: string;
  platform: Platform;
  resolution: string;
  format: string;
  wechatCompatible: boolean;
  qualityLabel: string;
  saveDir: string;
  /** 文件名基础（不含扩展名），已清洗 */
  baseName: string;
  /** 是否续传 */
  resume: boolean;
  /** 期望总字节数（用于进度百分比，未知时为 null） */
  totalBytes: number | null;
  /** yt-dlp 格式选择器（模拟引擎忽略） */
  selector: string;
  /** Stable non-sensitive rendition ID used to refresh signed Douyin URLs safely. */
  sourceFormatId: string | null;
  /** 本次执行使用的动态设置快照。 */
  maxSpeedBytesPerSec: number;
  requestTimeoutSec: number;
  autoRetry: number;
  onProgress: (p: ProgressUpdate) => void;
  onLog: (line: string) => void;
  onSourceFormatSelected: (formatId: string) => void;
}

export type EngineOutcome =
  | { status: 'completed'; filePath: string; fileSizeBytes: number }
  | { status: 'paused'; downloadedBytes: number }
  | { status: 'cancelled' };

type ControllerState = 'running' | 'pause-requested' | 'cancel-requested' | 'shutdown-requested';
type AbortHandler = () => void | Promise<void>;

/** 任务控制器：向解析器/下载引擎传递控制信号，并终止当前外部进程。 */
export class TaskController {
  private _state: ControllerState = 'running';
  private readonly interruption = new AbortController();
  private abortHandler: AbortHandler | null = null;
  private abortGeneration = 0;
  private abortPromise: Promise<void> | null = null;

  get state(): ControllerState {
    return this._state;
  }

  get pauseRequested(): boolean {
    return this._state === 'pause-requested';
  }

  get cancelRequested(): boolean {
    return this._state === 'cancel-requested';
  }

  get shutdownRequested(): boolean {
    return this._state === 'shutdown-requested';
  }

  get stopRequested(): boolean {
    return this.pauseRequested || this.shutdownRequested;
  }

  get interrupted(): boolean {
    return this._state !== 'running';
  }

  get signal(): AbortSignal {
    return this.interruption.signal;
  }

  requestPause(): void {
    if (this._state === 'running') {
      this._state = 'pause-requested';
      this.interruption.abort();
      this.triggerAbort();
    }
  }

  requestCancel(): void {
    this._state = 'cancel-requested';
    this.interruption.abort();
    this.triggerAbort();
  }

  requestShutdown(): void {
    if (this._state !== 'cancel-requested') {
      this._state = 'shutdown-requested';
      this.interruption.abort();
      this.triggerAbort();
    }
  }

  /** 绑定当前阶段的终止器；若控制信号已先到达，会立即执行。 */
  bindAbortHandler(handler: AbortHandler): () => void {
    const generation = ++this.abortGeneration;
    this.abortHandler = handler;
    this.abortPromise = null;
    if (this.interrupted) this.triggerAbort();

    return () => {
      if (this.abortGeneration === generation) {
        this.abortHandler = null;
        this.abortPromise = null;
      }
    };
  }

  private triggerAbort(): void {
    if (!this.abortHandler || this.abortPromise) return;
    try {
      this.abortPromise = Promise.resolve(this.abortHandler()).catch(() => undefined);
    } catch {
      this.abortPromise = Promise.resolve();
    }
  }
}

export interface DownloadEngine {
  /** 使用外部传入的控制器，便于队列统一传递暂停/取消信号。 */
  download(req: DownloadRequest, controller: TaskController): Promise<EngineOutcome>;
}
