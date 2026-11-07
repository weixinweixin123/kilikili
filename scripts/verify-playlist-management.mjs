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
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-library-management-'));
const output = path.join(root, 'output/playwright/playlist-management');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5197 } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0], SHENGBAN_TEST_DATA_DIR: profile };
  if (process.env.KILIKILI_ELECTRON_PATH) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () => _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: process.env.KILIKILI_ELECTRON_PATH ? ['--smoke-test'] : ['.', '--smoke-test'], cwd: root, env,
  });
  const errors = [];
  app = await launch();
  let page = await mainPage(app);
  if (process.env.KILIKILI_ELECTRON_PATH) await installSourceFixture(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  if (process.env.KILIKILI_LIVE_CHECK === '1') {
    const checks = await page.evaluate(async () => [
      await window.shengban.checkVideo('https://www.bilibili.com/video/av170001/'),
      await window.shengban.checkVideo('https://www.bilibili.com/video/av99999999999999999/'),
    ]);
    assert.equal(checks[0].status, 'valid', JSON.stringify(checks));
    assert.equal(checks[1].status, 'invalid', JSON.stringify(checks));
    const metadata = await page.evaluate(() => window.shengban.videoMetadata('https://www.bilibili.com/video/av170001/'));
    assert.deepEqual(metadata?.aliases, ['https://www.bilibili.com/video/BV17x411w7KC/']);
    console.log('Live official API checks:', JSON.stringify(checks));
  }
  await page.getByRole('button', { name: '听歌', exact: true }).click();
  await page.evaluate(async () => {
    const tracks = [101, 102, 103].map((id, index) => ({
      url: `https://www.bilibili.com/video/av${id}/`, title: `Song ${index + 1}`, customTitle: true,
      artist: 'QA artist', duration: 120, cover: '',
    }));
    const local = { url: 'kilikili-local:management', kind: 'local', localPath: 'C:\\QA\\song.wav', title: 'Local song', artist: 'QA', duration: 20, cover: '' };
    const secondPart = { ...tracks[0], url: `${tracks[0].url}?p=2`, title: 'Second part' };
    await window.shengban.saveLibrary({ version: 1, playlists: [
      { id: 'favorites', name: '我喜欢的', tracks: [...tracks, local, secondPart] },
      { id: 'second', name: '第二歌单', tracks: [tracks[0], tracks[1],
        { ...tracks[0], url: 'https://www.bilibili.com/video/BV1xx411c7mD/', title: 'Alias song' }] },
      { id: 'third', name: '第三歌单', tracks: [] },
    ], trash: [{ id: 'initial-trash', track: tracks[0], playlistId: 'third', playlistName: '第三歌单',
      index: 0, deletedAt: 100, previousUrl: '', nextUrl: '' }] });
  });
  await app.evaluate(({ ipcMain }) => {
    globalThis.managementQA = { requests: [], mode: 'normal' };
    ipcMain.removeHandler('library:metadata');
    ipcMain.handle('library:metadata', async (_event, url) => url.includes('/av101/') ? {
      url, aliases: ['https://www.bilibili.com/video/BV1xx411c7mD/'], title: 'API title', artist: 'QA artist', duration: 120, cover: '',
    } : null);
    ipcMain.removeHandler('library:check-video');
    ipcMain.handle('library:check-video', async (_event, url) => {
      const state = globalThis.managementQA;
      state.requests.push(url);
      await new Promise(resolve => setTimeout(resolve, state.mode === 'slow' ? 1500 : 100));
      if (state.mode === 'rate-limit') return { status: 'unknown', reason: 'rate-limited' };
      if (url.includes('/av102/')) return { status: 'invalid', reason: 'not-found' };
      if (url.includes('/av103/')) return { status: 'unknown', reason: 'restricted' };
      return { status: 'valid', reason: 'available' };
    });
  });
  await page.reload();
  await page.getByRole('row', { name: 'Song 1', exact: true }).waitFor();
  await selectTestTheme(page, '浅色');
  const nav = title => page.locator('.playlist-links > button[title]', { has: page.locator('span', { hasText: new RegExp(`^${title}$`) }) });
  const saved = () => page.evaluate(() => window.shengban.loadLibrary());
  const snapshot = name => page.screenshot({ path: path.join(output, `${name}.png`), scale: 'css' });
  const row = title => page.getByRole('row', { name: title, exact: true });
  const playlistOrder = () => page.locator('.playlist-links > button > span').allTextContents();
  const dragPlaylist = async (from, target, after = false) => {
    const source = await nav(from).locator('span').boundingBox();
    const destination = await nav(target).boundingBox();
    const x = destination.x + destination.width / 2;
    const y = after ? destination.y + destination.height - 3 : destination.y + 3;
    await page.mouse.move(source.x + 5, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + 22, source.y + source.height / 2, { steps: 5 });
    await page.mouse.move(x, y, { steps: 15 });
    await page.mouse.move(x + 1, y);
    await page.waitForFunction(() => Boolean(document.querySelector('.playlist-drop-before, .playlist-drop-after')));
    await snapshot('playlist-drag');
    await page.mouse.up();
  };
  await page.getByRole('button', { name: '播放第 1 首歌曲', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
  const playback = () => app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(contents => /\/(?:test-source\.html|video\/)/.test(contents.getURL()));
    return source.executeJavaScript(`({ id: performance.timeOrigin, time: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused })`);
  });
  const before = await playback();
  await dragPlaylist('第三歌单', '我喜欢的');
  assert.deepEqual(await playlistOrder(), ['第三歌单', '我喜欢的', '第二歌单', '回收站']);
  assert.equal(await nav('我喜欢的').getAttribute('aria-current'), 'page');
  await dragPlaylist('第三歌单', '第二歌单', true);
  assert.deepEqual(await playlistOrder(), ['我喜欢的', '第二歌单', '第三歌单', '回收站']);
  await nav('第二歌单').focus();
  await page.keyboard.press('Alt+ArrowUp');
  assert.deepEqual(await playlistOrder(), ['第二歌单', '我喜欢的', '第三歌单', '回收站']);
  assert.equal(await nav('回收站').getAttribute('draggable'), 'false');
  // Use the existing implicit pencil controls; a rename updates every membership and the queue.
  await row('Song 1').hover();
  await page.getByRole('button', { name: '重命名歌曲：Song 1', exact: true }).click();
  await page.getByRole('textbox', { name: '歌曲名称', exact: true }).fill('Shared title');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await page.getByRole('button', { name: '编辑 UP主 / 歌手：Shared title', exact: true }).click();
  await page.getByRole('textbox', { name: 'UP主 / 歌手', exact: true }).fill('Shared artist');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  let data = await saved();
  for (const track of data.playlists.flatMap(item => item.tracks).filter(track => track.url === 'https://www.bilibili.com/video/av101/')) {
    assert.equal(track.title, 'Shared title');
    assert.equal(track.artist, 'Shared artist');
  }
  assert.equal(data.trash[0].track.title, 'Shared title');
  assert.equal(data.trash[0].track.artist, 'Shared artist');
  assert.equal(data.playlists.find(item => item.id === 'second').tracks.at(-1).title, 'Shared title', 'BV/av aliases synchronize');
  assert.equal(data.playlists.find(item => item.id === 'favorites').tracks.at(-1).title, 'Second part');
  await page.getByRole('button', { name: '播放队列', exact: true }).click();
  await page.getByRole('button', { name: '队列播放：Shared title', exact: true }).waitFor();
  assert.ok((await page.locator('.queue-panel').textContent()).includes('Shared artist'));
  await page.getByRole('button', { name: '关闭播放队列', exact: true }).click();
  await nav('第二歌单').click();
  await row('Shared title').first().waitFor();
  await nav('第三歌单').click();
  await page.getByRole('button', { name: '添加视频', exact: true }).click();
  await page.getByRole('textbox', { name: 'B站视频链接', exact: true }).fill('https://www.bilibili.com/video/av101/?from=share');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await row('Shared title').waitFor();
  assert.ok((await row('Shared title').textContent()).includes('Shared artist'));
  await nav('我喜欢的').click();
  await page.getByRole('button', { name: '清除失效视频歌曲', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '清除失效视频歌曲', exact: true });
  await dialog.getByText('检查完成 · 4 / 4', { exact: true }).waitFor();
  assert.ok((await dialog.textContent()).includes('本地跳过 1'));
  assert.ok((await dialog.textContent()).includes('失效 1'));
  assert.ok((await dialog.textContent()).includes('待确认 1'));
  assert.equal((await saved()).trash.length, 1, 'scan alone must not delete');
  await snapshot('cleanup-light');
  await page.getByRole('button', { name: '移入回收站', exact: true }).click();
  await row('Song 2').waitFor({ state: 'detached' });
  data = await saved();
  assert.equal(data.playlists.find(item => item.id === 'favorites').tracks.some(track => track.title === 'Song 2'), false);
  assert.equal(data.playlists.find(item => item.id === 'second').tracks.some(track => track.title === 'Song 2'), true);
  assert.equal(data.playlists.find(item => item.id === 'favorites').tracks.some(track => track.title === 'Song 3'), true, 'restricted video preserved');
  assert.equal(data.trash.length, 2);
  const after = await playback();
  assert.equal(after.id, before.id);
  assert.equal(after.paused, false);
  assert.ok(after.time >= before.time);
  // Canceled scans must never continue to subsequent tracks or move anything.
  await app.evaluate(() => { globalThis.managementQA.mode = 'slow'; globalThis.managementQA.requests = []; });
  await page.getByRole('button', { name: '清除失效视频歌曲', exact: true }).click();
  await dialog.getByText('正在检查 · 0 / 3', { exact: true }).waitFor();
  await page.getByRole('button', { name: '取消检查', exact: true }).click();
  await new Promise(resolve => setTimeout(resolve, 1800));
  assert.equal((await app.evaluate(() => globalThis.managementQA.requests)).length, 1);
  assert.equal((await saved()).trash.length, 2);
  await app.evaluate(() => { globalThis.managementQA.mode = 'rate-limit'; globalThis.managementQA.requests = []; });
  await selectTestTheme(page, '深色');
  await page.getByRole('button', { name: '清除失效视频歌曲', exact: true }).click();
  await dialog.getByText('检查已暂停 · 1 / 3', { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.managementQA.requests)).length, 1);
  assert.equal(await page.getByRole('button', { name: '移入回收站', exact: true }).isDisabled(), true);
  await snapshot('cleanup-dark');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.isVisible()).setContentSize(760, 560));
  await snapshot('cleanup-small');
  const clipped = await dialog.locator('button').evaluateAll(buttons => buttons.some(button => {
    const rect = button.getBoundingClientRect();
    return rect.left < 0 || rect.right > innerWidth || rect.bottom > innerHeight;
  }));
  assert.equal(clipped, false);
  await page.getByRole('button', { name: '关闭失效歌曲检查', exact: true }).click();
  await nav('第三歌单').click();
  await saved();
  await app.close();
  app = await launch();
  page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('heading', { name: '第三歌单', exact: true }).waitFor();
  assert.deepEqual(await playlistOrder(), ['第二歌单', '我喜欢的', '第三歌单', '回收站']);
  await row('Shared title').waitFor();
  data = await saved();
  assert.equal(data.trash.length, 2);
  assert.equal(data.trash[0].track.artist, 'Shared artist');
  const workspace = await page.evaluate(() => window.shengban.loadWorkspace());
  assert.equal(workspace.queue.tracks[0].title, 'Shared title');
  assert.equal(workspace.queue.tracks[0].artist, 'Shared artist');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', checks: [
    'playlist drag before/after', 'keyboard ordering', 'pinned trash', 'selection unchanged', 'global title/artist',
    'trash metadata sync', 'multipart isolation', 'future additions inherit names', 'queue sync',
    'confirmed-only cleanup', 'source membership isolation', 'local skip', 'cancel', 'rate-limit stop',
    'playback continuity', 'process restart', 'light/dark/small layout',
  ], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
