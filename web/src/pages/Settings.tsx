import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, LogIn, QrCode, RefreshCw, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { ApiError, api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { useTheme, type Theme } from '@/hooks/useTheme';
import { cn } from '@/lib/cn';
import { formatBytes } from '@/lib/format';
import type {
  BilibiliAuthStatus,
  BilibiliQrAuthSession,
  DouyinAuthStatus,
  DouyinQrLoginResult,
  DouyinQrLoginSession,
  InstagramAuthStatus,
  InstagramLoginSession,
  Settings as SettingsType,
  SystemStatus,
} from '@/lib/types';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { EmptyState } from '@/components/ui/EmptyState';

const QUALITY_OPTIONS = [
  { value: 'best', label: '最佳画质' },
  { value: '2160p60', label: '2160p 60fps (4K)' },
  { value: '2160p', label: '2160p (4K)' },
  { value: '1440p60', label: '1440p 60fps (2K)' },
  { value: '1440p', label: '1440p (2K)' },
  { value: '1080p60', label: '1080p 60fps' },
  { value: '1080p', label: '1080p' },
  { value: '720p60', label: '720p 60fps' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
  { value: 'audio only', label: '仅音频' },
];

const FORMAT_OPTIONS = [
  { value: 'mp4', label: 'MP4' },
  { value: 'webm', label: 'WebM' },
  { value: 'm4a', label: 'M4A (音频)' },
  { value: 'mp3', label: 'MP3 (音频)' },
];

const AUDIO_FORMATS = new Set(['m4a', 'mp3']);

const CONCURRENT_OPTIONS = [1, 2, 3, 5, 10].map((n) => ({ value: String(n), label: `${n} 个任务` }));

const RETRY_OPTIONS = [0, 1, 2, 3, 5].map((n) => ({ value: String(n), label: `${n} 次` }));

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
];

const BILIBILI_AUTH_MODES = [
  { value: 'none', label: '未配置' },
  { value: 'qr', label: '扫码登录（推荐）' },
  { value: 'text', label: 'Cookie 文本' },
  { value: 'file', label: 'Cookie 文件' },
  { value: 'browser', label: '本机浏览器（兼容模式）' },
];

const INSTAGRAM_AUTH_MODES = [
  { value: 'none', label: '未配置' },
  { value: 'login', label: '浏览器登录（推荐）' },
  { value: 'text', label: 'Cookie 文本' },
  { value: 'file', label: 'Cookie 文件' },
  { value: 'browser', label: '本机浏览器（兼容模式）' },
];

const DOUYIN_AUTH_MODES = [
  { value: 'none', label: '未配置' },
  { value: 'login', label: '扫码登录（推荐）' },
  { value: 'file', label: 'Cookie 文件' },
  { value: 'browser', label: '环境变量浏览器' },
];

type BilibiliAuthMode = BilibiliAuthStatus['mode'] | 'qr';
type InstagramAuthMode = InstagramAuthStatus['mode'];
type DouyinAuthMode = DouyinAuthStatus['mode'];
type BilibiliQrUiState = 'idle' | 'starting' | 'pending' | 'scanned' | 'recovering' | 'expired' | 'error';
type InstagramLoginUiState = 'idle' | 'starting' | 'waiting' | 'recovering' | 'expired' | 'cancelled' | 'failed' | 'error';
type DouyinQrUiState = 'idle' | 'starting' | 'waiting' | 'recovering' | 'expired' | 'cancelled' | 'failed' | 'error';
const BILIBILI_QR_POLL_INTERVAL_MS = 2_000;
const BILIBILI_QR_MAX_RETRY_INTERVAL_MS = 8_000;
const BILIBILI_QR_LOCAL_POLL_LIMIT_MS = 5 * 60 * 1_000;
const INSTAGRAM_LOGIN_POLL_INTERVAL_MS = 2_000;
const INSTAGRAM_LOGIN_MAX_RETRY_INTERVAL_MS = 8_000;
const INSTAGRAM_LOGIN_LOCAL_POLL_LIMIT_MS = 10 * 60 * 1_000;
const DOUYIN_QR_POLL_INTERVAL_MS = 2_000;
const DOUYIN_QR_MAX_RETRY_INTERVAL_MS = 8_000;
const DOUYIN_QR_LOCAL_POLL_LIMIT_MS = 10 * 60 * 1_000;

function isRetryableBilibiliQrPollError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.code === 'NETWORK_ERROR' || err.code === 'RATE_LIMITED';
  }
  return err instanceof TypeError;
}

function isRetryableInstagramLoginPollError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.code === 'NETWORK_ERROR' || err.code === 'RATE_LIMITED';
  }
  return err instanceof TypeError;
}

function isRetryableDouyinQrPollError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.code === 'NETWORK_ERROR' || err.code === 'RATE_LIMITED';
  }
  return err instanceof TypeError;
}

function douyinQrErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.code === 'DOUYIN_LOGIN_SANDBOX_UNAVAILABLE') {
      return '当前受限环境无法启用安全浏览器沙箱，请在普通桌面 PowerShell 中启动应用后重试';
    }
    if (err.code === 'DOUYIN_LOGIN_CDP_TIMEOUT') {
      return '抖音登录窗口启动超时：请关闭残留的登录窗口后重试';
    }
    if (err.code === 'DOUYIN_LOGIN_BROWSER_EXITED') {
      return '抖音登录窗口在启动时意外退出：请关闭残留的 Chrome/Edge 进程后重试';
    }
    if (err.code === 'DOUYIN_LOGIN_CLEANUP_FAILED') {
      return '抖音登录窗口清理失败：请关闭残留的登录进程后重试';
    }
    if (err.code === 'DOUYIN_LOGIN_FAILED') {
      return '抖音登录窗口启动或通信失败：请关闭残留的登录窗口后重试';
    }
    if (err.code === 'BROWSER_EXECUTABLE_NOT_FOUND') {
      return '未找到可用的 Chrome 或 Edge：请先安装浏览器后重试';
    }
  }
  return err instanceof Error ? err.message : fallback;
}

function douyinQrFailureMessage(
  reason: Extract<DouyinQrLoginResult, { status: 'failed' }>['reason'],
): string {
  switch (reason) {
    case 'rate_limited':
      return '抖音已限制当前网络出口的登录请求（HTTP 429）：请稍后重试，或在代理/VPN 中切换节点';
    case 'cookie_missing':
      return '扫码已完成，但抖音未返回登录 Cookie：请确认扫码账号已登录并重试';
    case 'cookie_capture_failed':
      return '抖音登录 Cookie 读取失败：请关闭残留登录窗口后重试';
    case 'cookie_invalid':
      return '抖音返回的登录 Cookie 无效：请重新扫码登录';
    case 'cookie_save_failed':
      return '抖音登录 Cookie 保存失败：请检查 data 目录权限和磁盘空间后重试';
    case 'browser_closed':
      return '抖音登录窗口已关闭：请保持窗口打开直到提示登录成功';
    default:
      return '抖音登录失败，请重试';
  }
}

function instagramLoginErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.code === 'INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE') {
      return '当前受限环境无法启用安全浏览器沙箱，请在普通桌面 PowerShell 中启动应用后重试';
    }
    if (err.code === 'INSTAGRAM_LOGIN_CDP_TIMEOUT') {
      return 'Instagram 登录窗口启动超时：请关闭残留的登录窗口后重试';
    }
    if (err.code === 'INSTAGRAM_LOGIN_BROWSER_EXITED') {
      return 'Instagram 登录窗口在启动时意外退出：请关闭残留的 Chrome/Edge 进程后重试';
    }
    if (err.code === 'INSTAGRAM_LOGIN_CLEANUP_FAILED') {
      return 'Instagram 登录窗口清理失败：请关闭残留的 Chrome/Edge 登录进程后重试';
    }
    if (err.code === 'INSTAGRAM_LOGIN_FAILED') {
      return 'Instagram 登录窗口启动或通信失败：请关闭残留的登录窗口后重试';
    }
  }
  return err instanceof Error ? err.message : fallback;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card min-w-0 p-5">
      <h3 className="mb-4 text-sm font-semibold">{title}</h3>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-slate-300">{label}</label>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </div>
  );
}

