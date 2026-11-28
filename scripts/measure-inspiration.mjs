import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const name = process.argv[2] || 'sample';
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-performance-'));
const output = path.join(root, 'output/playwright/inspiration-performance');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5201 } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: require('electron'), args: ['.', '--smoke-test'], cwd: root, env });
  const page = await app.firstWindow();
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    ipcMain.removeHandler('library:metadata'); ipcMain.handle('library:metadata', () => null);
    BrowserWindow.getAllWindows().find(win => win.isVisible()).setContentSize(1480, 940);
  });
  const art = await page.evaluate(() => Array.from({ length: 32 }, (_, index) => {
    const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540;
    const context = canvas.getContext('2d');
    context.fillStyle = `hsl(${index * 47 % 360} 75% 44%)`; context.fillRect(0, 0, 960, 540);
    for (let part = 0; part < 28; part++) {
      context.fillStyle = `hsl(${(index * 47 + part * 31) % 360} 60% ${30 + part % 5 * 12}%)`;
      context.fillRect((part * 167) % 960, (part * 89) % 540, 140, 100);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  await page.route('**/performance-*.png', route => route.fulfill({
    status: 200, contentType: 'image/png',
    body: Buffer.from(art[Number(route.request().url().match(/performance-(\d+)/)[1])], 'base64'),
  }));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await button('听歌').click();
  await page.evaluate(async () => window.shengban.saveLibrary({ version: 1, playlists: [{
    id: 'favorites', name: '我喜欢的', tracks: Array.from({ length: 32 }, (_, index) => ({
      url: `https://www.bilibili.com/video/av${index + 1501}/`, title: `性能歌曲 ${index}`, customTitle: true,
      artist: '', duration: 200, cover: `https://i2.hdslb.com/bfs/archive/performance-${index}.png`,
    })),
  }], trash: [] }));
  await page.reload();
  await button('灵感模式').waitFor();
  await page.evaluate(() => {
    const request = window.requestAnimationFrame.bind(window);
    window.performanceFrames = 0;
    window.requestAnimationFrame = callback => request(time => { window.performanceFrames++; callback(time); });
  });
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
  const cpu = async () => app.evaluate(({ app }) => app.getAppMetrics().map(item => ({
    type: item.type, cpu: item.cpu.percentCPUUsage, workingSetKB: item.memory.workingSetSize,
  })));
  const sample = async (label, duration = 5000) => {
    const start = await metrics();
    const frames = await page.evaluate(() => window.performanceFrames);
    await cpu();
    await page.waitForTimeout(duration);
    const processes = await cpu();
    const end = await metrics();
    return { label, seconds: duration / 1000,
      cpu: processes, totalCPU: processes.reduce((sum, item) => sum + item.cpu, 0),
      taskMS: (end.TaskDuration - start.TaskDuration) * 1000,
      scriptMS: (end.ScriptDuration - start.ScriptDuration) * 1000,
      layoutMS: (end.LayoutDuration - start.LayoutDuration) * 1000,
      styleMS: (end.RecalcStyleDuration - start.RecalcStyleDuration) * 1000,
      rafCallbacks: await page.evaluate(() => window.performanceFrames) - frames,
      heapMB: end.JSHeapUsedSize / 1024 / 1024,
      dom: await page.locator('.inspiration-tile').count(),
    };
  };
  const results = [await sample('list', 3000)];
  await button('灵感模式').click();
  const reveal = async () => {
    await page.mouse.move(1455, 75); await page.mouse.move(1455, 25);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.inspiration-reveal')).opacity === '1', undefined, { polling: 25 });
  };
  for (const style of ['horizontal', 'vertical', 'diagonal', 'vortex']) {
    await reveal();
    await page.getByRole('combobox', { name: '灵感样式' }).click();
    await page.getByRole('listbox', { name: '灵感样式' }).locator(`[data-value="${style}"]`).click();
    await page.waitForTimeout(2500);
    results.push(await sample(style));
    console.log(JSON.stringify(results.at(-1)));
  }
  await button('暂停流动').click();
  await page.waitForTimeout(200);
  results.push(await sample('paused', 2500));
  await button('继续流动').click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).minimize());
  await page.waitForTimeout(500);
  results.push(await sample('minimized', 2500));
  await writeFile(path.join(output, `${name}.json`), JSON.stringify({ name, viewport: [1480, 940], results }, null, 2));
  console.log(JSON.stringify({ name, output, results }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
