import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/theme-first-paint${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-theme-first-paint-'));
let app;
try {
  await mkdir(output, { recursive: true });
  await writeFile(path.join(profile, 'ui-settings.json'), JSON.stringify({ webTheme: 'dark', pageScale: 1.25 }));
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  const page = await app.firstWindow();
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  assert.equal(await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find(win => win.isVisible()).webContents.getZoomFactor()), 1.25, 'saved page zoom applies before initial renderer load');
  await app.evaluate(({ session }) => {
    session.defaultSession.protocol.handle('https', async request => {
      const url = new URL(request.url);
      if (url.hostname === 's1.hdslb.com' && url.pathname.endsWith('.css')) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        const dark = url.pathname.endsWith('/dark.css');
        return new Response(`:root{--bg1:${dark ? '#17181a' : '#ffffff'};--text1:${dark ? '#eeeeee' : '#18191c'}}`, {
          headers: { 'content-type': 'text/css' },
        });
      }
      if (url.hostname.endsWith('bilibili.com')) return new Response(`<!doctype html><html><head><meta charset="utf-8">
        <script>
          window.themeProbe = { earlyDark: document.documentElement.classList.contains('bili_dark'),
            earlyGuard: !!document.getElementById('kilikili-theme-startup'), frames: [] };
          function sample() {
            const body = document.body;
            if (body) themeProbe.frames.push({ dark: document.documentElement.classList.contains('bili_dark'),
              visible: getComputedStyle(body).visibility !== 'hidden', bg: getComputedStyle(body).backgroundColor });
            requestAnimationFrame(sample);
          }
          requestAnimationFrame(sample);
        </script>
        <link id="__css-map__" rel="stylesheet" href="https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css">
        <style>body{margin:0;min-height:100vh;background:var(--bg1,#fff);color:var(--text1,#18191c);font:20px sans-serif}
          h1{margin:0;padding:30px}</style></head><body><h1>Bilibili theme fixture</h1></body></html>`, {
          headers: { 'content-type': 'text/html' },
        });
      return new Response('', { status: 404 });
    });
  });
  const navigateSource = async () => {
    await page.getByRole('textbox', { name: '搜索B站伴奏', exact: true }).fill('https://www.bilibili.com/');
    await page.getByRole('button', { name: '搜索', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.search-submit')?.disabled);
    return app.evaluate(({ webContents }) => webContents.getAllWebContents().find(wc => wc.getURL() === 'https://www.bilibili.com/').id);
  };
  const inspect = async (id, name) => {
    await page.waitForTimeout(1400);
    const state = await app.evaluate(async ({ webContents }, id) => {
      const wc = webContents.fromId(id);
      const state = await wc.executeJavaScript(`({ ...themeProbe, dark: document.documentElement.classList.contains('bili_dark'),
        visibility: getComputedStyle(document.body).visibility, bg: getComputedStyle(document.body).backgroundColor })`);
      const image = await wc.capturePage();
      const { width, height } = image.getSize();
      const pixel = image.toBitmap().subarray((Math.floor(height / 2) * width + Math.floor(width / 2)) * 4,
        (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4 + 3);
      return { ...state, zoom: wc.getZoomFactor(), pixel: [...pixel], png: image.toPNG().toString('base64') };
    }, id);
    assert.equal(state.earlyDark, true, `${name}: dark class precedes the first page script`);
    assert.equal(state.zoom, 1.25, `${name}: newly created and reloaded views inherit saved page zoom`);
    assert.equal(state.earlyGuard, true, `${name}: startup background precedes the first page script`);
    assert.equal(state.dark, true);
    assert.equal(state.visibility, 'visible', `${name}: startup guard is released`);
    assert.ok(state.frames.length > 0);
    assert.ok(state.frames.every(frame => !frame.visible || (frame.dark && frame.bg === 'rgb(23, 24, 26)')),
      `${name}: no light visible frames with a delayed theme stylesheet`);
    assert.ok(state.pixel.every(channel => channel < 60), `${name}: compositor screenshot is dark`);
    await writeFile(path.join(output, `${name}.png`), Buffer.from(state.png, 'base64'));
  };
  const sourceId = await navigateSource();
  await inspect(sourceId, 'source-initial');
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).reload(), sourceId);
  await inspect(sourceId, 'source-reload');
  await page.evaluate(async () => {
    await window.shengban.setMode('listen');
    await window.shengban.browse('https://search.bilibili.com/all?keyword=music');
  });
  const browserId = await app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().find(wc => wc.getURL().startsWith('https://search.bilibili.com/')).id);
  await inspect(browserId, 'browser-initial');
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).reload(), browserId);
  await inspect(browserId, 'browser-reload');
  console.log(JSON.stringify({ result: 'passed', packaged, checks: ['theme before first page script', 'delayed palette has no light frames',
    'guard releases', 'dark compositor pixels', 'source and listening browser reload'], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
}
