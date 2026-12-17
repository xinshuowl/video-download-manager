import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { createRuntime, require } from '../test-support/runtime.mjs';

const runtime = createRuntime();
after(() => runtime.cleanup());
const { getSettings, updateSettings } = require('../../server/dist/services/settingsService.js');
const { taskService } = require('../../server/dist/services/taskService.js');
const { selectVideoFormat } = require('../../server/dist/lib/quality.js');
const { buildFormatSelector, buildYtdlpArgs, YtdlpEngine } = require('../../server/dist/downloader/ytdlpEngine.js');
const { TaskController } = require('../../server/dist/downloader/downloadEngine.js');
const { wechatPlan, prepareWechatVideo } = require('../../server/dist/downloader/wechatVideo.js');
const ytdlp = require('../../server/dist/downloader/ytdlp.js');

test('WeChat defaults are opt-in, validated and snapshotted per video, never per audio file', () => {
  assert.equal(getSettings().wechatCompatible, false);
  assert.throws(() => updateSettings({ wechatCompatible: 1 }), { code: 'BAD_REQUEST' });
  updateSettings({ wechatCompatible: true, downloadFormat: 'webm' });
  assert.equal(JSON.parse(runtime.db.getSetting('app.settings')).wechatCompatible, true);
  const create = (id, options) => taskService.createTask({ url: `https://www.youtube.com/watch?v=${id}`, ...options });
  const video = create('wechatvideo');
  const original = create('wechatother', { wechatCompatible: false });
  const audio = create('wechataudio', { resolution: 'audio only', format: 'mp3' });
  updateSettings({ wechatCompatible: false, downloadFormat: 'mp4' });
  assert.equal(taskService.getTask(video.id).wechatCompatible, true);
  assert.equal(video.format, 'mp4');
  assert.equal(original.format, 'webm');
  assert.equal(original.wechatCompatible, false);
  assert.equal(audio.format, 'mp3');
  assert.equal(audio.wechatCompatible, false);
});

test('prefer AVC at the same quality, allow WebM-only sources, keep exact portrait and fps constraints', () => {
  const av1 = { formatId: 'av1', resolution: '1080p60', width: 1080, height: 1920, fps: 60, ext: 'mp4', vcodec: 'av01', tbr: 3000 };
  const avc = { ...av1, formatId: 'avc', vcodec: 'avc1.640028', tbr: 2000 };
  const vp9 = { ...av1, resolution: '2160p60', width: 2160, height: 3840, ext: 'webm', vcodec: 'vp9' };
  assert.equal(selectVideoFormat([avc, av1], '1080p60', 'mp4'), av1);
  assert.equal(selectVideoFormat([avc, av1], '1080p60', 'mp4', true), avc);
  assert.equal(selectVideoFormat([avc, vp9], 'best', 'mp4', true), vp9);
  const selector = buildFormatSelector('1080p60', 'mp4', true);
  for (const branch of selector.split('/')) {
    assert.match(branch, /\[(width|height)=1080\]/);
    assert.ok(branch.includes('[fps>=59][fps<=61]'));
  }
  const options = { url: 'https://example.org/video', format: 'mp4', resolution: '1080p60', selector,
    retryCount: 0, requestTimeoutSec: 10, outputTemplate: 'test.%(ext)s', wechatCompatible: true };
  const args = buildYtdlpArgs(options);
  assert.match(args[args.indexOf('-S') + 1], /^res,fps,vcodec:h264,.*acodec:aac$/);
  assert.ok(!buildYtdlpArgs({ ...options, wechatCompatible: false }).includes('-S'));
  assert.ok(!buildYtdlpArgs({ ...options, directMedia: true }).includes('-S'));
  assert.ok(!buildYtdlpArgs({ ...options, format: 'mp3', resolution: 'audio only' }).includes('-S'));
});

