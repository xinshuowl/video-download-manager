import type { Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app';
import { config } from './config';
import { closeDb, initDb } from './lib/db';
import { setLogLevel, logger } from './lib/logger';
import { ensureDir } from './lib/disk';
import { downloadQueue } from './queue/queue';
import { shutdownDouyinWebExtractor } from './downloader/douyinWebExtractor';
import { shutdownInstagramBrowserLogin } from './services/instagramBrowserLoginService';
import { shutdownDouyinQrLogin } from './services/douyinQrLoginService';

setLogLevel(config.logLevel);

// 优雅关闭：先拒绝新任务，终止下载进程树，等待 worker 持久化后再退出。
type StartupState = 'initializing' | 'binding' | 'listening' | 'failed' | 'stopping';

let server: Server | null = null;
let startupState: StartupState = 'initializing';
let shutdownPromise: Promise<void> | null = null;
let launcherSignalTimer: NodeJS.Timeout | null = null;

function launcherShutdownSignalPath(): string | null {
  const candidate = process.env.VDM_SHUTDOWN_SIGNAL_FILE?.trim();
  if (!candidate || candidate.length > 4096 || !path.isAbsolute(candidate)) return null;
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(candidate)) return null;
  return path.normalize(candidate);
}

function watchLauncherShutdownSignal(): void {
  const signalFile = launcherShutdownSignalPath();
  if (!signalFile) return;
  launcherSignalTimer = setInterval(() => {
    if (!shutdownPromise && fs.existsSync(signalFile)) void shutdown('桌面启动器退出');
  }, 500);
  launcherSignalTimer.unref();
}

function closeHttpServer(): Promise<void> {
  const activeServer = server;
  if (!activeServer?.listening) return Promise.resolve();
  return new Promise((resolve, reject) => {
    activeServer.close((err) => (err ? reject(err) : resolve()));
  });
}

function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  if (startupState !== 'failed') startupState = 'stopping';
  if (launcherSignalTimer) {
    clearInterval(launcherSignalTimer);
    launcherSignalTimer = null;
  }
  logger.info(`收到 ${signal}，正在关闭服务…`);

  const forceTimer = setTimeout(() => {
    logger.error('服务未能在 15 秒内完成关闭，强制退出');
    process.exit(exitCode || 1);
  }, 15_000);
  forceTimer.unref();

  shutdownPromise = (async () => {
    const results = await Promise.allSettled([
      closeHttpServer(),
      downloadQueue.shutdown(),
      shutdownDouyinWebExtractor(),
      shutdownInstagramBrowserLogin(),
      shutdownDouyinQrLogin(),
    ]);
    try {
      closeDb();
    } catch (error) {
      logger.error('关闭数据库失败:', error);
    }
    clearTimeout(forceTimer);
    for (const result of results) {
      if (result.status === 'rejected') logger.error('关闭阶段失败:', result.reason);
    }
    logger.info('服务已关闭');
    process.exit(exitCode);
  })();
  return shutdownPromise;
}

function listenUrl(): string {
  const host = config.host.includes(':') ? `[${config.host}]` : config.host;
  return `http://${host}:${config.port}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function describeListenFailure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  const url = listenUrl();
  if (code === 'EADDRINUSE') {
    return `服务启动失败：地址 ${url} 已被占用；请关闭占用该端口的程序，或修改 PORT 后重试`;
  }
  if (code === 'EACCES') {
    return `服务启动失败：没有权限监听 ${url}；请更换端口或检查系统权限`;
  }
  if (code === 'EADDRNOTAVAIL') {
    return `服务启动失败：无法绑定 ${url}；请检查 HOST 是否属于本机`;
  }
  const codeLabel = code ? `（${code}）` : '';
  return `服务启动失败：无法监听 ${url}${codeLabel}：${errorMessage(error)}`;
}

function handleStartupFailure(error: unknown): void {
  if (startupState === 'failed' || shutdownPromise) return;
  const message = startupState === 'initializing'
    ? `服务启动失败：初始化失败：${errorMessage(error)}`
    : describeListenFailure(error);
  startupState = 'failed';
  logger.error(message);
  void shutdown('启动失败', 1);
}

function handleHttpServerError(error: Error): void {
  if (startupState === 'initializing' || startupState === 'binding') {
    handleStartupFailure(error);
    return;
  }
  if (startupState !== 'listening') return;
  logger.error(`HTTP 服务运行错误：${errorMessage(error)}`);
  void shutdown('HTTP 服务错误', 1);
}

function handleHttpServerListening(): void {
  if (startupState !== 'binding' || shutdownPromise) return;
  startupState = 'listening';
  logger.info(`在线视频下载管理器已启动: ${listenUrl()}`);
  logger.info(`下载目录: ${config.downloadDir}`);
  logger.info(`数据库: ${config.databasePath}`);
  logger.info(`下载模式: ${config.downloaderMode}`);

  // 只有端口绑定确认成功后，才允许恢复并改写持久化任务状态。
  void downloadQueue
    .recover()
    .then(() => {
      if (!shutdownPromise) logger.info('任务队列恢复完成');
    })
    .catch((err) => logger.error('任务队列恢复失败:', err));
}

function start(): void {
  try {
    initDb();
    ensureDir(config.downloadDir);
    const app = createApp();
    startupState = 'binding';
    server = app.listen(config.port, config.host);
    server.once('listening', handleHttpServerListening);
    server.on('error', handleHttpServerError);
  } catch (error) {
    handleStartupFailure(error);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('uncaughtException', (err) => {
  logger.error('uncaughtException:', err);
  void shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (reason) => {
  logger.error('unhandledRejection:', reason);
  void shutdown('unhandledRejection', 1);
});

watchLauncherShutdownSignal();
start();
