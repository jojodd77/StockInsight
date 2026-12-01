import { test, expect } from '@playwright/test';

async function ready(page:any, code='600519') {
  await page.goto('/');
  await expect(page.locator('.stock-title h2')).toHaveText('贵州茅台');
  if(code!=='600519') { await page.getByRole('button',{name:'搜索个股',exact:true}).click();await page.getByLabel('股票代码、名称或行业').fill(code);await page.getByRole('button',{name:'查询',exact:true}).click();await expect(page.locator('.stock-title > span')).toHaveText(code); }
}
const nav=(page:any,name:string)=>page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name,exact:true});

test('真实API链路、名称搜索、非法代码、未知股票与恢复',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await ready(page);await expect(page.locator('.prediction-verdict')).toHaveText('偏多');
  await page.getByRole('button',{name:'搜索个股',exact:true}).click();await page.getByLabel('股票代码、名称或行业').fill('平安银行');await page.getByRole('button',{name:'查询',exact:true}).click();await expect(page.locator('.stock-title h2')).toHaveText('平安银行');await expect(page.locator('.quote-price')).toHaveText('11.26');
  await page.getByRole('button',{name:'搜索个股',exact:true}).click();await page.getByLabel('股票代码、名称或行业').fill('123');await page.getByRole('button',{name:'查询',exact:true}).click();await expect(page.getByRole('alert')).toContainText('匹配结果');await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'搜索个股',exact:true}).click();await page.getByLabel('股票代码、名称或行业').fill('999999');await page.getByRole('button',{name:'查询',exact:true}).click();await expect(page.getByRole('alert')).toContainText('未找到');await expect(page.locator('.stock-overview')).toHaveCount(0);
  await page.getByRole('button',{name:'搜索个股',exact:true}).click();await page.getByLabel('股票代码、名称或行业').fill('300750');await page.getByRole('button',{name:'查询',exact:true}).click();await expect(page.locator('.stock-title h2')).toHaveText('宁德时代');expect(errors).toEqual([]);
});

test('行情图、均线、K线、日期、缩放与历史浏览',async({page})=>{
  await ready(page);await nav(page,'行情详情').click();await expect(page.locator('.price-chart')).toBeVisible();
  await page.getByRole('button',{name:'MA5',exact:true}).click();await expect(page.locator('.ma-path')).toHaveCount(0);
  await page.getByRole('button',{name:'布林带',exact:true}).click();await expect(page.locator('.boll-path')).toHaveCount(2);
  await page.getByLabel('图表类型').selectOption('candle');await expect(page.locator('.price-chart .candle-up')).not.toHaveCount(0);
  await page.getByRole('button',{name:'近 1 月',exact:true}).click();await expect(page.locator('.chart-controls')).toContainText('22 个数据点');
  await page.getByRole('button',{name:'放大图表',exact:true}).click();await expect(page.locator('.chart-controls')).toContainText('18 个数据点');
  await page.getByLabel('浏览历史行情').fill('4');await expect(page.getByLabel('浏览历史行情')).toHaveValue('4');
  await page.getByRole('button',{name:'重置图表',exact:true}).click();await expect(page.locator('.chart-controls')).toContainText('22 个数据点');
  await nav(page,'预测依据').click();await page.goBack();await expect(page.getByRole('button',{name:'MA5',exact:true})).toHaveAttribute('aria-pressed','false');
  await page.getByLabel('开始日期',{exact:true}).fill('2026-11-20');await page.getByLabel('结束日期',{exact:true}).fill('2026-11-01');await page.getByRole('button',{name:'应用日期'}).click();await expect(page.getByRole('alert')).toContainText('开始日期');
  await page.getByLabel('结束日期',{exact:true}).fill('2026-11-24');await page.getByRole('button',{name:'应用日期'}).click();await expect(page.locator('.chart-controls')).toContainText('3 个数据点');
});

test('情报筛选、原始清洗对照与导出',async({page})=>{
  await ready(page,'300750');await nav(page,'市场情报').click();await expect(page.locator('.news-row')).toHaveCount(3);await expect(page.locator('.news-card')).toContainText('宁德时代');
  await page.getByLabel('情绪筛选').selectOption('负面');await expect(page.locator('.news-row')).toHaveCount(1);await page.locator('.news-row').click();await expect(page.getByRole('dialog')).toContainText('模拟摘要');
  await page.getByRole('button',{name:'原始文本'}).click();await expect(page.locator('.text-evidence')).toContainText('<p>');await page.getByRole('button',{name:'清洗结果'}).click();await expect(page.locator('.text-evidence')).not.toContainText('<p>');
  const exported=page.waitForEvent('download');await page.getByRole('button',{name:'导出文本对照'}).click();expect((await exported).suggestedFilename()).toContain('300750');await page.keyboard.press('Escape');
  await page.getByLabel('筛选情报关键词').fill('不存在');await expect(page.locator('.news-card')).toContainText('没有匹配');await page.getByRole('button',{name:'清除筛选'}).click();await expect(page.locator('.news-row')).toHaveCount(3);
});

