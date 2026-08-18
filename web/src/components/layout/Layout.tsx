import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Download, History, House, LayoutDashboard, Menu, Moon, Settings, Sun, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useTheme } from '@/hooks/useTheme';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

const ICON_CLS = 'h-5 w-5';

const icons = {
  home: <House aria-hidden="true" className={ICON_CLS} strokeWidth={1.8} />,
  download: <Download aria-hidden="true" className={ICON_CLS} strokeWidth={1.8} />,
  history: <History aria-hidden="true" className={ICON_CLS} strokeWidth={1.8} />,
  dashboard: <LayoutDashboard aria-hidden="true" className={ICON_CLS} strokeWidth={1.8} />,
  settings: <Settings aria-hidden="true" className={ICON_CLS} strokeWidth={1.8} />,
};

const NAV: NavItem[] = [
  { to: '/', label: '首页', icon: icons.home, end: true },
  { to: '/downloads', label: '下载任务', icon: icons.download },
  { to: '/history', label: '下载历史', icon: icons.history },
  { to: '/dashboard', label: 'Dashboard', icon: icons.dashboard },
  { to: '/settings', label: '设置', icon: icons.settings },
];

const TITLES: Record<string, string> = {
  '/': '首页',
  '/downloads': '下载任务',
  '/history': '下载历史',
  '/dashboard': 'Dashboard',
  '/settings': '设置',
};

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white shadow-sm">
        <Download aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
      </div>
      <div className="leading-tight">
        <div className="text-sm font-semibold">在线视频下载管理器</div>
        <div className="text-[11px] text-zinc-400">Video Download Manager</div>
      </div>
    </div>
  );
}

function ThemeToggle() {
  const { setTheme, isDark } = useTheme();
  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 transition hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
      title="切换主题"
      aria-label="切换主题"
    >
      {isDark ? <Sun aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} /> : <Moon aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />}
    </button>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-1">
      {NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition',
              isActive
                ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200/70 dark:bg-brand-950/60 dark:text-brand-200 dark:ring-brand-800'
                : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800',
            )
          }
        >
          {item.icon}
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const title = TITLES[location.pathname] ?? '';

  useEffect(() => {
    if (!drawerOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : menuButtonRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const frame = window.requestAnimationFrame(() => {
      drawerRef.current?.querySelector<HTMLElement>(focusableSelector)?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDrawerOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusable = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(focusableSelector));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!drawerRef.current.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [drawerOpen]);

  return (
    <div className="min-h-screen">
      {/* 桌面侧边栏 */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-zinc-200 bg-white px-4 py-6 dark:border-zinc-800 dark:bg-zinc-900 lg:flex">
        <Brand />
        <div className="mt-8 flex-1">
          <NavLinks />
        </div>
        <div className="rounded-lg bg-zinc-100 p-3 text-xs text-zinc-500 dark:bg-zinc-800/60 dark:text-zinc-400">
          仅下载你有权访问的公开视频
        </div>
      </aside>

      {/* 移动端抽屉 */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div aria-hidden="true" className="absolute inset-0 bg-zinc-950/50 backdrop-blur-sm animate-fade-in" onClick={() => setDrawerOpen(false)} />
          <aside
            id="mobile-navigation-drawer"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="主菜单"
            className="absolute inset-y-0 left-0 flex w-72 max-w-[calc(100vw-1rem)] flex-col bg-white px-4 py-6 dark:bg-zinc-900 animate-slide-up"
          >
            <div className="flex items-center justify-between gap-3">
              <Brand />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 dark:border-zinc-700 dark:text-zinc-300"
                aria-label="关闭菜单"
              >
                <X aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
              </button>
            </div>
            <div className="mt-8 flex-1">
              <NavLinks onNavigate={() => setDrawerOpen(false)} />
            </div>
          </aside>
        </div>
      )}

      {/* 内容区 */}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-zinc-200 bg-white/90 px-4 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 dark:border-zinc-700 dark:text-zinc-300 lg:hidden"
              aria-label="打开菜单"
              aria-expanded={drawerOpen}
              aria-controls="mobile-navigation-drawer"
            >
              <Menu aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
            </button>
            {location.pathname === '/' ? (
              <div className="text-base font-semibold">{title}</div>
            ) : (
              <h1 className="text-base font-semibold">{title}</h1>
            )}
          </div>
          <ThemeToggle />
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
