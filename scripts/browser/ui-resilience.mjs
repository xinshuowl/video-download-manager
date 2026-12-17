export async function runUiResilienceChecks(context, baseUrl, ok) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  let requests = 0;
  let active = true;
  await page.addInitScript(() => {
    window.__vdmTestHidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__vdmTestHidden });
  });
  await page.route('**/api/tasks?*', async route => {
    requests++;
    const currentPage = Number(new URL(route.request().url()).searchParams.get('page'));
    const items = Array.from({ length: currentPage === 3 ? 1 : 50 }, (_, index) => ({
      id: `fixture-${currentPage}-${index}`, title: `分页测试-${currentPage}-${index}`, url: 'https://www.youtube.com/watch?v=fixture',
      status: 'failed', platform: 'youtube', platformName: 'YouTube', thumbnail: '', author: 'fixture',
      resolution: 'best', format: 'mp4', qualityLabel: '最佳画质', fileSizeText: '未知',
      retryCount: 0, progress: 0, downloadedBytes: 0, totalBytes: null, speedBytesPerSec: 0,
      etaSeconds: null, error: '测试失败记录', createdAt: new Date().toISOString(), simulated: true,
    }));
    await route.fulfill({ json: { items, total: 101, page: currentPage, pageSize: 50, counts: { downloading: active ? 1 : 0, queued: 0 } } });
  });
  try {
    await page.goto(baseUrl + '/downloads', { waitUntil: 'domcontentloaded' });
    await page.getByText('分页测试-1-0', { exact: true }).waitFor();
    await page.evaluate(() => { window.__vdmTestHidden = true; document.dispatchEvent(new Event('visibilitychange')); });
    const hiddenRequests = requests;
    await page.waitForTimeout(2100);
    ok('下载页隐藏时停止轮询', requests === hiddenRequests);
    const resumed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/tasks');
    await page.evaluate(() => { window.__vdmTestHidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    await resumed;
    ok('下载页恢复可见时立即刷新', requests > hiddenRequests);
    await page.getByRole('button', { name: '下一页', exact: true }).click();
    await page.getByText('分页测试-2-0', { exact: true }).waitFor();
    ok('下载分页正确切换且不显示上一页任务', await page.getByText('分页测试-1-0', { exact: true }).count() === 0);
    active = false;
    await page.getByRole('button', { name: '下一页', exact: true }).click();
    await page.getByText('分页测试-3-0', { exact: true }).waitFor();
    ok('下载最后一页禁用下一页', await page.getByRole('button', { name: '下一页', exact: true }).isDisabled());
    await page.waitForTimeout(2100);
    const idleRequests = requests;
    await page.waitForTimeout(2100);
    ok('空闲下载页降低轮询频率', requests === idleRequests);
  } finally {
    await page.close();
  }

  const failurePage = await context.newPage();
  failurePage.setDefaultTimeout(15000);
  const route = '**/assets/Downloads-*.js';
  await failurePage.route(route, request => request.abort('failed'));
  try {
    await failurePage.goto(baseUrl + '/', { waitUntil: 'domcontentloaded' });
    await failurePage.getByRole('link', { name: '下载任务', exact: true }).first().click();
    await failurePage.getByRole('heading', { name: '页面加载失败', exact: true }).waitFor();
    ok('路由资源加载失败显示可恢复界面', await failurePage.getByRole('button', { name: '重新加载页面', exact: true }).isVisible());
    await failurePage.unroute(route);
    await failurePage.getByRole('button', { name: '重新加载页面', exact: true }).click();
    await failurePage.getByRole('button', { name: '+ 新建下载', exact: true }).waitFor();
    ok('重新加载可恢复失败的懒加载路由', await failurePage.getByRole('heading', { name: '页面加载失败', exact: true }).count() === 0);
  } finally {
    await failurePage.close();
  }
}
