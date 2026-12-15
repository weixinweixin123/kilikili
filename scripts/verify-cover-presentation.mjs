// Run after npm run build, or set KILIKILI_ELECTRON_PATH to a packaged executable.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const packaged = process.env.KILIKILI_ELECTRON_PATH;
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-cover-modes-'));
const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
const errors = [];
let app;

async function start() {
  app = await _electron.launch({
    executablePath: packaged || require('electron'), cwd: path.resolve(import.meta.dirname, '..'), env,
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--hidden', '--mute-audio', '--noerrdialogs',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  });
  const page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('.app.listen-mode .listen-backdrop').waitFor({ state: 'attached' });
  page.setDefaultTimeout(9000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Keep the host hidden and capture native requests without taking over the desktop.
  await app.evaluate(({ BrowserWindow, ipcMain }) => {
    const win = BrowserWindow.getAllWindows().find(w => !w.webContents.getURL().endsWith('#taskbar-popup'));
    if (win.isVisible()) throw Error('Expected hidden window');
    win.setFullScreen = value => { globalThis.requestedFullScreen = value; };
    win.isFullScreen = () => Boolean(globalThis.requestedFullScreen);
    ipcMain.removeHandler('netease:lyrics');
    ipcMain.handle('netease:lyrics', () => ({ original: '[00:00.00]Title', translation: '', romanized: '' }));
    ipcMain.removeHandler('source:presentation');
    globalThis.requests = [];
    ipcMain.handle('source:presentation', (_, mode, reveal) => {
      if (reveal || mode !== 'page') globalThis.requests.push([mode, reveal]);
      return mode;
    });
  });
  return page;
}

try {
  for (const lyrics of [false, true]) {
    const track = { title: 'Test', artist: 'Artist', duration: 180, ...(lyrics
      ? { url: 'kilikili-netease:123', kind: 'netease' }
      : { url: 'https://www.bilibili.com/video/av170001/' }) };
    await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
      version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites',
      queue: { tracks: [track], index: 0 }, playback: { track, time: 20 },
    }));
    const page = await start();
    const click = (name, scope = page) => scope.getByRole('button', { name, exact: true }).click();
    const cover = page.locator('.now-playing button.track-art');
    const group = page.getByRole('group', { name: lyrics ? '点击封面打开歌词' : '点击封面打开视频' });
    if (!lyrics) await app.evaluate(({ BrowserWindow }, track) => {
      BrowserWindow.getAllWindows().find(w => !w.webContents.getURL().endsWith('#taskbar-popup'))
        .webContents.send('source:state', { ...track, loaded: true, available: true, paused: true, time: 20 });
    }, track);
    for (const [mode, label] of [['stage', '铺满'], ['screen', '全屏'], ['page', lyrics ? '普通' : '网页']]) {
      await click('设置');
      await click(label, group);
      await click('返回主页面');
      for (let attempt = 0; attempt < 2; attempt++) {
        await cover.click();
        if (lyrics) {
          await page.locator('.lyrics-page[data-presentation="' + mode + '"]').waitFor();
          await page.waitForFunction(() => !document.querySelector('[aria-label="普通歌词模式"]')?.disabled);
          assert.equal(await app.evaluate(() => Boolean(globalThis.requestedFullScreen)), mode === 'screen');
          if (!attempt) await click(mode === 'page' ? '歌词铺满（保留操作区）' : '普通歌词模式');
        } else {
          await page.waitForFunction(() => !document.querySelector('.now-playing button.track-art').disabled);
          assert.deepEqual(await app.evaluate(() => globalThis.requests.splice(0)), [[mode, true]]);
          if (!attempt) {
            const other = mode === 'stage' ? 'screen' : 'stage';
            await click(other === 'screen' ? '屏幕全屏' : '视频铺满（保留操作区）');
            await page.waitForFunction(() => !document.querySelector('.now-playing button.track-art').disabled);
            assert.deepEqual(await app.evaluate(() => globalThis.requests.splice(0)), [[other, true]]);
          }
        }
        await cover.click();
        await page.locator('.lyrics-page').waitFor({ state: 'detached' });
      }
      console.log('Passed', lyrics ? 'lyrics' : 'video', mode);
    }
    await app.close();
    app = undefined;
  }
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
