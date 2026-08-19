import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm-startup-test-'));
const databasePath = path.join(testRoot, 'vdm.db');
const downloadDir = path.join(testRoot, 'downloads');
const launcherSignalFile = path.join(testRoot, 'launcher.shutdown');
const taskId = 'startup-port-conflict-task';
let firstInstance = null;
let secondInstance = null;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findAvailablePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('无法获取临时测试端口');
  await new Promise((resolve, reject) => probe.close((error) => (error ? reject(error) : resolve())));
  return address.port;
}

function startServer(port, shutdownSignalFile = '') {
  const child = spawn(process.execPath, ['server/dist/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      API_TOKEN: '',
      CORS_ORIGINS: '',
      DATABASE_PATH: databasePath,
      DOWNLOAD_DIR: downloadDir,
      ALLOWED_DOWNLOAD_ROOTS: downloadDir,
      ENABLE_FILE_MANAGER: 'false',
      LOG_LEVEL: 'info',
      DOWNLOADER_MODE: 'simulator',
      YTDLP_PATH: '',
      YTDLP_PYTHON: '',
      YTDLP_PYTHONPATH: '',
      YTDLP_COOKIES_FILE: '',
      YTDLP_COOKIES_FROM_BROWSER: '',
      YTDLP_PROXY: '',
      DOUYIN_COOKIES_FILE: '',
      DOUYIN_COOKIES_FROM_BROWSER: '',
      DOUYIN_PROXY: '',
      MAX_CONCURRENT: '1',
      MAX_PARSE_CONCURRENT: '1',
      MAX_SPEED: '0',
      REQUEST_TIMEOUT: '30',
      AUTO_RETRY: '0',
      DEFAULT_QUALITY: 'best',
      DEFAULT_FORMAT: 'mp4',
      ALLOWED_PLATFORMS: 'youtube,bilibili,vimeo,x,tiktok,douyin,instagram',
      VDM_TEST_INSTANCE: '1',
      VDM_SHUTDOWN_SIGNAL_FILE: shutdownSignalFile,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output = { stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { output.stdout += chunk; });
  child.stderr.on('data', (chunk) => { output.stderr += chunk; });
  return { child, output };
}

function combinedOutput(instance) {
  return instance.output.stdout + instance.output.stderr;
}

function isRunning(instance) {
  return instance?.child.exitCode === null && instance.child.signalCode === null;
}

async function waitForOutput(instance, text, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const output = combinedOutput(instance);
    if (output.includes(text)) return;
    if (!isRunning(instance)) {
      throw new Error(`服务提前退出：code=${instance.child.exitCode}\n${output}`);
    }
    await delay(50);
  }
  throw new Error(`等待日志超时：${text}\n${combinedOutput(instance)}`);
}

async function waitForHealth(port, instance, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isRunning(instance)) {
      throw new Error(`服务提前退出：code=${instance.child.exitCode}\n${combinedOutput(instance)}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return;
    } catch {
      // The HTTP listener is still starting.
    }
    await delay(50);
  }
  throw new Error(`等待测试服务超时：http://127.0.0.1:${port}`);
}

function waitForExit(instance, timeoutMs = 10_000) {
  const child = instance.child;
  if (!isRunning(instance)) return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`等待进程退出超时\n${combinedOutput(instance)}`)), timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal });
    });
  });
}

async function stopServer(instance) {
  if (!isRunning(instance)) return;
  const exited = waitForExit(instance, 8_000);
  instance.child.kill('SIGTERM');
  try {
    await exited;
  } catch {
    if (isRunning(instance)) instance.child.kill('SIGKILL');
    await waitForExit(instance, 2_000).catch(() => {});
  }
}

function insertInterruptedTask() {
  const db = new DatabaseSync(databasePath);
  try {
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO tasks (id, url, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(taskId, 'https://www.youtube.com/watch?v=startup-test', 'downloading', now, now);
  } finally {
    db.close();
  }
}

function readTaskStatus() {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId)?.status;
  } finally {
    db.close();
  }
}

function cleanupTestRoot() {
  const resolved = path.resolve(testRoot);
  const tempRoot = path.resolve(os.tmpdir());
  if (path.dirname(resolved) === tempRoot && path.basename(resolved).startsWith('vdm-startup-test-')) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

try {
  const port = await findAvailablePort();
  firstInstance = startServer(port, launcherSignalFile);
  await waitForHealth(port, firstInstance);
  await waitForOutput(firstInstance, '任务队列恢复完成');
  insertInterruptedTask();

  secondInstance = startServer(port);
  const result = await waitForExit(secondInstance);
  const output = combinedOutput(secondInstance);

  assert.equal(result.code, 1, `端口冲突实例应以 code=1 退出\n${output}`);
  assert.equal(result.signal, null, `端口冲突实例不应由信号终止\n${output}`);
  assert.match(output, /服务启动失败：地址 .* 已被占用；请关闭占用该端口的程序，或修改 PORT 后重试/u);
  assert.ok(output.includes(String(port)), `友好日志应包含冲突端口 ${port}\n${output}`);
  assert.doesNotMatch(output, /uncaughtException|任务队列恢复完成|\[recover\]/u);
  assert.equal(readTaskStatus(), 'downloading', '端口冲突实例不得恢复或改写持久化任务状态');

  console.log('PASS  Port-conflicting second instance exits cleanly without recovering the task queue');

  const gracefulExit = waitForExit(firstInstance);
  fs.writeFileSync(launcherSignalFile, 'shutdown', 'ascii');
  const gracefulResult = await gracefulExit;
  const gracefulOutput = combinedOutput(firstInstance);
  assert.equal(gracefulResult.code, 0, `启动器关闭信号应让服务正常退出\n${gracefulOutput}`);
  assert.equal(gracefulResult.signal, null, `启动器关闭信号不应强制终止服务\n${gracefulOutput}`);
  assert.match(gracefulOutput, /收到 桌面启动器退出，正在关闭服务/u);
  assert.match(gracefulOutput, /服务已关闭/u);
  console.log('PASS  Desktop launcher shutdown signal closes the server gracefully');
} finally {
  await stopServer(secondInstance);
  await stopServer(firstInstance);
  cleanupTestRoot();
}
