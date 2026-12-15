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
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-qq-moves-'));
const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
const songUrl = i => 'https://y.qq.com/n/ryqq/songDetail/' + String(i).padStart(14, '0');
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
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    const dir = { accountId: '42', items: [
      { id: '12345678', name: 'Fresh', count: 99, canManage: true },
      { id: '12345679', name: 'Earlier', count: 6, canManage: true },
      { id: '12345680', name: 'Hidden', count: 0, canManage: true },
    ] };
    const qa = globalThis.qqMoveTest = { order: [], edits: [], sorts: [] };
    const handlers = {
      'qqmusic:account': (_, details) => ({ profile: details ? { id: '42', name: '测试昵称', avatar: './assets/kilikili-modes.svg' } : { id: '42' } }),
      'qqmusic:directory': () => dir,
      'qqmusic:preferences': () => ({ selected: ['12345678', '12345679'], order: qa.order }),
      'qqmusic:save-preference': (_, field, account, order) => {
        if (field !== 'qqMusicOrder' || account !== '42') throw Error('Unexpected preference');
        qa.order = order;
        return order;
      },
      'qqmusic:change-tracks': (_, input) => { qa.edits.push(input); return {}; },
      'qqmusic:reorder-tracks': (_, input) => { qa.sorts.push(input); return {}; },
      'qqmusic:account-playlist': (_, account, id, force) => {
        if (account !== '42') throw Error('Unexpected account');
        const entry = dir.items.find(item => item.id === id);
        const partial = id === '12345678' && !force;
        const tracks = Array.from({ length: partial ? 98 : entry.count }, (_, i) => ({
          kind: 'qqmusic', url: 'https://y.qq.com/n/ryqq/songDetail/' + String(i + 1).padStart(14, '0'),
          title: 'Example ' + (i + 1), artist: 'Example', duration: 180 + i,
        }));
        return { id: 'qqmusic-' + id, name: entry.name, partial, tracks };
      },
    };
    for (const [key, handler] of Object.entries(handlers)) {
      ipcMain.removeHandler(key);
      ipcMain.handle(key, handler);
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isVisible()) throw Error('Test windows must stay hidden');
      if (!win.webContents.getURL().endsWith('#taskbar-popup')) win.webContents.send('qqmusic:directory-changed', dir);
    }
  });
  // Start the renderer with fixture handlers already installed. A late real
  // startup directory result can otherwise replace the simulated account.
  await page.reload();
  await page.locator('[data-collection-id="12345678"]').waitFor();
  return page;
}