export default function Settings() {
  const { toast } = useToast();
  const { theme: localTheme, setTheme } = useTheme();
  const [settings, setSettings] = useState<SettingsType | null>(null);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [maxSpeedMB, setMaxSpeedMB] = useState('0');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [systemError, setSystemError] = useState<string | null>(null);
  const [bilibiliAuth, setBilibiliAuth] = useState<BilibiliAuthStatus | null>(null);
  const [bilibiliAuthMode, setBilibiliAuthMode] = useState<BilibiliAuthMode>('none');
  const [bilibiliBrowser, setBilibiliBrowser] = useState('');
  const [bilibiliCookieText, setBilibiliCookieText] = useState('');
  const [bilibiliCookieFile, setBilibiliCookieFile] = useState<File | null>(null);
  const [bilibiliFileInputKey, setBilibiliFileInputKey] = useState(0);
  const [bilibiliAuthSaving, setBilibiliAuthSaving] = useState(false);
  const [bilibiliAuthError, setBilibiliAuthError] = useState<string | null>(null);
  const [bilibiliQrSession, setBilibiliQrSession] = useState<BilibiliQrAuthSession | null>(null);
  const [bilibiliQrState, setBilibiliQrState] = useState<BilibiliQrUiState>('idle');
  const bilibiliQrControllerRef = useRef<AbortController | null>(null);
  const bilibiliQrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bilibiliQrSessionIdRef = useRef<string | null>(null);
  const [douyinAuth, setDouyinAuth] = useState<DouyinAuthStatus | null>(null);
  const [douyinAuthMode, setDouyinAuthMode] = useState<DouyinAuthMode>('none');
  const [douyinCookieFile, setDouyinCookieFile] = useState<File | null>(null);
  const [douyinFileInputKey, setDouyinFileInputKey] = useState(0);
  const [douyinAuthSaving, setDouyinAuthSaving] = useState(false);
  const [douyinAuthError, setDouyinAuthError] = useState<string | null>(null);
  const [douyinQrSession, setDouyinQrSession] = useState<DouyinQrLoginSession | null>(null);
  const [douyinQrState, setDouyinQrState] = useState<DouyinQrUiState>('idle');
  const douyinQrControllerRef = useRef<AbortController | null>(null);
  const douyinQrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const douyinQrSessionIdRef = useRef<string | null>(null);
  const [instagramAuth, setInstagramAuth] = useState<InstagramAuthStatus | null>(null);
  const [instagramAuthMode, setInstagramAuthMode] = useState<InstagramAuthMode>('none');
  const [instagramBrowser, setInstagramBrowser] = useState('');
  const [instagramCookieText, setInstagramCookieText] = useState('');
  const [instagramCookieFile, setInstagramCookieFile] = useState<File | null>(null);
  const [instagramFileInputKey, setInstagramFileInputKey] = useState(0);
  const [instagramAuthSaving, setInstagramAuthSaving] = useState(false);
  const [instagramAuthError, setInstagramAuthError] = useState<string | null>(null);
  const [instagramLoginSession, setInstagramLoginSession] = useState<InstagramLoginSession | null>(null);
  const [instagramLoginState, setInstagramLoginState] = useState<InstagramLoginUiState>('idle');
  const instagramLoginControllerRef = useRef<AbortController | null>(null);
  const instagramLoginTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const instagramLoginSessionIdRef = useRef<string | null>(null);

  const stopBilibiliQrPolling = useCallback(() => {
    if (bilibiliQrTimerRef.current !== null) {
      clearTimeout(bilibiliQrTimerRef.current);
      bilibiliQrTimerRef.current = null;
    }
    bilibiliQrControllerRef.current?.abort();
    bilibiliQrControllerRef.current = null;
  }, []);

  const cancelBilibiliQrSession = useCallback(() => {
    const sessionId = bilibiliQrSessionIdRef.current;
    bilibiliQrSessionIdRef.current = null;
    stopBilibiliQrPolling();
    if (sessionId) void api.cancelBilibiliQrAuth(sessionId).catch(() => undefined);
  }, [stopBilibiliQrPolling]);

  const stopDouyinQrPolling = useCallback(() => {
    if (douyinQrTimerRef.current !== null) {
      clearTimeout(douyinQrTimerRef.current);
      douyinQrTimerRef.current = null;
    }
    douyinQrControllerRef.current?.abort();
    douyinQrControllerRef.current = null;
  }, []);

  const cancelDouyinQrSession = useCallback(() => {
    const sessionId = douyinQrSessionIdRef.current;
    douyinQrSessionIdRef.current = null;
    stopDouyinQrPolling();
    if (sessionId) void api.cancelDouyinQrLogin(sessionId).catch(() => undefined);
  }, [stopDouyinQrPolling]);

  const stopInstagramLoginPolling = useCallback(() => {
    if (instagramLoginTimerRef.current !== null) {
      clearTimeout(instagramLoginTimerRef.current);
      instagramLoginTimerRef.current = null;
    }
    instagramLoginControllerRef.current?.abort();
    instagramLoginControllerRef.current = null;
  }, []);

  const cancelInstagramLoginSession = useCallback(() => {
    const sessionId = instagramLoginSessionIdRef.current;
    instagramLoginSessionIdRef.current = null;
    stopInstagramLoginPolling();
    if (sessionId) void api.cancelInstagramLogin(sessionId).catch(() => undefined);
  }, [stopInstagramLoginPolling]);

  const loadSettings = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    try {
      const s = await api.getSettings(signal);
      setSettings(s);
      setMaxSpeedMB(s.maxSpeedBytesPerSec > 0 ? String(s.maxSpeedBytesPerSec / 1024 / 1024) : '0');
      setTheme(s.theme);
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        setLoadError(err instanceof Error ? err.message : '设置加载失败');
      }
    }
  }, [setTheme]);

  const loadSystem = useCallback(async (signal?: AbortSignal) => {
    setSystemError(null);
    try {
      setSystem(await api.system(signal));
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        setSystemError(err instanceof Error ? err.message : '系统状态加载失败');
      }
    }
  }, []);

  const loadBilibiliAuth = useCallback(async (signal?: AbortSignal) => {
    setBilibiliAuthError(null);
    try {
      const auth = await api.getBilibiliAuth(signal);
      setBilibiliAuth(auth);
      setBilibiliAuthMode(auth.mode);
      setBilibiliBrowser(auth.browser ?? '');
      setBilibiliCookieText('');
      setBilibiliCookieFile(null);
      setBilibiliFileInputKey((value) => value + 1);
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        setBilibiliAuthError(err instanceof Error ? err.message : 'Bilibili 登录配置加载失败');
      }
    }
  }, []);

  const loadDouyinAuth = useCallback(async (signal?: AbortSignal) => {
    setDouyinAuthError(null);
    try {
      const auth = await api.getDouyinAuth(signal);
      setDouyinAuth(auth);
      setDouyinAuthMode(auth.mode);
      setDouyinCookieFile(null);
      setDouyinFileInputKey((value) => value + 1);
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        setDouyinAuthError(err instanceof Error ? err.message : '抖音登录配置加载失败');
      }
    }
  }, []);

  const loadInstagramAuth = useCallback(async (signal?: AbortSignal) => {
    setInstagramAuthError(null);
    try {
      const auth = await api.getInstagramAuth(signal);
      setInstagramAuth(auth);
      setInstagramAuthMode(auth.mode);
      setInstagramBrowser(auth.browser ?? '');
      setInstagramCookieText('');
      setInstagramCookieFile(null);
      setInstagramFileInputKey((value) => value + 1);
    } catch (err) {
      if (!(err instanceof Error) || err.name !== 'AbortError') {
        setInstagramAuthError(err instanceof Error ? err.message : 'Instagram 登录配置加载失败');
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSettings(controller.signal);
    void loadSystem(controller.signal);
    void loadBilibiliAuth(controller.signal);
    void loadDouyinAuth(controller.signal);
    void loadInstagramAuth(controller.signal);
    return () => controller.abort();
  }, [loadBilibiliAuth, loadDouyinAuth, loadInstagramAuth, loadSettings, loadSystem]);

  useEffect(() => cancelBilibiliQrSession, [cancelBilibiliQrSession]);
  useEffect(() => cancelDouyinQrSession, [cancelDouyinQrSession]);
  useEffect(() => cancelInstagramLoginSession, [cancelInstagramLoginSession]);

  function patch(p: Partial<SettingsType>) {
    setSettings((prev) => (prev ? { ...prev, ...p } : prev));
  }

  function changeQuality(value: string) {
    if (!settings) return;
    const audioOnly = value === 'audio only';
    const compatibleFormat = audioOnly
      ? (AUDIO_FORMATS.has(settings.downloadFormat) ? settings.downloadFormat : 'm4a')
      : (AUDIO_FORMATS.has(settings.downloadFormat) ? 'mp4' : settings.downloadFormat);
    patch({ downloadQuality: value, downloadFormat: compatibleFormat });
  }

  function changeBilibiliAuthMode(value: string) {
    if (value !== 'none' && value !== 'qr' && value !== 'text' && value !== 'file' && value !== 'browser') return;
    cancelBilibiliQrSession();
    setBilibiliQrSession(null);
    setBilibiliQrState('idle');
    setBilibiliAuthMode(value);
    setBilibiliAuthError(null);
    if (value !== 'text') setBilibiliCookieText('');
    if (value !== 'file') {
      setBilibiliCookieFile(null);
      setBilibiliFileInputKey((key) => key + 1);
    }
    if (value === 'qr') void startBilibiliQrLogin();
  }

  function changeDouyinAuthMode(value: string) {
    if (value !== 'none' && value !== 'login' && value !== 'file' && value !== 'browser') return;
    cancelDouyinQrSession();
    setDouyinQrSession(null);
    setDouyinQrState('idle');
    setDouyinAuthMode(value);
    setDouyinAuthError(null);
    if (value !== 'file') {
      setDouyinCookieFile(null);
      setDouyinFileInputKey((key) => key + 1);
    }
    if (value === 'login') void startDouyinQrLogin();
  }

  function changeInstagramAuthMode(value: string) {
    if (value !== 'none' && value !== 'login' && value !== 'text' && value !== 'file' && value !== 'browser') return;
    cancelInstagramLoginSession();
    setInstagramLoginSession(null);
    setInstagramLoginState('idle');
    setInstagramAuthMode(value);
    setInstagramAuthError(null);
    if (value !== 'text') setInstagramCookieText('');
    if (value !== 'file') {
      setInstagramCookieFile(null);
      setInstagramFileInputKey((key) => key + 1);
    }
    if (value === 'login') void startInstagramLogin();
  }

  function cancelBilibiliQrLogin() {
    cancelBilibiliQrSession();
    setBilibiliQrSession(null);
    setBilibiliQrState('idle');
    setBilibiliAuthError(null);
  }

  function cancelDouyinQrLogin() {
    cancelDouyinQrSession();
    setDouyinQrSession(null);
    setDouyinQrState('cancelled');
    setDouyinAuthError(null);
  }

  function cancelInstagramBrowserLogin() {
    cancelInstagramLoginSession();
    setInstagramLoginSession(null);
    setInstagramLoginState('cancelled');
    setInstagramAuthError(null);
  }

  async function startBilibiliQrLogin() {
    if (!bilibiliAuth || bilibiliAuth.managedBy === 'environment') return;

    cancelBilibiliQrSession();
    setBilibiliQrSession(null);
    setBilibiliQrState('starting');
    setBilibiliAuthError(null);
    const controller = new AbortController();
    bilibiliQrControllerRef.current = controller;
    let consecutivePollFailures = 0;
    let pollStartedAtMs = 0;

    const fail = (err: unknown, fallback: string) => {
      if (controller.signal.aborted || bilibiliQrControllerRef.current !== controller) return;
      const message = err instanceof Error ? err.message : fallback;
      bilibiliQrControllerRef.current = null;
      setBilibiliQrSession(null);
      setBilibiliQrState('error');
      setBilibiliAuthError(message);
    };

    const remainingLocalPollTime = () => (
      pollStartedAtMs === 0
        ? BILIBILI_QR_LOCAL_POLL_LIMIT_MS
        : Math.max(0, BILIBILI_QR_LOCAL_POLL_LIMIT_MS - (performance.now() - pollStartedAtMs))
    );

    const stopAtLocalPollLimit = (sessionId: string) => {
      if (controller.signal.aborted || bilibiliQrControllerRef.current !== controller) return;
      bilibiliQrTimerRef.current = null;
      bilibiliQrControllerRef.current = null;
      bilibiliQrSessionIdRef.current = null;
      setBilibiliQrSession(null);
      setBilibiliQrState('error');
      setBilibiliAuthError('Bilibili 登录状态查询超时，请重新生成二维码');
      void api.cancelBilibiliQrAuth(sessionId).catch(() => undefined);
    };

    const poll = async (sessionId: string): Promise<void> => {
      if (controller.signal.aborted || bilibiliQrControllerRef.current !== controller) return;
      if (remainingLocalPollTime() <= 0) {
        stopAtLocalPollLimit(sessionId);
        return;
      }
      try {
        const result = await api.pollBilibiliQrAuth(sessionId, controller.signal);
        if (controller.signal.aborted || bilibiliQrControllerRef.current !== controller) return;
        consecutivePollFailures = 0;
        setBilibiliAuthError(null);

        if (result.status === 'confirmed') {
          const auth = result.auth ?? await api.getBilibiliAuth(controller.signal);
          if (controller.signal.aborted || bilibiliQrControllerRef.current !== controller) return;
          const completedSessionId = bilibiliQrSessionIdRef.current;
          bilibiliQrSessionIdRef.current = null;
          bilibiliQrTimerRef.current = null;
          bilibiliQrControllerRef.current = null;
          setBilibiliQrSession(null);
          setBilibiliQrState('idle');
          setBilibiliAuth(auth);
          setBilibiliAuthMode(auth.mode);
          setBilibiliBrowser(auth.browser ?? '');
          if (completedSessionId) void api.cancelBilibiliQrAuth(completedSessionId).catch(() => undefined);
          toast('success', 'Bilibili 扫码登录成功');
          void loadSystem();
          return;
        }

        if (result.status === 'expired') {
          bilibiliQrControllerRef.current = null;
          bilibiliQrSessionIdRef.current = null;
          setBilibiliQrSession(null);
          setBilibiliQrState('expired');
          return;
        }

        setBilibiliQrState(result.status);
        const nextPollDelay = Math.min(BILIBILI_QR_POLL_INTERVAL_MS, remainingLocalPollTime());
        bilibiliQrTimerRef.current = setTimeout(
          () => void poll(sessionId),
          nextPollDelay,
        );
      } catch (err) {
        if (controller.signal.aborted || bilibiliQrControllerRef.current !== controller) return;
        if (isRetryableBilibiliQrPollError(err) && remainingLocalPollTime() > 0) {
          consecutivePollFailures += 1;
          setBilibiliQrState('recovering');
          setBilibiliAuthError(null);
          const retryDelay = Math.min(
            BILIBILI_QR_POLL_INTERVAL_MS * (2 ** Math.min(consecutivePollFailures - 1, 2)),
            BILIBILI_QR_MAX_RETRY_INTERVAL_MS,
            remainingLocalPollTime(),
          );
          bilibiliQrTimerRef.current = setTimeout(
            () => void poll(sessionId),
            retryDelay,
          );
          return;
        }
        if (isRetryableBilibiliQrPollError(err) && remainingLocalPollTime() <= 0) {
          stopAtLocalPollLimit(sessionId);
          return;
        }
        fail(err, 'Bilibili 登录状态查询失败');
      }
    };

    try {
      const session = await api.startBilibiliQrAuth(controller.signal);
      if (controller.signal.aborted || bilibiliQrControllerRef.current !== controller) return;
      bilibiliQrSessionIdRef.current = session.sessionId;
      pollStartedAtMs = performance.now();
      setBilibiliQrSession(session);
      setBilibiliQrState('pending');
      bilibiliQrTimerRef.current = setTimeout(
        () => void poll(session.sessionId),
        BILIBILI_QR_POLL_INTERVAL_MS,
      );
    } catch (err) {
      fail(err, 'Bilibili 登录二维码生成失败');
    }
  }

  async function startDouyinQrLogin() {
    if (!douyinAuth || douyinAuth.managedBy === 'environment') return;

    cancelDouyinQrSession();
    setDouyinQrSession(null);
    setDouyinQrState('starting');
    setDouyinAuthError(null);
    const controller = new AbortController();
    douyinQrControllerRef.current = controller;
    let consecutivePollFailures = 0;
    let pollStartedAtMs = 0;

    const fail = (err: unknown, fallback: string) => {
      if (controller.signal.aborted || douyinQrControllerRef.current !== controller) return;
      const message = douyinQrErrorMessage(err, fallback);
      const failedSessionId = douyinQrSessionIdRef.current;
      douyinQrSessionIdRef.current = null;
      douyinQrTimerRef.current = null;
      douyinQrControllerRef.current = null;
      setDouyinQrSession(null);
      setDouyinQrState('error');
      setDouyinAuthError(message);
      if (failedSessionId) void api.cancelDouyinQrLogin(failedSessionId).catch(() => undefined);
    };

    const remainingLocalPollTime = () => (
      pollStartedAtMs === 0
        ? DOUYIN_QR_LOCAL_POLL_LIMIT_MS
        : Math.max(0, DOUYIN_QR_LOCAL_POLL_LIMIT_MS - (performance.now() - pollStartedAtMs))
    );

    const stopAtLocalPollLimit = (sessionId: string) => {
      if (controller.signal.aborted || douyinQrControllerRef.current !== controller) return;
      douyinQrTimerRef.current = null;
      douyinQrControllerRef.current = null;
      douyinQrSessionIdRef.current = null;
      setDouyinQrSession(null);
      setDouyinQrState('error');
      setDouyinAuthError('抖音登录状态查询超时，请重新打开登录窗口');
      void api.cancelDouyinQrLogin(sessionId).catch(() => undefined);
    };

    const poll = async (sessionId: string): Promise<void> => {
      if (controller.signal.aborted || douyinQrControllerRef.current !== controller) return;
      if (remainingLocalPollTime() <= 0) {
        stopAtLocalPollLimit(sessionId);
        return;
      }

      try {
        const result = await api.pollDouyinQrLogin(sessionId, controller.signal);
        if (controller.signal.aborted || douyinQrControllerRef.current !== controller) return;
        consecutivePollFailures = 0;
        setDouyinAuthError(null);

        if (result.status === 'authenticated') {
          const auth = result.auth ?? await api.getDouyinAuth(controller.signal);
          if (controller.signal.aborted || douyinQrControllerRef.current !== controller) return;
          const completedSessionId = douyinQrSessionIdRef.current;
          douyinQrSessionIdRef.current = null;
          douyinQrTimerRef.current = null;
          douyinQrControllerRef.current = null;
          setDouyinQrSession(null);
          setDouyinQrState('idle');
          setDouyinAuth(auth);
          setDouyinAuthMode(auth.mode);
          setDouyinCookieFile(null);
          setDouyinFileInputKey((key) => key + 1);
          if (completedSessionId) void api.cancelDouyinQrLogin(completedSessionId).catch(() => undefined);
          toast('success', '抖音扫码登录成功');
          void loadSystem();
          return;
        }

        if (result.status === 'expired' || result.status === 'cancelled' || result.status === 'failed') {
          douyinQrTimerRef.current = null;
          douyinQrControllerRef.current = null;
          douyinQrSessionIdRef.current = null;
          setDouyinQrSession(null);
          setDouyinQrState(result.status);
          if (result.status === 'failed') {
            setDouyinAuthError(douyinQrFailureMessage(result.reason));
          }
          return;
        }

        setDouyinQrState('waiting');
        const nextPollDelay = Math.min(DOUYIN_QR_POLL_INTERVAL_MS, remainingLocalPollTime());
        douyinQrTimerRef.current = setTimeout(
          () => void poll(sessionId),
          nextPollDelay,
        );
      } catch (err) {
        if (controller.signal.aborted || douyinQrControllerRef.current !== controller) return;
        if (isRetryableDouyinQrPollError(err) && remainingLocalPollTime() > 0) {
          consecutivePollFailures += 1;
          setDouyinQrState('recovering');
          setDouyinAuthError(null);
          const retryDelay = Math.min(
            DOUYIN_QR_POLL_INTERVAL_MS * (2 ** Math.min(consecutivePollFailures - 1, 2)),
            DOUYIN_QR_MAX_RETRY_INTERVAL_MS,
            remainingLocalPollTime(),
          );
          douyinQrTimerRef.current = setTimeout(
            () => void poll(sessionId),
            retryDelay,
          );
          return;
        }
        if (isRetryableDouyinQrPollError(err) && remainingLocalPollTime() <= 0) {
          stopAtLocalPollLimit(sessionId);
          return;
        }
        fail(err, '抖音登录状态查询失败');
      }
    };

    try {
      const session = await api.startDouyinQrLogin(controller.signal);
      if (controller.signal.aborted || douyinQrControllerRef.current !== controller) return;
      douyinQrSessionIdRef.current = session.sessionId;
      pollStartedAtMs = performance.now();
      setDouyinQrSession(session);
      setDouyinQrState('waiting');
      douyinQrTimerRef.current = setTimeout(
        () => void poll(session.sessionId),
        DOUYIN_QR_POLL_INTERVAL_MS,
      );
    } catch (err) {
      fail(err, '抖音登录窗口打开失败');
    }
  }

  async function startInstagramLogin() {
    if (!instagramAuth || instagramAuth.managedBy === 'environment') return;

    cancelInstagramLoginSession();
    setInstagramLoginSession(null);
    setInstagramLoginState('starting');
    setInstagramAuthError(null);
    const controller = new AbortController();
    instagramLoginControllerRef.current = controller;
    let consecutivePollFailures = 0;
    let pollStartedAtMs = 0;

    const fail = (err: unknown, fallback: string) => {
      if (controller.signal.aborted || instagramLoginControllerRef.current !== controller) return;
      const message = instagramLoginErrorMessage(err, fallback);
      const failedSessionId = instagramLoginSessionIdRef.current;
      instagramLoginSessionIdRef.current = null;
      instagramLoginTimerRef.current = null;
      instagramLoginControllerRef.current = null;
      setInstagramLoginSession(null);
      setInstagramLoginState('error');
      setInstagramAuthError(message);
      if (failedSessionId) void api.cancelInstagramLogin(failedSessionId).catch(() => undefined);
    };

    const remainingLocalPollTime = () => (
      pollStartedAtMs === 0
        ? INSTAGRAM_LOGIN_LOCAL_POLL_LIMIT_MS
        : Math.max(0, INSTAGRAM_LOGIN_LOCAL_POLL_LIMIT_MS - (performance.now() - pollStartedAtMs))
    );

    const stopAtLocalPollLimit = (sessionId: string) => {
      if (controller.signal.aborted || instagramLoginControllerRef.current !== controller) return;
      instagramLoginTimerRef.current = null;
      instagramLoginControllerRef.current = null;
      instagramLoginSessionIdRef.current = null;
      setInstagramLoginSession(null);
      setInstagramLoginState('error');
      setInstagramAuthError('Instagram 登录状态查询超时，请重新打开登录窗口');
      void api.cancelInstagramLogin(sessionId).catch(() => undefined);
    };

    const poll = async (sessionId: string): Promise<void> => {
      if (controller.signal.aborted || instagramLoginControllerRef.current !== controller) return;
      if (remainingLocalPollTime() <= 0) {
        stopAtLocalPollLimit(sessionId);
        return;
      }

      try {
        const result = await api.pollInstagramLogin(sessionId, controller.signal);
        if (controller.signal.aborted || instagramLoginControllerRef.current !== controller) return;
        consecutivePollFailures = 0;
        setInstagramAuthError(null);

        if (result.status === 'authenticated') {
          const auth = result.auth ?? await api.getInstagramAuth(controller.signal);
          if (controller.signal.aborted || instagramLoginControllerRef.current !== controller) return;
          const completedSessionId = instagramLoginSessionIdRef.current;
          instagramLoginSessionIdRef.current = null;
          instagramLoginTimerRef.current = null;
          instagramLoginControllerRef.current = null;
          setInstagramLoginSession(null);
          setInstagramLoginState('idle');
          setInstagramAuth(auth);
          setInstagramAuthMode(auth.mode);
          setInstagramBrowser(auth.browser ?? '');
          setInstagramCookieText('');
          setInstagramCookieFile(null);
          setInstagramFileInputKey((key) => key + 1);
          if (completedSessionId) void api.cancelInstagramLogin(completedSessionId).catch(() => undefined);
          toast('success', 'Instagram 浏览器登录成功');
          void loadSystem();
          return;
        }

        if (result.status === 'expired' || result.status === 'cancelled' || result.status === 'failed') {
          instagramLoginTimerRef.current = null;
          instagramLoginControllerRef.current = null;
          instagramLoginSessionIdRef.current = null;
          setInstagramLoginSession(null);
          setInstagramLoginState(result.status);
          if (result.status === 'failed') {
            setInstagramAuthError(
              result.reason === 'rate_limited'
                ? (system?.proxyConfigured
                    ? 'Instagram 已限制当前代理出口的登录请求（HTTP 429）：请在代理/VPN 中切换节点；仅修改 YTDLP_PROXY 地址时需要重启应用，或稍后重试'
                    : 'Instagram 已限制当前网络出口的登录请求（HTTP 429）：请稍后重试，或在 .env 中配置 YTDLP_PROXY 后重启应用')
                : 'Instagram 登录失败，请重试',
            );
          }
          return;
        }

        setInstagramLoginState('waiting');
        const nextPollDelay = Math.min(INSTAGRAM_LOGIN_POLL_INTERVAL_MS, remainingLocalPollTime());
        instagramLoginTimerRef.current = setTimeout(
          () => void poll(sessionId),
          nextPollDelay,
        );
      } catch (err) {
        if (controller.signal.aborted || instagramLoginControllerRef.current !== controller) return;
        if (isRetryableInstagramLoginPollError(err) && remainingLocalPollTime() > 0) {
          consecutivePollFailures += 1;
          setInstagramLoginState('recovering');
          setInstagramAuthError(null);
          const retryDelay = Math.min(
            INSTAGRAM_LOGIN_POLL_INTERVAL_MS * (2 ** Math.min(consecutivePollFailures - 1, 2)),
            INSTAGRAM_LOGIN_MAX_RETRY_INTERVAL_MS,
            remainingLocalPollTime(),
          );
          instagramLoginTimerRef.current = setTimeout(
            () => void poll(sessionId),
            retryDelay,
          );
          return;
        }
        if (isRetryableInstagramLoginPollError(err) && remainingLocalPollTime() <= 0) {
          stopAtLocalPollLimit(sessionId);
          return;
        }
        fail(err, 'Instagram 登录状态查询失败');
      }
    };

    try {
      const session = await api.startInstagramLogin(controller.signal);
      if (controller.signal.aborted || instagramLoginControllerRef.current !== controller) return;
      instagramLoginSessionIdRef.current = session.sessionId;
      pollStartedAtMs = performance.now();
      setInstagramLoginSession(session);
      setInstagramLoginState('waiting');
      instagramLoginTimerRef.current = setTimeout(
        () => void poll(session.sessionId),
        INSTAGRAM_LOGIN_POLL_INTERVAL_MS,
      );
    } catch (err) {
      fail(err, 'Instagram 登录窗口打开失败');
    }
  }

  async function save() {
    if (!settings) return;
    setSaving(true);
    try {
      const mb = parseFloat(maxSpeedMB);
      const bytes = Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1024 * 1024) : 0;
      const next = await api.updateSettings({ ...settings, maxSpeedBytesPerSec: bytes, theme: localTheme });
      setSettings(next);
      setTheme(next.theme);
      void loadSystem();
      toast('success', '设置已保存');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function saveBilibiliAuth() {
    if (!bilibiliAuth || bilibiliAuth.managedBy === 'environment') return;
    if (bilibiliAuthMode === 'qr') return;
    if (bilibiliAuthMode === 'file' && !bilibiliCookieFile) {
      toast('error', '请选择 Cookie 文件');
      return;
    }
    const cookieText = bilibiliCookieText.trim();
    if (bilibiliAuthMode === 'text' && !cookieText) {
      toast('error', '请粘贴 Bilibili Cookie 请求头');
      return;
    }
    const browser = bilibiliBrowser.trim();
    if (bilibiliAuthMode === 'browser' && !browser) {
      toast('error', '请输入浏览器规格');
      return;
    }

    setBilibiliAuthSaving(true);
    setBilibiliAuthError(null);
    try {
      let next: BilibiliAuthStatus;
      if (bilibiliAuthMode === 'none') {
        next = await api.deleteBilibiliAuth();
      } else if (bilibiliAuthMode === 'text') {
        next = await api.setBilibiliCookieText(cookieText);
      } else if (bilibiliAuthMode === 'file') {
        next = await api.setBilibiliCookieFile(bilibiliCookieFile!);
      } else {
        next = await api.setBilibiliBrowserAuth(browser);
      }
      setBilibiliAuth(next);
      setBilibiliAuthMode(next.mode);
      setBilibiliBrowser(next.browser ?? '');
      setBilibiliCookieText('');
      setBilibiliCookieFile(null);
      setBilibiliFileInputKey((key) => key + 1);
      await loadSystem();
      toast(
        'success',
        next.mode === 'none' ? 'Bilibili 登录配置已清除' : 'Bilibili 登录配置已保存，将在解析时验证',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bilibili 登录配置更新失败';
      setBilibiliAuthError(message);
      toast('error', message);
    } finally {
      setBilibiliAuthSaving(false);
    }
  }

  async function saveDouyinAuth() {
    if (!douyinAuth || douyinAuth.managedBy === 'environment') return;
    if (douyinAuthMode === 'login' || douyinAuthMode === 'browser') return;
    if (douyinAuthMode === 'file' && !douyinCookieFile) {
      toast('error', '请选择抖音 Cookie 文件');
      return;
    }

    setDouyinAuthSaving(true);
    setDouyinAuthError(null);
    try {
      const next = douyinAuthMode === 'none'
        ? await api.deleteDouyinAuth()
        : await api.setDouyinCookieFile(douyinCookieFile!);
      setDouyinAuth(next);
      setDouyinAuthMode(next.mode);
      setDouyinCookieFile(null);
      setDouyinFileInputKey((key) => key + 1);
      await loadSystem();
      toast('success', next.mode === 'none' ? '抖音登录配置已清除' : '抖音登录配置已保存，将在解析时验证');
    } catch (err) {
      const message = err instanceof Error ? err.message : '抖音登录配置更新失败';
      setDouyinAuthError(message);
      toast('error', message);
    } finally {
      setDouyinAuthSaving(false);
    }
  }

  async function saveInstagramAuth() {
    if (!instagramAuth || instagramAuth.managedBy === 'environment') return;
    if (instagramAuthMode === 'login') return;
    if (instagramAuthMode === 'file' && !instagramCookieFile) {
      toast('error', '请选择 Cookie 文件');
      return;
    }
    const cookieText = instagramCookieText.trim();
    if (instagramAuthMode === 'text' && !cookieText) {
      toast('error', '请粘贴 Instagram Cookie 请求头');
      return;
    }
    const browser = instagramBrowser.trim();
    if (instagramAuthMode === 'browser' && !browser) {
      toast('error', '请输入浏览器规格');
      return;
    }

    setInstagramAuthSaving(true);
    setInstagramAuthError(null);
    try {
      let next: InstagramAuthStatus;
      if (instagramAuthMode === 'none') {
        next = await api.deleteInstagramAuth();
      } else if (instagramAuthMode === 'text') {
        next = await api.setInstagramCookieText(cookieText);
      } else if (instagramAuthMode === 'file') {
        next = await api.setInstagramCookieFile(instagramCookieFile!);
      } else {
        next = await api.setInstagramBrowserAuth(browser);
      }
      setInstagramAuth(next);
      setInstagramAuthMode(next.mode);
      setInstagramBrowser(next.browser ?? '');
      setInstagramCookieText('');
      setInstagramCookieFile(null);
      setInstagramFileInputKey((key) => key + 1);
      await loadSystem();
      toast(
        'success',
        next.mode === 'none' ? 'Instagram 登录配置已清除' : 'Instagram 登录配置已保存，将在解析时验证',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Instagram 登录配置更新失败';
      setInstagramAuthError(message);
      toast('error', message);
    } finally {
      setInstagramAuthSaving(false);
    }
  }

  if (!settings) {
    if (loadError) {
      return (
        <EmptyState
          icon="!"
          title="设置加载失败"
          description={loadError}
          action={<Button size="sm" onClick={() => void loadSettings()}>重新加载</Button>}
        />
      );
    }
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="下载设置">
          <Field label="默认下载质量" htmlFor="settings-download-quality">
            <Select id="settings-download-quality" value={settings.downloadQuality} onChange={changeQuality} options={QUALITY_OPTIONS} />
          </Field>
          <Field label="默认文件格式" htmlFor="settings-download-format">
            <Select
              id="settings-download-format"
              value={settings.downloadFormat}
              onChange={(v) => patch({ downloadFormat: v })}
              options={FORMAT_OPTIONS.filter((option) =>
                settings.downloadQuality === 'audio only'
                  ? AUDIO_FORMATS.has(option.value)
                  : !AUDIO_FORMATS.has(option.value),
              )}
            />
          </Field>
          <Field label="最大并发任务" htmlFor="settings-max-concurrent" hint="超过并发限制的任务将进入等待队列">
            <Select
              id="settings-max-concurrent"
              value={String(settings.maxConcurrent)}
              onChange={(v) => patch({ maxConcurrent: parseInt(v, 10) })}
              options={CONCURRENT_OPTIONS}
            />
          </Field>
          <Field label="默认保存目录" htmlFor="settings-save-dir">
            <input id="settings-save-dir" className="input" value={settings.saveDir} onChange={(e) => patch({ saveDir: e.target.value })} />
          </Field>
        </Section>

        <div className="flex flex-col gap-4">
          <Section title="网络设置">
            <Field label="最大下载速度（MB/s）" htmlFor="settings-max-speed" hint="0 表示不限速">
              <input
                id="settings-max-speed"
                type="number"
                min="0"
                step="0.5"
                className="input"
                value={maxSpeedMB}
                onChange={(e) => setMaxSpeedMB(e.target.value)}
              />
            </Field>
            <Field label="请求超时时间（秒）" htmlFor="settings-request-timeout">
              <input
                id="settings-request-timeout"
                type="number"
                min="5"
                className="input"
                value={settings.requestTimeoutSec}
                onChange={(e) => patch({ requestTimeoutSec: parseInt(e.target.value, 10) || 30 })}
              />
            </Field>
            <Field label="自动重试次数" htmlFor="settings-auto-retry">
              <Select id="settings-auto-retry" value={String(settings.autoRetry)} onChange={(v) => patch({ autoRetry: parseInt(v, 10) })} options={RETRY_OPTIONS} />
            </Field>
          </Section>

          <Section title="外观">
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="主题">
              {THEMES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTheme(t.value)}
                  aria-pressed={localTheme === t.value}
                  className={cn(
                    'rounded-xl border px-3 py-2.5 text-sm font-medium transition',
                    localTheme === t.value
                      ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/50 dark:text-brand-300'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </Section>
        </div>

        <Section title="Bilibili 登录">
          {bilibiliAuth ? (
            <>
              <Row
                label="当前状态"
                value={bilibiliAuth.configured ? '配置已保存，解析时验证' : '未配置'}
                valueClass="text-amber-500"
              />
              {bilibiliAuth.managedBy === 'environment' && (
                <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  登录配置由环境变量管理，网页端不可修改。
                </div>
              )}
              <Field label="配置模式" htmlFor="settings-bilibili-auth-mode">
                <Select
                  id="settings-bilibili-auth-mode"
                  value={bilibiliAuthMode}
                  onChange={changeBilibiliAuthMode}
                  options={BILIBILI_AUTH_MODES}
                  disabled={bilibiliAuth.managedBy === 'environment'}
                />
              </Field>
              {bilibiliAuthMode === 'qr' && (
                <div
                  className="flex min-h-[308px] flex-col items-center justify-center gap-4 border-y border-slate-100 py-4 dark:border-slate-800"
                  aria-busy={bilibiliQrState === 'starting'}
                >
                  <div
                    className="flex h-56 w-56 shrink-0 items-center justify-center bg-white p-4 shadow-sm ring-1 ring-slate-200"
                  >
                    {bilibiliQrSession && (bilibiliQrState === 'pending' || bilibiliQrState === 'scanned' || bilibiliQrState === 'recovering') ? (
                      <QRCodeSVG
                        value={bilibiliQrSession.loginUrl}
                        size={192}
                        level="M"
                        bgColor="#ffffff"
                        fgColor="#0f172a"
                        title="Bilibili 登录二维码"
                      />
                    ) : bilibiliQrState === 'starting' ? (
                      <Spinner className="h-8 w-8" />
                    ) : (
                      <QrCode aria-hidden="true" className="h-14 w-14 text-slate-300" strokeWidth={1.5} />
                    )}
                  </div>

                  <div className="min-h-10 text-center" role="status" aria-live="polite" aria-atomic="true">
                    {bilibiliQrState === 'starting' && (
                      <p className="text-sm text-slate-600 dark:text-slate-300">正在生成登录二维码…</p>
                    )}
                    {bilibiliQrState === 'pending' && (
                      <p className="text-sm text-slate-600 dark:text-slate-300">请使用哔哩哔哩客户端扫码</p>
                    )}
                    {bilibiliQrState === 'scanned' && (
                      <p className="inline-flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                        已扫码，请在手机上确认登录
                      </p>
                    )}
                    {bilibiliQrState === 'recovering' && (
                      <p className="text-sm text-amber-600 dark:text-amber-400">网络波动，正在自动重试登录状态</p>
                    )}
                    {bilibiliQrState === 'expired' && (
                      <p className="text-sm text-amber-600 dark:text-amber-400">二维码已过期，请重新生成</p>
                    )}
                    {bilibiliQrState === 'error' && (
                      <p className="text-sm text-rose-500">
                        {bilibiliAuth.configured ? '本次扫码失败，已保存的登录配置未受影响' : '本次扫码失败'}
                      </p>
                    )}
                    {bilibiliQrState === 'idle' && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">使用哔哩哔哩客户端扫码后在手机上确认</p>
                    )}
                  </div>

                  {(bilibiliQrState === 'pending' || bilibiliQrState === 'scanned' || bilibiliQrState === 'recovering' || bilibiliQrState === 'starting') ? (
                    <Button size="sm" variant="outline" onClick={cancelBilibiliQrLogin}>
                      <X aria-hidden="true" className="h-4 w-4" />
                      取消
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => void startBilibiliQrLogin()}>
                      {bilibiliQrState === 'idle' ? (
                        <QrCode aria-hidden="true" className="h-4 w-4" />
                      ) : (
                        <RefreshCw aria-hidden="true" className="h-4 w-4" />
                      )}
                      {bilibiliQrState === 'idle' ? '生成登录二维码' : '重新生成'}
                    </Button>
                  )}
                </div>
              )}
              {bilibiliAuthMode === 'file' && (
                <Field label="Cookie 文件" htmlFor="settings-bilibili-cookie-file">
                  <input
                    key={bilibiliFileInputKey}
                    id="settings-bilibili-cookie-file"
                    type="file"
                    accept=".txt,text/plain"
                    disabled={bilibiliAuth.managedBy === 'environment'}
                    onChange={(event) => {
                      setBilibiliAuthError(null);
                      setBilibiliCookieFile(event.target.files?.[0] ?? null);
                    }}
                    className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-300 dark:file:bg-slate-800 dark:file:text-slate-200 dark:hover:file:bg-slate-700"
                  />
                </Field>
              )}
              {bilibiliAuthMode === 'text' && (
                <Field
                  label="Cookie 请求头"
                  htmlFor="settings-bilibili-cookie-text"
                  hint="仅将本人 Cookie 提交到本机服务，保存后不会回显；远程访问本页面时必须使用 HTTPS。"
                >
                  <input
                    id="settings-bilibili-cookie-text"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    className="input font-mono"
                    value={bilibiliCookieText}
                    disabled={bilibiliAuth.managedBy === 'environment'}
                    onChange={(event) => {
                      setBilibiliAuthError(null);
                      setBilibiliCookieText(event.target.value);
                    }}
                    placeholder="SESSDATA=...; bili_jct=...; DedeUserID=..."
                  />
                </Field>
              )}
              {bilibiliAuthMode === 'browser' && (
                <Field
                  label="浏览器规格"
                  htmlFor="settings-bilibili-browser"
                  hint="兼容模式需要完全退出 Chrome/Edge（包括后台进程）；Windows 新版 Chrome 即使退出也可能因 DPAPI/App-Bound 加密而无法读取。推荐使用 Cookie 文本或 Cookie 文件。"
                >
                  <input
                    id="settings-bilibili-browser"
                    className="input"
                    value={bilibiliBrowser}
                    disabled={bilibiliAuth.managedBy === 'environment'}
                    onChange={(event) => {
                      setBilibiliAuthError(null);
                      setBilibiliBrowser(event.target.value);
                    }}
                    placeholder="例如 edge 或 chrome:Default"
                  />
                </Field>
              )}
              {bilibiliAuthError && (
                <div role="alert" className="text-sm text-rose-500">{bilibiliAuthError}</div>
              )}
              {bilibiliAuthMode !== 'qr' && <div className="flex justify-end">
                <Button
                  size="sm"
                  variant={bilibiliAuthMode === 'none' ? 'outline' : 'primary'}
                  loading={bilibiliAuthSaving}
                  disabled={
                    bilibiliAuth.managedBy === 'environment' ||
                    (bilibiliAuthMode === 'none' && bilibiliAuth.mode === 'none') ||
                    (bilibiliAuthMode === 'text' && !bilibiliCookieText.trim()) ||
                    (bilibiliAuthMode === 'file' && !bilibiliCookieFile) ||
                    (bilibiliAuthMode === 'browser' && !bilibiliBrowser.trim())
                  }
                  onClick={() => void saveBilibiliAuth()}
                >
                  {bilibiliAuthMode === 'none' ? '清除配置' : '应用配置'}
                </Button>
              </div>}
            </>
          ) : bilibiliAuthError ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-sm text-rose-500">
              <span>{bilibiliAuthError}</span>
              <Button size="sm" variant="outline" onClick={() => void loadBilibiliAuth()}>重试</Button>
            </div>
          ) : (
            <div role="status" aria-label="正在加载 Bilibili 登录配置" className="flex justify-center py-6"><Spinner /></div>
          )}
        </Section>

        <Section title="抖音登录">
          {douyinAuth ? (
            <>
              <Row
                label="当前状态"
                value={douyinAuth.configured ? '配置已保存，解析时验证' : '未配置'}
                valueClass="text-amber-500"
              />
              {douyinAuth.managedBy === 'environment' && (
                <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  登录配置由环境变量管理，网页端不可修改。
                </div>
              )}
              <Field label="配置模式" htmlFor="settings-douyin-auth-mode">
                <Select
                  id="settings-douyin-auth-mode"
                  value={douyinAuthMode}
                  onChange={changeDouyinAuthMode}
                  options={DOUYIN_AUTH_MODES}
                  disabled={douyinAuth.managedBy === 'environment'}
                />
              </Field>
              {douyinAuthMode === 'login' && (
                <div
                  className="flex min-h-[220px] flex-col items-center justify-center gap-4 border-y border-slate-100 py-5 dark:border-slate-800"
                  aria-busy={douyinQrState === 'starting'}
                >
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-rose-500 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400">
                    {douyinQrState === 'starting' ? (
                      <Spinner className="h-8 w-8" />
                    ) : douyinQrState === 'idle' && douyinAuth.configured ? (
                      <CheckCircle2 aria-hidden="true" className="h-10 w-10 text-emerald-500" strokeWidth={1.75} />
                    ) : (
                      <QrCode aria-hidden="true" className="h-10 w-10" strokeWidth={1.75} />
                    )}
                  </div>

                  <div className="min-h-10 max-w-md text-center" role="status" aria-live="polite" aria-atomic="true">
                    {douyinQrState === 'starting' && (
                      <p className="text-sm text-slate-600 dark:text-slate-300">正在打开抖音扫码登录窗口…</p>
                    )}
                    {douyinQrState === 'waiting' && douyinQrSession && (
                      <p className="text-sm text-slate-600 dark:text-slate-300">已打开抖音官方登录窗口，请使用抖音客户端扫码登录</p>
                    )}
                    {douyinQrState === 'recovering' && (
                      <p className="text-sm text-amber-600 dark:text-amber-400">网络波动，正在自动检测抖音登录状态</p>
                    )}
                    {douyinQrState === 'expired' && (
                      <p className="text-sm text-amber-600 dark:text-amber-400">登录会话已过期，请重新打开扫码窗口</p>
                    )}
                    {douyinQrState === 'cancelled' && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">抖音登录已取消</p>
                    )}
                    {douyinQrState === 'failed' && (
                      <p className="text-sm text-rose-500">
                        {douyinAuth.configured ? '本次登录失败，已保存的登录配置未受影响' : '本次登录失败'}
                      </p>
                    )}
                    {douyinQrState === 'error' && (
                      <p className="text-sm text-rose-500">
                        {douyinAuth.configured ? '本次登录失败，已保存的登录配置未受影响' : '本次登录失败'}
                      </p>
                    )}
                    {douyinQrState === 'idle' && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        {douyinAuth.configured
                          ? '抖音登录已配置，可重新扫码更新凭据'
                          : '将在独立窗口打开抖音官方登录页，请使用抖音客户端扫码'}
                      </p>
                    )}
                  </div>

                  {(douyinQrState === 'starting' || douyinQrState === 'waiting' || douyinQrState === 'recovering') ? (
                    <Button size="sm" variant="outline" onClick={cancelDouyinQrLogin}>
                      <X aria-hidden="true" className="h-4 w-4" />
                      取消登录
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => void startDouyinQrLogin()}>
                      {douyinQrState === 'idle' ? (
                        <QrCode aria-hidden="true" className="h-4 w-4" />
                      ) : (
                        <RefreshCw aria-hidden="true" className="h-4 w-4" />
                      )}
                      {douyinQrState === 'idle'
                        ? (douyinAuth.configured ? '重新扫码登录' : '打开扫码登录')
                        : '重试登录'}
                    </Button>
                  )}
                </div>
              )}
              {douyinAuthMode === 'file' && (
                <Field label="Cookie 文件" htmlFor="settings-douyin-cookie-file" hint="上传包含抖音域名登录 Cookie 的 Netscape 格式文件；文件仅保存在本机。">
                  <input
                    key={douyinFileInputKey}
                    id="settings-douyin-cookie-file"
                    type="file"
                    accept=".txt,text/plain"
                    disabled={douyinAuth.managedBy === 'environment'}
                    onChange={(event) => {
                      setDouyinAuthError(null);
                      setDouyinCookieFile(event.target.files?.[0] ?? null);
                    }}
                    className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-300 dark:file:bg-slate-800 dark:file:text-slate-200 dark:hover:file:bg-slate-700"
                  />
                </Field>
              )}
              {douyinAuthError && (
                <div role="alert" className="text-sm text-rose-500">{douyinAuthError}</div>
              )}
              {douyinAuthMode !== 'login' && <div className="flex justify-end">
                <Button
                  size="sm"
                  variant={douyinAuthMode === 'none' ? 'outline' : 'primary'}
                  loading={douyinAuthSaving}
                  disabled={
                    douyinAuth.managedBy === 'environment' ||
                    (douyinAuthMode === 'none' && douyinAuth.mode === 'none') ||
                    (douyinAuthMode === 'file' && !douyinCookieFile)
                  }
                  onClick={() => void saveDouyinAuth()}
                >
                  {douyinAuthMode === 'none' ? '清除抖音配置' : '应用抖音配置'}
                </Button>
              </div>}
            </>
          ) : douyinAuthError ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-sm text-rose-500">
              <span>{douyinAuthError}</span>
              <Button size="sm" variant="outline" onClick={() => void loadDouyinAuth()}>重试</Button>
            </div>
          ) : (
            <div role="status" aria-label="正在加载抖音登录配置" className="flex justify-center py-6"><Spinner /></div>
          )}
        </Section>

        <Section title="Instagram 登录">
          {instagramAuth ? (
            <>
              <Row
                label="当前状态"
                value={instagramAuth.configured ? '配置已保存，解析时验证' : '未配置'}
                valueClass="text-amber-500"
              />
              {instagramAuth.managedBy === 'environment' && (
                <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  登录配置由环境变量管理，网页端不可修改。
                </div>
              )}
              <Field label="配置模式" htmlFor="settings-instagram-auth-mode">
                <Select
                  id="settings-instagram-auth-mode"
                  value={instagramAuthMode}
                  onChange={changeInstagramAuthMode}
                  options={INSTAGRAM_AUTH_MODES}
                  disabled={instagramAuth.managedBy === 'environment'}
                />
              </Field>
              {instagramAuthMode === 'login' && (
                <div
                  className="flex min-h-[220px] flex-col items-center justify-center gap-4 border-y border-slate-100 py-5 dark:border-slate-800"
                  aria-busy={instagramLoginState === 'starting'}
                >
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-fuchsia-600 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-fuchsia-400">
                    {instagramLoginState === 'starting' ? (
                      <Spinner className="h-8 w-8" />
                    ) : instagramLoginState === 'idle' && instagramAuth.configured ? (
                      <CheckCircle2 aria-hidden="true" className="h-10 w-10 text-emerald-500" strokeWidth={1.75} />
                    ) : (
                      <LogIn aria-hidden="true" className="h-10 w-10" strokeWidth={1.75} />
                    )}
                  </div>

                  <div className="min-h-10 max-w-md text-center" role="status" aria-live="polite" aria-atomic="true">
                    {instagramLoginState === 'starting' && (
                      <p className="text-sm text-slate-600 dark:text-slate-300">正在打开 Instagram 登录窗口…</p>
                    )}
                    {instagramLoginState === 'waiting' && instagramLoginSession && (
                      <p className="text-sm text-slate-600 dark:text-slate-300">已打开 Instagram 官方登录窗口，请在窗口中完成登录</p>
                    )}
                    {instagramLoginState === 'recovering' && (
                      <p className="text-sm text-amber-600 dark:text-amber-400">网络波动，正在自动检测登录状态</p>
                    )}
                    {instagramLoginState === 'expired' && (
                      <p className="text-sm text-amber-600 dark:text-amber-400">登录会话已过期，请重新打开登录窗口</p>
                    )}
                    {instagramLoginState === 'cancelled' && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">登录已取消</p>
                    )}
                    {instagramLoginState === 'failed' && (
                      <p className="text-sm text-rose-500">
                        {instagramAuth.configured ? '本次登录失败，已保存的登录配置未受影响' : '本次登录失败'}
                      </p>
                    )}
                    {instagramLoginState === 'error' && (
                      <p className="text-sm text-rose-500">
                        {instagramAuth.configured ? '本次登录失败，已保存的登录配置未受影响' : '本次登录失败'}
                      </p>
                    )}
                    {instagramLoginState === 'idle' && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        {instagramAuth.configured
                          ? 'Instagram 登录已配置，可重新登录更新凭据'
                          : '将在独立窗口打开 Instagram 官方登录页'}
                      </p>
                    )}
                  </div>

                  {(instagramLoginState === 'starting' || instagramLoginState === 'waiting' || instagramLoginState === 'recovering') ? (
                    <Button size="sm" variant="outline" onClick={cancelInstagramBrowserLogin}>
                      <X aria-hidden="true" className="h-4 w-4" />
                      取消登录
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => void startInstagramLogin()}>
                      {instagramLoginState === 'idle' ? (
                        <LogIn aria-hidden="true" className="h-4 w-4" />
                      ) : (
                        <RefreshCw aria-hidden="true" className="h-4 w-4" />
                      )}
                      {instagramLoginState === 'idle'
                        ? (instagramAuth.configured ? '重新登录' : '打开登录窗口')
                        : '重试登录'}
                    </Button>
                  )}
                </div>
              )}
              {instagramAuthMode === 'file' && (
                <Field label="Cookie 文件" htmlFor="settings-instagram-cookie-file">
                  <input
                    key={instagramFileInputKey}
                    id="settings-instagram-cookie-file"
                    type="file"
                    accept=".txt,text/plain"
                    disabled={instagramAuth.managedBy === 'environment'}
                    onChange={(event) => {
                      setInstagramAuthError(null);
                      setInstagramCookieFile(event.target.files?.[0] ?? null);
                    }}
                    className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-300 dark:file:bg-slate-800 dark:file:text-slate-200 dark:hover:file:bg-slate-700"
                  />
                </Field>
              )}
              {instagramAuthMode === 'text' && (
                <Field
                  label="Cookie 请求头"
                  htmlFor="settings-instagram-cookie-text"
                  hint="仅将本人 Cookie 提交到本机服务，保存后不会回显；远程访问本页面时必须使用 HTTPS。"
                >
                  <input
                    id="settings-instagram-cookie-text"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    className="input font-mono"
                    value={instagramCookieText}
                    disabled={instagramAuth.managedBy === 'environment'}
                    onChange={(event) => {
                      setInstagramAuthError(null);
                      setInstagramCookieText(event.target.value);
                    }}
                    placeholder="sessionid=...; csrftoken=...; ds_user_id=..."
                  />
                </Field>
              )}
              {instagramAuthMode === 'browser' && (
                <Field
                  label="浏览器规格"
                  htmlFor="settings-instagram-browser"
                  hint="兼容模式需要完全退出 Chrome/Edge（包括后台进程）；Windows 新版 Chrome 即使退出也可能因 DPAPI/App-Bound 加密而无法读取。推荐使用 Cookie 文本或 Cookie 文件。"
                >
                  <input
                    id="settings-instagram-browser"
                    className="input"
                    value={instagramBrowser}
                    disabled={instagramAuth.managedBy === 'environment'}
                    onChange={(event) => {
                      setInstagramAuthError(null);
                      setInstagramBrowser(event.target.value);
                    }}
                    placeholder="例如 edge 或 chrome:Default"
                  />
                </Field>
              )}
              {instagramAuthError && (
                <div role="alert" className="text-sm text-rose-500">{instagramAuthError}</div>
              )}
              {instagramAuthMode !== 'login' && <div className="flex justify-end">
                <Button
                  size="sm"
                  variant={instagramAuthMode === 'none' ? 'outline' : 'primary'}
                  loading={instagramAuthSaving}
                  disabled={
                    instagramAuth.managedBy === 'environment' ||
                    (instagramAuthMode === 'none' && instagramAuth.mode === 'none') ||
                    (instagramAuthMode === 'text' && !instagramCookieText.trim()) ||
                    (instagramAuthMode === 'file' && !instagramCookieFile) ||
                    (instagramAuthMode === 'browser' && !instagramBrowser.trim())
                  }
                  onClick={() => void saveInstagramAuth()}
                >
                  {instagramAuthMode === 'none' ? '清除 Instagram 配置' : '应用 Instagram 配置'}
                </Button>
              </div>}
            </>
          ) : instagramAuthError ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-sm text-rose-500">
              <span>{instagramAuthError}</span>
              <Button size="sm" variant="outline" onClick={() => void loadInstagramAuth()}>重试</Button>
            </div>
          ) : (
            <div role="status" aria-label="正在加载 Instagram 登录配置" className="flex justify-center py-6"><Spinner /></div>
          )}
        </Section>

        <Section title="系统">
          <div className="flex flex-col gap-3 text-sm">
            <Row label="当前版本" value={system ? `v${system.version}` : '…'} />
            <Row
              label="数据库状态"
              value={system ? (system.dbStatus === 'ok' ? '正常' : '异常') : '…'}
              valueClass={system?.dbStatus === 'ok' ? 'text-emerald-500' : 'text-rose-500'}
            />
            <Row label="数据库路径" value={system?.dbPath ?? '…'} mono />
            <Row
              label="下载目录状态"
              value={system ? (system.downloadDirStatus === 'ok' ? '可写' : '异常') : '…'}
              valueClass={system?.downloadDirStatus === 'ok' ? 'text-emerald-500' : 'text-rose-500'}
            />
            <Row label="磁盘剩余空间" value={system ? formatBytes(system.diskFreeBytes) : '…'} />
            <Row label="磁盘总空间" value={system ? formatBytes(system.diskTotalBytes) : '…'} />
            <Row label="任务总数" value={system ? String(system.taskCount) : '…'} />
            <Row label="打开文件夹" value={system ? (system.canOpenFileManager ? '可用' : '不可用') : '…'} />
            <Row
              label="yt-dlp"
              value={system ? (system.ytdlpAvailable ? '可用' : '不可用') : '…'}
              valueClass={system ? (system.ytdlpAvailable ? 'text-emerald-500' : 'text-rose-500') : undefined}
            />
            <Row
              label="FFmpeg"
              value={system ? (system.ffmpegAvailable ? '可用' : '不可用') : '…'}
              valueClass={system ? (system.ffmpegAvailable ? 'text-emerald-500' : 'text-rose-500') : undefined}
            />
            <Row
              label="平台访问代理（YTDLP_PROXY）"
              value={system ? (system.proxyConfigured ? '已配置' : '未配置') : '…'}
              valueClass={system ? (system.proxyConfigured ? 'text-emerald-500' : 'text-slate-500') : undefined}
            />
            <Row
              label="Bilibili 登录配置"
              value={system ? (system.bilibiliAuthConfigured ? '已保存（解析时验证）' : '未配置') : '…'}
              valueClass={system ? 'text-amber-500' : undefined}
            />
            <Row
              label="Instagram 登录配置"
              value={system ? (system.instagramAuthConfigured ? '已保存（解析时验证）' : '未配置') : '…'}
              valueClass={system ? 'text-amber-500' : undefined}
            />
            <Row
              label="抖音登录配置"
              value={system ? (system.douyinAuthConfigured ? '已保存（解析时验证）' : '未配置') : '…'}
              valueClass={system ? 'text-amber-500' : undefined}
            />
            {systemError && (
              <div role="alert" className="flex items-center justify-between gap-3 text-rose-500">
                <span>{systemError}</span>
                <Button size="sm" variant="outline" onClick={() => void loadSystem()}>重试</Button>
              </div>
            )}
          </div>
        </Section>
      </div>

      <div className="mt-4 flex justify-end">
        <Button loading={saving} onClick={() => void save()} size="lg">
          保存设置
        </Button>
      </div>
    </div>
  );
}

function Row({ label, value, valueClass, mono }: { label: string; value: string; valueClass?: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-slate-500 dark:text-slate-400">{label}</span>
      <span className={cn('truncate text-right font-medium', mono && 'font-mono text-xs', valueClass)}>{value}</span>
    </div>
  );
}
