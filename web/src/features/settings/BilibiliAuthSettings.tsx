import { CheckCircle2, QrCode, RefreshCw, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { Section, Field, Row } from './fields';
import { useBilibiliAuth } from './useBilibiliAuth';

const BILIBILI_AUTH_MODES = [
  { value: 'none', label: '未配置' },
  { value: 'qr', label: '扫码登录（推荐）' },
  { value: 'text', label: 'Cookie 文本' },
  { value: 'file', label: 'Cookie 文件' },
  { value: 'browser', label: '本机浏览器（兼容模式）' },
];

export function BilibiliAuthSettings({ loadSystem }: { loadSystem: () => Promise<void> }) {
  const {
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
  } = useBilibiliAuth(loadSystem);
  return (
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
  );
}
