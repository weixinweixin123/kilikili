import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/settings${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-settings-'));
const server = await createServer({ root, server: {
  host: '127.0.0.1', port: 5205, watch: { ignored: ['**/release/**', '**/output/**'] },
} });
let app;
let page;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile,
    VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env,
  });
  await app.firstWindow();
  const deadline = Date.now() + 15000;
  while (!page && Date.now() < deadline) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page, 'main window exists');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  await app.evaluate(({ shell }) => {
    globalThis.settingsQA = { opened: '' };
    shell.openPath = async folder => { globalThis.settingsQA.opened = folder; return ''; };
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const capture = async name => {
    const data = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const themeButton = name => page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name, exact: true });
  const webThemeButton = name => page.getByRole('group', { name: 'B站网页外观', exact: true }).getByRole('button', { name, exact: true });
  const enter = async () => { await button('设置').click(); await page.getByRole('main', { name: '设置' }).waitFor(); };
  const leave = async () => { await button('返回主页面').click(); await page.getByRole('main', { name: '设置' }).waitFor({ state: 'hidden' }); };
  const checkFits = async () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('.settings-row')];
    const overflow = rows.some(node => {
      const row = node.getBoundingClientRect();
      const label = node.querySelector('.settings-label').getBoundingClientRect();
      const action = node.querySelector('.settings-cache-actions, .settings-segmented, .settings-font-size, .command, .toggle').getBoundingClientRect();
      return row.left < 0 || row.right > innerWidth + 1 || (action.left < label.right && action.right > label.left);
    });
    return { overflow, scrollable: document.querySelector('.settings-workspace').scrollHeight >= document.querySelector('.settings-workspace').clientHeight };
  });
  await enter();
  const pauseSwitch = page.getByRole('switch', { name: '离开视频页时暂停播放', exact: true });
  assert.equal(await pauseSwitch.getAttribute('aria-checked'), 'false');
  await pauseSwitch.click();
  await page.waitForFunction(async () => (await window.shengban.loadAudioSettings()).pauseOnLeaveVideo === true);
  const levelingSwitch = page.getByRole('switch', { name: '音量平衡', exact: true });
  assert.equal(await levelingSwitch.getAttribute('aria-checked'), 'false');
  await levelingSwitch.click();
  await page.waitForFunction(async () => (await window.shengban.loadAudioSettings()).volumeLeveling === true);
  await page.reload();
  await enter();
  assert.equal(await pauseSwitch.getAttribute('aria-checked'), 'true', 'pause on leaving video survives reload');
  await pauseSwitch.click();
  await page.waitForFunction(async () => (await window.shengban.loadAudioSettings()).pauseOnLeaveVideo === false);
  assert.equal(await levelingSwitch.getAttribute('aria-checked'), 'true', 'leveling survives reload');
  await levelingSwitch.click();
  await page.waitForFunction(async () => (await window.shengban.loadAudioSettings()).volumeLeveling === false);
  const fontSlider = page.getByRole('slider', { name: '字体大小', exact: true });
  const pageSlider = page.getByRole('slider', { name: '页面缩放', exact: true });
  const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).webContents.getZoomFactor());
  const changePage = async value => {
    await pageSlider.fill(String(value));
    await page.waitForFunction(async value => await window.shengban.loadPageScale() === value, value);
    await page.waitForTimeout(200);
    assert.equal(await zoom(), value);
  };
  const changeFont = async value => {
    await fontSlider.fill(String(value));
    await page.waitForFunction(value => getComputedStyle(document.documentElement).getPropertyValue('--font-scale').trim() === String(value), value);
  };
  const originalSize = await page.locator('.settings-heading h1').evaluate(node => parseFloat(getComputedStyle(node).fontSize));
  await changePage(1.25);
  assert.equal(await fontSlider.inputValue(), '1', 'page scaling does not change font preference');
  assert.equal((await checkFits()).overflow, false);
  await changeFont(1.3);
  const enlargedSize = await page.locator('.settings-heading h1').evaluate(node => parseFloat(getComputedStyle(node).fontSize));
  assert.ok(Math.abs(enlargedSize / originalSize - 1.3) < .01);
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await enter();
  assert.equal(await fontSlider.inputValue(), '1.3', 'font scale survives renderer reload');
  assert.equal(await pageSlider.inputValue(), '1.25', 'page scale survives renderer reload');
  assert.equal(await zoom(), 1.25);
  assert.equal(await page.locator('.source-tools').isVisible(), false);
  assert.equal(await page.locator('.search-bar').isVisible(), false);
  assert.equal(await page.locator('.listen-sidebar').isVisible(), false);
  assert.equal(await page.locator('.transport').isVisible(), true, 'playback controls remain available');
  const initialTheme = await page.locator('html').getAttribute('data-theme');
  assert.equal(await themeButton('浅色').getAttribute('aria-pressed'), String(initialTheme === 'light'));
  await themeButton('浅色').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await themeButton('深色').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.getByText('0.0 MB / 1 GB', { exact: true }).waitFor();
  const desktop = await checkFits();
  assert.equal(desktop.overflow, false);
  await capture('settings-dark');
  await changePage(1);
  await button('打开文件夹').click();
  assert.equal(await app.evaluate(() => globalThis.settingsQA.opened), path.join(profile, 'kilikili'));
  await button('刷新缓存用量').click();
  await button('清空缓存').click();
  await page.getByRole('status').filter({ hasText: '音频缓存已清空' }).waitFor();
  await webThemeButton('深色').click();
  await page.waitForFunction(async () => await window.shengban.loadWebTheme() === 'dark');
  assert.equal(await page.evaluate(() => window.shengban.loadWebTheme()), 'dark');
  await page.reload();
  await enter();
  assert.equal(await webThemeButton('深色').getAttribute('aria-pressed'), 'true');
  assert.equal(await fontSlider.inputValue(), '1.3', 'web theme preserves font scale');
  await webThemeButton('浅色').click();
  await page.waitForFunction(async () => await window.shengban.loadWebTheme() === 'light');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark', 'web preference is independent');
  await webThemeButton('跟随应用').click();
  await page.waitForFunction(async () => await window.shengban.loadWebTheme() === 'app');
  await themeButton('浅色').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.keyboard.press('Escape');
  await page.getByRole('main', { name: '设置' }).waitFor({ state: 'hidden' });
  assert.equal(await button('听歌').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('.listen-workspace').isVisible(), false);
  await button('听歌').click();
  assert.equal(await page.locator('.listen-workspace').isVisible(), true);
  await enter();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light', 'theme preference remains saved after leaving the page');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(window => window.isVisible());
    window.setContentSize(600, 480); window.setPosition(0, 0);
  });
  await page.waitForTimeout(300);
  const minimum = await checkFits();
  assert.equal(minimum.overflow, false);
  assert.equal(minimum.scrollable, true);
  await capture('settings-minimum');
  assert.equal(await page.evaluate(() => window.shengban.loadFontScale()), 1.3);
  for (const scale of [1.5, 0.75, 1]) {
    await changePage(scale);
    assert.equal((await checkFits()).overflow, false, `settings fit 600px window at ${scale * 100}% page zoom`);
    assert.equal(await fontSlider.inputValue(), '1.3');
    await capture(`settings-minimum-zoom-${scale}`);
  }
  await changeFont(0.8);
  assert.equal((await checkFits()).overflow, false);
  await themeButton('浅色').waitFor();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'dedicated secondary page', 'workspace chrome hidden', 'transport retained', 'theme switching',
    'download folder action', 'cache refresh and clear', 'escape/back preserves mode', 'minimum window fit',
    'live font size', 'font size persists across reload', '80% and 130% fit',
    'independent web theme', 'web theme persists and preserves font size',
    'independent native page zoom', 'page zoom persists across reload', '75%-150% page zoom minimum window fit',
    'volume leveling switch defaults off and persists',
    'pause on leaving video switch defaults off and persists',
  ], output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
