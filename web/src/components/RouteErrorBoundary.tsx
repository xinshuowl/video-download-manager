import { Component, type ReactNode } from 'react';
import { Button } from './ui/Button';

export class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="card flex min-h-48 flex-col items-center justify-center gap-4 p-6 text-center">
        <h2 className="text-lg font-semibold">页面加载失败</h2>
        <p className="text-sm text-slate-500">页面资源可能已更新，或出现了暂时性错误。下载任务仍在后台运行。</p>
        <Button onClick={() => window.location.reload()}>重新加载页面</Button>
        <a href="/" className="text-sm text-brand-600 underline">返回首页</a>
      </div>
    );
  }
}
