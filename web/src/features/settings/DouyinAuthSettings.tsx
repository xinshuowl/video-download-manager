import { CheckCircle2, QrCode, RefreshCw, X } from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { Section, Field, Row } from './fields';
import { useDouyinAuth } from './useDouyinAuth';

const DOUYIN_AUTH_MODES = [
  { value: 'none', label: '未配置' },
  { value: 'login', label: '扫码登录（推荐）' },
  { value: 'file', label: 'Cookie 文件' },
  { value: 'browser', label: '环境变量浏览器' },
];

export function DouyinAuthSettings({ loadSystem }: { loadSystem: () => Promise<void> }) {
  const {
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
  } = useDouyinAuth(loadSystem);
  return (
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
  );
}
