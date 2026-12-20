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
  await app.evaluate(({ shell, dialog, ipcMain }) => {
    globalThis.settingsQA = { opened: '', choice: null, reads: 0 };
    for (const channel of ['ui-settings:popup-timing:load', 'audio-download:directory', 'netease:local:status']) {
      const handler = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (...args) => { globalThis.settingsQA.reads++; return handler(...args); });
    }
    for (const channel of ['bilibili-account:status', 'netease:account']) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => { globalThis.settingsQA.reads++; return { profile: null }; });
    }
    shell.openPath = async folder => { globalThis.settingsQA.opened = folder; return ''; };
    dialog.showOpenDialog = async () => globalThis.settingsQA.choice
      ? { canceled: false, filePaths: [globalThis.settingsQA.choice] } : { canceled: true, filePaths: [] };
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const capture = async name => {
    await page.waitForTimeout(200);
    const data = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const themeButton = name => page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name, exact: true });
  const webThemeButton = name => page.getByRole('group', { name: '视频网页外观', exact: true }).getByRole('button', { name, exact: true });
  const enter = async () => { await button('设置').click(); await page.getByRole('main', { name: '设置' }).waitFor(); };
  const leave = async () => { await button('返回主页面').click(); await page.getByRole('main', { name: '设置' }).waitFor({ state: 'hidden' }); };
  const checkFits = async () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('.settings-row')];
    const overflow = rows.some(node => {
      const row = node.getBoundingClientRect();
      const label = node.querySelector('.settings-label')?.getBoundingClientRect();
      const action = node.querySelector('.settings-cache-actions, .settings-segmented, .settings-font-size, .settings-font-trigger, .settings-shortcut-controls, .settings-refresh-interval, .command, .toggle')?.getBoundingClientRect();
      return row.left < 0 || row.right > innerWidth + 1 || (label && action &&
        action.top < label.bottom && action.bottom > label.top && action.left < label.right && action.right > label.left);
    });
    return { overflow, scrollable: document.querySelector('.settings-workspace').scrollHeight >= document.querySelector('.settings-workspace').clientHeight };
  });
  await enter();
  const search = page.getByRole('searchbox', { name: '搜索设置', exact: true });
  const groups = page.locator('.settings-group:visible');
  const rows = page.locator('.settings-row:visible');
  const followWindows = page.getByRole('switch', { name: '悬停时机跟随 Windows', exact: true });
  await page.waitForFunction(() => document.querySelector('[aria-label="悬停时机跟随 Windows"]')?.disabled === false);
  assert.equal(await followWindows.getAttribute('aria-checked'), 'true');
  await page.waitForFunction(() => !document.querySelector('[aria-label="优先使用本地音乐"]').disabled);
  const initialRows = await rows.count();
  assert.equal(await groups.count(), 11);
  await search.fill('应用字体');
  assert.equal(await rows.count(), 1, 'font family preference is searchable');
  await button('更改字体').click();
  const fontDialog = page.getByRole('dialog', { name: '选择字体', exact: true });
  await fontDialog.waitFor();
  await page.waitForFunction(() => document.querySelector('.font-options')?.getAttribute('aria-busy') === 'false');
  assert.equal(await fontDialog.getByRole('alert').count(), 0, 'real local font enumeration succeeds');
  const fontSearch = page.getByRole('searchbox', { name: '搜索字体', exact: true });
  await fontSearch.fill('SimSun');
  await fontDialog.getByRole('option', { name: '宋体', exact: true }).click();
  assert.ok(await fontDialog.getByLabel('字体预览', { exact: true }).evaluate(node => getComputedStyle(node).fontFamily.includes('SimSun')));
  await capture('settings-font-preview');
  await fontDialog.getByRole('button', { name: '确定', exact: true }).click();
  await fontDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(async () => await window.shengban.loadFontFamily() === 'SimSun');
  assert.ok(await page.locator('body').evaluate(node => getComputedStyle(node).fontFamily.includes('SimSun')));
  assert.equal(await page.getByRole('slider', { name: '字体大小', exact: true, includeHidden: true }).inputValue(), '1');
  const popupFonts = await app.evaluate(async ({ BrowserWindow }) => {
    const popup = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('#taskbar-popup'));
    if (!popup) return null;
    return popup.webContents.executeJavaScript('window.kilikiliTaskbar.snapshot().then(value => value.fontFamily)');
  });
  assert.equal(popupFonts, 'SimSun', 'taskbar popup font snapshot follows application preference');
  const popupRenderedFont = await app.evaluate(async ({ BrowserWindow }) => {
    const popup = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('#taskbar-popup'));
    popup.showInactive();
    try {
      return await popup.webContents.executeJavaScript(`new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve(getComputedStyle(document.body).fontFamily))))`);
    } finally { popup.hide(); }
  });
  assert.ok(popupRenderedFont.includes('SimSun'), 'visible taskbar popup renders chosen font');
  await page.reload();
  await enter();
  assert.ok(await page.locator('body').evaluate(node => getComputedStyle(node).fontFamily.includes('SimSun')), 'font preference applied on reload');
  await button('更改字体').click();
  await page.getByRole('button', { name: '恢复默认', exact: true }).click();
  await fontDialog.getByRole('button', { name: '确定', exact: true }).click();
  await page.waitForFunction(async () => await window.shengban.loadFontFamily() === '');
  await button('更改字体').click();
  await fontSearch.fill('KaiTi');
  await fontDialog.getByRole('option', { name: '楷体', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('main', { name: '设置' }).isVisible(), true, 'Escape closes font picker, not settings');
  assert.equal(await page.evaluate(() => window.shengban.loadFontFamily()), '', 'cancel does not change preference');
  await app.evaluate(({ ipcMain }) => {
    globalThis.settingsQA.saveFont = ipcMain._invokeHandlers.get('ui-settings:font-family:save');
    ipcMain.removeHandler('ui-settings:font-family:save');
    ipcMain.handle('ui-settings:font-family:save', () => { throw new Error('simulated font save failure'); });
  });
  await button('更改字体').click();
  await fontSearch.fill('SimSun');
  await fontDialog.getByRole('option', { name: '宋体', exact: true }).click();
  await fontDialog.getByRole('button', { name: '确定', exact: true }).click();
  await fontDialog.getByRole('alert').filter({ hasText: '字体保存失败' }).waitFor();
  assert.equal(await page.evaluate(() => window.shengban.loadFontFamily()), '');
  assert.equal(await page.locator('body').evaluate(node => getComputedStyle(node).fontFamily.includes('SimSun')), false,
    'failed font save rolls appearance back and keeps picker open');
  await page.keyboard.press('Escape');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ui-settings:font-family:save');
    ipcMain.handle('ui-settings:font-family:save', globalThis.settingsQA.saveFont);
  });
  await search.fill('');
  const settingsReads = await app.evaluate(() => globalThis.settingsQA.reads);
  await search.fill('账号');
  assert.equal(await groups.count(), 1);
  assert.equal(await rows.count(), 2);
  await button('登录B站账号').waitFor();
  await button('登录网易云音乐账号').waitFor();
  await capture('settings-accounts');
  await search.fill('哔哩哔哩 登录');
  assert.equal(await rows.count(), 1);
  await search.fill('音量');
  assert.equal(await groups.count(), 2);
  assert.equal(await rows.count(), 3);
  assert.equal(await page.getByRole('switch', { name: '音量平衡', exact: true }).isVisible(), true);
  await capture('settings-search-volume');
  await search.fill('文字 尺寸');
  assert.equal(await rows.count(), 1, 'all search terms match descriptions');
  assert.equal(await page.getByRole('slider', { name: '字体大小', exact: true }).isVisible(), true);
  await search.fill('ＺＯＯＭ');
  assert.equal(await rows.count(), 1, 'search ignores case and full-width input');
  assert.equal(await page.getByRole('slider', { name: '页面缩放', exact: true }).isVisible(), true);
  await search.fill('悬浮窗 消失');
  assert.equal(await rows.count(), 1);
  const filteredDelay = page.getByRole('slider', { name: '悬浮窗移开后消失延时', exact: true });
  await filteredDelay.fill('800');
  await search.fill('网易云 歌单');
  assert.equal(await rows.count(), 3);
  assert.equal(await page.getByRole('group', { name: '网易云歌单展示方式', exact: true }).isVisible(), true);
  await search.fill('网易云 自动 刷新');
  assert.equal(await rows.count(), 2);
  const refreshInterval = page.getByRole('spinbutton', { name: '网易云歌单自动刷新间隔', exact: true });
  const refreshSwitch = page.getByRole('switch', { name: '自动刷新网易云歌单', exact: true });
  await page.waitForFunction(() => !document.querySelector('[aria-label="自动刷新网易云歌单"]').disabled);
  assert.equal(await refreshSwitch.getAttribute('aria-checked'), 'true');
  assert.equal(await refreshInterval.inputValue(), '30');
  await refreshInterval.fill('45');
  await refreshInterval.press('Enter');
  await page.waitForFunction(async () => await window.shengban.loadNeteaseRefreshMinutes() === 45);
  await refreshSwitch.click();
  await page.waitForFunction(async () => await window.shengban.loadNeteaseRefreshMinutes() === 0);
  assert.equal(await refreshInterval.isDisabled(), true);
  await refreshSwitch.click();
  await page.waitForFunction(async () => await window.shengban.loadNeteaseRefreshMinutes() === 45);
  await capture('settings-netease-refresh');
  await search.fill('无封面');
  assert.equal(await rows.count(), 2, 'coverless search finds both playlist appearance settings');
  await search.fill('极简列表');
  assert.equal(await rows.count(), 2);
  await capture('settings-playlist-display');
  await search.fill('定位 选中');
  assert.equal(await rows.count(), 1);
  const locateSelection = page.getByRole('switch', { name: '定位歌曲时选中', exact: true });
  assert.equal(await locateSelection.getAttribute('aria-checked'), 'false');
  await locateSelection.click();
  await page.waitForFunction(async () => await window.shengban.loadTrackLocateSelection() === true);
  await capture('settings-track-location');
  await locateSelection.click();
  await page.waitForFunction(async () => await window.shengban.loadTrackLocateSelection() === false);
  await page.waitForFunction(async () => (await window.shengban.loadPopupTiming()).hideDelay === 800);
  await search.fill('下载目录');
  assert.equal(await groups.count(), 2, 'download folder aliases find both providers');
  await search.fill('没有这项设置xyz');
  assert.equal(await groups.count(), 0);
  await page.getByRole('status').filter({ hasText: '没有找到匹配的设置' }).waitFor();
  await capture('settings-search-empty');
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal(await rows.count(), initialRows);
  assert.equal(await search.evaluate(node => node === document.activeElement), true);
  assert.equal(await filteredDelay.inputValue(), '800', 'filtering preserves pending slider saves and values');
  // Exclude the explicit loadPopupTiming poll above from the mount-read check.
  const readsBeforeFilter = await app.evaluate(() => globalThis.settingsQA.reads);
  await search.fill('缓存');
  await button('清空设置搜索').click();
  assert.equal(await search.evaluate(node => node === document.activeElement), true);
  assert.equal(await rows.count(), initialRows);
  assert.equal(await app.evaluate(() => globalThis.settingsQA.reads), readsBeforeFilter,
    'search does not remount settings or reload storage');
  assert.ok(settingsReads >= 3);
  const sourceSwitch = page.getByRole('switch', { name: '显示歌曲来源标志', exact: true });
  const motionSwitch = page.getByRole('switch', { name: '拖动排序动效', exact: true });
  assert.equal(await motionSwitch.getAttribute('aria-checked'), 'true');
  await search.fill('避让');
  await motionSwitch.waitFor();
  assert.equal(await rows.count(), 1);
  await motionSwitch.click();
  await page.waitForFunction(async () => !(await window.shengban.loadReorderAnimation()));
  await button('清空设置搜索').click();
  const downloadSwitch = page.getByRole('switch', { name: '显示已下载标志', exact: true });
  assert.equal(await sourceSwitch.getAttribute('aria-checked'), 'true');
  assert.equal(await downloadSwitch.getAttribute('aria-checked'), 'true');
  await sourceSwitch.click();
  await downloadSwitch.click();
  await page.waitForFunction(async () => {
    const settings = await window.shengban.loadTrackIndicators();
    return !settings.source && !settings.download;
  });
  const playlistButton = (source, mode) => page.getByRole('group', { name: `${source}展示方式`, exact: true })
    .getByRole('button', { name: mode, exact: true });
  assert.equal(await playlistButton('本地歌单', '封面列表').getAttribute('aria-pressed'), 'true');
  assert.equal(await playlistButton('网易云歌单', '封面平铺').getAttribute('aria-pressed'), 'true');
  await playlistButton('本地歌单', '封面平铺').click();
  await playlistButton('网易云歌单', '极简列表').click();
  await page.waitForFunction(async () => {
    const display = await window.shengban.loadPlaylistDisplay();
    return display.local === 'tile' && display.netease === 'minimal';
  });
  const showDelay = page.getByRole('slider', { name: '悬浮窗出现延时', exact: true });
  const hideDelay = page.getByRole('slider', { name: '悬浮窗移开后消失延时', exact: true });
  assert.equal(await showDelay.count(), 0);
  await followWindows.click();
  await showDelay.fill('400');
  await hideDelay.fill('1200');
  await page.evaluate(async () => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const timing = await window.shengban.loadPopupTiming();
      if (timing.followWindows === false && timing.showDelay === 400 && timing.hideDelay === 1200) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Custom taskbar popup delays were not saved');
  });
  const popupSwitch = page.getByRole('switch', { name: '启用任务栏悬浮窗', exact: true });
  assert.equal(await popupSwitch.getAttribute('aria-checked'), 'true');
  await popupSwitch.click();
  await page.waitForFunction(async () => !(await window.shengban.loadPopupTiming()).enabled);
  assert.equal(await showDelay.isDisabled(), true);
  assert.equal(await hideDelay.isDisabled(), true);
  await search.fill('Windows 关闭');
  assert.equal(await rows.count(), 1, 'popup switch is searchable by platform and disabling');
  await page.waitForTimeout(250);
  await capture('settings-popup-disabled');
  await search.fill('');
  const chosenDirectory = path.join(profile, '下载目录-测试较长路径', 'my-downloaded-songs');
  await app.evaluate((_, folder) => { globalThis.settingsQA.choice = folder; }, chosenDirectory);
  await button('更改下载位置').click();
  await page.getByText(chosenDirectory, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.shengban.downloadsDirectory()), chosenDirectory);
  await app.evaluate(() => { globalThis.settingsQA.choice = null; });
  await button('更改下载位置').click();
  assert.equal(await page.evaluate(() => window.shengban.downloadsDirectory()), chosenDirectory, 'picker cancel is a no-op');
  const neteaseDirectory = path.join(profile, '网易云下载音乐');
  await mkdir(neteaseDirectory, { recursive: true });
  await app.evaluate((_, folder) => { globalThis.settingsQA.choice = folder; }, neteaseDirectory);
  await button('添加文件夹').click();
  const indexedNeteaseDirectory = await page.evaluate(async folder =>
    (await window.shengban.neteaseLocalStatus()).directories.find(value => value.toLowerCase() === folder.toLowerCase()), neteaseDirectory);
  assert.ok(indexedNeteaseDirectory);
  await page.getByText(indexedNeteaseDirectory, { exact: true }).waitFor();
  await page.getByRole('button', { name: `打开音乐文件夹：${indexedNeteaseDirectory}`, exact: true }).click();
  assert.equal(await app.evaluate(() => globalThis.settingsQA.opened), indexedNeteaseDirectory);
  await page.waitForFunction(async () => !(await window.shengban.neteaseLocalStatus()).scanning);
  await app.evaluate(() => { globalThis.settingsQA.choice = null; });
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
  await page.waitForFunction(() => document.querySelector('[aria-label="网易云歌单自动刷新间隔"]').value === '45');
  assert.equal(await refreshSwitch.getAttribute('aria-checked'), 'true', 'auto refresh preference survives reload');
  assert.equal(await motionSwitch.getAttribute('aria-checked'), 'false', 'reorder preference survives unrelated saves and reload');
  await motionSwitch.click();
  await page.waitForFunction(async () => await window.shengban.loadReorderAnimation());
  assert.equal(await sourceSwitch.getAttribute('aria-checked'), 'false');
  assert.equal(await downloadSwitch.getAttribute('aria-checked'), 'false');
  await sourceSwitch.click();
  assert.equal(await downloadSwitch.getAttribute('aria-checked'), 'false', 'source flag independent from downloads');
  await downloadSwitch.click();
  assert.equal(await playlistButton('本地歌单', '封面平铺').getAttribute('aria-pressed'), 'true');
  assert.equal(await playlistButton('网易云歌单', '极简列表').getAttribute('aria-pressed'), 'true');
  assert.equal(await showDelay.inputValue(), '400');
  assert.equal(await hideDelay.inputValue(), '1200');
  assert.equal(await popupSwitch.getAttribute('aria-checked'), 'false', 'popup disabled state survives reload');
  assert.equal(await showDelay.isDisabled(), true);
  await popupSwitch.click();
  await page.waitForFunction(async () => (await window.shengban.loadPopupTiming()).enabled);
  assert.equal(await showDelay.isEnabled(), true);
  assert.equal(await hideDelay.inputValue(), '1200', 'enabling preserves disappearance delay');
  await page.getByText(chosenDirectory, { exact: true }).waitFor();
  await page.getByText(indexedNeteaseDirectory, { exact: true }).waitFor();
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
  assert.equal(await app.evaluate(() => globalThis.settingsQA.opened), chosenDirectory);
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
    await search.fill('悬浮窗');
    assert.equal(await groups.count(), 1);
    const searchFits = await page.locator('.settings-search').evaluate(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1;
    });
    assert.equal(searchFits, true, 'settings search fits minimum window at every zoom');
    await capture(`settings-search-minimum-zoom-${scale}`);
    await search.fill('封面');
    assert.equal(await rows.count(), 2);
    assert.equal((await checkFits()).overflow, false, 'playlist display choices fit minimum window');
    await page.getByRole('group', { name: '本地歌单展示方式', exact: true }).scrollIntoViewIfNeeded();
    await capture(`settings-playlist-display-minimum-zoom-${scale}`);
    await button('清空设置搜索').click();
    await button('更改字体').click();
    const fontBounds = await fontDialog.evaluate(node => {
      const rect = node.getBoundingClientRect();
      const actions = node.querySelector('.font-actions').getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1 &&
        actions.bottom <= rect.bottom && node.scrollWidth <= node.clientWidth + 1 && style.opacity === '1';
    });
    assert.equal(fontBounds, true, 'font picker fits minimum window and enlarged page/font');
    await capture(`settings-font-minimum-zoom-${scale}`);
    await page.keyboard.press('Escape');
  }
  await changeFont(0.8);
  assert.equal((await checkFits()).overflow, false);
  await themeButton('浅色').waitFor();
  await changeFont(1.3);
  await changePage(1.5);
  await leave();
  const provider = page.getByRole('combobox', { name: '搜索来源', exact: true });
  assert.equal(await page.locator('select[aria-label="搜索来源"]').count(), 0);
  await provider.click();
  const menu = page.getByRole('listbox', { name: '搜索来源', exact: true });
  await menu.getByRole('option', { name: '网易云', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索网易云音乐', exact: true }).waitFor();
  await provider.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: '搜索B站视频', exact: true }).waitFor();
  await provider.click();
  await page.keyboard.press('Escape');
  assert.equal(await provider.getAttribute('aria-expanded'), 'false');
  await provider.click();
  await page.getByRole('textbox', { name: '搜索B站视频', exact: true }).click();
  assert.equal(await provider.getAttribute('aria-expanded'), 'false', 'outside click closes custom menu');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => window.shengban.saveTheme(theme), theme);
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await provider.click();
    await page.waitForTimeout(180);
    const fits = await menu.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
    });
    assert.equal(fits, true, 'custom provider menu fits smallest window');
    await capture(`search-provider-${theme}`);
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => window.shengban.savePageScale(1));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(window => window.isVisible());
    window.setContentSize(1280, 800); window.center();
  });
  await provider.click();
  await page.waitForTimeout(200);
  await capture('search-provider-desktop');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'settings search names/descriptions/group headings/aliases, multiple terms and full-width case normalization',
    'empty state, Escape/clear focus, filtering preserves pending saves without remounting or extra reads',
    'settings search fits 600x480 at 75%-150% page zoom and 130% font',
    'dedicated secondary page', 'workspace chrome hidden', 'transport retained', 'theme switching',
    'choose/cancel/persist real download path', 'NetEase download folder add/open/persist',
    'popup show/hide timing persists and preserves existing settings',
    'popup enabled switch searchable, default-on, persists off, disables sliders and preserves delays on re-enable',
    'custom provider menu pointer/keyboard/Escape/outside-click/light-dark fit',
    'download folder action', 'cache refresh and clear', 'escape/back preserves mode', 'minimum window fit',
    'live font size', 'font size persists across reload', '80% and 130% fit',
    'installed font enumeration, search, preview, apply, reload, default reset, cancel and taskbar synchronization',
    'independent web theme', 'web theme persists and preserves font size',
    'independent native page zoom', 'page zoom persists across reload', '75%-150% page zoom minimum window fit',
    'volume leveling switch defaults off and persists',
    'pause on leaving video switch defaults off and persists',
    'independent cover-list/cover-tile/minimal preferences, search aliases and reload persistence',
    'independent source/download badge switches, default-on migration and reload persistence',
    'default-on reorder animation search, off/on and independent reload persistence',
  ], output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
