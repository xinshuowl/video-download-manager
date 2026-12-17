export async function runTaskControlChecks({ api, addTask, mkUrl, waitFor, ok, section }) {
  // ---------- 6. 暂停 / 继续 / 取消 ----------
  section('6. 暂停 / 继续 / 取消');
  const bigUrl = mkUrl('youtube');
  const big = await addTask(bigUrl, { resolution: '2160p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${big.data.id}`)).data;
    return t && t.status === 'downloading' && t.progress > 3 ? t : null;
  }, { desc: '大文件进入下载' });
  await api(`/api/tasks/${big.data.id}/pause`, { method: 'POST' });
  const pausedTask = await waitFor(async () => {
    const t = (await api(`/api/tasks/${big.data.id}`)).data;
    return t?.status === 'paused' ? t : null;
  }, { desc: '暂停生效' });
  ok('暂停成功', pausedTask?.status === 'paused');
  await api(`/api/tasks/${big.data.id}/resume`, { method: 'POST' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${big.data.id}`)).data;
    return t?.status === 'completed' ? t : null;
  }, { desc: '继续后完成', timeout: 40000 });
  ok('继续下载成功', ((await api(`/api/tasks/${big.data.id}`)).data)?.status === 'completed');

  const cancelUrl = mkUrl('vimeo');
  const c = await addTask(cancelUrl, { resolution: '2160p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${c.data.id}`)).data;
    return t && t.status === 'downloading' && t.progress > 2 ? t : null;
  }, { desc: '取消目标进入下载' });
  await api(`/api/tasks/${c.data.id}/cancel`, { method: 'POST' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${c.data.id}`)).data;
    return t?.status === 'cancelled' ? t : null;
  }, { desc: '取消生效' });
  ok('取消成功', ((await api(`/api/tasks/${c.data.id}`)).data)?.status === 'cancelled');

  // ---------- 7. 失败 & 重试 ----------
  section('7. 失败原因 & 重试');
  const failNet = await addTask(mkUrl('youtube', 'vdm_fail=network'), { resolution: '360p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${failNet.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '网络失败(含自动重试)', timeout: 30000 });
  const failedNet = (await api(`/api/tasks/${failNet.data.id}`)).data;
  ok('自动重试后失败', failedNet.retryCount >= 2, `retryCount=${failedNet.retryCount}`);
  ok('失败原因明确', /网络/.test(failedNet.error ?? ''), failedNet.error);
  const manualRetry = await api(`/api/tasks/${failNet.data.id}/retry`, { method: 'POST' });
  ok('重试会清空旧终态时间', manualRetry.data?.completedAt === null && manualRetry.data?.startedAt === null);
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${failNet.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '手动重试后再次失败', timeout: 30000 });
  ok('手动重试可执行', ((await api(`/api/tasks/${failNet.data.id}`)).data)?.retryCount >= 1);

  const failDisk = await addTask(mkUrl('bilibili', 'vdm_fail=disk'), { resolution: '360p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${failDisk.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '磁盘失败' });
  ok('磁盘空间不足提示', /磁盘/.test((await api(`/api/tasks/${failDisk.data.id}`)).data?.error ?? ''));

  const fail404 = await addTask(mkUrl('instagram', 'vdm_fail=notfound'), { resolution: '360p' });
  await waitFor(async () => {
    const t = (await api(`/api/tasks/${fail404.data.id}`)).data;
    return t?.status === 'failed' ? t : null;
  }, { desc: '视频不存在失败' });
  ok('视频不存在提示', /视频不存在|不存在/.test((await api(`/api/tasks/${fail404.data.id}`)).data?.error ?? ''));
}
