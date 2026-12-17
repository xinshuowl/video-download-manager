import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import type { InstagramAuthStatus, InstagramLoginSession, SystemStatus } from '@/lib/types';

type InstagramAuthMode = InstagramAuthStatus['mode'];

type InstagramLoginUiState = 'idle' | 'starting' | 'waiting' | 'recovering' | 'expired' | 'cancelled' | 'failed' | 'error';

const INSTAGRAM_LOGIN_POLL_INTERVAL_MS = 2_000;

const INSTAGRAM_LOGIN_MAX_RETRY_INTERVAL_MS = 8_000;

const INSTAGRAM_LOGIN_LOCAL_POLL_LIMIT_MS = 10 * 60 * 1_000;

function isRetryableInstagramLoginPollError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.code === 'NETWORK_ERROR' || err.code === 'RATE_LIMITED';
  }
  return err instanceof TypeError;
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

export function useInstagramAuth(loadSystem: () => Promise<void>, system: SystemStatus | null) {
  const {
    toast,
  } = useToast();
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

  function cancelInstagramBrowserLogin() {
    cancelInstagramLoginSession();
    setInstagramLoginSession(null);
    setInstagramLoginState('cancelled');
    setInstagramAuthError(null);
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

  useEffect(() => cancelInstagramLoginSession, [cancelInstagramLoginSession]);
  useEffect(() => {
    const controller = new AbortController();
    void loadInstagramAuth(controller.signal);
    return () => controller.abort();
  }, [loadInstagramAuth]);

  return {
    instagramAuth,
    instagramAuthMode,
    instagramBrowser,
    setInstagramBrowser,
    instagramCookieText,
    setInstagramCookieText,
    instagramCookieFile,
    setInstagramCookieFile,
    instagramFileInputKey,
    instagramAuthSaving,
    instagramAuthError,
    setInstagramAuthError,
    instagramLoginSession,
    instagramLoginState,
    loadInstagramAuth,
    changeInstagramAuthMode,
    cancelInstagramBrowserLogin,
    startInstagramLogin,
    saveInstagramAuth,
  };
}
