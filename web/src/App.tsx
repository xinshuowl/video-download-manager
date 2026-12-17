import { lazy, Suspense } from 'react';
import { Navigate, Routes, Route, useLocation } from 'react-router-dom';
import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import { Layout } from '@/components/layout/Layout';
import { ToastProvider } from '@/context/ToastContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { Spinner } from '@/components/ui/Spinner';
import Home from '@/pages/Home';

const Downloads = lazy(() => import('@/pages/Downloads'));
const History = lazy(() => import('@/pages/History'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Settings = lazy(() => import('@/pages/Settings'));

function RouteFallback() {
  return (
    <div role="status" aria-live="polite" className="flex min-h-40 items-center justify-center gap-3 text-sm text-zinc-500 dark:text-zinc-400">
      <Spinner className="h-4 w-4" />
      <span>正在加载页面…</span>
    </div>
  );
}

export default function App() {
  const location = useLocation();
  return (
    <ThemeProvider>
      <ToastProvider>
        <Layout>
          <RouteErrorBoundary key={location.pathname}>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/downloads" element={<Downloads />} />
                <Route path="/history" element={<History />} />
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </Layout>
      </ToastProvider>
    </ThemeProvider>
  );
}
