import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage, installSourceFixture, selectTestTheme } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-drag-qa-'));
const output = path.join(root, 'output/playwright/playlist-drag');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5194 } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0], SHENGBAN_TEST_DATA_DIR: profile };
  if (process.env.KILIKILI_ELECTRON_PATH) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: process.env.KILIKILI_ELECTRON_PATH ? ['--smoke-test'] : ['.', '--smoke-test'], cwd: root, env,
  });
  const page = await mainPage(app);
  if (process.env.KILIKILI_ELECTRON_PATH) await installSourceFixture(app);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await page.getByRole('button', { name: '听歌', exact: true }).click();
  await page.evaluate(async () => {
    const tracks = [1, 2, 3].map(i => ({ url: `https://www.bilibili.com/video/av${i}/`, title: `Song ${i}`,
      customTitle: true, artist: 'QA artist', duration: 20, cover: '' }));
    tracks.push({ url: 'kilikili-local:drag-qa', kind: 'local', localPath: 'C:\\QA\\song.wav',
      title: 'Local song', artist: 'Local artist', duration: 30, cover: '' });
    await window.shengban.saveLibrary({ version: 1, playlists: [
      { id: 'favorites', name: '我喜欢的', tracks },
      { id: 'destination', name: '拖入歌单', tracks: [] },
      { id: 'third', name: '第三歌单', tracks: [] },
      { id: 'fourth', name: '第四歌单', tracks: [] },
    ] });
  });
  await page.reload();
  await page.getByRole('row', { name: 'Song 1', exact: true }).waitFor();
  await selectTestTheme(page, '浅色');
  const row = title => page.getByRole('row', { name: title, exact: true });
  const target = page.locator('.playlist-links > button', { hasText: '拖入歌单' });
  const saved = () => page.evaluate(() => window.shengban.loadLibrary());
  const destination = async () => (await saved()).playlists.find(item => item.id === 'destination').tracks;
  const snapshot = name => page.screenshot({ path: path.join(output, `${name}.png`), scale: 'css' });
  const dragToPlaylist = async (title, screenshot) => {
    const sourceBox = await row(title).locator('.track-title-name > span').boundingBox();
    const targetBox = await target.boundingBox();
    await page.mouse.move(sourceBox.x + 4, sourceBox.y + sourceBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sourceBox.x + 20, sourceBox.y + sourceBox.height / 2, { steps: 5 });
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 });
    await page.mouse.move(targetBox.x + targetBox.width / 2 + 2, targetBox.y + targetBox.height / 2);
    await page.waitForFunction(() => Boolean(document.querySelector('.playlist-drop-target')), undefined, { timeout: 5000 }).catch(async error => {
      await snapshot('failed-drop');
      console.error('Drag diagnostics:', await page.evaluate(() => ({ dragging: document.querySelector('.dragging-track')?.getAttribute('aria-label'),
        selected: [...document.querySelectorAll('tr[aria-selected="true"]')].map(row => row.getAttribute('aria-label')),
        buttons: [...document.querySelectorAll('.playlist-links button')].map(button => ({ text: button.textContent, disabled: button.disabled })) })), errors);
      throw error;
    });
    if (screenshot) await snapshot(screenshot);
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('.playlist-links button:disabled'));
    assert.equal(await page.locator('.playlist-drop-target').count(), 0);
  };
  await page.getByRole('button', { name: '播放第 1 首歌曲', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
  const playback = () => app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /\/(?:test-source\.html|video\/)/.test(wc.getURL()));
    return source.executeJavaScript(`({ id: performance.timeOrigin, time: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused })`);
  });
  const before = await playback();
  await dragToPlaylist('Song 1', 'drop-light');
  assert.deepEqual((await destination()).map(track => track.title), ['Song 1']);
  assert.equal(await row('Song 1').count(), 1, 'Adding must preserve the source row and selected playlist');
  await dragToPlaylist('Song 1');
  assert.equal((await destination()).length, 1, 'Repeated drops must not duplicate a song');
  await row('Song 2').locator('.track-title-name > span').click();
  await row('Song 3').locator('.track-title-name > span').click({ modifiers: ['Control'] });
  assert.equal(await page.locator('tr[aria-selected="true"]').count(), 2);
  await selectTestTheme(page, '深色');
  await dragToPlaylist('Song 2', 'drop-dark');
  assert.deepEqual((await destination()).map(track => track.title), ['Song 1', 'Song 2', 'Song 3']);
  await dragToPlaylist('Local song');
  assert.equal((await destination()).at(-1).localPath, 'C:\\QA\\song.wav');
  const after = await playback();
  assert.equal(after.id, before.id);
  assert.equal(after.paused, false);
  assert.ok(after.time >= before.time, 'Adding songs must not restart the playing song');
  // Reordering within the right-hand list must continue to move, rather than copy.
  await page.evaluate(() => {
    window.reorderEvents = [];
    for (const type of ['dragstart', 'drop', 'dragend']) document.addEventListener(type, event => window.reorderEvents.push({
      type, target: event.target.nodeName, url: event.dataTransfer?.getData('application/x-kilikili-track'), y: event.clientY,
    }), true);
  });
  const from = await row('Song 3').locator('.track-title-name > span').boundingBox();
  const to = await row('Song 1').boundingBox();
  await page.mouse.move(from.x + 4, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width / 3, to.y + 2, { steps: 10 });
  await page.mouse.move(to.x + to.width / 3 + 1, to.y + 2);
  await page.locator('.track-table tbody[data-reorder-preview]').waitFor({ timeout: 5000 }).catch(async error => {
    await snapshot('preview-failure');
    console.error(await page.evaluate(() => ({ reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      rows: [...document.querySelectorAll('.track-table tbody tr')].map(node => ({ label: node.getAttribute('aria-label'),
        class: node.className, transform: node.style.transform, box: node.getBoundingClientRect().toJSON() })) })));
    throw error;
  });
  await page.waitForTimeout(220);
  const shifted = await row('Song 1').evaluate(node => getComputedStyle(node).transform);
  assert.notEqual(shifted, 'none', 'neighbouring song moves aside before drop');
  assert.deepEqual((await saved()).playlists[0].tracks.map(track => track.title), ['Song 1', 'Song 2', 'Song 3', 'Local song'],
    'hover previews do not save the order');
  await snapshot('reorder-song-preview');
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.track-table tbody tr')?.getAttribute('aria-label') === 'Song 3',
    undefined, { timeout: 5000 }).catch(async error => {
      console.error(await page.evaluate(() => ({ events: window.reorderEvents,
        rows: [...document.querySelectorAll('.track-table tbody tr')].map(node => node.getAttribute('aria-label')) })));
      await snapshot('commit-failure'); throw error;
    });
  assert.equal(await page.locator('.track-table tbody tr').count(), 4);
  // Cancelled drags must clear their highlight without adding anything.
  const cancelFrom = await row('Song 1').locator('.track-title-name > span').boundingBox();
  const cancelTo = await target.boundingBox();
  await page.mouse.move(cancelFrom.x + 4, cancelFrom.y + cancelFrom.height / 2);
  await page.mouse.down();
  await page.mouse.move(cancelTo.x + 30, cancelTo.y + 15, { steps: 12 });
  await page.mouse.move(cancelTo.x + 31, cancelTo.y + 15);
  await page.waitForFunction(() => Boolean(document.querySelector('.playlist-drop-target')));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector('.playlist-drop-target'));
  await page.reload();
  await target.click();
  await page.getByRole('row', { name: 'Local song', exact: true }).waitFor();
  assert.equal(await page.locator('.track-table tbody tr').count(), 4);
  assert.deepEqual((await destination()).map(track => track.title), ['Song 1', 'Song 2', 'Song 3', 'Local song']);
  assert.deepEqual(errors, []);
  await snapshot('saved-destination');
  const startDrag = async (source, target, { x = .25, y = .2 } = {}) => {
    const a = await source.boundingBox(), b = await target.boundingBox();
    await page.mouse.move(a.x + 8, a.y + a.height / 2); await page.mouse.down();
    await page.mouse.move(a.x + 22, a.y + a.height / 2, { steps: 5 });
    await page.mouse.move(b.x + b.width * x, b.y + b.height * y, { steps: 15 });
    await page.mouse.move(b.x + b.width * x + 1, b.y + b.height * y);
  };
  const sidebar = id => page.locator(`.playlist-links > button[data-reorder-key="${id}"]`);
  await page.getByRole('button', { name: '播放队列', exact: true }).click();
  const queueTrack = title => page.locator('.queue-track').filter({ has: page.getByRole('button', { name: `队列播放：${title}`, exact: true }) });
  const queueBefore = (await page.evaluate(() => window.shengban.loadWorkspace())).queue;
  await startDrag(queueTrack('Song 3').locator('.queue-track-text'), queueTrack('Song 1'));
  await page.locator('.queue-list[data-reorder-preview]').waitFor(); await page.waitForTimeout(220); await snapshot('queue-preview');
  assert.deepEqual((await page.evaluate(() => window.shengban.loadWorkspace())).queue, queueBefore, 'queue hover does not persist');
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.queue-track strong')?.textContent === 'Song 3');
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  assert.equal(await queueTrack('Song 1').evaluate(node => node.classList.contains('current')), true);
  await page.getByRole('button', { name: '关闭播放队列', exact: true }).click();
  const playlistOrder = async () => (await saved()).playlists.map(item => item.id);
  const originalOrder = await playlistOrder();
  await startDrag(sidebar('fourth'), sidebar('destination'));
  await page.locator('.playlist-links[data-reorder-preview]').waitFor();
  await snapshot('playlist-list-in-motion');
  await page.waitForTimeout(220);
  assert.equal(await sidebar('destination').getAttribute('data-reorder-shift'), 'true');
  assert.deepEqual(await playlistOrder(), originalOrder, 'playlist hover does not persist');
  await snapshot('playlist-list-preview');
  await page.keyboard.press('Escape'); await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  assert.deepEqual(await playlistOrder(), originalOrder, 'Escape restores the original order');
  const setDisplay = async mode => {
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('group', { name: '本地歌单展示方式', exact: true }).getByRole('button', { name: mode, exact: true }).click();
    await page.getByRole('button', { name: '返回主页面', exact: true }).click();
  };
  await setDisplay('封面平铺');
  await startDrag(sidebar('fourth'), sidebar('favorites'));
  await page.locator('.playlist-links[data-reorder-preview]').waitFor();
  await page.waitForTimeout(220); await snapshot('playlist-tile-preview');
  const transform = await sidebar('destination').evaluate(node => getComputedStyle(node).transform);
  assert.notEqual(transform, 'none', 'tiles move across rows in two dimensions');
  await page.mouse.up();
  await page.waitForFunction(async () => (await window.shengban.loadLibrary()).playlists[0].id === 'fourth');
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  await setDisplay('极简列表');
  await startDrag(sidebar('fourth'), sidebar('third'), { y: .85 });
  await page.locator('.playlist-links[data-reorder-preview]').waitFor(); await page.mouse.up();
  await page.waitForFunction(async () => (await window.shengban.loadLibrary()).playlists.at(-1).id === 'fourth');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const motion = page.getByRole('switch', { name: '拖动排序动效', exact: true });
  assert.equal(await motion.getAttribute('aria-checked'), 'true'); await motion.click();
  await page.waitForFunction(async () => !(await window.shengban.loadReorderAnimation()));
  await page.getByRole('button', { name: '返回主页面', exact: true }).click();
  await startDrag(sidebar('fourth'), sidebar('third'));
  await page.locator('.playlist-drop-before').waitFor();
  assert.equal(await page.locator('[data-reorder-preview], .reorder-motion-item').count(), 0, 'off keeps insertion feedback without animation');
  await page.mouse.up();
  await page.waitForFunction(async () => (await window.shengban.loadLibrary()).playlists.at(-2).id === 'fourth');
  await page.reload();
  assert.equal(await page.evaluate(() => window.shengban.loadReorderAnimation()), false);
  await page.getByRole('button', { name: '设置', exact: true }).click(); await motion.click();
  await page.waitForFunction(async () => await window.shengban.loadReorderAnimation());
  await page.getByRole('button', { name: '返回主页面', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startDrag(sidebar('fourth'), sidebar('third'), { y: .85 });
  await page.locator('.playlist-drop-after').waitFor();
  assert.equal(await page.locator('[data-reorder-preview]').count(), 0);
  await page.mouse.up();
  assert.equal(await page.evaluate(() => window.shengban.loadReorderAnimation()), true, 'system preference does not overwrite the saved setting');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // A long virtual list must expand before slot measurement, without moving the dragged song.
  await page.evaluate(async () => {
    const library = await window.shengban.loadLibrary();
    library.playlists.find(item => item.id === 'favorites').tracks = Array.from({ length: 160 }, (_, i) => ({
      kind: 'local', url: `kilikili-local:long${i}`, localPath: `C:\\QA\\long${i}.wav`,
      title: `Long ${i}`, artist: 'QA', duration: 30, cover: '',
    }));
    await window.shengban.saveLibrary(library);
  });
  await page.reload(); await sidebar('favorites').click();
  await page.getByRole('row', { name: 'Long 0', exact: true }).waitFor();
  await page.locator('.playlist-page').evaluate(node => { node.scrollTop = 4700; });
  await page.getByRole('row', { name: 'Long 100', exact: true }).waitFor();
  assert.ok(await page.locator('.track-table tbody tr[data-track-url]').count() < 80);
  const longSource = page.getByRole('row', { name: 'Long 100', exact: true });
  const longTarget = page.getByRole('row', { name: 'Long 102', exact: true });
  await startDrag(longSource.locator('.track-title-name'), longTarget, { y: .85 });
  await page.locator('.track-table tbody[data-reorder-preview]').waitFor();
  assert.equal(await page.locator('.track-table tbody tr[data-track-url]').count(), 160);
  await page.waitForTimeout(220); await snapshot('long-list-preview');
  const previewRows = await page.locator('.track-table tbody tr[data-track-url]').evaluateAll(nodes =>
    nodes.map(node => ({ title: node.getAttribute('aria-label'), y: node.getBoundingClientRect().top,
      height: node.getBoundingClientRect().height })).sort((a, b) => a.y - b.y));
  assert.ok(previewRows.every((node, index) => !index || node.y >= previewRows[index - 1].y + previewRows[index - 1].height - 1),
    'settled long-list preview must not overlap neighbouring rows');
  await page.mouse.up();
  await page.waitForFunction(async () => (await window.shengban.loadLibrary()).playlists.find(item => item.id === 'favorites').tracks[102].title === 'Long 100');
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  assert.ok(await page.locator('.track-table tbody tr[data-track-url]').count() < 80);
  await page.getByRole('textbox', { name: '搜索歌单', exact: true }).fill('Long 10');
  await page.getByRole('row', { name: 'Long 100', exact: true }).waitFor();
  await startDrag(page.getByRole('row', { name: 'Long 100', exact: true }).locator('.track-title-name'),
    page.getByRole('row', { name: 'Long 10', exact: true }));
  await page.locator('.track-table tbody[data-reorder-preview]').waitFor(); await page.mouse.up();
  await page.waitForFunction(async () => (await window.shengban.loadLibrary()).playlists.find(item => item.id === 'favorites').tracks[10].title === 'Long 100');
  const finalTracks = (await saved()).playlists.find(item => item.id === 'favorites').tracks;
  assert.equal(finalTracks.length, 160);
  assert.ok(finalTracks.some(item => item.title === 'Long 99'), 'filtered sorting preserves hidden songs');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setSize(960, 650));
  await page.waitForTimeout(200); await snapshot('compact-reordered');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', checks: ['single', 'duplicates', 'multiple', 'local', 'song/playlist preview',
    'list/tile/minimal', 'playback queue preview', 'cancel without save', 'off/on persisted', 'reduced motion', 'virtual list', 'filtered list', 'compact layout',
    'playback', 'persistence'], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
