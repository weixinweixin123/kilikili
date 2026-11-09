import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/track-location${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-track-location-'));
const localPath = path.join(profile, 'location.wav');
const rate = 16000;
const wav = Buffer.alloc(44 + rate * 60 * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < rate * 60; i++) wav.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 1800), 44 + i * 2);
await writeFile(localPath, wav);
const tracks = Array.from({ length: 100 }, (_, i) => ({
  url: `kilikili-local:location-${i}`, kind: 'local', localPath: `C:\\QA\\song-${i}.wav`,
  title: `定位测试歌曲 ${String(i + 1).padStart(3, '0')}`, artist: '测试歌手', duration: 60, cover: '', customTitle: true,
}));
tracks[79] = { ...tracks[79], localPath,
  url: `kilikili-local:${createHash('sha256').update(path.resolve(localPath).toLowerCase()).digest('hex').slice(0, 32)}` };
const target = tracks[79];
const av = 'https://www.bilibili.com/video/av170001/';
const bv = 'https://www.bilibili.com/video/BV17x411w7KC/';
const online = { url: bv, aliases: [av], title: '在线歌曲定位', customTitle: true, artist: 'QA', duration: 20, cover: '' };
const initialLibrary = { version: 1, playlists: [
  { id: 'favorites', name: '我喜欢的', tracks: [target] },
  { id: 'origin', name: '原始歌单', tracks: [...tracks, online] },
  { id: 'other', name: '其他歌单', tracks: [tracks[0]] },
], trash: [] };
await writeFile(path.join(profile, 'library.json'), JSON.stringify(initialLibrary));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'other', playMode: 'single',
  queue: { playlistId: 'origin', tracks: [target], index: 0, past: [] },
}));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5214,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, page;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.firstWindow();
  const deadline = Date.now() + 15000;
  while (!page && Date.now() < deadline) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  await app.evaluate(({ ipcMain }) => {
    globalThis.trackLocationQA = { opens: 0 };
    for (const channel of ['source:open-listening', 'source:open-local']) {
      const handler = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (...args) => { globalThis.trackLocationQA.opens++; return handler(...args); });
    }
    ipcMain.removeHandler('video:comments');
    ipcMain.handle('video:comments', () => ({ items: [], total: 0, hasMore: false }));
  });
  if (packaged) {
    const html = await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8');
    await app.evaluate(({ session }, html) => session.defaultSession.protocol.handle('https',
      () => new Response(html, { headers: { 'content-type': 'text/html' } })), html);
  }
  const button = name => page.getByRole('button', { name, exact: true });
  const nav = name => page.locator(`.playlist-links > button[title="${name}"]`);
  const locate = button('定位正在播放的歌曲');
  const capture = async name => {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      win.show(); win.focus();
    });
    await page.waitForTimeout(250);
    const image = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(image, 'base64'));
  };
  const list = page.getByRole('region', { name: '歌单内容', exact: true });
  const search = page.locator('input[aria-label="搜索歌单"]');
  const checkLocated = async (url = target.url, playlistName = '原始歌单', selectedUrls = []) => {
    await page.waitForFunction(({ url, selected }) => {
      const row = [...document.querySelectorAll('tr[data-track-url]')].find(row => row.dataset.trackUrl === url);
      return row && row.getAttribute('aria-selected') === String(selected) && document.activeElement === row;
    }, { url, selected: selectedUrls.includes(url) }).catch(async error => {
      console.error('Location diagnostics:', await page.evaluate(url => ({
        active: document.activeElement?.outerHTML.slice(0, 600),
        row: [...document.querySelectorAll('tr[data-track-url]')].find(row => row.dataset.trackUrl === url)?.outerHTML.slice(0, 600),
        scroll: document.querySelector('.playlist-page')?.scrollTop,
      }), url));
      throw error;
    });
    assert.equal(await nav(playlistName).getAttribute('aria-current'), 'page');
    assert.equal(await search.inputValue(), '');
    const bounds = await page.locator('tr[data-track-url]').evaluateAll((rows, url) => {
      const row = rows.find(row => row.dataset.trackUrl === url);
      const page = row.closest('.playlist-page');
      const rect = row.getBoundingClientRect(), viewport = page.getBoundingClientRect();
      const sticky = page.querySelector('.playlist-list-heading').getBoundingClientRect();
      return { visible: rect.top >= Math.max(viewport.top, sticky.bottom) - 1 && rect.bottom <= viewport.bottom + 1,
        rowTop: rect.top, rowBottom: rect.bottom, viewportTop: viewport.top, viewportBottom: viewport.bottom, stickyBottom: sticky.bottom,
        selected: page.querySelectorAll('tr[aria-selected="true"]').length, shellScroll: document.documentElement.scrollTop,
        overflow: document.documentElement.scrollWidth > innerWidth };
    }, url);
    assert.equal(bounds.visible, true, `target is fully visible below sticky toolbar: ${JSON.stringify(bounds)}`);
    assert.equal(bounds.selected, selectedUrls.length);
    const selected = await page.locator('tr[data-track-url][aria-selected="true"]').evaluateAll(rows => rows.map(row => row.dataset.trackUrl));
    assert.deepEqual(selected.sort(), [...selectedUrls].sort());
    assert.equal(bounds.shellScroll, 0);
    assert.equal(bounds.overflow, false);
  };
  await locate.click();
  await checkLocated();
  assert.equal(await page.locator('tr.located-track').count(), 1, 'location has its own temporary highlight without selecting');
  assert.equal(await page.getByRole('region', { name: '批量操作', exact: true }).count(), 0);
  await page.waitForFunction(() => !document.querySelector('tr.located-track'));
  const selectedUrls = [tracks[78].url, tracks[80].url];
  await page.locator(`tr[data-track-url="${selectedUrls[0]}"] .track-title-name`).click();
  await page.locator(`tr[data-track-url="${selectedUrls[1]}"] .track-title-name`).click({ modifiers: ['Control'] });
  await locate.click();
  await checkLocated(target.url, '原始歌单', selectedUrls);
  await page.keyboard.press('Shift+ArrowUp');
  assert.equal(await page.locator('.track-selection-bar').textContent().then(text => text.includes('已选 3 首')), true,
    'locating does not replace the existing range-selection anchor');
  await button('取消选择').click();
  const setSelectionOption = async enabled => {
    await button('设置').click();
    const settingSearch = page.getByRole('searchbox', { name: '搜索设置', exact: true });
    await settingSearch.fill('定位 选中');
    const toggle = page.getByRole('switch', { name: '定位歌曲时选中', exact: true });
    assert.equal(await page.locator('.settings-row:visible').count(), 1);
    if (await toggle.getAttribute('aria-checked') !== String(enabled)) await toggle.click();
    await page.waitForFunction(async enabled => await window.shengban.loadTrackLocateSelection() === enabled, enabled);
    await button('返回主页面').click();
  };
  await setSelectionOption(true);
  await page.reload();
  await page.waitForSelector('.mode-switch button:enabled');
  assert.equal(await page.evaluate(() => window.shengban.loadTrackLocateSelection()), true);
  await locate.click();
  await checkLocated(target.url, '原始歌单', [target.url]);
  await button('取消选择').click();
  await locate.click();
  await checkLocated(target.url, '原始歌单', [target.url]);
  await setSelectionOption(false);
  await page.reload();
  await page.waitForSelector('.mode-switch button:enabled');
  assert.equal(await page.evaluate(() => window.shengban.loadTrackLocateSelection()), false);
  await locate.click();
  await checkLocated();
  assert.equal(await app.evaluate(() => globalThis.trackLocationQA.opens), 0, 'dormant queue location never starts playback');
  await search.fill('没有匹配的歌曲');
  assert.equal(await page.locator('.track-table tbody tr').count(), 0);
  await locate.click();
  await checkLocated();
  await list.evaluate(node => { node.scrollTop = 0; });
  await locate.focus();
  await page.keyboard.press('Enter');
  await checkLocated();
  await list.evaluate(node => { node.scrollTop = 0; });
  await locate.focus();
  await page.keyboard.press('Space');
  await checkLocated();
  await capture('located-desktop');
  await button('播放').click();
  await button('暂停').waitFor();
  const media = () => app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('/local-audio.html'));
    return source.executeJavaScript('({id:performance.timeOrigin,time:document.querySelector("audio").currentTime,paused:document.querySelector("audio").paused})');
  });
  await page.waitForFunction(() => Number(document.querySelector('input[aria-label="播放进度"]').max) > 0);
  const before = await media();
  const opens = await app.evaluate(() => globalThis.trackLocationQA.opens);
  await nav('其他歌单').click();
  await locate.click();
  await checkLocated();
  await button('设置').click();
  await locate.click();
  await checkLocated();
  await page.getByRole('main', { name: '设置' }).waitFor({ state: 'hidden' });
  await button('播放队列').click();
  await locate.click();
  await checkLocated();
  assert.equal(await page.locator('.queue-panel').count(), 0);
  const after = await media();
  assert.equal(after.id, before.id);
  assert.equal(after.paused, false);
  assert.ok(after.time >= before.time);
  assert.equal(await app.evaluate(() => globalThis.trackLocationQA.opens), opens, 'location does not reopen or restart real local media');
  await button('设置').click();
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: '深色', exact: true }).click();
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await page.waitForFunction(async () => await window.shengban.loadPageScale() === 1.5);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(600, 480);
  });
  await page.waitForTimeout(300);
  await locate.click();
  await checkLocated();
  await capture('located-minimum-zoom');
  await button('设置').click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1');
  await page.waitForFunction(async () => await window.shengban.loadPageScale() === 1);
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1');
  await button('返回主页面').click();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(1250, 820);
  });
  // A queue snapshot survives removal of its source playlist.
  await nav('原始歌单').click();
  await button('删除歌单').click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await locate.click();
  await checkLocated(target.url, '我喜欢的');
  // Remove the final live membership, but keep the retained playback queue.
  await page.locator(`tr[data-track-url="${target.url}"] .track-title-name`).click();
  await button('将所选歌曲移入回收站').click();
  await page.waitForFunction(() => !document.querySelector('.track-table tbody tr'));
  await locate.click();
  await page.getByRole('status').filter({ hasText: '当前歌曲不在任何歌单中，无法定位' }).waitFor();
  assert.equal((await media()).paused, false);
  assert.equal(await nav('我喜欢的').getAttribute('aria-current'), 'page');
  // Restore an alias-based online queue to exercise video and comments views.
  await page.evaluate(async ({ library, track }) => {
    await window.shengban.saveLibrary(library);
    await window.shengban.saveWorkspace({ version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'other',
      playMode: 'single', queue: { playlistId: 'origin', tracks: [{ ...track, url: track.aliases[0], aliases: [] }], index: 0, past: [] } });
  }, { library: initialLibrary, track: online });
  await page.reload();
  await page.waitForSelector('.mode-switch button:enabled');
  await locate.click();
  await checkLocated(bv);
  await button('播放第 101 首歌曲').click();
  await button('暂停').waitFor();
  await button('B站评论').click();
  await locate.click();
  await checkLocated(bv);
  assert.equal(await page.locator('.comments-panel').count(), 0);
  await button('B站首页').click();
  await locate.click();
  await checkLocated(bv);
  await page.getByRole('button', { name: '返回正在播放的视频', exact: true }).first().click();
  await page.locator('.listen-video-page').waitFor({ state: 'visible' });
  await locate.click();
  await checkLocated(bv);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: ['original playlist preferred over duplicate memberships',
    '100-row scroll/highlight below sticky toolbar', 'filter reset', 'repeat click and Enter/Space',
    'dormant queue does not start', 'real local playback source/time uninterrupted',
    'settings/queue/comments/video return', 'minimum 600x480 at 150% page and 130% font',
    'deleted origin fallback', 'missing song message', 'AV/BV alias location',
    'default locate does not select or open batch toolbar', 'existing multi-selection and Shift anchor preserved',
    'independent transient highlight', 'searchable location toggle survives reload in both states'], output }, null, 2));
} catch (error) {
  if (page) console.error('Layout diagnostics:', await page.evaluate(() => ({
    size: [innerWidth, innerHeight], scale: getComputedStyle(document.documentElement).getPropertyValue('--page-scale'),
    font: getComputedStyle(document.documentElement).getPropertyValue('--font-scale'),
    app: document.querySelector('.app')?.getBoundingClientRect().toJSON(),
    heading: document.querySelector('.playlist-list-heading')?.getBoundingClientRect().toJSON(),
    filter: document.querySelector('.playlist-filter')?.getBoundingClientRect().toJSON(),
  })).catch(() => null));
  if (app) console.error('Native diagnostics:', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .filter(win => !win.webContents.getURL().endsWith('#taskbar-popup')).map(win => ({
      size: win.getContentSize(), zoom: win.webContents.getZoomFactor(),
    }))).catch(() => null));
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
