import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage, installSourceFixture, selectTestTheme } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-trash-qa-'));
const output = path.join(root, `output/playwright/playlist-trash${process.env.KILIKILI_ELECTRON_PATH ? '-packaged' : ''}`);
const localPath = path.join(profile, 'keep-local.flac');
const downloadedPath = path.join(profile, 'keep-downloaded.m4a');
await writeFile(localPath, 'local audio file must remain unchanged');
await writeFile(downloadedPath, 'downloaded audio file must remain unchanged');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5196,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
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
  app = await launch();
  let page = await mainPage(app);
  if (process.env.KILIKILI_ELECTRON_PATH) await installSourceFixture(app);
  const errors = [];
  const listenErrors = () => page.on('pageerror', error => errors.push(error.message));
  listenErrors();
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await page.getByRole('button', { name: '听歌', exact: true }).click();
  await page.evaluate(async localPath => {
    const tracks = [1, 2, 3].map(index => ({
      url: `https://www.bilibili.com/video/av${index}/`, title: `Song ${index}`,
      artist: 'QA artist', customTitle: true, customArtist: true, duration: 20, cover: '',
    }));
    const local = { url: 'kilikili-local:trash-qa', kind: 'local', localPath,
      title: 'Local song', artist: 'QA artist', duration: 30, cover: '' };
    await window.shengban.saveLibrary({ version: 1, playlists: [
      { id: 'favorites', name: '我喜欢的', tracks: [...tracks, local] },
      { id: 'origin', name: '原歌单', tracks: [tracks[1]] },
      { id: 'destination', name: '其他歌单', tracks: [
        { url: 'kilikili-netease:186016', kind: 'netease', title: 'NetEase song', artist: 'QA artist', duration: 120, cover: '' },
      ] },
    ] });
  }, localPath);
  await page.reload();
  await page.getByRole('row', { name: 'Song 1', exact: true }).waitFor();
  const row = title => page.getByRole('row', { name: title, exact: true });
  const nav = title => page.locator('.playlist-links > button', { has: page.locator('span', { hasText: new RegExp(`^${title}$`) }) });
  const saved = () => page.evaluate(() => window.shengban.loadLibrary());
  const snapshot = async name => {
    await page.evaluate(() => Promise.all([...document.querySelectorAll('.modal')]
      .flatMap(node => node.getAnimations()).map(animation => animation.finished.catch(() => {}))));
    await page.screenshot({ path: path.join(output, `${name}.png`), scale: 'css' });
  };
  const waitTrashCount = count => page.waitForFunction(count =>
    document.querySelector('.playlist-links button[title="回收站"] small')?.textContent === String(count), count);
  const drag = async title => {
    await row(title).scrollIntoViewIfNeeded();
    const source = await row(title).locator('.track-title-name > span').boundingBox();
    const target = await nav('回收站').boundingBox();
    await page.mouse.move(source.x + 4, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + 20, source.y + source.height / 2, { steps: 5 });
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
    await page.mouse.move(target.x + target.width / 2 + 2, target.y + target.height / 2);
    await page.waitForFunction(() => document.querySelector('.playlist-drop-target')?.getAttribute('title') === '回收站');
    await snapshot('drag-target');
    await page.mouse.up();
  };
  await selectTestTheme(page, '浅色');
  await page.getByRole('button', { name: '播放第 1 首歌曲', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
  const playback = () => app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(contents => /\/(?:test-source\.html|video\/)/.test(contents.getURL()));
    return source.executeJavaScript(`({ id: performance.timeOrigin, time: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused })`);
  });
  const before = await playback();
  await row('Song 2').locator('.track-title-name > span').click();
  await row('Song 3').locator('.track-title-name > span').click({ modifiers: ['Control'] });
  await drag('Song 2');
  await waitTrashCount(2);
  assert.equal(await row('Song 2').count(), 0);
  assert.equal(await row('Song 3').count(), 0);
  let stored = await saved();
  assert.equal(stored.playlists.find(item => item.id === 'origin').tracks.length, 1, 'other memberships remain intact');
  assert.equal(stored.trash.length, 2);
  const after = await playback();
  assert.equal(after.id, before.id);
  assert.equal(after.paused, false);
  assert.ok(after.time >= before.time);
  await nav('回收站').click();
  await page.getByRole('heading', { name: '回收站', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '添加视频', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '重命名歌单', exact: true }).count(), 0);
  await snapshot('trash-light');
  await page.getByRole('button', { name: '恢复歌曲：Song 2', exact: true }).click();
  await waitTrashCount(1);
  assert.equal((await saved()).trash[0].track.title, 'Song 3');
  await page.getByRole('button', { name: '全部恢复', exact: true }).click();
  await waitTrashCount(0);
  await nav('我喜欢的').click();
  assert.deepEqual((await saved()).playlists[0].tracks.map(track => track.title), ['Song 1', 'Song 2', 'Song 3', 'Local song']);
  await drag('Local song');
  await waitTrashCount(1);
  await nav('原歌单').click();
  await drag('Song 2');
  await waitTrashCount(2);
  await nav('我喜欢的').click();
  await row('Song 2').locator('.track-title-name > span').click();
  await row('Song 3').locator('.track-title-name > span').click({ modifiers: ['Control'] });
  await page.getByRole('button', { name: '将所选歌曲移入回收站', exact: true }).click();
  await waitTrashCount(4);
  await row('Song 1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '移入回收站', exact: true }).click();
  await waitTrashCount(5);
  // Renaming/deleting a playlist must preserve unrelated recycle records.
  await nav('原歌单').click();
  await page.getByRole('button', { name: '重命名歌单', exact: true }).click();
  await page.getByRole('textbox', { name: '歌单名称', exact: true }).fill('新原歌单');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await page.getByRole('button', { name: '删除歌单', exact: true }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await nav('回收站').click();
  await selectTestTheme(page, '深色');
  assert.equal(await page.locator('.trash-table tbody tr').count(), 5);
  assert.equal(await page.getByRole('row', { name: 'Song 2，原歌单：我喜欢的', exact: true }).count(), 1);
  assert.equal(await page.getByRole('row', { name: 'Song 2，原歌单：原歌单', exact: true }).count(), 1);
  await snapshot('trash-dark');
  // Verify storage survives an actual process restart, not just a renderer reload.
  await saved();
  await app.close();
  app = await launch();
  page = await mainPage(app);
  if (process.env.KILIKILI_ELECTRON_PATH) await installSourceFixture(app);
  listenErrors();
  await page.getByRole('heading', { name: '回收站', exact: true }).waitFor();
  await waitTrashCount(5);
  stored = await saved();
  assert.equal(stored.trash.find(entry => entry.track.kind === 'local').track.localPath, localPath);
  const countBefore = stored.trash.length;
  const twoOrigins = page.getByRole('row', { name: /^Song 2，原歌单/ });
  await twoOrigins.nth(0).click();
  await twoOrigins.nth(1).click({ modifiers: ['Control'] });
  await page.getByRole('button', { name: '恢复所选歌曲', exact: true }).click();
  await waitTrashCount(countBefore - 2);
  stored = await saved();
  assert.equal(stored.playlists.find(item => item.id === 'origin').tracks[0].title, 'Song 2');
  assert.equal(stored.playlists[0].tracks[0].title, 'Song 2');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.isVisible()).setContentSize(760, 560));
  await snapshot('trash-small');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth ||
    [...document.querySelectorAll('.trash-page button, .trash-page h1, .trash-origin')].some(element => {
      const rect = element.getBoundingClientRect();
      return rect.left < 0 || rect.right > innerWidth + 1;
    }));
  assert.equal(overflow, false);
  await page.getByRole('button', { name: '全部恢复', exact: true }).click();
  await waitTrashCount(0);
  await nav('我喜欢的').click();
  assert.deepEqual((await saved()).playlists[0].tracks.map(track => track.title), ['Song 1', 'Song 2', 'Song 3', 'Local song']);
  await nav('新原歌单').count().then(count => assert.equal(count, 0, 'deleted source restores its recorded name'));
  await nav('原歌单').click();
  await page.getByRole('button', { name: '删除歌单', exact: true }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await waitTrashCount(1);
  assert.equal((await saved()).playlists.some(item => item.id === 'origin'), false);
  await nav('回收站').click();
  await page.getByRole('button', { name: '全部恢复', exact: true }).click();
  await waitTrashCount(0);
  assert.equal((await saved()).playlists.find(item => item.id === 'origin').tracks[0].title, 'Song 2');
  const disk = JSON.parse(await readFile(path.join(profile, 'library.json'), 'utf8'));
  assert.deepEqual(disk.trash, []);
  const button = name => page.getByRole('button', { name, exact: true });
  const empty = button('清空回收站');
  assert.equal(await empty.isDisabled(), true, 'empty trash action is disabled');
  await nav('我喜欢的').click();
  await button('播放第 1 首歌曲').click();
  await button('暂停').waitFor();
  const removeForClear = async title => {
    await button(`歌曲操作：${title}`).click();
    await page.getByRole('menuitem', { name: '移入回收站', exact: true }).click();
  };
  await removeForClear('Local song');
  await removeForClear('Song 3');
  await nav('其他歌单').click();
  await removeForClear('NetEase song');
  await waitTrashCount(3);
  await nav('回收站').click();
  await page.getByRole('textbox', { name: '搜索回收站', exact: true }).fill('Local');
  assert.equal(await page.locator('.trash-table tbody tr').count(), 1);
  const beforeClear = await saved();
  const clearPlayback = await playback();
  const dialog = page.getByRole('dialog', { name: '清空回收站', exact: true });
  await empty.click();
  await dialog.getByText(/3 首歌曲记录/).waitFor();
  await snapshot('trash-clear-confirm');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal((await saved()).trash.length, 3, 'cancel keeps filtered and hidden entries');
  await empty.click();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await empty.evaluate(node => node === document.activeElement), true, 'cancel restores trigger focus');
  assert.equal((await saved()).trash.length, 3, 'Escape does not empty trash');
  await app.evaluate(({ ipcMain }) => {
    const handler = ipcMain._invokeHandlers.get('library:save');
    globalThis.trashClearQA = { fail: true, hold: false, release: null };
    ipcMain.removeHandler('library:save');
    ipcMain.handle('library:save', async (...args) => {
      const qa = globalThis.trashClearQA;
      if (!args[1].trash.length) {
        if (qa.fail) throw new Error('测试：磁盘不可写，记录已保留');
        if (qa.hold) await new Promise(resolve => { qa.release = resolve; });
      }
      return handler(...args);
    });
  });
  await empty.click();
  await dialog.getByRole('button', { name: '确认清空', exact: true }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal((await saved()).trash.length, 3, 'save failure retains records on disk');
  assert.equal(await page.locator('.trash-table tbody tr').count(), 1, 'save failure retains filtered rows');
  await app.evaluate(() => { globalThis.trashClearQA.fail = false; globalThis.trashClearQA.hold = true; });
  await dialog.getByRole('button', { name: '确认清空', exact: true }).click();
  await app.evaluate(async () => {
    for (let i = 0; i < 100 && !globalThis.trashClearQA.release; i++) await new Promise(resolve => setTimeout(resolve, 10));
    if (!globalThis.trashClearQA.release) throw new Error('Save did not reach hold');
  });
  assert.equal(await dialog.getByRole('button', { name: '正在保存', exact: true }).isDisabled(), true);
  assert.equal(await dialog.getByRole('button', { name: '取消', exact: true }).isDisabled(), true);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), true, 'saving dialog cannot be dismissed');
  await app.evaluate(() => { globalThis.trashClearQA.hold = false; globalThis.trashClearQA.release(); });
  await dialog.waitFor({ state: 'hidden' });
  await waitTrashCount(0);
  await page.getByText('回收站为空', { exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '搜索回收站', exact: true }).inputValue(), '');
  const cleared = await saved();
  assert.deepEqual(cleared.trash, [], 'clear removes Bilibili/local/NetEase including hidden rows');
  assert.deepEqual(cleared.playlists, beforeClear.playlists, 'clear keeps all live playlists unchanged');
  const afterClearPlayback = await playback();
  assert.equal(afterClearPlayback.id, clearPlayback.id, 'clearing does not reload playing source');
  assert.equal(afterClearPlayback.paused, false);
  assert.equal(await readFile(localPath, 'utf8'), 'local audio file must remain unchanged');
  assert.equal(await readFile(downloadedPath, 'utf8'), 'downloaded audio file must remain unchanged');
  assert.equal(await empty.isDisabled(), true);
  await snapshot('trash-cleared');
  await page.reload();
  await waitTrashCount(0);
  assert.deepEqual((await saved()).trash, []);
  await app.close();
  app = await launch();
  page = await mainPage(app);
  listenErrors();
  await page.getByRole('heading', { name: '回收站', exact: true }).waitFor();
  await waitTrashCount(0);
  assert.deepEqual((await saved()).trash, [], 'cleared trash survives process restart');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', checks: [
    'single/multi drag removal', 'membership isolation', 'single/batch/all restore', 'context menu removal',
    'local path', 'duplicate URL origins', 'process restart', 'recreated playlist', 'original order',
    'playback continuity', 'light/dark/small layout',
    'clear entire filtered trash after confirmation; cancel/Escape and focus restoration',
    'save failure preserves records and permits retry; saving blocks duplicate submission and dismissal',
    'local/downloaded files and existing playlists preserved; clearing does not reload playback',
    'empty state and disabled action; clear survives reload and full process restart',
  ], output }, null, 2));
} catch (error) {
  if (app) await (await mainPage(app)).screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
