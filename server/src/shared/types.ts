export type TaskStatus =
  | 'waiting'
  | 'parsing'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type Platform =
  | 'youtube'
  | 'bilibili'
  | 'vimeo'
  | 'x'
  | 'tiktok'
  | 'douyin'
  | 'instagram'
  | 'unknown';

export const PLATFORM_NAMES: Record<Platform, string> = {
  youtube: 'YouTube',
  bilibili: 'Bilibili',
  vimeo: 'Vimeo',
  x: 'X (Twitter)',
  tiktok: 'TikTok',
  douyin: '抖音',
  instagram: 'Instagram',
  unknown: '未知平台',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  waiting: '等待中',
  parsing: '解析中',
  downloading: '下载中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

export interface FormatOption {
  formatId: string;
  ext: string;
  resolution: string;
  height: number | null;
  width: number | null;
  vcodec: string | null;
  acodec: string | null;
  filesize: number | null;
  filesizeApprox: number | null;
  tbr: number | null;
  fps: number | null;
}

export interface VideoMeta {
  title: string;
  thumbnail: string;
  platform: Platform;
  platformName: string;
  author: string;
  durationSeconds: number | null;
  durationText: string;
  description: string | null;
  webpageUrl: string;
  formats: FormatOption[];
  availableResolutions: string[];
  availableFormats: string[];
  bestFormat: { resolution: string; ext: string; filesize: number | null };
  /** 元数据来源：真实提取 or 模拟 */
  source: 'ytdlp' | 'simulator';
  simulated: boolean;
  /** 模拟下载时的期望总字节数（真实来源为 null） */
  simulatedBytes: number | null;
  /** 可选的画质权限说明；不得包含 Cookie 或本地认证路径。 */
  qualityNotice: string | null;
}

export interface Task {
  phase?: 'downloading' | 'processing' | null;
  wechatCompatible: boolean;
  id: string;
  url: string;
  platform: Platform;
  platformName: string;
  title: string;
  thumbnail: string;
  author: string;
  durationSeconds: number | null;
  durationText: string;
  resolution: string;
  format: string;
  qualityLabel: string;
  fileSizeBytes: number | null;
  fileSizeText: string;
  saveDir: string;
  filePath: string | null;
  status: TaskStatus;
  error: string | null;
  progress: number;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  retryCount: number;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface CreateTaskInput {
  url: string;
  wechatCompatible?: boolean;
  resolution?: string;
  format?: string;
  saveDir?: string;
  sourceFormatId?: string;
}

export interface Settings {
  wechatCompatible: boolean;
  downloadQuality: string;
  downloadFormat: string;
  maxConcurrent: number;
  saveDir: string;
  maxSpeedBytesPerSec: number;
  requestTimeoutSec: number;
  autoRetry: number;
  theme: 'light' | 'dark' | 'system';
}

export interface SettingsPatch {
  wechatCompatible?: boolean;
  downloadQuality?: string;
  downloadFormat?: string;
  maxConcurrent?: number;
  saveDir?: string;
  maxSpeedBytesPerSec?: number;
  requestTimeoutSec?: number;
  autoRetry?: number;
  theme?: 'light' | 'dark' | 'system';
}

export interface DashboardStats {
  todayTasks: number;
  completed: number;
  downloading: number;
  failed: number;
  totalBytes: number;
  totalTasks: number;
  successRate: number;
  byPlatform: { platform: Platform; platformName: string; count: number }[];
  dailyDownloads: { date: string; count: number; bytes: number }[];
  recentTasks: Task[];
}

export interface BilibiliAuthStatus {
  mode: 'none' | 'file' | 'text' | 'browser';
  configured: boolean;
  managedBy: 'web' | 'environment';
  browser: string | null;
}

export interface InstagramAuthStatus {
  mode: 'none' | 'file' | 'text' | 'browser' | 'login';
  configured: boolean;
  managedBy: 'web' | 'environment';
  browser: string | null;
}

export interface DouyinAuthStatus {
  mode: 'none' | 'file' | 'browser' | 'login';
  configured: boolean;
  managedBy: 'web' | 'environment';
  browser: null;
}

export interface InstagramBrowserLoginStartResponse {
  sessionId: string;
  status: 'waiting';
  expiresAt: string;
}

export type InstagramBrowserLoginFailureReason = 'rate_limited';

export type InstagramBrowserLoginStatusResponse =
  | { status: 'waiting' }
  | { status: 'authenticated'; auth: InstagramAuthStatus }
  | { status: 'expired' | 'cancelled' }
  | { status: 'failed'; reason?: InstagramBrowserLoginFailureReason };

export interface DouyinQrLoginStartResponse {
  sessionId: string;
  status: 'waiting';
  expiresAt: string;
}

export type DouyinQrLoginFailureReason =
  | 'rate_limited'
  | 'cookie_missing'
  | 'cookie_capture_failed'
  | 'cookie_invalid'
  | 'cookie_save_failed'
  | 'browser_closed';

export type DouyinQrLoginStatusResponse =
  | { status: 'waiting' }
  | { status: 'authenticated'; auth: DouyinAuthStatus }
  | { status: 'expired' | 'cancelled' }
  | { status: 'failed'; reason?: DouyinQrLoginFailureReason };

export interface BilibiliQrLoginStartResponse {
  sessionId: string;
  loginUrl: string;
  expiresAt: string;
}

export interface BilibiliQrLoginPollResponse {
  status: 'pending' | 'scanned' | 'expired' | 'confirmed';
  auth?: BilibiliAuthStatus;
}

export interface SystemStatus {
  version: string;
  dbStatus: 'ok' | 'error';
  dbPath: string;
  dbSizeBytes: number;
  downloadDir: string;
  downloadDirStatus: 'ok' | 'error' | 'missing';
  diskFreeBytes: number;
  diskTotalBytes: number;
  taskCount: number;
  canOpenFileManager: boolean;
  ytdlpAvailable: boolean;
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  bilibiliAuthConfigured: boolean;
  instagramAuthConfigured: boolean;
  douyinAuthConfigured: boolean;
  proxyConfigured: boolean;
}

export interface HistoryResult {
  items: Task[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TaskListParams {
  page?: number;
  pageSize?: number;
}

export interface TaskListResult extends HistoryResult {
  counts: { downloading: number; queued: number };
}
