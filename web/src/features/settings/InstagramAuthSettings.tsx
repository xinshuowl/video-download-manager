import { CheckCircle2, LogIn, RefreshCw, X } from 'lucide-react';
import type { SystemStatus } from '@/lib/types';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { Section, Field, Row } from './fields';
import { useInstagramAuth } from './useInstagramAuth';

const INSTAGRAM_AUTH_MODES = [
  { value: 'none', label: '未配置' },
  { value: 'login', label: '浏览器登录（推荐）' },
  { value: 'text', label: 'Cookie 文本' },
  { value: 'file', label: 'Cookie 文件' },
  { value: 'browser', label: '本机浏览器（兼容模式）' },
];

export function InstagramAuthSettings({ loadSystem, system }: { loadSystem: () => Promise<void>; system: SystemStatus | null }) {
  const {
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
  } = useInstagramAuth(loadSystem, system);
  return (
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
  );
}
