import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/taskbar-popup${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-taskbar-popup-'));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5210,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  const errors = [];
  app.process().stderr.on('data', bytes => {
    const text = String(bytes);
    if (/popup unavailable|popup will retry|Failed to load taskbar popup|hover detection unavailable|button accessibility (unavailable|will retry)/.test(text) &&
        !text.includes('QA transient native probe')) errors.push(text);
  });
  await app.firstWindow();
  let page;
  const mainDeadline = Date.now() + 15000;
  while (!page && Date.now() < mainDeadline) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page, 'primary window was created');
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  if (packaged) {
    const html = await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8');
    await app.evaluate(({ session }, html) => session.defaultSession.protocol.handle('https',
      () => new Response(html, { headers: { 'content-type': 'text/html' } })), html);
  }
  let popup;
  const until = Date.now() + 10000;
  while (!popup && Date.now() < until) {
    popup = app.windows().find(window => window.url().endsWith('#taskbar-popup'));
    if (!popup) await page.waitForTimeout(100);
  }
  assert.ok(popup, 'dedicated popup window was created');
  popup.on('pageerror', error => errors.push(error.message));
  await popup.getByRole('main', { name: '任务栏播放控制' }).waitFor({ state: 'attached' });
  assert.equal(await popup.getByRole('button', { name: '加入歌单', exact: true }).isDisabled(), true, 'no song cannot be collected');
  assert.equal(await popup.evaluate(() => window.kilikiliTaskbar.request({ action: 'collect', sourceKey: '' })), false);
  assert.equal(await popup.getByRole('button', { name: '打开主窗口', exact: true }).count(), 0);
  assert.equal(await popup.getByRole('button', { name: '关闭悬浮窗', exact: true }).count(), 0);
  assert.equal(await popup.evaluate(() => window.shengban), undefined, 'popup has no unrestricted primary bridge');
  assert.equal(await page.evaluate(() => window.kilikiliTaskbar), undefined, 'primary window has no popup bridge');
  const waitVisible = async visible => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const actual = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
        win.webContents.getURL().endsWith('#taskbar-popup')).isVisible());
      if (actual === visible) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail(`popup visibility did not become ${visible}`);
  };
  await page.evaluate(() => window.shengban.savePopupTiming({ followWindows: false, showDelay: 400, hideDelay: 800 }));
  const nativeHover = await app.evaluate(({ app, BrowserWindow, screen }) => {
    const require = process.mainModule.require('node:module').createRequire(`${app.getAppPath()}/electron/main.cjs`);
    const probe = require(`${app.getAppPath()}/electron/taskbar-hover-native.cjs`).createTaskbarHoverProbe();
    const original = probe.snapshot;
    const detected = original();
    if (!detected.taskbars.length) throw new Error('No native Windows taskbar detected');
    const bar = screen.screenToDipRect(null, detected.taskbars[0]);
    const work = screen.getDisplayMatching(bar).workArea;
    const cursor = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 };
    const thumbnail = { x: cursor.x - 150, y: work.y + work.height - 220, width: 300, height: 220 };
    const sample = { ...detected, cursor: screen.dipToScreenPoint(cursor), pressed: false,
      thumbnails: [{ handle: '0', className: 'TaskListThumbnailWnd', bounds: screen.dipToScreenRect(null, thumbnail) }] };
    const originalCursor = screen.getCursorScreenPoint;
    screen.getCursorScreenPoint = () => screen.screenToDipPoint(sample.cursor);
    globalThis.popupHoverQA = { probe, original, originalCursor, sample, startedAt: Date.now(), shownAt: 0, scans: 0 };
    BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('#taskbar-popup'))
      .once('show', () => { globalThis.popupHoverQA.shownAt = Date.now(); });
    probe.snapshot = () => {
      globalThis.popupHoverQA.scans++;
      if (globalThis.popupHoverQA.failNext) {
        globalThis.popupHoverQA.failNext = false;
        throw new Error('QA transient native probe');
      }
      return sample;
    };
    const host = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    const handle = host.getNativeWindowHandle();
    const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE());
    const post = require('koffi').load('user32.dll').func('int __stdcall PostMessageW(void *window, uint32_t message, uintptr_t wparam, intptr_t lparam)');
    globalThis.popupHoverQA.requestPreview = () => post(hwnd, 0x323, 0, (320 << 16) | 180);
    if (!post(hwnd, 0x323, 0, (320 << 16) | 180)) throw new Error('Cannot deliver native thumbnail test message');
    return { taskbars: detected.taskbars.length };
  });
  try {
    await waitVisible(true);
    const dwell = await app.evaluate(() => globalThis.popupHoverQA.shownAt - globalThis.popupHoverQA.startedAt);
    assert.ok(dwell >= 400 && dwell < 1800, `configured appearance delay reached native popup controller: ${dwell}ms`);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
      win.webContents.getURL().endsWith('#taskbar-popup')).isVisible()), true, 'native DWM hook opens popup with simulated hover sensor data');
    await app.evaluate(({ screen }) => {
      const qa = globalThis.popupHoverQA;
      const bar = screen.screenToDipRect(null, qa.sample.taskbars[0]);
      const cursor = screen.screenToDipPoint(qa.sample.cursor);
      qa.sample.button = screen.dipToScreenRect(null, { x: cursor.x - 22, y: bar.y, width: 44, height: bar.height });
      qa.failNext = true;
    });
    await waitVisible(false);
    await waitVisible(true);
    assert.equal(await popup.evaluate(() => Boolean(window.kilikiliTaskbar)), true,
      'transient native failure recovers same-hover popup without restarting or toggling settings');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: '任务栏悬浮窗' }).click();
    const popupSwitch = page.getByRole('switch', { name: '启用任务栏悬浮窗', exact: true });
    await page.waitForFunction(() => !document.querySelector('[aria-label="启用任务栏悬浮窗"]').disabled);
    await popupSwitch.click();
    await page.waitForFunction(async () => !(await window.shengban.loadPopupTiming()).enabled);
    await waitVisible(false);
    const scans = await app.evaluate(() => globalThis.popupHoverQA.scans);
    await app.evaluate(() => { globalThis.popupHoverQA.requestPreview(); });
    await page.waitForTimeout(650);
    await waitVisible(false);
    assert.equal(await app.evaluate(() => globalThis.popupHoverQA.scans), scans, 'disabled controller stops native hover scans');
    assert.equal(await popup.evaluate(() => window.kilikiliTaskbar.request({ action: 'volume', value: .3 })), false);
    assert.equal(await page.getByRole('slider', { name: '悬浮窗出现延时', exact: true }).isDisabled(), true);
    await popupSwitch.click();
    await page.waitForFunction(async () => (await window.shengban.loadPopupTiming()).enabled);
    assert.equal(await page.getByRole('slider', { name: '悬浮窗出现延时', exact: true }).inputValue(), '400');
    await app.evaluate(() => { globalThis.popupHoverQA.requestPreview(); });
    await waitVisible(true);
    await page.getByRole('button', { name: '返回主页面', exact: true }).click();
    await popup.evaluate(() => window.kilikiliTaskbar.interacting(true));
    await app.evaluate(() => {
      globalThis.popupHoverQA.sample.pressed = true;
      globalThis.popupHoverQA.sample.cursor = { x: -10000, y: -10000 };
      globalThis.popupHoverQA.sample.thumbnails = [];
    });
    await page.waitForTimeout(600);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
      win.webContents.getURL().endsWith('#taskbar-popup')).isVisible()), true, 'drag keeps popup open after native thumbnail disappears');
    await popup.evaluate(() => window.kilikiliTaskbar.interacting(false));
    await app.evaluate(() => { globalThis.popupHoverQA.sample.pressed = false; globalThis.popupHoverQA.leftAt = Date.now(); });
    await waitVisible(false);
    const hideDelay = await app.evaluate(() => Date.now() - globalThis.popupHoverQA.leftAt);
    assert.ok(hideDelay >= 800, 'configured disappearance delay reached native popup controller');
    await page.waitForTimeout(100);
    await app.evaluate(({ screen }) => {
      const sample = globalThis.popupHoverQA.sample;
      const bar = screen.screenToDipRect(null, sample.taskbars[0]);
      const button = { x: bar.x + bar.width / 2 - 22, y: bar.y, width: 44, height: bar.height };
      sample.button = screen.dipToScreenRect(null, button);
      sample.cursor = screen.dipToScreenPoint({ x: button.x + 22, y: button.y + button.height / 2 });
    });
    await waitVisible(true);
    await popup.keyboard.press('Escape');
    await page.waitForTimeout(700);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
      win.webContents.getURL().endsWith('#taskbar-popup')).isVisible()), false, 'dismissed button hover does not reopen');
  } finally {
    await app.evaluate(({ screen }) => {
      const qa = globalThis.popupHoverQA;
      qa.probe.snapshot = qa.original;
      screen.getCursorScreenPoint = qa.originalCursor;
      delete globalThis.popupHoverQA;
    });
    await page.evaluate(() => window.shengban.savePopupTiming({ showDelay: 60, hideDelay: 260 }));
  }
  const show = async () => app.evaluate(({ BrowserWindow }) => {
    const popup = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('#taskbar-popup'));
    popup.setPosition(800, 400); popup.showInactive();
    return { zoom: popup.webContents.getZoomFactor(), bounds: popup.getBounds() };
  });
  await show();
  await popup.getByRole('slider', { name: '音量', exact: true }).fill('0.35');
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('input[aria-label="音量"]').value) - .35) < .001);
  assert.equal(await page.evaluate(async () => (await window.shengban.loadAudioSettings()).volume), .35);
  await popup.getByRole('button', { name: '静音', exact: true }).click();
  await page.getByRole('button', { name: '取消静音', exact: true }).waitFor();
  await popup.getByRole('button', { name: '取消静音', exact: true }).click();
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.65');
  await popup.waitForFunction(() => document.querySelector('output')?.textContent === '65%');
  const volumeRect = await popup.getByRole('slider', { name: '音量', exact: true }).boundingBox();
  await popup.mouse.move(volumeRect.x + volumeRect.width * .65, volumeRect.y + volumeRect.height / 2);
  await popup.mouse.down();
  await popup.mouse.move(volumeRect.x + volumeRect.width + 40, volumeRect.y + 40, { steps: 8 });
  await popup.mouse.up();
  await page.waitForFunction(() => Number(document.querySelector('input[aria-label="音量"]').value) === 1);
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.65');
  await popup.waitForFunction(() => document.querySelector('output')?.textContent === '65%');
  await page.getByRole('textbox', { name: '搜索B站伴奏', exact: true }).fill('https://www.bilibili.com/video/av1/');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const seek = popup.getByRole('slider', { name: '播放进度', exact: true });
  await popup.waitForFunction(async () => (await window.kilikiliTaskbar.snapshot()).available);
  await show();
  await popup.waitForFunction(() => !document.querySelector('input[aria-label="播放进度"]').disabled);
  await app.evaluate(async ({ ipcMain, webContents }) => {
    const handler = ipcMain._invokeHandlers.get('source:control');
    globalThis.popupQA = { seeks: [] };
    ipcMain.removeHandler('source:control');
    ipcMain.handle('source:control', async (event, action, value, id) => {
      if (action === 'seek') {
        globalThis.popupQA.seeks.push(value);
        await new Promise(resolve => setTimeout(resolve, 800));
      }
      return handler(event, action, value, id);
    });
    const source = webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL()));
    await source.executeJavaScript('document.querySelector("audio").pause(); document.querySelector("audio").currentTime = 2');
  });
  await popup.waitForFunction(() => Math.abs(Number(document.querySelector('input[aria-label="播放进度"]').value) - 2) < .15 &&
    Boolean(document.querySelector('button[aria-label="播放"]:enabled')));
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('input[aria-label="播放进度"]').value) - 2) < .15);
  await popup.evaluate(() => {
    window.seekEvents = [];
    for (const type of ['pointerdown', 'input', 'pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
      window.addEventListener(type, event => window.seekEvents.push({ type, target: event.target?.getAttribute?.('aria-label'),
        value: document.querySelector('input[aria-label="播放进度"]').value }), true);
    }
  });
  const rect = await seek.boundingBox();
  await popup.mouse.move(rect.x + rect.width * .2, rect.y + rect.height / 2);
  await popup.mouse.down();
  await popup.mouse.move(rect.x + rect.width * .8, rect.y + rect.height / 2, { steps: 12 });
  await popup.waitForTimeout(450);
  assert.equal(await app.evaluate(() => globalThis.popupQA.seeks.length), 0);
  const target = Number(await seek.inputValue());
  assert.ok(target > Number(await seek.getAttribute('max')) * .7,
    `pointer drag previews the requested later position: ${JSON.stringify(await popup.evaluate(() => window.seekEvents))}`);
  await popup.evaluate(() => {
    window.popupSamples = []; window.sampling = true;
    function sample() {
      if (!window.sampling) return;
      window.popupSamples.push(Number(document.querySelector('input[aria-label="播放进度"]').value));
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await popup.mouse.up();
  await popup.waitForTimeout(1600);
  const samples = await popup.evaluate(() => { window.sampling = false; return window.popupSamples; });
  assert.ok(samples.length > 10 && samples.every(value => Math.abs(value - target) < .15), 'popup release has no snapback frames');
  assert.equal(await app.evaluate(() => globalThis.popupQA.seeks.length), 1);
  await page.waitForFunction(target => Math.abs(Number(document.querySelector('input[aria-label="播放进度"]').value) - target) < .15, target);
  await popup.getByRole('slider', { name: '音量', exact: true }).fill('0.25');
  const media = await app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL()));
    await new Promise(resolve => setTimeout(resolve, 150));
    return source.executeJavaScript('({ volume: document.querySelector("audio").volume, paused: document.querySelector("audio").paused })');
  });
  assert.ok(Math.abs(media.volume - .25) < .001, 'real media output changes');
  await popup.getByRole('button', { name: '播放', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
  await popup.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '播放', exact: true }).waitFor();
  const karaokeSong = await popup.evaluate(() => window.kilikiliTaskbar.snapshot());
  await popup.getByRole('button', { name: '加入歌单', exact: true }).click();
  const collectDialog = page.getByRole('dialog', { name: '加入歌单', exact: true });
  await collectDialog.waitFor();
  assert.equal(await collectDialog.locator('.collect-track-title').textContent(), karaokeSong.title);
  await collectDialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '听歌', exact: true }).click();
  await page.getByRole('button', { name: '播放', exact: true }).click();
  const beforeHome = await app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /\/test-source\.html|\/video\/av1\//.test(wc.getURL()));
    return { id: source.id, url: source.getURL(), media: await source.executeJavaScript(
      '({time:document.querySelector("audio").currentTime, paused:document.querySelector("audio").paused})') };
  });
  assert.equal(beforeHome.media.paused, false);
  await page.getByRole('button', { name: 'B站首页', exact: true }).click();
  let home;
  const homeDeadline = Date.now() + 10000;
  while (!home && Date.now() < homeDeadline) {
    home = await app.evaluate(({ webContents }) => webContents.getAllWebContents().some(wc =>
      wc.getURL() === 'https://www.bilibili.com/' || wc.getURL().includes('test-browse.html?keyword=https%3A%2F%2Fwww.bilibili.com%2F')));
    if (!home) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(home, true, 'home icon opens Bilibili homepage rather than a keyword search');
  const afterHome = await app.evaluate(async ({ webContents }, id) => {
    const source = webContents.fromId(id);
    return { url: source.getURL(), media: await source.executeJavaScript(
      '({time:document.querySelector("audio").currentTime, paused:document.querySelector("audio").paused})') };
  }, beforeHome.id);
  assert.equal(afterHome.url, beforeHome.url);
  assert.equal(afterHome.media.paused, false);
  assert.ok(afterHome.media.time >= beforeHome.media.time);
  await page.screenshot({ path: path.join(output, 'home-toolbar.png'), clip: { x: 0, y: 0, width: 1000, height: 80 } });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).minimize());
  await show();
  await popup.getByRole('slider', { name: '音量', exact: true }).fill('0.45');
  await popup.waitForFunction(() => document.querySelector('output')?.textContent === '45%');
  const minimizedSeek = await seek.boundingBox();
  await popup.mouse.move(minimizedSeek.x + minimizedSeek.width * .3, minimizedSeek.y + minimizedSeek.height / 2);
  await popup.mouse.down();
  await popup.mouse.move(minimizedSeek.x + minimizedSeek.width * .6, minimizedSeek.y + minimizedSeek.height / 2, { steps: 6 });
  await popup.mouse.up();
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
    !win.webContents.getURL().endsWith('#taskbar-popup')).isMinimized()), true, 'popup controls do not restore minimized app');
  await popup.screenshot({ path: path.join(output, 'popup.png'), scale: 'css' });
  const sliderStyle = await seek.evaluate(node => ({
    hitArea: parseFloat(getComputedStyle(node).height),
    track: parseFloat(getComputedStyle(node, '::-webkit-slider-runnable-track').height),
    background: getComputedStyle(node).backgroundColor,
  }));
  assert.equal(sliderStyle.hitArea, 24, 'large invisible hit area');
  assert.equal(sliderStyle.background, 'rgba(0, 0, 0, 0)', 'hit area does not paint a chunky progress rectangle');
  const fit = await popup.evaluate(() => {
    return [...document.querySelectorAll('button,input,output,.taskbar-popup-metadata')].every(node => {
      const r = node.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1;
    });
  });
  assert.equal(fit, true, 'all controls fit the compact popup');
  const currentSong = await popup.evaluate(() => window.kilikiliTaskbar.snapshot());
  assert.equal(await popup.evaluate(() => window.kilikiliTaskbar.request({ action: 'collect', sourceKey: 'obsolete-song' })), false);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
    !win.webContents.getURL().endsWith('#taskbar-popup')).isMinimized()), true, 'rejected collect never restores app');
  await page.evaluate(state => window.shengban.updateTaskbar({ ...state, sourceKey: 'outdated-published-song' }), currentSong);
  await popup.waitForFunction(async () => (await window.kilikiliTaskbar.snapshot()).sourceKey === 'outdated-published-song');
  assert.equal(await popup.evaluate(() => window.kilikiliTaskbar.request({
    action: 'collect', sourceKey: 'outdated-published-song',
  })), false, 'main renderer also rejects a popup whose published state is outdated');
  assert.equal(await collectDialog.count(), 0);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
    !win.webContents.getURL().endsWith('#taskbar-popup')).isMinimized()), true, 'failed renderer acknowledgement never restores app');
  await page.evaluate(state => window.shengban.updateTaskbar(state), currentSong);
  await popup.waitForFunction(async key => (await window.kilikiliTaskbar.snapshot()).sourceKey === key, currentSong.sourceKey);
  await popup.getByRole('button', { name: '加入歌单', exact: true }).click();
  await collectDialog.waitFor();
  assert.equal(await collectDialog.locator('.collect-track-title').textContent(), currentSong.title);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
    !win.webContents.getURL().endsWith('#taskbar-popup')).isMinimized()), false, 'collect restores minimized app');
  await waitVisible(false);
  await collectDialog.getByRole('combobox', { name: '目标歌单', exact: true }).selectOption('favorites');
  await collectDialog.getByRole('button', { name: '确定', exact: true }).click();
  await collectDialog.waitFor({ state: 'detached' });
  await page.waitForFunction(async title => (await window.shengban.loadLibrary()).playlists.find(list =>
    list.id === 'favorites').tracks.some(track => track.url === 'https://www.bilibili.com/video/av1/' && track.title === title), currentSong.title);
  const afterCollect = await app.evaluate(async ({ webContents }, id) => webContents.fromId(id).executeJavaScript(
    '({paused:document.querySelector("audio").paused})'), beforeHome.id);
  assert.equal(afterCollect.paused, false, 'collect never pauses or skips the song');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).minimize());
  await show();
  await popup.locator('.taskbar-popup-brand').click();
  await page.waitForFunction(async () => Boolean(window.shengban));
  await page.waitForTimeout(250);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
    !win.webContents.getURL().endsWith('#taskbar-popup')).isMinimized()), false, 'blank popup area restores app');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  const popupState = await show();
  assert.equal(popupState.zoom, 1, 'main page scale never resizes the taskbar popup');
  await popup.keyboard.press('Escape');
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
    win.webContents.getURL().endsWith('#taskbar-popup')).isVisible()), false);
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: '任务栏悬浮窗' }).click();
  const popupSwitch = page.getByRole('switch', { name: '启用任务栏悬浮窗', exact: true });
  await popupSwitch.click();
  await page.waitForFunction(async () => !(await window.shengban.loadPopupTiming()).enabled);
  await app.close(); app = undefined;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.firstWindow();
  page = app.windows().find(win => /^(https?:|file:)/.test(win.url()) && !win.url().endsWith('#taskbar-popup')) || await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: '任务栏悬浮窗' }).click();
  const restartedSwitch = page.getByRole('switch', { name: '启用任务栏悬浮窗', exact: true });
  await page.waitForFunction(() => !document.querySelector('[aria-label="启用任务栏悬浮窗"]').disabled);
  assert.equal(await restartedSwitch.getAttribute('aria-checked'), 'false', 'popup stays disabled after full process restart');
  assert.equal(app.windows().some(win => win.url().endsWith('#taskbar-popup')), false, 'disabled startup never creates popup');
  await page.getByRole('searchbox', { name: '搜索设置', exact: true }).fill('任务栏悬浮窗');
  await restartedSwitch.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const settingsPng = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    return (await win.webContents.capturePage()).toPNG().toString('base64');
  });
  await writeFile(path.join(output, 'settings-popup-disabled-restarted.png'), Buffer.from(settingsPng, 'base64'));
  await restartedSwitch.click();
  const restartedUntil = Date.now() + 10000;
  while (!app.windows().some(win => win.url().endsWith('#taskbar-popup')) && Date.now() < restartedUntil) {
    await page.waitForTimeout(100);
  }
  assert.ok(app.windows().some(win => win.url().endsWith('#taskbar-popup')), 're-enabling after restart prepares popup');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, nativeHover, checks: ['isolated popup bridge',
    'native DWM hook with simulated hover sensor data', 'button dwell without thumbnail or DWM request',
    'configured delays apply live to real popup controller',
    'injected transient native error hides safely and automatically recovers the same hover',
    'enable switch hides immediately, stops native scans, ignores DWM/actions and re-enables with preserved delays',
    'full process restart keeps disabled popup uncreated; enabling prewarms it again',
    'drag retention and automatic hide', 'live volume/mute sync and persistence',
    'volume drag outside bounds releases cleanly',
    'real media volume', 'release-only seek', 'no snapback frames', 'play/pause', 'controls work while minimized without restoring',
    'automatic hide/Escape/blank-click restore, no window buttons', 'popup independent of page scale', 'compact control layout',
    'thin slider with generous transparent hit area',
    'collect disabled without song, karaoke song identity, stale collect rejection without restoring',
    'minimized collect opens existing dialog, persists exact song and preserves playback',
    'Bilibili home icon preserves listening playback'], output, profile }, null, 2));
  if (process.env.KILIKILI_KEEP_QA_OPEN === '1') {
    await page.getByRole('button', { name: '返回主页面', exact: true }).click();
    console.log('QA_READY_FOR_NATIVE_HOVER');
    await new Promise(resolve => { globalThis.finishPopupQA = resolve; });
  }
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
