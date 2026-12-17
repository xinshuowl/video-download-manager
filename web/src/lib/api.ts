import type {
  BilibiliQrAuthResult,
  BilibiliQrAuthSession,
  BilibiliAuthStatus,
  CreateTaskInput,
  DashboardStats,
  DouyinAuthStatus,
  DouyinQrLoginResult,
  DouyinQrLoginSession,
  HistoryResult,
  InstagramAuthStatus,
  InstagramLoginResult,
  InstagramLoginSession,
  Settings,
  SystemStatus,
  Task,
  TaskListParams,
  TaskListResult,
  VideoMeta,
} from './types';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

function desktopApiToken(): string | null {
  return typeof window !== 'undefined'
    ? (window as Window & { __VDM_API_TOKEN__?: string }).__VDM_API_TOKEN__ ?? null
    : null;
}

function downloadedFilename(contentDisposition: string | null): string {
  const encoded = contentDisposition?.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1]?.trim();
  const quoted = contentDisposition?.match(/filename\s*=\s*"([^"]+)"/i)?.[1];
  const plain = contentDisposition?.match(/filename\s*=\s*([^;]+)/i)?.[1]?.trim();
  let filename = encoded ? decodeURIComponent(encoded) : quoted ?? plain ?? 'video';
  filename = filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '');
  return filename && filename !== '.' ? filename : 'video';
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const token = desktopApiToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const method = (options.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, {
    ...options,
    headers,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } }).error;
    throw new ApiError(err?.code ?? 'INTERNAL_ERROR', err?.message ?? '请求失败', res.status);
  }
  return data as T;
}

export interface HistoryParams {
  search?: string;
  platform?: string;
  status?: string;
  sort?: string;
  order?: string;
  page?: number;
  pageSize?: number;
}

