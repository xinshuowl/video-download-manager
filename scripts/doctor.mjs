import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function result(name, ok, detail, required = true) {
  const state = ok ? 'PASS' : required ? 'FAIL' : 'WARN';
  const stream = ok || !required ? process.stdout : process.stderr;
  stream.write(`  ${state.padEnd(4)}  ${name}: ${detail}\n`);
  return ok || !required;
}

function commandWorks(command, args, env) {
  if (!command) return false;
  const probe = spawnSync(command, args, {
    env: { ...process.env, ...(env ?? {}) },
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
    shell: false,
  });
  return !probe.error && probe.status === 0 && !probe.signal;
}

function nodeVersionSupported() {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  return (major === 22 && minor >= 13) || major === 24;
}

function resolveFfmpegCommand(location) {
  if (!location || (!path.isAbsolute(location) && !location.includes('/') && !location.includes('\\'))) {
    return location;
  }
  try {
    if (fs.statSync(location).isDirectory()) {
      return path.join(location, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    }
  } catch {
    // ffmpegAvailable reports the final diagnostic below.
  }
  if (process.platform === 'win32' && !/\.exe$/i.test(location) && fs.existsSync(`${location}.exe`)) {
    return `${location}.exe`;
  }
  return location;
}

function loadRuntime() {
  try {
    return {
      config: require('../server/dist/config.js').config,
      disk: require('../server/dist/lib/disk.js'),
      ytdlp: require('../server/dist/downloader/ytdlp.js'),
      browser: require('../server/dist/services/douyinQrLoginService.js'),
    };
  } catch (error) {
    process.stderr.write('  FAIL  build: server/dist is missing or cannot be loaded\n');
    process.stderr.write(`         ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
    return null;
  }
}

process.stdout.write('\n== Video Download Manager doctor ==\n');

let healthy = result('Node.js', nodeVersionSupported(), process.versions.node);
const runtime = loadRuntime();
if (!runtime) process.exit(1);

const { config, disk, ytdlp, browser } = runtime;
const location = ytdlp.resolveYtdlp();
const ytdlpRequired =
  config.downloaderMode === 'ytdlp' ||
  (config.downloaderMode === 'auto' && Boolean(location));
const ytdlpOk = Boolean(
  location && commandWorks(location.command, [...location.argsPrefix, '--version'], location.env),
);
healthy = result(
  'yt-dlp',
  ytdlpOk,
  ytdlpOk ? location.command : ytdlpRequired ? '未找到或无法执行' : '未找到，将使用模拟模式',
  ytdlpRequired,
) && healthy;

const ffmpegCommand = resolveFfmpegCommand(config.ffmpegPath);
const ffmpegOk = ytdlp.ffmpegAvailable() && commandWorks(ffmpegCommand, ['-version']);
healthy = result(
  'FFmpeg',
  ffmpegOk,
  ffmpegOk ? ffmpegCommand : '未找到；高画质音视频合并不可用',
  ytdlpRequired,
) && healthy;

const browserPath = browser.findInstalledDouyinChromiumBrowser();
result(
  'Chromium',
  Boolean(browserPath),
  browserPath ?? '未找到；抖音网页五档提取和交互式登录不可用',
  false,
);

const databaseDirectory = path.dirname(config.databasePath);
const databaseWritable = disk.checkDirWritable(databaseDirectory);
healthy = result(
  '数据库目录',
  databaseWritable.ok,
  databaseWritable.ok ? databaseDirectory : '不可写',
) && healthy;

const downloadsWritable = disk.checkDirWritable(config.downloadDir);
healthy = result(
  '下载目录',
  downloadsWritable.ok,
  downloadsWritable.ok ? config.downloadDir : '不可写',
) && healthy;

process.stdout.write(`\nDoctor: ${healthy ? 'ready' : 'failed'}\n\n`);
if (!healthy) process.exitCode = 1;