test('报告保存、后端持久化、模拟回测和净值明细',async({page})=>{
  await ready(page);await nav(page,'预测依据').click();await page.getByRole('button',{name:'生成并保存报告'}).click();await expect(page.getByRole('status')).toContainText('报告已生成');
  await page.getByRole('button',{name:'历史报告'}).click();await expect(page.getByRole('dialog')).toContainText('综合报告 · 贵州茅台');await page.keyboard.press('Escape');
  await nav(page,'历史验证').click();await expect(page.locator('.backtest-card')).toContainText('尚未运行');await page.getByLabel('初始资金 / 元').fill('1000000');await page.getByRole('button',{name:'运行模拟回测'}).click();await expect(page.locator('.equity-chart')).toBeVisible();await expect(page.locator('tbody tr')).not.toHaveCount(0);
  const downloadEvent=page.waitForEvent('download');await page.getByRole('button',{name:'导出回测结果'}).click();expect((await downloadEvent).suggestedFilename()).toContain('模拟回测');
  await page.reload();await expect(page.locator('.record-row')).not.toHaveCount(0);await page.locator('.record-row').first().click();await expect(page.locator('.equity-chart')).toBeVisible();
  await page.getByLabel('开始日期',{exact:true}).fill('2026-11-24');await page.getByLabel('结束日期',{exact:true}).fill('2026-11-24');await page.getByRole('button',{name:'运行模拟回测'}).click();await expect(page.getByRole('alert')).toContainText('不足 5');
});

test('自选持久化、偏好外观、快捷键、焦点和通知',async({page})=>{
  await ready(page);await page.getByRole('button',{name:'添加关注',exact:true}).click();await page.getByRole('button',{name:'添加关注比亚迪',exact:true}).click();await page.keyboard.press('Escape');await expect(page.locator('.watch-list')).toContainText('比亚迪');await page.reload();await expect(page.locator('.watch-list')).toContainText('比亚迪');
  await page.getByRole('button',{name:'偏好设置',exact:true}).click();await page.getByLabel('显示名称').fill('测试研究者');await page.getByLabel('外观',{exact:true}).selectOption('dark');await page.getByLabel('允许轻量动效').uncheck();await page.getByRole('button',{name:'完成',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.getByRole('button',{name:'通知',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('偏好已保存');await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');await expect(page.getByLabel('股票代码、名称或行业')).toBeFocused();await page.keyboard.press('Tab');await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'账户',exact:true}).click();await page.getByLabel('外观',{exact:true}).selectOption('light');await page.getByRole('button',{name:'完成',exact:true}).click();
});

test('后端不可达不能静默伪装成功，显式重试恢复',async({page})=>{
  await page.route('**/api/stocks/600519',route=>route.abort());await page.goto('/');await expect(page.getByRole('alert')).toContainText('无法连接后端');await expect(page.locator('.stock-overview')).toHaveCount(0);
  await page.unroute('**/api/stocks/600519');await page.getByRole('button',{name:'重试查询'}).click();await expect(page.locator('.stock-title h2')).toHaveText('贵州茅台');await expect(page.getByRole('alert')).toHaveCount(0);
});

test('较早请求延迟返回，不覆盖较新股票',async({page})=>{
  await ready(page);let release!:()=>void;const barrier=new Promise<void>(resolve=>release=resolve);let intercepted!:()=>void;const entered=new Promise<void>(resolve=>intercepted=resolve);
  await page.route('**/api/stocks/000001',async route=>{intercepted();await barrier;try{await route.continue();}catch{/* request may already be aborted */}});
  await page.locator('.watch-row').filter({hasText:'平安银行'}).click();await entered;
  await page.getByRole('button',{name:'搜索个股',exact:true}).click();await page.getByLabel('股票代码、名称或行业').fill('300750');await page.getByRole('button',{name:'查询',exact:true}).click();await expect(page.locator('.stock-title h2')).toHaveText('宁德时代');release();await expect(page.locator('.stock-title h2')).toHaveText('宁德时代');
});

test('云端临时存储限制明确披露，不误称永久保存',async({page})=>{
  await page.route('**/api/health',async route=>{const response=await route.fetch();const data=await response.json();data.data.storage_mode='ephemeral';data.data.storage_note='免费托管实例的报告与回测可能在休眠、重启或重新部署后清空，请及时导出；无账号隔离，请勿录入私密信息。';await route.fulfill({response,json:data});});
  await ready(page);await expect(page.getByText('免费托管实例的报告与回测可能在休眠、重启或重新部署后清空，请及时导出；无账号隔离，请勿录入私密信息。',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'数据说明',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('清空，请及时导出');await page.keyboard.press('Escape');
});

test('所有视图在窄屏、桌面、减少动效下可达，无横向溢出',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.emulateMedia({reducedMotion:'reduce'});
  for(const width of [320,375,768,1440]){await page.setViewportSize({width,height:950});for(const view of ['overview','insight','market','news','backtest']){await page.goto(`/#/${view}`);await expect(page.locator('.stock-title h2')).toHaveText('贵州茅台');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}}
  await page.setViewportSize({width:375,height:900});await page.getByRole('button',{name:'打开菜单',exact:true}).click();await expect(page.getByRole('button',{name:'关闭菜单',exact:true})).toBeFocused();await nav(page,'预测依据').click();await expect(page.locator('#view-heading')).toHaveText('预测依据');expect(errors).toEqual([]);
});
