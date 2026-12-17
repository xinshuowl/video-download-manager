import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import type { DouyinAuthStatus, DouyinQrLoginResult, DouyinQrLoginSession } from '@/lib/types';

type DouyinAuthMode = DouyinAuthStatus['mode'];

type DouyinQrUiState = 'idle' | 'starting' | 'waiting' | 'recovering' | 'expired' | 'cancelled' | 'failed' | 'error';

const DOUYIN_QR_POLL_INTERVAL_MS = 2_000;

const DOUYIN_QR_MAX_RETRY_INTERVAL_MS = 8_000;

const DOUYIN_QR_LOCAL_POLL_LIMIT_MS = 10 * 60 * 1_000;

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

export function useDouyinAuth(loadSystem: () => Promise<void>) {
  const {
    toast,
  } = useToast();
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

  function cancelDouyinQrLogin() {
    cancelDouyinQrSession();
    setDouyinQrSession(null);
    setDouyinQrState('cancelled');
    setDouyinAuthError(null);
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

  useEffect(() => cancelDouyinQrSession, [cancelDouyinQrSession]);
  useEffect(() => {
    const controller = new AbortController();
    void loadDouyinAuth(controller.signal);
    return () => controller.abort();
  }, [loadDouyinAuth]);

  return {
    douyinAuth,
    douyinAuthMode,
    douyinCookieFile,
    setDouyinCookieFile,
    douyinFileInputKey,
    douyinAuthSaving,
    douyinAuthError,
    setDouyinAuthError,
    douyinQrSession,
    douyinQrState,
    loadDouyinAuth,
    changeDouyinAuthMode,
    cancelDouyinQrLogin,
    startDouyinQrLogin,
    saveDouyinAuth,
  };
}
