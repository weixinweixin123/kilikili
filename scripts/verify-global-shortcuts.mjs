import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const definitions = require('../shared/shortcuts.json');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const native = process.env.KILIKILI_NATIVE_SHORTCUTS === '1';
const output = path.join(root, `output/playwright/global-shortcuts${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-global-shortcuts-'));
const bindings = Object.fromEntries(definitions.map((item, index) => [item.action, `Ctrl+Alt+Shift+F${index + 7}`]));
const preferences = { enabled: true, bindings };
await writeFile(path.join(profile, 'ui-settings.json'), JSON.stringify({ globalShortcuts: preferences, popupTiming: { enabled: false } }));
const wav = Buffer.alloc(44 + 16000 * 120 * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
const tracks = [];
for (let index = 0; index < 2; index++) {
  const localPath = path.join(profile, `silent-${index}.wav`);
  await writeFile(localPath, wav);
  tracks.push({ url: `kilikili-local:${createHash('sha256').update(path.resolve(localPath).toLowerCase()).digest('hex').slice(0, 32)}`,
    kind: 'local', localPath, title: `快捷键测试 ${index + 1}`, duration: 120, artist: 'QA', cover: '' });
}
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1,
  playlists: [{ id: 'favorites', name: '我喜欢的', tracks }], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ version: 1, mode: 'listen', listenPage: 'playlist',
  selectedPlaylistId: 'favorites', playMode: 'sequence' }));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5224,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, page;
const errors = [];
const waitUntil = async (predicate, label, timeout = 10000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(label);
};
try {
  await mkdir(output, { recursive: true }); await server.listen();
  const launch = async () => {
    const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
    if (packaged) delete env.VITE_DEV_SERVER_URL;
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
      args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
    page = await mainPage(app);
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('.mode-switch button:enabled');
  };
  const registered = binding => app.evaluate(({ globalShortcut }, key) => globalShortcut.isRegistered(key), binding);
  const load = () => page.evaluate(() => window.shengban.loadGlobalShortcuts());
  const button = name => page.getByRole('button', { name, exact: true });
  const capture = async name => {
    const bytes = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, name), Buffer.from(bytes, 'base64'));
  };
  const enter = async () => {
    await button('设置').click();
    await page.getByRole('searchbox', { name: '搜索设置', exact: true }).fill('全局快捷键');
    await page.waitForFunction(() => !document.querySelector('[aria-label="启用全局快捷键"]').disabled);
  };
  await launch(); await enter();
  assert.deepEqual((await load()).settings, preferences);
  assert.deepEqual((await load()).errors, {});
  await app.evaluate(({ globalShortcut }) => {
    const register = globalShortcut.register.bind(globalShortcut);
    globalThis.shortcutQA = { callbacks: new Map() };
    globalShortcut.register = (key, callback) => {
      globalThis.shortcutQA.callbacks.set(key, callback);
      return register(key, callback);
    };
  });
  const recorder = button('播放 / 暂停快捷键');
  await recorder.click();
  await page.waitForFunction(async () => (await window.shengban.loadGlobalShortcuts()).recording);
  assert.equal(await registered(bindings.toggle), false, 'recording releases native hotkeys');
  await page.keyboard.press('Control+Alt+Shift+F8');
  await page.getByRole('alert').filter({ hasText: '此组合键已用于其他操作' }).waitFor();
  assert.equal((await load()).settings.bindings.toggle, bindings.toggle);
  await page.keyboard.press('Escape');
  await waitUntil(() => registered(bindings.toggle), 'Escape resumes native hotkeys');
  assert.equal(await recorder.getAttribute('aria-pressed'), 'false');
  await recorder.click();
  await page.waitForFunction(async () => (await window.shengban.loadGlobalShortcuts()).recording);
  await page.keyboard.press('Control+Alt+Shift+F6');
  await waitUntil(async () => (await load()).settings.bindings.toggle === 'Ctrl+Alt+Shift+F6', 'recording saves new key');
  assert.equal(await registered(bindings.toggle), false);
  assert.equal(await registered('Ctrl+Alt+Shift+F6'), true);
  bindings.toggle = 'Ctrl+Alt+Shift+F6';
  await app.evaluate(({ globalShortcut }) => globalShortcut.register('Ctrl+Alt+Shift+F5', () => {}));
  await recorder.click();
  await page.waitForFunction(async () => (await window.shengban.loadGlobalShortcuts()).recording);
  await page.keyboard.press('Control+Alt+Shift+F5');
  await page.getByRole('alert').filter({ hasText: '已被占用' }).waitFor();
  assert.equal((await load()).settings.bindings.toggle, bindings.toggle);
  assert.equal(await registered(bindings.toggle), true, 'failed edit leaves old key active');
  await app.evaluate(({ globalShortcut }) => globalShortcut.unregister('Ctrl+Alt+Shift+F5'));
  await recorder.click();
  await page.waitForFunction(async () => (await window.shengban.loadGlobalShortcuts()).recording);
  await page.getByRole('searchbox', { name: '搜索设置', exact: true }).click();
  await waitUntil(async () => !(await load()).recording, 'focus leave ends recording');
  const toggle = page.getByRole('switch', { name: '启用全局快捷键', exact: true });
  await toggle.click();
  await waitUntil(async () => !(await load()).settings.enabled, 'disable persisted');
  for (const binding of Object.values(bindings)) assert.equal(await registered(binding), false);
  await button('恢复默认快捷键').click();
  await waitUntil(async () => (await load()).settings.bindings.toggle === 'Ctrl+Alt+Space', 'restore defaults');
  assert.equal((await load()).settings.enabled, false);
  await button('清除静音 / 取消静音快捷键').click();
  await waitUntil(async () => (await load()).settings.bindings.mute === '', 'unassign key');
  await page.evaluate(value => window.shengban.saveGlobalShortcuts(value), { enabled: true, bindings });
  await app.close(); app = undefined;
  await launch(); await enter();
  assert.deepEqual((await load()).settings, { enabled: true, bindings }, 'settings survive process restart');
  assert.deepEqual((await load()).errors, {});
  await capture('shortcuts-desktop.png');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).setSize(600, 480));
  for (const scale of [.75, 1.5]) {
    await page.evaluate(value => window.shengban.savePageScale(value), scale);
    await page.evaluate(() => document.documentElement.style.setProperty('--font-scale', '1.3'));
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.settings-shortcut-controls')].some(node => {
      const rect = node.getBoundingClientRect();
      const row = node.closest('.settings-row').getBoundingClientRect();
      const label = node.closest('.settings-row').querySelector('.settings-label').getBoundingClientRect();
      return rect.right > innerWidth + 1 || rect.left < 0 || rect.right > row.right + 1 ||
        (rect.top < label.bottom && rect.bottom > label.top && rect.left < label.right);
    })), false, 'shortcut fields fit smallest window at extreme page/font scales');
  }
  await button('播放 / 暂停快捷键').scrollIntoViewIfNeeded();
  await capture('shortcuts-small.png');
  await page.evaluate(() => window.shengban.savePageScale(1));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).setSize(1100, 760));
  await button('返回主页面').click();
  await page.locator('tr[data-track-url]').first().dblclick();
  await waitUntil(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().some(wc => /local-audio.html/.test(wc.getURL()))),
    'silent local track opens');
  const media = () => app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /local-audio.html/.test(wc.getURL()));
    return source.executeJavaScript('({paused:document.querySelector("audio").paused, url:location.href})');
  });
  await waitUntil(async () => !(await media()).paused, 'local track plays');
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.4');
  await page.evaluate(() => { window.hotkeyEvents = []; window.shengban.onGlobalShortcutAction(action => window.hotkeyEvents.push(action)); });
  await app.evaluate(({ globalShortcut }) => {
    const register = globalShortcut.register.bind(globalShortcut);
    globalThis.shortcutQA = { callbacks: new Map() };
    globalShortcut.register = (key, callback) => {
      globalThis.shortcutQA.callbacks.set(key, callback);
      return register(key, callback);
    };
  });
  await page.evaluate(async () => {
    await window.shengban.setGlobalShortcutRecording(true);
    await window.shengban.setGlobalShortcutRecording(false);
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).minimize());
  const fire = async action => {
    await app.evaluate(({ globalShortcut }, key) => {
      if (!globalShortcut.isRegistered(key)) throw new Error(`Not registered: ${key}`);
      globalThis.shortcutQA.callbacks.get(key)();
    }, bindings[action]);
  };
  const firstUrl = (await media()).url;
  const checkAction = async action => {
    if (action === 'toggle') await waitUntil(async () => (await media()).paused, 'pause changes real media');
    if (action === 'next') await waitUntil(async () => (await media()).url !== firstUrl && !(await media()).paused, 'next starts second track');
    if (action === 'previous') await waitUntil(async () => (await media()).url === firstUrl && !(await media()).paused, 'previous restores first track');
    if (action === 'volumeUp' || action === 'volumeDown') {
      const expected = action === 'volumeUp' ? .45 : .4;
      await waitUntil(() => page.evaluate(async expected => Math.abs((await window.shengban.loadAudioSettings()).volume - expected) < .001, expected), 'volume persists');
    }
    if (action === 'mute') await waitUntil(() => page.evaluate(async () => (await window.shengban.loadAudioSettings()).muted), 'mute persists');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win =>
      !win.webContents.getURL().endsWith('#taskbar-popup')).isMinimized()), true, 'background action does not restore window');
  };
  const sequence = ['toggle', 'next', 'previous', 'volumeUp', 'volumeDown', 'mute'];
  if (native) console.log(`NATIVE_SHORTCUT_READY: press ${JSON.stringify(sequence.map(action => ({ action, binding: bindings[action] })))} with another app focused.`);
  for (let index = 0; index < sequence.length; index++) {
    const action = sequence[index];
    if (native) await waitUntil(() => page.evaluate(({ index, action }) => window.hotkeyEvents[index] === action, { index, action }),
      `waiting for physical OS shortcut: ${action}`, 180000);
    else await fire(action);
    await checkAction(action);
    console.log(`SHORTCUT_VERIFIED: ${action}`);
  }
  assert.deepEqual(errors, []);
  const stored = JSON.parse(await readFile(path.join(profile, 'ui-settings.json'), 'utf8'));
  assert.deepEqual(stored.globalShortcuts, { enabled: true, bindings });
  console.log(JSON.stringify({ result: 'passed', packaged, native,
    checks: ['native registrations', 'record/duplicate/Escape/blur', 'OS conflict rollback', 'disable/reset/unassign',
      'restart persistence', 'small-window layout', 'minimized play/pause, previous/next, volume/mute through existing controls'], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
