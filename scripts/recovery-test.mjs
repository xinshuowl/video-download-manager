/**
 * 任务恢复测试：
 *   setup  —— 创建 completed、downloading、parsing 三种任务后由 runner 强制终止服务
 *   verify —— 重启后校验：中断任务恢复、completed 不重复执行，并等待恢复任务完成
 */
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4000';
const IDS_FILE = process.env.RECOVERY_IDS_FILE || new URL('./.recovery-ids.json', import.meta.url);

if (process.env.VDM_TEST_INSTANCE !== '1') {
  console.error('拒绝运行：请使用 pnpm test:recovery 启动隔离测试实例。');
  process.exit(2);
}

async function api(path, opts = {}) {
  const res = await fetch(BASE + path, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (res.status === 204) return { status: res.status, data: null };
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 60000, desc = '') {
  const s = Date.now();
  while (Date.now() - s < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(300);
  }
  throw new Error('waitFor 超时: ' + desc);
}
async function addTask(url, resolution, wechatCompatible) {
  const response = await api('/api/tasks', { method: 'POST', body: { url, resolution, format: 'mp4', wechatCompatible } });
  if (response.status !== 201 || !response.data?.id) {
    throw new Error(`创建恢复测试任务失败: status=${response.status} body=${JSON.stringify(response.data)}`);
  }
  return response.data;
}

async function setup() {
  const fast = await addTask('https://www.youtube.com/watch?v=77700002', '360p');
  const completed = await waitFor(async () => {
    const t = (await api(`/api/tasks/${fast.id}`)).data;
    return t?.status === 'completed' ? t : null;
  }, 30000, '快速任务完成');

  const slow = await addTask('https://www.youtube.com/watch?v=77700001&vdm_slow=1', '2160p', true);
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${slow.id}`)).data;
    return t && t.status === 'downloading' && t.progress > 1 ? t : null;
  }, 20000, '慢速任务进入下载');

  // 并发限制为 1，慢任务占用 worker 后，新任务会以 parsing 状态持久化。
  const parsing = await addTask('https://www.youtube.com/watch?v=77700003', '720p');
  const parsingTask = (await api(`/api/tasks/${parsing.id}`)).data;
  if (parsingTask?.status !== 'parsing') {
    throw new Error(`无元数据任务未保持 parsing 状态: ${parsingTask?.status}`);
  }

  fs.writeFileSync(
    IDS_FILE,
    JSON.stringify({ slow: slow.id, fast: fast.id, parsing: parsing.id, fastCompletedAt: completed.completedAt }, null, 2),
  );
  console.log('SETUP_OK slow=' + slow.id + ' fast=' + fast.id + ' parsing=' + parsing.id);
}

async function verify() {
  const { slow, fast, parsing, fastCompletedAt } = JSON.parse(fs.readFileSync(IDS_FILE, 'utf8'));

  const slowTask = (await api(`/api/tasks/${slow}`)).data;
  const fastTask = (await api(`/api/tasks/${fast}`)).data;
  const parsingTask = (await api(`/api/tasks/${parsing}`)).data;
  if (slowTask.wechatCompatible !== true || fastTask.wechatCompatible !== false || parsingTask.wechatCompatible !== false) {
    throw new Error('任务恢复时微信兼容模式发生变化');
  }
  console.log('PASS 重启后保留每个任务的微信兼容模式');
  const slowRecovered = slowTask.status === 'waiting' || slowTask.status === 'paused' || slowTask.status === 'downloading';
  const fastIntact = fastTask.status === 'completed' && fastTask.completedAt === fastCompletedAt;
  const parsingRecovered = parsingTask.status === 'parsing' || parsingTask.status === 'waiting' || parsingTask.status === 'downloading';

  console.log(`RESULT slow_status=${slowTask.status} fast_status=${fastTask.status} parsing_status=${parsingTask.status}`);
  console.log(`${slowRecovered ? 'PASS' : 'FAIL'} 下载中任务已恢复为可继续状态: ${slowRecovered ? '是' : '否'} (${slowTask.status})`);
  console.log(`${fastIntact ? 'PASS' : 'FAIL'} 已完成任务未重复下载: ${fastIntact ? '是' : '否'} (${fastTask.status})`);
  console.log(`${parsingRecovered ? 'PASS' : 'FAIL'} 未解析任务已恢复为可继续状态: ${parsingRecovered ? '是' : '否'} (${parsingTask.status})`);

  await Promise.all([
    waitFor(async () => {
      const t = (await api(`/api/tasks/${slow}`)).data;
      return t?.status === 'completed' ? t : null;
    }, 90000, '恢复的下载任务最终完成'),
    waitFor(async () => {
      const t = (await api(`/api/tasks/${parsing}`)).data;
      return t?.status === 'completed' ? t : null;
    }, 120000, '恢复的解析任务最终完成'),
  ]);
  console.log('PASS 恢复的下载中与解析中任务最终完成: 是');

  if (!(slowRecovered && fastIntact && parsingRecovered)) process.exit(1);
  process.exit(0);
}

const phase = process.argv[2];
if (phase === 'setup') setup().catch((e) => { console.error(e); process.exit(2); });
else if (phase === 'verify') verify().catch((e) => { console.error(e); process.exit(2); });
else console.log('用法: node scripts/recovery-test.mjs setup|verify');