const avc = { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' };
const aac = { codec_type: 'audio', codec_name: 'aac', profile: 'LC', channels: 2 };
const mp4 = { format_name: 'mov,mp4,m4a,3gp,3g2,mj2' };

test('inspect codecs independently, not just the extension, including silent video and 10-bit AVC', () => {
  const plan = (...streams) => wechatPlan({ streams, format: mp4 });
  assert.ok(plan(avc, aac).compatible);
  assert.ok(plan(avc).compatible);
  assert.ok(!plan({ ...avc, pix_fmt: 'yuv420p10le' }).copyVideo);
  const av1 = plan({ ...avc, codec_name: 'av1' }, aac);
  assert.ok(!av1.copyVideo && av1.copyAudio);
  const opus = plan(avc, { ...aac, codec_name: 'opus' });
  assert.ok(opus.copyVideo && !opus.copyAudio);
  const remux = wechatPlan({ format: { format_name: 'matroska,webm' }, streams: [avc, aac] });
  assert.ok(!remux.compatible && remux.copyVideo && remux.copyAudio);
  assert.throws(() => plan(aac), { code: 'WECHAT_CONVERSION_FAILED' });
});

test('failed conversion or interruption leaves the source intact and removes staging output', async t => {
  const req = { saveDir: runtime.downloadDir, baseName: 'interrupted', onProgress() {} };
  const file = path.join(req.saveDir, req.baseName + '.mp4');
  const tools = { ffprobe: 'probe', ffmpeg: 'convert' };
  fs.writeFileSync(file, 'original');
  let controller;
  let pause = false;
  t.mock.method(ytdlp, 'spawnToFiles', (command, { args, stdoutFile }) => {
    if (command === 'probe') {
      fs.writeFileSync(stdoutFile, JSON.stringify({ streams: [{ ...avc, codec_name: 'av1' }], format: mp4 }));
      return { done: Promise.resolve({ code: 0 }), terminate() {} };
    }
    fs.writeFileSync(args.at(-1), 'unfinished');
    if (pause) queueMicrotask(() => controller.requestPause());
    return { done: Promise.resolve({ code: 1 }), terminate() {} };
  });
  for (pause of [false, true]) {
    controller = new TaskController();
    await assert.rejects(prepareWechatVideo(req, controller, tools, file, runtime.root),
      pause ? { name: 'AbortError' } : { code: 'WECHAT_CONVERSION_FAILED' });
    assert.equal(fs.readFileSync(file, 'utf8'), 'original');
    assert.ok(!fs.existsSync(path.join(req.saveDir, req.baseName + '.wechat.tmp')));
  }
});

test('real FFmpeg: download an incompatible MKV, verify MP4 and do not re-encode it twice', async t => {
  const ffmpeg = ytdlp.resolveFfmpeg();
  const ffprobe = ytdlp.resolveFfprobe(ffmpeg);
  const run = (cmd, args) => execFileSync(cmd, args, { windowsHide: true, encoding: 'utf8' });
  if (!ffmpeg || !ffprobe || !run(ffmpeg, ['-v', 'error', '-encoders']).includes('libx264 ')) {
    return t.skip('FFmpeg with libx264 and FFprobe not installed');
  }
  const fixture = path.join(runtime.root, 'source.mkv');
  run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x96:rate=10:duration=0.5',
    '-f', 'lavfi', '-i', 'sine=duration=0.5', '-c:v', 'mpeg4', '-c:a', 'aac', fixture]);
  t.mock.method(ytdlp, 'resolveYtdlp', () => ({
    command: process.execPath,
    argsPrefix: ['-e', `const file = process.argv[process.argv.indexOf('-o') + 1].replace('%(ext)s', 'mkv');
      require('node:fs').copyFileSync(process.argv[1], file); console.log(file);`, '--', fixture],
  }));
  const phases = [];
  const req = { taskId: 'wechat', baseName: '微信 测试', saveDir: runtime.downloadDir,
    platform: 'youtube', url: 'https://www.youtube.com/watch?v=wechatvideo', resolution: 'best',
    format: 'mp4', selector: buildFormatSelector('best', 'mp4', true), wechatCompatible: true,
    autoRetry: 0, requestTimeoutSec: 5, totalBytes: 1024, onProgress: p => phases.push(p.phase), onLog() {} };
  const result = await new YtdlpEngine().download(req, new TaskController());
  assert.equal(result.status, 'completed');
  assert.ok(phases.includes('processing'));
  assert.equal(result.filePath, path.join(fs.realpathSync.native(req.saveDir), req.baseName + '.mp4'));
  assert.equal(result.fileSizeBytes, fs.statSync(result.filePath).size);
  assert.ok(!fs.existsSync(path.join(req.saveDir, req.baseName + '.mkv')));
  const { streams } = JSON.parse(run(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', result.filePath]));
  assert.deepEqual(streams.map(s => s.codec_name), ['h264', 'aac']);
  assert.deepEqual([streams[0].width, streams[0].height, streams[0].pix_fmt], [64, 96, 'yuv420p']);
  const before = fs.readFileSync(result.filePath);
  // A second run must succeed even with no usable encoder.
  await prepareWechatVideo(req, new TaskController(), { ffprobe, ffmpeg: 'not-an-encoder' }, result.filePath, runtime.root);
  assert.deepEqual(fs.readFileSync(result.filePath), before);
});
