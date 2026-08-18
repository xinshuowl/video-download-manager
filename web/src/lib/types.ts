export type TaskStatus =
  | 'waiting'
  | 'parsing'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type Platform = 'youtube' | 'bilibili' | 'vimeo' | 'x' | 'tiktok' | 'douyin' | 'instagram' | 'unknown';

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
  source: 'ytdlp' | 'simulator';
  simulated: boolean;
  simulatedBytes: number | null;
  qualityNotice?: string | null;
}

export interface Task {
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

export interface Settings {
  downloadQuality: string;
  downloadFormat: string;
  maxConcurrent: number;
  saveDir: string;
  maxSpeedBytesPerSec: number;
  requestTimeoutSec: number;
  autoRetry: number;
  theme: 'light' | 'dark' | 'system';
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
  mode: 'none' | 'text' | 'file' | 'browser';
  configured: boolean;
  managedBy: 'web' | 'environment';
  browser: string | null;
}

export interface InstagramAuthStatus {
  mode: 'none' | 'text' | 'file' | 'browser' | 'login';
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

export interface InstagramLoginSession {
  sessionId: string;
  status: 'waiting';
  expiresAt: string;
}

export type InstagramLoginState = 'waiting' | 'authenticated' | 'expired' | 'cancelled' | 'failed';

export type InstagramLoginResult =
  | { status: 'waiting' }
  | { status: 'authenticated'; auth?: InstagramAuthStatus }
  | { status: 'expired' | 'cancelled' }
  | { status: 'failed'; reason?: 'rate_limited' };

export interface DouyinQrLoginSession {
  sessionId: string;
  status: 'waiting';
  expiresAt: string;
}

export type DouyinQrLoginResult =
  | { status: 'waiting' }
  | { status: 'authenticated'; auth?: DouyinAuthStatus }
  | { status: 'expired' | 'cancelled' }
  | {
      status: 'failed';
      reason?:
        | 'rate_limited'
        | 'cookie_missing'
        | 'cookie_capture_failed'
        | 'cookie_invalid'
        | 'cookie_save_failed'
        | 'browser_closed';
    };

export interface BilibiliQrAuthSession {
  sessionId: string;
  loginUrl: string;
  expiresAt: string;
}

export type BilibiliQrAuthState = 'pending' | 'scanned' | 'expired' | 'confirmed';

export interface BilibiliQrAuthResult {
  status: BilibiliQrAuthState;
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
  proxyConfigured: boolean;
  bilibiliAuthConfigured: boolean;
  instagramAuthConfigured: boolean;
  douyinAuthConfigured: boolean;
}

export interface HistoryResult {
  items: Task[];
  total: number;
  page: number;
  pageSize: number;
}