try {
  await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
    version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites',
  }));
  const page = await start();
  const fixture = () => app.evaluate(() => globalThis.qqMoveTest);
  const side = page.locator('.listen-sidebar .netease-collection');
  const sidebar = name => side.filter({ hasText: name });
  const rows = page.locator('.listen-workspace .playlist-page:visible tr[data-track-url]');
  const firstThree = () => rows.evaluateAll(nodes => nodes.slice(0, 3).map(el => el.dataset.trackUrl));
  const modal = page.getByRole('dialog');
  const open = async name => {
    await sidebar(name).click();
    await page.getByRole('heading', { name, exact: true }).waitFor();
    await rows.first().waitFor();
  };
  const drop = async () => {
    const target = sidebar('Earlier');
    await target.scrollIntoViewIfNeeded();
    const from = await rows.first().locator('.track-title-name').boundingBox();
    const to = await target.boundingBox();
    await page.mouse.move(from.x + 15, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y + from.height / 2, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
    await page.mouse.move(to.x + to.width / 2 + 1, to.y + to.height / 2);
    await page.mouse.up();
    await modal.locator('option[value="12345679"]').waitFor({ state: 'attached' });
    assert.equal(await modal.locator('select').inputValue(), '12345679');
    assert.equal(await modal.locator('option[value="12345680"]').count(), 1);
    assert.deepEqual((await fixture()).edits, []);
  };

  assert.equal(await side.count(), 2);
  const qq = page.locator('section[aria-label="QQ 音乐歌单"]');
  await qq.getByText('测试昵称', { exact: true }).waitFor();
  assert.equal(await qq.locator('.netease-account button').count(), 1);
  assert.equal(await qq.locator('.netease-account img').count(), 1);
  assert.equal(await qq.locator('.netease-account button').getAttribute('aria-label'), '退出 QQ 音乐登录');
  await qq.getByRole('button', { name: 'QQ 音乐歌单', exact: true }).click();
  await page.getByRole('menuitem', { name: '浏览 QQ 音乐' }).waitFor();
  await page.getByRole('menuitem', { name: '通过链接关注歌单' }).click();
  await qq.getByRole('textbox', { name: 'QQ 音乐歌单链接' }).press('Escape');
  assert.equal(await qq.locator('form').count(), 0);
  await sidebar('Earlier').press('Alt+ArrowUp');
  await page.waitForFunction(() => document.querySelector('.listen-sidebar .netease-collection-name')?.textContent === 'Earlier');
  assert.deepEqual((await fixture()).order, ['12345679', '12345678']);
  await open('Fresh');
  const summary = page.locator('.listen-workspace .playlist-page:visible .playlist-heading p > span').first();
  assert.equal(await summary.innerText(), '99 首歌曲');
  assert.match(await summary.getAttribute('title'), /已读取 98 \/ 99 首/);
  // Move across the entire table at one height, then down within the same slot.
  const source = rows.nth(1);
  const initial = await source.boundingBox();
  const grip = await source.locator('.track-title-name').boundingBox();
  const y = Math.floor(grip.y + grip.height / 2);
  await page.mouse.move(grip.x + 6, y);
  await page.mouse.down();
  await page.mouse.move(initial.x + initial.width * .85, y, { steps: 12 });
  await page.locator('tr[data-follow-y]').waitFor();
  const checkAxis = async delta => {
    const actual = await source.boundingBox();
    assert.ok(Math.abs(actual.x - initial.x) < 1, 'dragged song stays in its column');
    assert.ok(Math.abs(actual.y - initial.y - delta) < 2, 'row follows the vertical pointer offset');
  };
  await checkAxis(0);
  await page.mouse.move(initial.x + initial.width * .35, y + 12, { steps: 8 });
  await checkAxis(12);
  await page.mouse.move(initial.x + initial.width * .75, y + initial.height, { steps: 8 });
  await checkAxis(initial.height);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector('tr[data-follow-y], .dragging-track, [data-reorder-preview]'));
  assert.deepEqual(await firstThree(), [1, 2, 3].map(songUrl));
  await rows.nth(1).press('Alt+ArrowUp');
  await page.waitForFunction(url => document.querySelector('.listen-workspace tr[data-track-url]')?.dataset.trackUrl === url, songUrl(2));
  assert.deepEqual(await firstThree(), [2, 1, 3].map(songUrl));
  assert.equal(await summary.innerText(), '99 首歌曲');
  assert.match(await summary.getAttribute('title'), /本机排序/);
  await drop();
  await modal.locator('.form-actions button').first().click();
  await modal.waitFor({ state: 'hidden' });
  assert.deepEqual((await fixture()).edits, []);
  assert.deepEqual(await firstThree(), [2, 1, 3].map(songUrl));
  await rows.first().locator('.track-title-name').click();
  await rows.nth(2).locator('.track-title-name').click({ modifiers: ['Control'] });
  await page.waitForFunction(() => document.querySelectorAll('.listen-workspace tr[aria-selected=true]').length === 2);
  await drop();
  await modal.locator('.form-actions button[type=submit]').click();
  await modal.waitFor({ state: 'hidden' });
  assert.deepEqual((await fixture()).edits, [{ account: '42', id: '12345678', target: '12345679',
    operation: 'move', urls: [2, 3].map(songUrl) }]);
  assert.deepEqual(await firstThree(), [1, 4, 5].map(songUrl));
  assert.deepEqual((await fixture()).sorts, []);
  await open('Earlier');
  await rows.nth(1).press('Alt+ArrowUp');
  await page.waitForFunction(() => !document.querySelector('tr[data-track-url] button')?.disabled);
  assert.deepEqual((await fixture()).sorts, [{ account: '42', id: '12345679', from: songUrl(2), target: songUrl(1), after: false }]);

  await app.close();
  app = null;
  const again = await start();
  await again.locator('[data-collection-id="12345678"]').click();
  await again.getByText('Example 2', { exact: true }).waitFor();
  assert.equal(await again.locator('.listen-workspace tr[data-track-url]').first().getAttribute('data-track-url'), songUrl(2));
  await again.getByRole('button', { name: '更多歌单操作' }).click();
  await again.getByRole('menuitem', { name: '恢复 QQ 音乐顺序' }).click();
  assert.equal(await again.locator('.listen-workspace tr[data-track-url]').first().getAttribute('data-track-url'), songUrl(1));
  await again.getByRole('button', { name: '更多歌单操作' }).click();
  await again.getByRole('menuitem', { name: '重新读取完整歌单' }).click();
  await again.waitForFunction(() => {
    const node = document.querySelector('.listen-workspace .playlist-page .playlist-heading p > span');
    return node?.textContent === '99 首歌曲' && !node.title;
  });
  assert.deepEqual(errors, []);
  console.log('Passed QQ Music sidebar, local and cloud sorting, move confirmation, cancellation, restart and reset');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
