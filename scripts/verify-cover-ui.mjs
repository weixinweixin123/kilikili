import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output/playwright/cover-ui');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-cover-qa-'));
const cover = 'https://i2.hdslb.com/bfs/archive/1ada8c32a9d168e4b2ee3e010f24789ba3353785.jpg';
const sourceUrl = 'https://www.bilibili.com/video/av170001/';
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5193 } });
let app;
const errors = [];
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0], SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath = process.env.KILIKILI_ELECTRON_PATH || require('electron');
  app = await _electron.launch({ executablePath, args: process.env.KILIKILI_ELECTRON_PATH ? ['--smoke-test'] : ['.', '--smoke-test'], cwd: root, env });
  app.process().stderr.on('data', bytes => { const value = String(bytes); if (/Taskbar cover|Failed to (draw|load|update).*taskbar/.test(value)) errors.push(value); });
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('button', { name: '听歌', exact: true }).waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('.mode-switch button').disabled);
  const snapshot = async name => {
    await app.evaluate(async ({ BrowserWindow }, target) => {
      const require = process.mainModule.require.bind(process.mainModule);
      const fs = require('node:fs/promises');
      const win = BrowserWindow.getAllWindows()[0];
      const [width, height] = win.getContentSize();
      const image = await win.capturePage();
      await fs.writeFile(target, image.resize({ width, height }).toPNG());
    }, path.join(output, `${name}.png`));
  };
  const fit = async () => page.evaluate(() => {
    const { innerWidth: width, innerHeight: height } = window;
    for (const selector of ['.workspace-toolbar', '.transport', '.now-playing', '.track-art']) {
      const rect = document.querySelector(selector).getBoundingClientRect();
      if (!rect.width || rect.left < -1 || rect.top < -1 || rect.right > width + 1 || rect.bottom > height + 1) throw new Error(`${selector} is clipped`);
    }
    return { width, height };
  });
  await fit();
  await page.evaluate(url => window.shengban.open(url, true), sourceUrl);
  await page.waitForFunction(() => document.querySelector('.now-playing strong')?.textContent.includes('Capture'));
  await app.evaluate(({ webContents }, image) => {
    const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('/test-source.html'));
    return source.executeJavaScript(`navigator.mediaSession.metadata = new MediaMetadata({ title: 'Cover QA song', artist: 'QA artist', artwork: [{ src: ${JSON.stringify(image)} }] });`);
  }, cover);
  const art = page.getByRole('img', { name: '当前视频封面', exact: true });
  await art.waitFor();
  await page.waitForFunction(() => { const image = document.querySelector('.now-playing img'); return image?.complete && image.naturalWidth > 0; });
  if (await page.getByRole('button', { name: '切换浅色模式' }).count()) await page.getByRole('button', { name: '切换浅色模式' }).click();
  await snapshot('karaoke-light');
  if (await page.getByRole('button', { name: '切换深色模式' }).count()) await page.getByRole('button', { name: '切换深色模式' }).click();
  await snapshot('karaoke-dark');

  const native = await app.evaluate(async ({ app, BrowserWindow }, imageUrl) => {
    const require = process.mainModule.require.bind(process.mainModule);
    const win = BrowserWindow.getAllWindows()[0];
    const koffi = require(require('node:path').join(app.getAppPath(), 'node_modules/koffi/index.cjs'));
    const send = koffi.load('user32.dll').func('int __stdcall PostMessageW(void *window, uint32_t message, uintptr_t wParam, intptr_t lParam)');
    const raw = win.getNativeWindowHandle();
    const handle = raw.length === 8 ? raw.readBigUInt64LE() : BigInt(raw.readUInt32LE());
    const preview = require(require('node:path').join(app.getAppPath(), 'electron/taskbar-preview.cjs'));
    const { nativeImage } = require('electron');
    const image = await preview.loadCover(imageUrl, nativeImage, globalThis.fetch);
    const api = preview.createWindowsThumbnailApi();
    console.log('Native diagnostic: enabling');
    api.enable(handle, true);
    console.log('Native diagnostic: drawing');
    api.show(handle, preview.fitThumbnail(image, 320, 180));
    console.log('Native diagnostic: posting thumbnail request');
    send(handle, preview.THUMBNAIL_MESSAGE, 0, (320 << 16) | 180);
    return { nativeCallSucceeded: true, size: image.getSize() };
  }, cover);
  console.log('Native preview diagnostic:', native, errors);
  assert.equal(native.nativeCallSucceeded, true, 'Native DWM calls should succeed');

  await page.getByRole('button', { name: '听歌', exact: true }).click();
  await page.evaluate(async ({ url, cover }) => {
    await window.shengban.saveLibrary({ version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [
      { url, title: 'A very long song name for checking truncation and the hover pencil', customTitle: true, artist: 'QA artist', cover, duration: 240 },
      { url: 'https://www.bilibili.com/video/av170002/', title: 'Second song', artist: 'Second artist', cover, duration: 200 },
    ] }] });
  }, { url: sourceUrl, cover });
  await page.reload();
  await page.locator('.track-title-name').first().waitFor();
  const edit = page.getByRole('button', { name: '重命名歌曲：A very long song name for checking truncation and the hover pencil', exact: true });
  await page.mouse.move(450, 100);
  assert.equal(await edit.evaluate(button => getComputedStyle(button).opacity), '0');
  await page.locator('.track-title .track-cover').first().hover();
  assert.equal(await edit.evaluate(button => getComputedStyle(button).opacity), '0');
  await page.locator('.track-title-text').first().hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.track-title-edit')).opacity === '1');
  await snapshot('rename-hover-dark');
  await edit.click();
  await page.getByRole('textbox', { name: '歌曲名称' }).fill('Renamed song');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await page.getByRole('button', { name: '重命名歌曲：Renamed song', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '重命名歌曲：Renamed song', exact: true }).waitFor();
  await page.getByRole('button', { name: '切换浅色模式' }).click();
  await page.locator('.track-title-text').first().hover();
  await snapshot('rename-hover-light');
  await page.getByRole('button', { name: '播放第 1 首歌曲', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
  const checkCoverToggle = async name => {
    const playback = () => app.evaluate(({ webContents }) => {
      const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('/test-source.html'));
      return source.executeJavaScript(`({ id: performance.timeOrigin, time: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused })`);
    });
    const before = await playback();
    const image = page.locator('.now-playing .track-art img');
    await image.waitFor();
    await page.waitForFunction(() => document.querySelector('.now-playing img')?.naturalWidth > 0);
    const bounds = await image.evaluate(img => {
      const button = img.parentElement, imageRect = img.getBoundingClientRect(), buttonRect = button.getBoundingClientRect();
      return { padding: getComputedStyle(button).padding, square: buttonRect.width === buttonRect.height,
        fills: imageRect.width === buttonRect.width && imageRect.height === buttonRect.height };
    });
    assert.deepEqual(bounds, { padding: '0px', square: true, fills: true });
    await page.getByRole('button', { name: '返回正在播放的视频', exact: true }).click();
    await page.locator('.listen-video-page').waitFor();
    await page.getByRole('button', { name: '返回歌单', exact: true }).click();
    await page.locator('.track-title-name').first().waitFor();
    const after = await playback();
    assert.equal(after.id, before.id, 'Cover toggling must not reload the playing page');
    assert.equal(after.paused, false, 'Cover toggling must keep playback running');
    assert.ok(after.time >= before.time, 'Cover toggling must not reset playback progress');
    await fit();
    await snapshot(name);
  };
  await checkCoverToggle('listen-cover-light');
  await page.getByRole('button', { name: '切换深色模式' }).click();
  await checkCoverToggle('listen-cover-dark');
  await page.getByRole('button', { name: '切换浅色模式' }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(600, 480));
  await checkCoverToggle('listen-cover-small');
  await fit();
  await snapshot('small-list');
  await page.getByRole('button', { name: 'K歌', exact: true }).click();
  await page.evaluate(url => window.shengban.open(url, true), sourceUrl);
  await art.waitFor();
  await fit();
  await snapshot('small-karaoke');
  assert.deepEqual(errors, []);
  const persisted = JSON.parse(await readFile(path.join(profile, 'library.json'), 'utf8'));
  assert.equal(persisted.playlists[0].tracks[0].title, 'Renamed song');
  console.log(JSON.stringify({ result: 'passed', native, screenshots: output, profile }, null, 2));
} finally {
  if (errors.length) console.error('Runtime errors:', errors);
  if (app) await app.close().catch(() => {});
  await server.close();
}
