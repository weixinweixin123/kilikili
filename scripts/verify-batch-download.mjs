import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/batch-download${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-batch-'));
const tracks = [801, 802, 803, 804, 805].map(aid => ({
  url: `https://www.bilibili.com/video/av${aid}/`, title: `测试歌曲 ${aid}`,
  artist: '测试歌手', duration: 180, customTitle: true, customArtist: true,
  cover: 'https://i2.hdslb.com/bfs/archive/batch-qa.png',
}));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1,
  playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [...tracks,
    { url: 'kilikili-local:batch', kind: 'local', localPath: 'C:\\QA\\local.wav', title: '本地歌曲', artist: '', duration: 20, cover: '' }] },
    { id: 'custom', name: '自建歌单', tracks }],
  trash: [],
}));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null }));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5206 } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/batch-qa.png', route => route.fulfill({ contentType: 'image/png', path: path.join(root, 'assets/kilikili.png') }));
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
    globalThis.batchQA = { requested: [], completed: ['https://www.bilibili.com/video/av801/'], mode: 'hold', concurrency: 0, maxConcurrency: 0 };
    for (const channel of ['library:metadata', 'audio-download:list', 'audio-download:start', 'audio-download:cancel']) ipcMain.removeHandler(channel);
    ipcMain.handle('library:metadata', () => null);
    ipcMain.handle('audio-download:list', () => globalThis.batchQA.completed);
    ipcMain.handle('audio-download:start', async (_event, input) => {
      const qa = globalThis.batchQA;
      qa.requested.push(input.url); qa.concurrency++; qa.maxConcurrency = Math.max(qa.maxConcurrency, qa.concurrency);
      win.webContents.send('audio-download:progress', { id: input.id, phase: 'downloading', received: 1024, total: 4096 });
      try {
        if (qa.mode === 'hold') {
          const canceled = await new Promise(resolve => { qa.finish = resolve; });
          qa.finish = null;
          if (canceled) return { canceled: true };
        }
        if (qa.mode === 'error-first' && input.url.endsWith('/av804/')) throw new Error('测试下载失败');
        qa.completed.push(input.url); win.webContents.send('audio-download:changed');
        return { canceled: false, filePath: 'C:\\QA\\song.m4a' };
      } finally { qa.concurrency--; }
    });
    ipcMain.handle('audio-download:cancel', () => globalThis.batchQA.finish?.(true));
  });
  await page.reload();
  const button = name => page.getByRole('button', { name, exact: true });
  await button('听歌').click();
  assert.equal(await button('设置').locator('svg.lucide-settings').count(), 1, 'settings uses a gear icon');
  const assertCommands = async count => {
    const commands = await page.locator('.playlist-commands > button').evaluateAll(buttons =>
      buttons.map(button => ({ text: Boolean(button.textContent.trim()), icon: Boolean(button.querySelector('svg')),
        command: button.classList.contains('command') })));
    assert.deepEqual(commands, Array.from({ length: count }, () => ({ text: true, icon: true, command: true })),
      'all playlist header actions use icon and text');
  };
  await assertCommands(4);
  await page.locator('.playlist-links > button[title="自建歌单"]').click();
  await assertCommands(6);
  await page.screenshot({ path: path.join(output, 'playlist-header-custom.png'), scale: 'css' });
  await page.locator('.playlist-links > button[title="我喜欢的"]').click();
  const row = aid => page.getByRole('row', { name: `测试歌曲 ${aid}`, exact: true });
  await row(801).getByRole('img', { name: '已下载', exact: true }).waitFor();
  await row(801).click();
  await page.getByRole('textbox', { name: '搜索歌单', exact: true }).fill('801');
  await button('全选所有歌曲').click();
  await page.getByText('已选 6 首', { exact: true }).waitFor();
  assert.equal(await button('全选所有歌曲').isDisabled(), true);
  assert.deepEqual(await page.locator('.track-selection-bar button').evaluateAll(buttons =>
    buttons.map(button => ({ iconOnly: button.textContent.trim() === '', tooltip: Boolean(button.title), icon: Boolean(button.querySelector('svg')) }))),
    Array.from({ length: 5 }, () => ({ iconOnly: true, tooltip: true, icon: true })), 'all bulk actions use icons with tooltips');
  await page.getByRole('textbox', { name: '搜索歌单', exact: true }).fill('');
  assert.equal(await page.locator('tbody tr[aria-selected="true"]').count(), 6, 'select all includes filtered and local tracks');
  await button('下载所选歌曲').click();
  await page.locator('.audio-export-status').filter({ hasText: '1/4' }).waitFor();
  assert.equal(await button('下载所选歌曲').isDisabled(), true);
  assert.deepEqual(await app.evaluate(() => globalThis.batchQA.requested), [tracks[1].url], 'skip downloaded and local songs');
  await page.screenshot({ path: path.join(output, 'batch-light.png'), scale: 'css' });
  await app.evaluate(() => { globalThis.batchQA.mode = 'success'; globalThis.batchQA.finish(false); });
  await page.locator('.toast').filter({ hasText: '批量下载完成，成功 4 首' }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.batchQA.requested), tracks.slice(1).map(track => track.url));
  assert.equal(await app.evaluate(() => globalThis.batchQA.maxConcurrency), 1);
  assert.equal(await button('下载所选歌曲').isDisabled(), true, 'nothing left to download');
  await page.getByRole('row', { name: '本地歌曲', exact: true }).click();
  assert.equal(await button('下载所选歌曲').isDisabled(), true, 'local only selection');
  const selectTail = async () => {
    await row(804).click();
    await row(805).click({ modifiers: ['Shift'] });
  };
  const resetTail = async mode => {
    await app.evaluate(({ BrowserWindow }, mode) => {
      const qa = globalThis.batchQA;
      qa.completed = qa.completed.filter(url => !/av80[45]/.test(url));
      qa.requested = []; qa.mode = mode;
      BrowserWindow.getAllWindows().find(win => win.isVisible()).webContents.send('audio-download:changed');
    }, mode);
    await row(804).getByRole('img', { name: '已下载', exact: true }).waitFor({ state: 'hidden' });
  };
  await resetTail('hold'); await selectTail(); await button('下载所选歌曲').click();
  await page.locator('.audio-export-status').filter({ hasText: '1/2' }).waitFor();
  await button('取消歌曲下载').click();
  await page.locator('.toast').filter({ hasText: '批量下载已取消' }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.batchQA.requested), [tracks[3].url], 'cancel does not start next track');
  await resetTail('error-first'); await selectTail(); await button('下载所选歌曲').click();
  await page.locator('.toast').filter({ hasText: '成功 1 首，失败 1 首' }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.batchQA.requested), tracks.slice(3).map(track => track.url));
  await button('设置').click();
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: '深色', exact: true }).click();
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
  await button('返回主页面').click();
  await page.screenshot({ path: path.join(output, 'batch-dark-large-font.png'), scale: 'css' });
  const checkLayout = () => page.evaluate(() => {
    const commands = document.querySelector('.playlist-commands').getBoundingClientRect();
    for (const child of document.querySelector('.playlist-commands').children) {
      const rect = child.getBoundingClientRect();
      if (rect.left < commands.left - 1 || rect.right > commands.right + 1) throw new Error('playlist command clipped');
    }
    const bar = document.querySelector('.track-selection-bar').getBoundingClientRect();
    const filter = document.querySelector('.playlist-filter').getBoundingClientRect();
    const heading = document.querySelector('.playlist-list-heading').getBoundingClientRect();
    if (bar.left < heading.left - 1 || bar.right > heading.right + 1) throw new Error('selection toolbar exceeds playlist');
    if (bar.right > filter.left && bar.top < filter.bottom && bar.bottom > filter.top) throw new Error('selection toolbar overlaps search');
    for (const child of document.querySelector('.track-selection-bar').children) {
      const rect = child.getBoundingClientRect();
      if (rect.left < bar.left || rect.right > bar.right + 1) throw new Error('selection action clipped');
    }
    for (const badge of document.querySelectorAll('.track-downloaded')) {
      const rect = badge.getBoundingClientRect();
      const cover = badge.closest('.track-title').querySelector('.track-cover').getBoundingClientRect();
      if (rect.left < cover.right) throw new Error('download badge overlaps cover');
    }
    if (document.documentElement.scrollWidth > innerWidth) throw new Error('horizontal overflow');
  });
  await checkLayout();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
    win.setContentSize(600, 480); win.setPosition(0, 0);
  });
  await page.waitForTimeout(300);
  await checkLayout();
  await page.screenshot({ path: path.join(output, 'batch-minimum-large-font.png'), scale: 'css' });
  await button('设置').click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await button('返回主页面').click();
  await page.waitForTimeout(200);
  await checkLayout();
  const dismiss = button('关闭提示');
  if (await dismiss.isVisible()) await dismiss.click();
  await page.getByText('已选 2 首', { exact: true }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const zoomCapture = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows().find(win => win.isVisible()).webContents.capturePage()).toPNG().toString('base64'));
  await writeFile(path.join(output, 'batch-minimum-150-page-130-font.png'), Buffer.from(zoomCapture, 'base64'));
  await page.locator('.playlist-links > button[title="自建歌单"]').click();
  await assertCommands(6);
  const customFits = await page.locator('.playlist-commands').evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return [...node.children].every(child => {
      const rect = child.getBoundingClientRect();
      return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
    });
  });
  assert.equal(customFits, true, 'six labeled header actions wrap at minimum size and maximum scale');
  await button('删除歌单').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const customCapture = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows().find(win => win.isVisible()).webContents.capturePage()).toPNG().toString('base64'));
  await writeFile(path.join(output, 'playlist-header-custom-minimum.png'), Buffer.from(customCapture, 'base64'));
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: ['select-all button includes filtered tracks', 'multi-selection download', 'skip local/downloaded',
    'sequential queue', 'prevent concurrent clicks', 'cancel stops queue', 'continue after failure',
    'badge outside cover', 'light/dark', '130% font minimum window', '150% page zoom with 130% font minimum window',
    'all header actions icon plus text', 'custom playlist actions wrap', 'settings gear icon'], output }, null, 2));
} catch (error) {
  if (app) await (await app.firstWindow()).screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
