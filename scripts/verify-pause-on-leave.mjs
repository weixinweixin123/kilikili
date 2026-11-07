import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/pause-on-leave${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-pause-on-leave-'));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5212,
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
  if (packaged) {
    const html = await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8');
    await app.evaluate(({ session }, html) => session.defaultSession.protocol.handle('https',
      () => new Response(html, { headers: { 'content-type': 'text/html' } })), html);
  }
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByRole('textbox', { name: '搜索B站伴奏', exact: true }).fill('https://www.bilibili.com/video/av1/');
  await button('搜索').click();
  await page.waitForSelector('input[aria-label="播放进度"]:enabled');
  await button('听歌').click();
  const sourceId = await app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL())).id);
  const media = () => app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(
    '({paused:document.querySelector("audio").paused,time:document.querySelector("audio").currentTime,url:location.href})'), sourceId);
  const play = () => app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(
    'document.querySelector("audio").loop=true; document.querySelector("audio").currentTime=4; document.querySelector("audio").play().then(()=>true)'), sourceId);
  const reveal = () => page.evaluate(() => window.shengban.presentation('page', true));
  const waitPaused = async paused => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if ((await media()).paused === paused) return;
      await page.waitForTimeout(60);
    }
    assert.fail(`expected source paused=${paused}`);
  };
  await play();
  const originalUrl = (await media()).url;
  await button('B站首页').click();
  await page.waitForTimeout(600);
  assert.equal((await media()).paused, false, 'default preserves background playback');
  assert.equal((await media()).url, originalUrl);
  await button('设置').click();
  const toggle = page.getByRole('switch', { name: '离开视频页时暂停播放', exact: true });
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await toggle.click();
  await page.waitForFunction(async () => (await window.shengban.loadAudioSettings()).pauseOnLeaveVideo === true);
  assert.equal((await media()).paused, false, 'enabling is not a retroactive pause while already browsing');
  await page.screenshot({ path: path.join(output, 'setting-enabled.png'), scale: 'css' });
  await button('返回主页面').click();
  await reveal();
  for (const action of ['home', 'search', 'back', 'link', 'popup']) {
    await play();
    if (action === 'home') await button('B站首页').click();
    if (action === 'search') {
      await page.getByRole('textbox', { name: '搜索B站视频', exact: true }).fill('另一首歌曲');
      await button('搜索').click();
    }
    if (action === 'back') await button('B站返回上一页').click();
    if (action === 'link' || action === 'popup') {
      const source = app.context().pages().find(candidate => /\/test-source\.html|\/video\/av1\//.test(candidate.url()));
      assert.ok(source, 'playback view is available for a real link click');
      // The app intentionally cancels this navigation to retain the playback view.
      const point = await app.evaluate(({ webContents }, { id, selector }) =>
        webContents.fromId(id).executeJavaScript(`(() => {
          const link = document.querySelector(${JSON.stringify(selector)});
          link.scrollIntoView();
          const box = link.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        })()`), { id: sourceId, selector: action === 'link' ? '#browse' : '#browse-new' });
      await source.mouse.click(point.x, point.y);
    }
    await waitPaused(true);
    const state = await media();
    assert.ok(state.time >= 4 && state.time < 6, `${action} preserves playback position`);
    assert.equal(state.url, originalUrl, `${action} keeps the original playback source`);
    await play();
    await page.evaluate(() => window.shengban.browse('继续浏览'));
    await page.waitForTimeout(450);
    assert.equal((await media()).paused, false, 'manual resume is not repeatedly paused during browsing');
    await reveal();
  }
  await button('设置').click();
  await page.waitForTimeout(400);
  assert.equal((await media()).paused, false, 'opening settings alone does not pause');
  await toggle.click();
  await page.waitForFunction(async () => (await window.shengban.loadAudioSettings()).pauseOnLeaveVideo === false);
  await button('返回主页面').click();
  await button('B站首页').click();
  await page.waitForTimeout(450);
  assert.equal((await media()).paused, false, 'disabling immediately restores continued playback');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: ['default continues playback',
    'home/search/back/same-tab link/popup pause when enabled', 'position and source retained',
    'manual resume during browsing', 'settings do not pause', 'disable restores background playback'], output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
