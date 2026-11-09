import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-playlist-display-'));
const output = path.join(root, `output/playwright/playlist-display${packaged ? '-packaged' : ''}`);
const longName = '很长的歌单名称用于检查平铺换行和列表省略不会挤压其他歌单';
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1, playlists: [
  { id: 'favorites', name: '我喜欢的', tracks: [1, 2].map(id => ({
    url: `https://www.bilibili.com/video/av${id}/`, title: `Song ${id}`, artist: 'QA',
    customTitle: true, customArtist: true, duration: 120, cover: 'https://i0.hdslb.com/qa.png',
  })) },
  { id: 'destination', name: '目标歌单', tracks: [] },
  { id: 'long-name', name: longName, tracks: [] },
  { id: 'broken-cover', name: '封面失效歌单', tracks: [{
    url: 'https://www.bilibili.com/video/av3/', title: 'Broken', cover: 'https://i0.hdslb.com/missing.png',
  }] },
], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5221,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, page;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () => _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  const errors = [];
  const fixture = async () => {
    const html = (await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8'))
      .replace('Math.min(20,', 'Math.min(120,').replace('|| 20)', '|| 120)');
    const cover = (await readFile(path.join(root, 'assets/kilikili.png'))).toString('base64');
    await app.evaluate(async ({ session }, { html, cover }) => {
      await session.defaultSession.protocol.handle('https', request => {
        const url = new URL(request.url);
        if (url.hostname.endsWith('hdslb.com')) return url.pathname === '/missing.png'
          ? new Response('', { status: 404 })
          : new Response(Buffer.from(cover, 'base64'), { headers: { 'content-type': 'image/png' } });
        return new Response(html, { headers: { 'content-type': 'text/html' } });
      });
    }, { html, cover });
  };
  app = await launch();
  page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await fixture();
  await page.getByRole('row', { name: 'Song 1', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('row', { name: 'Song 1', exact: true }).waitFor();
  const button = name => page.getByRole('button', { name, exact: true });
  const nav = name => page.locator('.playlist-links > button').filter({ has: page.locator('.playlist-link-name', { hasText: new RegExp(`^${name}$`) }) });
  const row = name => page.getByRole('row', { name, exact: true });
  const saved = () => page.evaluate(() => window.shengban.loadLibrary());
  const order = () => page.locator('.playlist-link-name').allTextContents();
  const capture = async name => {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => /^(https?:|file:)/.test(win.webContents.getURL()) &&
        !win.webContents.getURL().endsWith('#taskbar-popup'));
      win.show(); win.focus();
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'));
  };
  const changeMode = async mode => {
    await button('设置').click();
    await page.getByRole('group', { name: '本地歌单展示方式', exact: true })
      .getByRole('button', { name: { tile: '封面平铺', list: '封面列表', minimal: '极简列表' }[mode], exact: true }).click();
    await button('返回主页面').click();
    await page.locator(`.playlist-links-${mode}`).waitFor();
  };
  const media = () => app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => /\/(?:test-source\.html|video\/)/.test(wc.getURL()));
    return wc?.executeJavaScript('({id:performance.timeOrigin,time:document.querySelector("audio").currentTime,paused:document.querySelector("audio").paused})');
  });
  const drag = async (source, target, { mode, after = true, track = false } = {}) => {
    await source.scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();
    if (track) {
      await source.dragTo(target);
      return;
    }
    const from = await source.boundingBox(), to = await target.boundingBox();
    const x = to.x + to.width * (track || mode !== 'tile' ? .5 : after ? .8 : .2);
    const y = to.y + to.height * (track || mode === 'tile' ? .3 : after ? .8 : .2);
    await page.mouse.move(from.x + from.width / 2, from.y + Math.min(15, from.height / 2));
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 12, from.y + 18, { steps: 5 });
    await page.mouse.move(x, y, { steps: 15 });
    await page.mouse.move(x + 1, y + 1);
    await page.waitForSelector(track ? '.playlist-drop-target' : after ? '.playlist-drop-after' : '.playlist-drop-before');
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('.playlist-drop-target,.playlist-drop-after,.playlist-drop-before'));
  };
  assert.ok(await page.locator('.playlist-links-list').count(), 'existing default remains list');
  await capture('local-default-cover-list');
  await button('播放第 1 首歌曲').click();
  await button('暂停').waitFor();
  const before = await media();
  const original = ['我喜欢的', '目标歌单', longName, '封面失效歌单', '回收站'];
  for (const mode of ['list', 'tile', 'minimal']) {
    await changeMode(mode);
    assert.deepEqual(await order(), original);
    assert.equal(await page.locator('.track-table tbody tr').count(), 2, 'directory mode leaves song table unchanged');
    assert.equal(await nav('回收站').locator('.playlist-link-cover').count(), 0, 'trash stays compact in every mode');
    if (mode !== 'minimal') {
      await page.waitForFunction(() => document.querySelector('.playlist-links button[title="我喜欢的"] img')?.naturalWidth > 0);
      await page.waitForFunction(() => !document.querySelector('.playlist-links button[title="封面失效歌单"] img'));
      assert.equal(await nav(longName).locator('.playlist-link-cover svg').count(), 1, 'empty playlist uses icon');
      assert.equal(await nav('封面失效歌单').locator('.playlist-link-cover svg').count(), 1, 'broken cover falls back');
      assert.equal(await page.locator('.playlist-link-cover').count(), 4, 'every ordinary playlist has a cover frame');
    } else {
      assert.equal(await page.locator('.playlist-link-cover, .playlist-links img').count(), 0, 'minimal list omits cover markup');
    }
    await drag(nav('我喜欢的'), nav('目标歌单'), { mode });
    assert.deepEqual(await order(), ['目标歌单', '我喜欢的', longName, '封面失效歌单', '回收站']);
    await nav('我喜欢的').focus();
    await page.keyboard.press(mode === 'tile' ? 'Alt+ArrowLeft' : 'Alt+ArrowUp');
    assert.deepEqual(await order(), original, 'keyboard order restores and retains focus');
    assert.equal(await nav('我喜欢的').evaluate(node => node === document.activeElement), true);
    await drag(nav('封面失效歌单'), nav('我喜欢的'), { mode, after: false });
    assert.deepEqual(await order(), ['封面失效歌单', '我喜欢的', '目标歌单', longName, '回收站']);
    await drag(nav('封面失效歌单'), nav(longName), { mode });
    assert.deepEqual(await order(), original, 'cross-row before/after ordering uses the selected layout axis');
    await drag(row('Song 2').locator('.track-title-name > span'), nav('目标歌单'), { track: true });
    assert.deepEqual((await saved()).playlists.find(item => item.id === 'destination').tracks.map(track => track.title), ['Song 2']);
    assert.equal(await row('Song 2').count(), 1, 'copy retains source membership');
    await drag(row('Song 2').locator('.track-title-name > span'), nav('回收站'), { track: true });
    await page.waitForFunction(() => document.querySelector('.playlist-links button[title="回收站"] small')?.textContent?.startsWith('1'));
    assert.equal(await row('Song 2').count(), 0);
    await nav('回收站').click();
    await button('全部恢复').click();
    await nav('我喜欢的').click();
    await row('Song 2').waitFor();
    await capture(`local-${mode}-desktop`);
  }
  await changeMode('list');
  await nav('目标歌单').locator('.playlist-link-cover img').waitFor();
  assert.equal(await nav('目标歌单').locator('.playlist-link-cover img').getAttribute('src'), 'https://i0.hdslb.com/qa.png',
    'adding a song automatically supplies an empty playlist cover');
  const after = await media();
  assert.equal(after.id, before.id);
  assert.equal(after.paused, false);
  assert.ok(after.time >= before.time, 'view changes and directory drags do not restart playback');
  await button('设置').click();
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: '深色', exact: true }).click();
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await page.waitForFunction(async () => await window.shengban.loadPageScale() === 1.5);
  await button('返回主页面').click();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(600, 480);
  });
  for (const mode of ['list', 'tile', 'minimal']) {
    await changeMode(mode);
    if (await button('关闭提示').count()) await button('关闭提示').click();
    await nav('我喜欢的').scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await page.locator('.playlist-links').evaluate(node => {
      const bounds = node.getBoundingClientRect();
      return [...node.children].every(child => {
        const rect = child.getBoundingClientRect();
        return rect.width > 0 && rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
      });
    }), true, 'small-window directory stays inside sidebar');
    await capture(`local-${mode}-small-zoom`);
  }
  await page.reload();
  await page.locator('.playlist-links-minimal').waitFor();
  await row('Song 2').waitFor();
  assert.deepEqual(await order(), original);
  await button('设置').click();
  await page.getByRole('switch', { name: '显示歌曲来源标志', exact: true }).click();
  await page.getByRole('switch', { name: '显示已下载标志', exact: true }).click();
  await button('返回主页面').click();
  assert.equal(await page.locator('.track-badges').count(), 0);
  await app.close(); app = await launch();
  page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('.playlist-links-minimal').waitFor();
  assert.deepEqual(await page.evaluate(() => window.shengban.loadPlaylistDisplay()), { local: 'minimal', netease: 'tile' });
  assert.deepEqual(await order(), original, 'directory mode and order survive full restart');
  assert.deepEqual(await page.evaluate(() => window.shengban.loadTrackIndicators()), { source: false, download: false });
  assert.equal(await page.locator('.track-badges').count(), 0, 'indicator preferences survive full process restart');
  await button('设置').click();
  await page.getByRole('switch', { name: '显示歌曲来源标志', exact: true }).click();
  await button('返回主页面').click();
  assert.ok(await page.getByRole('img', { name: '来自B站', exact: true }).count() > 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'default cover list and independent cover-tile/minimal settings', 'valid/missing/broken covers; automatic cover after song addition',
    'physical ordering and focused keyboard order in all three layouts', 'track copy and trash/restore in all three layouts; compact trash entry',
    'playback and song-table continuity', '600x480 at 150% zoom and 130% font in dark theme',
    'renderer reload and full process restart preserve view and order',
    'badge flags survive full process restart and re-enable independently',
  ], output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
