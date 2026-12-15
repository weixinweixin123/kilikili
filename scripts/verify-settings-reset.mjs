// Run against a local build or KILIKILI_ELECTRON_PATH with a disposable profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-settings-test-'));
const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
let app;
try {
  const packaged = process.env.KILIKILI_ELECTRON_PATH;
  app = await _electron.launch({ executablePath: packaged || require('electron'), env,
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--hidden', '--mute-audio', '--noerrdialogs',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
  const page = await mainPage(app);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole('button', { name, exact: true });
  const toggle = name => page.getByRole('switch', { name, exact: true });
  await button('设置').waitFor();
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.isVisible())), false);
  const initial = await page.evaluate(() => window.shengban.loadStartupSettings());
  await button('听歌').click();
  const sections = page.locator('.listen-sidebar-scroll .netease-sidebar');
  const labels = () => sections.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
  await sections.nth(1).waitFor();
  assert.deepEqual(await labels(), ['网易云歌单', 'QQ 音乐歌单']);
  await button('设置').click();
  const accents = page.getByRole('group', { name: '主题色', exact: true });
  for (const accent of ['netease', 'bilibili', 'douyin', 'qqmusic']) {
    const choice = accents.locator('[data-swatch="' + accent + '"]');
    await choice.click();
    assert.equal(await choice.getAttribute('aria-pressed'), 'true');
    await page.waitForFunction(async value => document.documentElement.dataset.accent === value &&
      (await window.shengban.loadStartupSettings()).accent === value, accent);
  }
  await button('歌单与歌曲').click();
  await button('上移QQ 音乐歌单区域').click();
  assert.deepEqual(await labels(), ['QQ 音乐歌单', '网易云歌单']);
  await toggle('显示网易云歌单区域').click();
  assert.deepEqual(await labels(), ['QQ 音乐歌单']);
  await toggle('显示QQ 音乐歌单区域').click();
  assert.deepEqual(await labels(), []);
  await page.waitForFunction(async () => {
    const s = (await window.shengban.loadStartupSettings()).playlistSections;
    return !s.netease && !s.qqmusic && s.first === 'qqmusic';
  });
  await page.reload();
  await button('设置').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-accent'), 'qqmusic');
  assert.deepEqual(await labels(), []);
  await button('设置').click();
  await button('歌单与歌曲').click();
  await toggle('显示网易云歌单区域').click();
  await toggle('显示QQ 音乐歌单区域').click();
  assert.deepEqual(await labels(), ['QQ 音乐歌单', '网易云歌单']);
  await button('常规').waitFor();
  const wheel = toggle('鼠标滚轮调节');
  const band = page.getByRole('slider', { name: '500 Hz', exact: true });
  const roll = async (control, deltaY, expected) => {
    await control.hover();
    await page.mouse.wheel(0, deltaY);
    await page.waitForFunction(([input, value]) => input.valueAsNumber === value, [await control.elementHandle(), expected]);
  };
  await toggle('启用均衡器').click();
  await roll(band, -120, 1);
  await roll(band, 120, 0);
  await band.press('Home');
  await roll(band, 120, -12);
  await roll(band, -120, -11);
  const minutes = page.getByRole('spinbutton', { name: '网易云刷新间隔', exact: true });
  const original = Number(await minutes.inputValue());
  await roll(minutes, -120, original + 1);
  await page.waitForFunction(async expected => (await window.shengban.loadNeteaseRefreshMinutes()) === expected, original + 1);
  await roll(minutes, 120, original);
  await wheel.click();
  assert.equal(await band.evaluate(input => input.dispatchEvent(
    new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))), true);
  assert.equal(await band.inputValue(), '-11');
  await button('重置均衡器').click();
  await toggle('启用均衡器').click();
  await toggle('自动跳过无法播放的歌曲').click();
  await button('始终隐藏').click();
  await button('整张歌单').click();
  await page.waitForFunction(async () => {
    const s = await window.shengban.loadStartupSettings();
    return !s.wheelControls && s.skipUnavailable && s.playlistScrollbar === 'hidden' && s.neteaseFullPlaylist;
  });
  await button('常规').click();
  await button('恢复默认设置').click();
  await button('取消').click();
  assert.equal(await wheel.getAttribute('aria-checked'), 'false');
  await button('恢复默认设置').click();
  await button('确认恢复').click();
  await page.getByText('已恢复默认设置', { exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-accent'), 'bilibili');
  assert.deepEqual(await labels(), ['网易云歌单', 'QQ 音乐歌单']);
  assert.equal(await wheel.getAttribute('aria-checked'), 'true');
  assert.deepEqual(await page.evaluate(() => window.shengban.loadStartupSettings()), initial);
  await page.reload();
  await button('设置').waitFor();
  assert.deepEqual(await page.evaluate(() => window.shengban.loadStartupSettings()), initial);
  await button('设置').click();
  await wheel.waitFor();
  // Hold the write open until the UI has processed several more clicks.
  await app.evaluate(({ ipcMain }) => {
    const qa = globalThis.settingsQA = { writes: [] };
    const gate = new Promise(resolve => { qa.release = resolve; });
    ipcMain.removeHandler('ui-settings:wheel-controls:save');
    ipcMain.handle('ui-settings:wheel-controls:save', async (_, value) => {
      qa.writes.push(value);
      await gate;
      return value;
    });
  });
  for (const checked of [false, true, false, true]) {
    await wheel.click();
    assert.equal(await wheel.getAttribute('aria-checked'), String(checked));
    assert.equal(await wheel.isEnabled(), true);
  }
  await toggle('自动跳过无法播放的歌曲').click();
  await page.waitForFunction(async () => (await window.shengban.loadStartupSettings()).skipUnavailable);
  assert.equal(await wheel.getAttribute('aria-checked'), 'true');
  assert.deepEqual(await app.evaluate(() => globalThis.settingsQA.writes), [false]);
  await app.evaluate(() => globalThis.settingsQA.release());
  await page.waitForFunction(async () => (await window.shengban.loadSyncedSettings()).skipUnavailable);
  assert.deepEqual(await app.evaluate(() => globalThis.settingsQA.writes), [false, true]);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ui-settings:wheel-controls:save');
    ipcMain.handle('ui-settings:wheel-controls:save', () => { throw new Error('Test write failure'); });
  });
  await wheel.click();
  await page.waitForFunction(() => document.querySelector('[aria-label="鼠标滚轮调节"]')?.getAttribute('aria-checked') === 'true');
  assert.deepEqual(errors, []);
  console.log('Passed cancel, restore, reload, rapid toggles, queued writes, concurrent settings and rollback');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
