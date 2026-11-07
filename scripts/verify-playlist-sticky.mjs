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
const output = path.join(root, `output/playwright/playlist-sticky${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-sticky-'));
const tracks = Array.from({ length: 100 }, (_, index) => ({
  url: `kilikili-local:sticky-${index}`, kind: 'local', localPath: `C:\\QA\\song-${index}.wav`,
  title: `测试歌曲 ${String(index + 1).padStart(3, '0')}`, artist: '测试歌手', duration: 180, cover: '',
}));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({
  version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks }], trash: [],
}));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
const server = await createServer({ root, server: {
  host: '127.0.0.1', port: 5212, watch: { ignored: ['**/release/**', '**/output/**'] },
} });
let app;
let page;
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
  await app.firstWindow();
  const deadline = Date.now() + 15000;
  while (!page && Date.now() < deadline) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page, 'main application window exists');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  const button = name => page.getByRole('button', { name, exact: true });
  const list = page.getByRole('region', { name: '歌单内容', exact: true });
  const row = name => page.getByRole('row', { name, exact: true });
  const scrollPosition = () => list.evaluate(node => node.scrollTop);
  const capture = async name => {
    const image = await app.evaluate(async ({ BrowserWindow }) =>
      (await BrowserWindow.getAllWindows().find(win => win.isVisible()).webContents.capturePage()).toPNG().toString('base64'));
    await writeFile(path.join(output, `${name}.png`), Buffer.from(image, 'base64'));
  };
  const checkPinned = async () => {
    const layout = await list.evaluate(node => {
      const heading = node.querySelector('.playlist-list-heading'), bounds = heading.getBoundingClientRect();
      const viewport = node.getBoundingClientRect(), filter = heading.querySelector('.playlist-filter').getBoundingClientRect();
      const actions = [...heading.querySelectorAll('.track-selection-bar button')].map(button => {
        const rect = button.getBoundingClientRect();
        return { inside: rect.top >= viewport.top && rect.bottom <= viewport.bottom && rect.left >= viewport.left && rect.right <= viewport.right,
          hit: button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)) };
      });
      return { top: bounds.top, viewportTop: viewport.top, scrollTop: node.scrollTop,
        background: getComputedStyle(heading).backgroundColor, actions,
        searchInside: filter.top >= bounds.top && filter.bottom <= bounds.bottom,
        pageOverflow: document.documentElement.scrollWidth > innerWidth,
        tableOverflow: node.scrollWidth > node.clientWidth };
    });
    assert.ok(layout.scrollTop > 1000, 'test uses a genuinely scrolled long playlist');
    assert.ok(Math.abs(layout.top - layout.viewportTop) < 1, `toolbar is pinned to the scroll viewport: ${JSON.stringify(layout)}`);
    assert.notEqual(layout.background, 'rgba(0, 0, 0, 0)', 'toolbar masks scrolling rows');
    assert.equal(layout.searchInside, true);
    assert.equal(layout.pageOverflow, false);
    assert.equal(layout.tableOverflow, false);
    assert.equal(layout.actions.length, 5);
    assert.ok(layout.actions.every(action => action.inside && action.hit), 'every action is visible and unobstructed');
  };
  for (const { theme, size, zoom, font } of [
    { theme: '浅色', size: [1250, 820], zoom: 1, font: 1 },
    { theme: '深色', size: [600, 480], zoom: 1.5, font: 1.3 },
  ]) {
    await app.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
      win.setContentSize(...size);
      win.setPosition(0, 0);
    }, size);
    await button('设置').click();
    await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: theme, exact: true }).click();
    await page.getByRole('slider', { name: '字体大小', exact: true }).fill(String(font));
    await page.getByRole('slider', { name: '页面缩放', exact: true }).fill(String(zoom));
    await button('返回主页面').click();
    await page.waitForTimeout(250);
    await list.hover();
    await page.mouse.wheel(0, 20000);
    await page.waitForFunction(() => {
      const node = document.querySelector('.playlist-page');
      return node.scrollTop >= node.scrollHeight - node.clientHeight - 2;
    });
    await row('测试歌曲 100').locator('.track-cover').click();
    await page.getByText('已选 1 首', { exact: true }).waitFor();
    await checkPinned();
    await list.hover();
    await page.mouse.wheel(0, -350);
    await page.waitForTimeout(200);
    await checkPinned();
    const before = await scrollPosition();
    await button('全选所有歌曲').click();
    await page.getByText('已选 100 首', { exact: true }).waitFor();
    assert.ok(Math.abs(await scrollPosition() - before) < 1, 'select-all does not jump to the top');
    await checkPinned();
    await capture(`pinned-${theme === '浅色' ? 'desktop-light' : 'minimum-dark-zoom'}`);
    await button('将所选歌曲加入歌单').click();
    await page.getByRole('dialog').waitFor();
    await button('取消').click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await checkPinned();
    const lastRowTop = await row('测试歌曲 100').evaluate(node => node.getBoundingClientRect().top);
    await button('取消选择').click();
    await page.getByRole('region', { name: '批量操作', exact: true }).waitFor({ state: 'hidden' });
    const clearedRowTop = await row('测试歌曲 100').evaluate(node => node.getBoundingClientRect().top);
    assert.ok(Math.abs(clearedRowTop - lastRowTop) < 1,
      `clearing selection keeps the same rows in view: before ${lastRowTop}, after ${clearedRowTop}`);
    const search = page.getByRole('textbox', { name: '搜索歌单', exact: true });
    await search.fill('测试歌曲 100');
    assert.equal(await page.locator('.track-table tbody tr').count(), 1);
    await row('测试歌曲 100').locator('.track-cover').click();
    await button('取消选择').click();
    await search.fill('');
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'toolbar pinned after wheel-scroll to bottom and first selection',
    'all action buttons visible and hit-testable',
    'select-all preserves scroll position and clear keeps visible rows anchored',
    'collect dialog above sticky toolbar',
    'search works while pinned and with short filtered list',
    'light desktop and dark minimum window with 150% page and 130% font',
  ], output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
