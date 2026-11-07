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
  const from = await row('Song 3').locator('.track-title-name > span').boundingBox();
  const to = await row('Song 1').boundingBox();
  await page.mouse.move(from.x + 4, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width / 3, to.y + 2, { steps: 10 });
  await page.mouse.move(to.x + to.width / 3 + 1, to.y + 2);
  await row('Song 1').and(page.locator('.drop-before')).waitFor();
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.track-table tbody tr')?.getAttribute('aria-label') === 'Song 3');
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
  console.log(JSON.stringify({ result: 'passed', checks: ['single', 'duplicates', 'multiple', 'local', 'reorder', 'cancel', 'playback', 'persistence'], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