export const api = {
  platforms: () => request<{ platforms: { id: string; name: string }[]; mode: string }>('/api/parse/platforms'),
  parse: (url: string, signal?: AbortSignal) =>
    request<VideoMeta>('/api/parse', { method: 'POST', body: JSON.stringify({ url }), signal }),
  createTask: (payload: CreateTaskInput) =>
    request<Task>('/api/tasks', { method: 'POST', body: JSON.stringify(payload) }),
  listTasks: (signal?: AbortSignal, params: TaskListParams = {}) => {
    const query = new URLSearchParams({ page: String(params.page ?? 1), pageSize: String(params.pageSize ?? 50) });
    return request<TaskListResult>('/api/tasks?' + query.toString(), { signal });
  },
  getTask: (id: string) => request<Task>(`/api/tasks/${id}`),
  pauseTask: (id: string) => request<Task>(`/api/tasks/${id}/pause`, { method: 'POST' }),
  resumeTask: (id: string) => request<Task>(`/api/tasks/${id}/resume`, { method: 'POST' }),
  cancelTask: (id: string) => request<Task>(`/api/tasks/${id}/cancel`, { method: 'POST' }),
  retryTask: (id: string) => request<Task>(`/api/tasks/${id}/retry`, { method: 'POST' }),
  deleteTask: (id: string) => request<void>(`/api/tasks/${id}`, { method: 'DELETE' }),
  deleteTaskFile: (id: string) => request<Task>(`/api/tasks/${id}/file`, { method: 'DELETE' }),
  history: (params: HistoryParams = {}, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const query = qs.toString();
    return request<HistoryResult>(`/api/history${query ? `?${query}` : ''}`, { signal });
  },
  deleteHistory: (id: string) => request<void>(`/api/history/${id}`, { method: 'DELETE' }),
  clearHistory: () => request<void>('/api/history', { method: 'DELETE' }),
  dashboard: (signal?: AbortSignal) => request<DashboardStats>('/api/stats', { signal }),
  getSettings: (signal?: AbortSignal) => request<Settings>('/api/settings', { signal }),
  updateSettings: (patch: Partial<Settings>) =>
    request<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  system: (signal?: AbortSignal) => request<SystemStatus>('/api/settings/system', { signal }),
  getBilibiliAuth: (signal?: AbortSignal) =>
    request<BilibiliAuthStatus>('/api/settings/bilibili-auth', { signal }),
  setBilibiliBrowserAuth: (browser: string) =>
    request<BilibiliAuthStatus>('/api/settings/bilibili-auth/browser', {
      method: 'PUT',
      body: JSON.stringify({ browser }),
    }),
  setBilibiliCookieText: (cookie: string) =>
    request<BilibiliAuthStatus>('/api/settings/bilibili-auth/text', {
      method: 'PUT',
      body: JSON.stringify({ cookie }),
    }),
  setBilibiliCookieFile: (file: File) =>
    request<BilibiliAuthStatus>('/api/settings/bilibili-auth/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    }),
  startBilibiliQrAuth: (signal?: AbortSignal) =>
    request<BilibiliQrAuthSession>('/api/settings/bilibili-auth/qr/start', {
      method: 'POST',
      signal,
    }),
  pollBilibiliQrAuth: (sessionId: string, signal?: AbortSignal) =>
    request<BilibiliQrAuthResult>('/api/settings/bilibili-auth/qr/poll', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
      signal,
    }),
  cancelBilibiliQrAuth: (sessionId: string) =>
    request<void>('/api/settings/bilibili-auth/qr/cancel', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
      keepalive: true,
    }),
  deleteBilibiliAuth: () =>
    request<BilibiliAuthStatus>('/api/settings/bilibili-auth', { method: 'DELETE' }),
  getDouyinAuth: (signal?: AbortSignal) =>
    request<DouyinAuthStatus>('/api/settings/douyin-auth', { signal }),
  setDouyinCookieFile: (file: File) =>
    request<DouyinAuthStatus>('/api/settings/douyin-auth/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    }),
  startDouyinQrLogin: (signal?: AbortSignal) =>
    request<DouyinQrLoginSession>('/api/settings/douyin-auth/qr/start', {
      method: 'POST',
      signal,
    }),
  pollDouyinQrLogin: (sessionId: string, signal?: AbortSignal) =>
    request<DouyinQrLoginResult>('/api/settings/douyin-auth/qr/status', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
      signal,
    }),
  cancelDouyinQrLogin: (sessionId: string) =>
    request<void>('/api/settings/douyin-auth/qr/cancel', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
      keepalive: true,
    }),
  deleteDouyinAuth: () =>
    request<DouyinAuthStatus>('/api/settings/douyin-auth', { method: 'DELETE' }),
  getInstagramAuth: (signal?: AbortSignal) =>
    request<InstagramAuthStatus>('/api/settings/instagram-auth', { signal }),
  setInstagramBrowserAuth: (browser: string) =>
    request<InstagramAuthStatus>('/api/settings/instagram-auth/browser', {
      method: 'PUT',
      body: JSON.stringify({ browser }),
    }),
  setInstagramCookieText: (cookie: string) =>
    request<InstagramAuthStatus>('/api/settings/instagram-auth/text', {
      method: 'PUT',
      body: JSON.stringify({ cookie }),
    }),
  setInstagramCookieFile: (file: File) =>
    request<InstagramAuthStatus>('/api/settings/instagram-auth/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    }),
  startInstagramLogin: (signal?: AbortSignal) =>
    request<InstagramLoginSession>('/api/settings/instagram-auth/login/start', {
      method: 'POST',
      signal,
    }),
  pollInstagramLogin: (sessionId: string, signal?: AbortSignal) =>
    request<InstagramLoginResult>('/api/settings/instagram-auth/login/status', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
      signal,
    }),
  cancelInstagramLogin: (sessionId: string) =>
    request<void>('/api/settings/instagram-auth/login/cancel', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
      keepalive: true,
    }),
  deleteInstagramAuth: () =>
    request<InstagramAuthStatus>('/api/settings/instagram-auth', { method: 'DELETE' }),
  openFolder: (taskId: string) =>
    request<{ ok: boolean }>('/api/files/open', { method: 'POST', body: JSON.stringify({ taskId }) }),
  downloadFileUrl: (taskId: string) => `/api/files/${encodeURIComponent(taskId)}/download`,
  downloadFile: async (taskId: string): Promise<void> => {
    const headers = new Headers();
    const token = desktopApiToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(`/api/files/${encodeURIComponent(taskId)}/download`, { headers });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const error = (data as { error?: { message?: string } }).error;
      throw new Error(error?.message ?? '下载文件失败');
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadedFilename(response.headers.get('Content-Disposition'));
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
};
