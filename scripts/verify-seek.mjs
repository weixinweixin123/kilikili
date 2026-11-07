import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/seek${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-seek-'));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5208 } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  const page = await mainPage(app);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  if (packaged) {
    const html = await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8');
    await app.evaluate(({ session }, html) => {
      session.defaultSession.protocol.handle('https', () => new Response(html, { headers: { 'content-type': 'text/html' } }));
    }, html);
  }
  await page.getByRole('textbox', { name: '搜索B站伴奏', exact: true }).fill('https://www.bilibili.com/video/av1/');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const slider = page.getByRole('slider', { name: '播放进度', exact: true });
  await slider.waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('input[aria-label="播放进度"]').disabled);
  await app.evaluate(({ ipcMain, webContents }) => {
    const handler = ipcMain._invokeHandlers.get('source:control');
    globalThis.seekQA = [];
    globalThis.seekDelay = 0;
    globalThis.seekFailure = false;
    ipcMain.removeHandler('source:control');
    ipcMain.handle('source:control', async (event, action, value, requestId) => {
      if (action === 'seek') {
        globalThis.seekQA.push(value);
        if (globalThis.seekDelay) await new Promise(resolve => setTimeout(resolve, globalThis.seekDelay));
        if (globalThis.seekFailure) return false;
      }
      return handler(event, action, value, requestId);
    });
    const source = webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL()));
    return source.executeJavaScript('document.querySelector("audio").play()');
  });
  const count = () => app.evaluate(() => globalThis.seekQA.length);
  const clear = () => app.evaluate(() => { globalThis.seekQA = []; });
  const drag = async () => {
    const box = await slider.boundingBox();
    await page.mouse.move(box.x + box.width * .2, box.y + box.height / 2);
    await page.mouse.down();
    for (const fraction of [.3, .4, .5, .6]) await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
    await page.waitForTimeout(500);
    assert.equal(await count(), 0, 'no real seek while dragging, including across source polls');
    return box;
  };
  await drag();
  const preview = Number(await slider.inputValue());
  await page.mouse.up();
  assert.equal(await count(), 1, 'release submits exactly one seek');
  assert.ok(Math.abs((await app.evaluate(() => globalThis.seekQA[0])) - preview) < .15);
  await page.screenshot({ path: path.join(output, 'released.png'), scale: 'css' });
  await clear();
  await drag();
  await slider.dispatchEvent('pointercancel');
  await page.mouse.up();
  assert.equal(await count(), 0, 'canceled pointer does not seek');
  await slider.focus();
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(100);
  assert.equal(await count(), 0, 'key hold only previews');
  await page.keyboard.up('ArrowRight');
  assert.equal(await count(), 1, 'key release submits once');
  await clear();
  await drag();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.up();
  assert.equal(await count(), 0, 'window blur cancels pointer interaction');
  await app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL()));
    await source.executeJavaScript('document.querySelector("audio").pause(); document.querySelector("audio").currentTime = 2');
    globalThis.seekDelay = 1000;
  });
  await page.waitForFunction(() => Number(document.querySelector('input[aria-label="播放进度"]').value) < 3);
  async function releaseWithoutSnapback(fraction) {
    const box = await slider.boundingBox();
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
    await page.mouse.down();
    const target = Number(await slider.inputValue());
    await page.evaluate(() => {
      window.seekFrames = [];
      window.seekSampling = true;
      const sample = () => {
        if (!window.seekSampling) return;
        const input = document.querySelector('input[aria-label="播放进度"]');
        window.seekFrames.push({ value: Number(input.value), label: input.previousElementSibling.textContent });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.mouse.up();
    await page.waitForTimeout(600);
    assert.ok(Math.abs(Number(await slider.inputValue()) - target) < .15, 'released position survives stale polls during delayed seek');
    await page.waitForTimeout(1100);
    const frames = await page.evaluate(() => { window.seekSampling = false; return window.seekFrames; });
    assert.ok(frames.length > 10);
    assert.ok(frames.every(frame => Math.abs(frame.value - target) < .15), 'no frame snaps back before or after seek confirmation');
    assert.equal(new Set(frames.map(frame => frame.label)).size, 1, 'time label remains stable too');
    return target;
  }
  await clear();
  await releaseWithoutSnapback(.8);
  assert.equal(await count(), 1);
  await releaseWithoutSnapback(.2);
  assert.equal(await count(), 2, 'forward and backward seek each submit once');
  await app.evaluate(() => { globalThis.seekDelay = 0; globalThis.seekFailure = true; });
  const actual = Number(await slider.inputValue());
  const box = await slider.boundingBox();
  await page.mouse.move(box.x + box.width * .7, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(200);
  assert.ok(Math.abs(Number(await slider.inputValue()) - actual) < .15, 'failed seek releases optimistic position');
  await app.evaluate(async ({ webContents }) => {
    globalThis.seekFailure = false;
    const source = webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL()));
    await source.executeJavaScript('document.querySelector("audio").play()');
  });
  await page.waitForTimeout(1100);
  assert.ok(Number(await slider.inputValue()) > actual + .4, 'normal playback resumes updating after seek confirmation');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.25');
  await page.getByRole('button', { name: '返回主页面', exact: true }).click();
  await page.getByRole('button', { name: '网页模式', exact: true }).click();
  await page.waitForTimeout(400);
  const rect = await page.locator('.video-workspace .stage').evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  });
  const native = await app.evaluate(({ webContents, BrowserWindow }) => {
    const source = webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL()));
    const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
    return { bounds: win.contentView.children.find(view => view.webContents?.id === source.id).getBounds(),
      scale: source.getZoomFactor(), mainScale: win.webContents.getZoomFactor() };
  });
  for (const field of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(native.bounds[field] - rect[field] * 1.25) <= 2, `native stage ${field} follows zoom`);
  }
  assert.equal(native.scale, 1.25);
  assert.equal(native.mainScale, 1.25);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: ['seek only on release', 'poll-safe preview',
    'pointer cancellation', 'keyboard release', 'window blur cancellation', 'no snapback frames during delayed forward/backward seeks',
    'failed seek recovery', 'playback updates resume', 'native stage bounds and page zoom'], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
