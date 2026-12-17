import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import type { BilibiliAuthStatus, BilibiliQrAuthSession } from '@/lib/types';

type BilibiliAuthMode = BilibiliAuthStatus['mode'] | 'qr';

type BilibiliQrUiState = 'idle' | 'starting' | 'pending' | 'scanned' | 'recovering' | 'expired' | 'error';

const BILIBILI_QR_POLL_INTERVAL_MS = 2_000;

const BILIBILI_QR_MAX_RETRY_INTERVAL_MS = 8_000;

const BILIBILI_QR_LOCAL_POLL_LIMIT_MS = 5 * 60 * 1_000;

function isRetryableBilibiliQrPollError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.code === 'NETWORK_ERROR' || err.code === 'RATE_LIMITED';
  }
  return err instanceof TypeError;
}

export function useBilibiliAuth(loadSystem: () => Promise<void>) {
  const {
    toast,
  } = useToast();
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

  function cancelBilibiliQrLogin() {
    cancelBilibiliQrSession();
    setBilibiliQrSession(null);
    setBilibiliQrState('idle');
    setBilibiliAuthError(null);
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

  useEffect(() => cancelBilibiliQrSession, [cancelBilibiliQrSession]);
  useEffect(() => {
    const controller = new AbortController();
    void loadBilibiliAuth(controller.signal);
    return () => controller.abort();
  }, [loadBilibiliAuth]);

  return {
    bilibiliAuth,
    bilibiliAuthMode,
    bilibiliBrowser,
    setBilibiliBrowser,
    bilibiliCookieText,
    setBilibiliCookieText,
    bilibiliCookieFile,
    setBilibiliCookieFile,
    bilibiliFileInputKey,
    bilibiliAuthSaving,
    bilibiliAuthError,
    setBilibiliAuthError,
    bilibiliQrSession,
    bilibiliQrState,
    loadBilibiliAuth,
    changeBilibiliAuthMode,
    cancelBilibiliQrLogin,
    startBilibiliQrLogin,
    saveBilibiliAuth,
  };
}
