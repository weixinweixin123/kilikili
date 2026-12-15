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
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-inspiration-'));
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
  page.setDefaultTimeout(8000);
  await page.route('**/inspiration-style-*.png', route => route.fulfill({
    contentType: 'image/png', path: path.resolve('assets/kilikili.png'),
  }));
  await page.reload();
  return page;
}

try {
  const tracks = Array.from({ length: 24 }, (_, i) => ({
    url: 'https://www.bilibili.com/video/av' + (901 + i) + '/', title: 'Track ' + i,
    artist: 'Artist', customTitle: true, duration: 200,
    cover: 'https://i2.hdslb.com/bfs/archive/inspiration-style-' + (i % 5) + '.png',
  }));
  await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
    version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites',
  }));
  await writeFile(path.join(profile, 'library.json'), JSON.stringify({
    version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks }], trash: [],
  }));
  let page = await start();
  const role = (type, name) => page.getByRole(type, { name, exact: true });
  const click = name => role('button', name).click();
  const slider = name => role('slider', name);
  const select = async name => {
    await role('combobox', '灵感样式').click();
    await role('option', name).click();
  };
  const enter = async () => {
    await click('灵感模式');
    await click('画面调节');
    await page.waitForFunction(() => [...document.querySelectorAll('.inspiration-tile img')].some(img => img.naturalWidth));
  };
  async function checkAlignment() {
    const result = await page.evaluate(() => {
      const covers = [...document.querySelectorAll('.inspiration-tile')];
      const glows = document.querySelectorAll('.inspiration-glow-tile, .inspiration-orbit-glow > span');
      const panel = document.querySelector('.inspiration-controls').getBoundingClientRect();
      return {
        fit: panel.bottom <= innerHeight && panel.left >= 0 && panel.right <= innerWidth,
        count: covers.length > 0 && covers.length === glows.length,
        aligned: covers.every((cover, i) => {
          const a = cover.getBoundingClientRect();
          if (a.right < 0 || a.left > innerWidth || a.bottom < 0 || a.top > innerHeight) return true;
          const b = glows[i]?.getBoundingClientRect();
          return b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;
        }),
      };
    });
    assert.deepEqual(result, { fit: true, count: true, aligned: true });
  }
  await enter();
  await click('舒缓');
  await slider('流动速度').dispatchEvent('wheel', { deltaY: -100, cancelable: true });
  assert.equal(await slider('流动速度').inputValue(), '45');
  await checkAlignment();
  await select('竖向流动');
  await slider('封面间距').press('End');
  await slider('封面大小').press('Home');
  await checkAlignment();
  await select('漩涡旋转');
  await click('黑胶');
  await slider('换图周期').press('Home');
  await checkAlignment();
  await select('斜向流动');
  await click('穿梭');
  await click('反向');
  await click('显示歌名');
  await slider('倾斜角度').press('End');
  await slider('纵深').press('End');
  await slider('封面大小').press('Home');
  await slider('封面间距').press('End');
  await checkAlignment();
  await slider('光晕').press('Home');
  await page.locator('.inspiration-ambience').waitFor({ state: 'detached' });
  await slider('光晕').press('End');
  await page.keyboard.press('Escape');
  await page.locator('.inspiration-controls').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.locator('.inspiration-stage').waitFor({ state: 'detached' });
  await app.close();
  app = undefined;
  page = await start();
  await enter();
  assert.equal(await slider('倾斜角度').inputValue(), '45');
  assert.equal(await slider('纵深').inputValue(), '100');
  assert.equal(await role('button', '显示歌名').getAttribute('aria-pressed'), 'true');
  assert.equal(await role('button', '反向').getAttribute('aria-pressed'), 'true');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(820, 510));
  await page.waitForFunction(() => innerWidth < 900);
  await checkAlignment();
  await click('恢复当前样式默认值');
  assert.equal(await slider('倾斜角度').inputValue(), '-18');
  await select('横向流动');
  assert.equal(await slider('流动速度').inputValue(), '45');
  await select('漩涡旋转');
  assert.equal(await slider('换图周期').inputValue(), '6');
  assert.deepEqual(errors, []);
  console.log('Passed four styles, custom spacing/glow, wheel, small window, Esc, restart and per-style reset');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
