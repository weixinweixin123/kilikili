// Compare the rendered corners without showing the always-on-top window.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const packaged = process.env.KILIKILI_ELECTRON_PATH;
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-corners-'));
const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
let app;
try {
  app = await _electron.launch({
    executablePath: packaged || require('electron'), cwd: path.resolve(import.meta.dirname, '..'), env,
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--hidden', '--mute-audio', '--noerrdialogs',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  });
  await mainPage(app);
  for (let i = 0; i < 80 && !app.windows().some(page => page.url().endsWith('#taskbar-popup')); i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const page = app.windows().find(page => page.url().endsWith('#taskbar-popup'));
  assert.ok(page, 'Prewarmed taskbar popup');
  page.setDefaultTimeout(6000);
  await page.locator('.taskbar-popup').waitFor({ state: 'attached' });
  const cover = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    context.fillStyle = '#ff8040';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  });
  for (const [widget, height, theme, detached, glow] of [
    ['none', 172, 'dark', true, true], ['visualizer', 224, 'light', false, true],
    ['playlists', 284, 'dark', false, false], ['lyrics', 232, 'light', true, false],
  ]) {
    await app.evaluate(({ BrowserWindow }, state) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('#taskbar-popup'));
      if (win.isVisible()) throw Error('Expected hidden popup');
      win.setMinimumSize(340, 168);
      win.setMaximumSize(820, 640);
      win.setContentSize(365, state.height);
      win.webContents.send('taskbar-popup:state', state);
    }, { widget, height, theme, detached, cover, coverGlow: glow, coverGlowStrength: 100, accent: 'bilibili',
      title: 'Test', artist: 'Artist', sourceKey: '', visible: false, time: 13, duration: 286, volume: .57 });
    await page.waitForFunction(({ widget, theme, height, glow }) =>
      document.documentElement.dataset.theme === theme && document.querySelector('.taskbar-popup')?.dataset.widget === widget &&
      Math.abs(innerHeight - height) <= 3 && (!glow || document.querySelector('.taskbar-popup-ambient img[data-visible="true"]')),
    { widget, theme, height, glow }, { polling: 50 }).catch(async error => {
      console.log(await page.evaluate(() => [innerWidth, innerHeight, document.documentElement.dataset.theme,
        document.querySelector('main').dataset.widget, document.querySelector('.taskbar-popup-ambient img')?.dataset.visible]));
      throw error;
    });
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));
    const result = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('#taskbar-popup'));
      const image = await win.webContents.capturePage(undefined, { stayHidden: true });
      const { width, height } = image.getSize();
      const pixels = image.toBitmap();
      const sample = (x, y) => Array.from(pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 3));
      // Compare the exposed corner with the same wash just inside the old 14px radius.
      const deltas = [];
      for (const left of [true, false]) for (const top of [true, false]) {
        const read = d => sample(left ? d : width - d - 1, top ? d : height - d - 1);
        const outer = read(1), inner = read(10);
        deltas.push(Math.max(...outer.map((v, i) => Math.abs(v - inner[i]))));
      }
      return { deltas, width, height, visible: win.isVisible() };
    });
    console.log(widget, theme, result);
    assert.ok(result.width >= 340 && result.height >= 168 && !result.visible);
    assert.ok(result.deltas.every(delta => delta <= 10), 'Unexpected corner color discontinuity');
  }
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
