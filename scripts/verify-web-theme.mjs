import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/web-theme${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-web-theme-'));
let app;
try {
  await mkdir(output, { recursive: true });
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env,
  });
  const page = await app.firstWindow();
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await page.evaluate(() => window.shengban.saveWebTheme('light'));
  await page.getByRole('textbox', { name: '搜索B站伴奏', exact: true }).fill('https://www.bilibili.com/');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.search-submit')?.disabled);
  const sourceId = await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().startsWith('https://www.bilibili.com/'));
    wc.setAudioMuted(true);
    return wc.id;
  });
  const read = id => app.evaluate(async ({ webContents }, id) => {
    return webContents.fromId(id).executeJavaScript(`(() => ({
      url: location.href, body: getComputedStyle(document.body).backgroundColor,
      bg: getComputedStyle(document.documentElement).getPropertyValue('--bg1').trim(),
      dark: document.documentElement.classList.contains('bili_dark'),
      css: document.getElementById('__css-map__')?.href || '',
      origin: performance.timeOrigin,
      rootFilter: getComputedStyle(document.documentElement).filter,
      bodyFilter: getComputedStyle(document.body).filter,
      titleColor: (() => { const title = document.querySelector('.bili-video-card__info--tit'); return title ? getComputedStyle(title).color : ''; })(),
      media: [...document.querySelectorAll('video')].map(video => ({filter: getComputedStyle(video).filter, time: video.currentTime})),
      firstVideo: document.querySelector('a[href*="/video/"]')?.href
    }))()`);
  }, id);
  const settle = async (id, theme) => {
    const deadline = Date.now() + 20000;
    let state;
    while (Date.now() < deadline) {
      state = await read(id);
      const rgb = state.bg.match(/[0-9a-f]{2}/gi);
      const darkBg = rgb?.length === 3 && rgb.map(value => parseInt(value, 16)).every(value => value < 100);
      const readable = !state.titleColor || (Number(state.titleColor.match(/\d+/)?.[0]) > 150) === (theme === 'dark');
      if (state.dark === (theme === 'dark') && darkBg === (theme === 'dark') && state.bg && readable) return state;
      await page.waitForTimeout(150);
    }
    throw new Error(`Web theme ${theme} did not settle: ${JSON.stringify(state)}`);
  };
  const capture = async (id, name) => {
    // Wait for theme stylesheet loading and the compositor's next painted frames.
    await page.waitForTimeout(1200);
    const data = await app.evaluate(async ({ webContents }, id) =>
      (await webContents.fromId(id).capturePage()).toPNG().toString('base64'), id);
    assert.ok(data.length > 1000, `${name}: nonblank capture`);
    await writeFile(path.join(output, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const initial = await settle(sourceId, 'light');
  const videoUrl = initial.firstVideo || 'https://www.bilibili.com/video/BV1GJ411x7h7/';
  for (const [name, url] of [['home', 'https://www.bilibili.com/'], ['search', 'https://search.bilibili.com/all?keyword=音乐'], ['video', videoUrl]]) {
    if (name !== 'home') {
      await app.evaluate(async ({ webContents }, { id, url }) => {
        await webContents.fromId(id).loadURL(url);
      }, { id: sourceId, url });
    }
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.shengban.saveWebTheme('light'));
    const light = await settle(sourceId, 'light');
    await capture(sourceId, `${name}-light`);
    await page.evaluate(() => window.shengban.saveWebTheme('dark'));
    const dark = await settle(sourceId, 'dark');
    assert.equal(light.origin, dark.origin, `${name}: switching does not reload`);
    assert.equal(dark.rootFilter, 'none');
    assert.equal(dark.bodyFilter, 'none');
    if (dark.titleColor) assert.ok(Number(dark.titleColor.match(/\d+/)?.[0]) > 150, `${name}: readable dark text`);
    assert.ok(dark.media.every(video => video.filter === 'none'));
    await capture(sourceId, `${name}-dark`);
    await page.evaluate(() => window.shengban.saveWebTheme('light'));
    await settle(sourceId, 'light');
  }
  // The listening browser is a separate native view with the same preference.
  await page.evaluate(async () => {
    await window.shengban.setMode('listen');
    await window.shengban.browse('https://search.bilibili.com/all?keyword=音乐');
  });
  const browserId = await app.evaluate(({ webContents }, sourceId) =>
    webContents.getAllWebContents().find(wc => wc.id !== sourceId && wc.getURL().startsWith('https://search.bilibili.com/')).id, sourceId);
  await settle(browserId, 'light');
  await page.evaluate(() => window.shengban.saveWebTheme('dark'));
  await settle(sourceId, 'dark');
  await settle(browserId, 'dark');
  await page.evaluate(async () => { await window.shengban.saveWebTheme('app'); await window.shengban.saveTheme('light'); });
  await settle(browserId, 'light');
  await page.evaluate(() => window.shengban.saveTheme('dark'));
  await settle(browserId, 'dark');
  await page.evaluate(async () => { await window.shengban.saveWebTheme('light'); await window.shengban.saveTheme('dark'); });
  await settle(browserId, 'light');
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'live Bilibili home/search/video light and dark', 'no navigation on toggle', 'no media inversion',
    'separate listening browser', 'follow app appearance', 'independent web appearance',
  ], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
}
