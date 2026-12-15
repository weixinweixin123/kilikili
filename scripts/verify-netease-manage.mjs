import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/netease-manage${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-cloud-manage-'));
const track = id => ({ url: `kilikili-netease:${id}`, kind: 'netease', title: `管理测试 ${id}`, artist: 'QA', duration: 180, cover: '' });
const collection = (id, creatorId = '42', canManage = true) => ({ id, name: `云端歌单 ${id}`, count: id === '99' ? 65 : 1,
  cover: '', owner: 'QA', creatorId, canManage });
await writeFile(path.join(profile, 'ui-settings.json'), JSON.stringify({
  neteaseRefreshMinutes: 0, playlistDisplay: { local: 'minimal', netease: 'minimal' },
}));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'netease', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
await writeFile(path.join(profile, 'netease-visibility.json'), JSON.stringify({
  version: 1, accounts: [{ id: '42', selected: ['99', '98', '97', '100'] }],
}));
const initialMetadata = JSON.stringify({
  version: 1, profile: { id: '42', name: '歌单管理测试', avatar: '' }, entries: [
    { key: 'd:1', at: Date.now(), value: { page: 1, hasMore: true, items: [
      { ...collection('99'), canManage: undefined }, { ...collection('98', '42', false), creatorId: undefined }, collection('97', '43', false),
    ] } },
    { key: 'd:2', at: Date.now(), value: { page: 2, hasMore: false, items: [collection('100')] } },
    { key: 'p:99:1', at: Date.now(), value: { id: '99', name: '云端歌单 99', cover: '', creatorId: '42',
      page: 1, total: 65, hasMore: true, tracks: Array.from({ length: 50 }, (_, i) => track(i + 1)) } },
    { key: 'p:98:1', at: Date.now(), value: { id: '98', name: '云端歌单 98', cover: '', canManage: false,
      page: 1, total: 1, hasMore: false, tracks: [track(90)] } },
  ],
});
await writeFile(path.join(profile, 'netease-metadata.json'), initialMetadata);
const rate = 8000, wav = Buffer.alloc(44 + rate * 180 * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5226,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, page;
const errors = [];
async function capture(name) {
  await page.waitForTimeout(300);
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    win.show(); win.focus();
    return (await win.webContents.capturePage()).toPNG().toString('base64');
  });
  await writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'));
}
const media = () => app.evaluate(async ({ webContents }) => {
  const source = webContents.getAllWebContents().find(wc => /\/remote-audio.html/.test(wc.getURL()));
  return source?.executeJavaScript('({time:document.querySelector("audio").currentTime,paused:document.querySelector("audio").paused,src:document.querySelector("audio").currentSrc})');
});
try {
  await mkdir(output, { recursive: true }); await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  for (let attempt = 0; attempt < 2; attempt++) {
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.evaluate(async ({ app, safeStorage, session }, audio) => {
    const require = process.mainModule.require, path = require('node:path');
    const qa = globalThis.cloudManageQA = {
      tracks: { '99': Array.from({ length: 65 }, (_, i) => i + 1), '98': [90], '97': [91], '100': [2] },
      names: { '99': '云端歌单 99', '98': '云端歌单 98', '97': '云端歌单 97', '100': '云端歌单 100' },
      writes: [], account: 42, failRemoval: false, block: false, release: null, failRename: false,
    };
    const ok = body => ({ body: { code: 200, ...body } });
    const song = id => ({ id, name: `管理测试 ${id}`, ar: [{ name: 'QA' }], dt: 180000 });
    const list = id => ({ id: Number(id), name: qa.names[id], creator: { userId: id === '97' ? 43 : 42, nickname: 'QA' },
      specialType: id === '98' ? 5 : 0, trackIds: qa.tracks[id]?.map(id => ({ id })), trackCount: qa.tracks[id]?.length });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      login_status: async () => ok({ data: { profile: { userId: qa.account, nickname: '歌单管理测试' } } }),
      user_playlist: async input => ok({ more: !input.offset, playlist: (input.offset ? ['100']
        : Object.keys(qa.names).filter(id => id !== '100')).map(list) }),
      playlist_detail: async input => qa.names[input.id] ? ok({ playlist: list(input.id) }) : ok({ code: 404 }),
      song_detail: async input => ok({ songs: input.ids.split(',').map(id => song(Number(id))).reverse() }),
      song_url_v1: async input => ok({ data: [{ id: Number(input.id), code: 200, url: 'https://m701.music.126.net/manage.wav' }] }),
      playlist_create: async input => {
        qa.writes.push({ operation: 'create', name: input.name });
        qa.names['101'] = input.name; qa.tracks['101'] = [];
        return ok({ playlist: list('101') });
      },
      playlist_name_update: async input => {
        qa.writes.push({ operation: 'rename', id: input.id, name: input.name });
        if (qa.block) await new Promise(resolve => { qa.release = resolve; });
        if (qa.failRename) throw new Error('PRIVATE fixture failure');
        qa.names[input.id] = input.name; return ok({});
      },
      playlist_delete: async input => {
        qa.writes.push({ operation: 'delete', id: input.id });
        delete qa.names[input.id]; delete qa.tracks[input.id]; return ok({});
      },
      song_order_update: async input => {
        qa.writes.push({ operation: 'reorder', id: input.pid, count: JSON.parse(input.ids).length });
        if (qa.reorderBlock) await new Promise(resolve => { qa.reorderRelease = resolve; });
        if (qa.failReorder) throw new Error('PRIVATE reorder fixture failure');
        qa.tracks[input.pid] = JSON.parse(input.ids).map(Number); return ok({});
      },
      playlist_tracks: async input => {
        qa.writes.push({ operation: input.op, id: input.pid, tracks: input.tracks });
        if (input.op === 'del' && qa.failRemoval) throw new Error('PRIVATE fixture failure');
        const ids = input.tracks.split(',').map(Number);
        qa.tracks[input.pid] = input.op === 'add' ? [...new Set([...qa.tracks[input.pid], ...ids])]
          : qa.tracks[input.pid].filter(id => !ids.includes(id));
        return { body: { status: 200, body: { code: 200 } } };
      },
    });
    await require(path.join(app.getAppPath(), 'electron/netease-auth-store.cjs'))
      .createNeteaseAuthStore(path.join(process.env.SHENGBAN_TEST_DATA_DIR, 'netease-auth.json'), safeStorage)
      .save('MUSIC_U=isolated-manage-fixture');
    await session.defaultSession.protocol.handle('https', request => {
      if (!request.url.includes('/manage.wav')) return new Response('', { status: 404 });
      const data = Buffer.from(audio, 'base64'), range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
      const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(data.length - 1, Number(range[2])) : data.length - 1;
      return new Response(data.subarray(start, end + 1), { status: range ? 206 : 200, headers: {
        'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1),
        ...(range ? { 'content-range': `bytes ${start}-${end}/${data.length}` } : {}),
      } });
    });
  }, wav.toString('base64'));
  if (!attempt) {
    await app.close(); app = undefined;
    await writeFile(path.join(profile, 'netease-metadata.json'), initialMetadata);
  }
  }
  page = await mainPage(app); page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const dialog = () => page.getByRole('dialog');
  const collectionButton = id => page.locator(`.netease-collection[data-collection-id="${id}"]`);
  const row = id => page.locator(`.netease-tracks tr[data-track-url="kilikili-netease:${id}"]`);
  const menu = async (id, action) => {
    await button(`歌曲操作：管理测试 ${id}`).click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  const waitReady = () => page.waitForFunction(() => !document.querySelector('.netease-tracks button')?.disabled);
  const firstIds = () => page.locator('.netease-tracks tbody tr[data-track-url]').evaluateAll(nodes =>
    nodes.map(node => Number(node.dataset.trackUrl.split(':')[1])));
  const submit = async () => {
    await dialog().getByRole('button', { name: '确定', exact: true }).click();
    await dialog().waitFor({ state: 'hidden' });
  };
  const dragSong = async (id, targetId, local = false) => {
    const from = await row(id).locator('.track-title-name').boundingBox();
    const to = await (local ? page.locator(`.playlist-links > button[title="${targetId}"]`) : collectionButton(targetId)).boundingBox();
    await page.mouse.move(from.x + 15, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y + from.height / 2, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
    await page.mouse.move(to.x + to.width / 2 + 1, to.y + to.height / 2, { steps: 2 });
    return () => page.mouse.up();
  };
  await row(1).waitFor();
  const initialCollectionOrder = await page.evaluate(() => window.shengban.loadNeteaseOrder('42'));
  const dragCollection = async () => {
    const from = await collectionButton('100').boundingBox(), to = await collectionButton('99').boundingBox();
    await page.mouse.move(from.x + 20, from.y + from.height / 2); await page.mouse.down();
    await page.mouse.move(from.x + 35, from.y + from.height / 2, { steps: 4 });
    await page.mouse.move(to.x + to.width / 3, to.y + 4, { steps: 15 });
    await page.mouse.move(to.x + to.width / 3 + 1, to.y + 4);
    await page.locator('.netease-collections[data-reorder-preview]').waitFor();
  };
  await dragCollection();
  assert.deepEqual(await page.evaluate(() => window.shengban.loadNeteaseOrder('42')), initialCollectionOrder);
  await page.keyboard.press('Escape'); await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  assert.deepEqual(await page.evaluate(() => window.shengban.loadNeteaseOrder('42')), initialCollectionOrder, 'cloud collection cancel preserves order');
  await dragCollection(); await page.waitForTimeout(220); await capture('cloud-collection-preview'); await page.mouse.up();
  await page.waitForFunction(async () => {
    const ids = await window.shengban.loadNeteaseOrder('42'); return ids.indexOf('100') < ids.indexOf('99');
  });
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  assert.equal(await row(1).count(), 1, 'collection sorting does not navigate away from the current songs');
  await collectionButton('98').click(); await row(90).waitFor();
  await button('添加歌曲').waitFor();
  assert.equal(await button('删除歌单').count(), 0);
  assert.equal(await button('重命名歌单').count(), 0);
  await button('歌曲操作：管理测试 90').click();
  await page.getByRole('menuitem', { name: '从网易云歌单移除', exact: true }).waitFor();
  await page.getByRole('menuitem', { name: '移动到网易云歌单', exact: true }).waitFor();
  await capture('legacy-system-playlist-actions');
  await page.keyboard.press('Escape');
  await collectionButton('99').click(); await row(1).waitFor(); await waitReady();
  await button('播放第 1 首歌曲').click();
  await page.waitForFunction(() => document.querySelector('.play-button')?.getAttribute('aria-label') === '暂停');
  await page.evaluate(() => window.shengban.control('seek', 20));
  await page.waitForTimeout(200);
  const before = await media(), queue = (await page.evaluate(() => window.shengban.loadWorkspace())).queue;
  await button('重命名歌单').click();
  await dialog().getByRole('textbox', { name: '歌单名称' }).fill('云端改名验证');
  await app.evaluate(() => { globalThis.cloudManageQA.block = true; });
  await dialog().getByRole('button', { name: '确定', exact: true }).dblclick();
  await page.waitForFunction(() => document.querySelector('[aria-label="关闭歌单窗口"]').disabled);
  await page.keyboard.press('Escape'); assert.equal(await dialog().count(), 1);
  await app.evaluate(() => { globalThis.cloudManageQA.block = false; globalThis.cloudManageQA.release(); });
  await dialog().waitFor({ state: 'hidden' }); await page.getByRole('heading', { name: '云端改名验证', exact: true }).waitFor();
  await waitReady();
  assert.equal(await collectionButton('99').locator('.netease-collection-name').innerText(), '云端改名验证');

  await button('添加歌曲').click();
  await dialog().getByRole('textbox', { name: '网易云歌曲链接' }).fill('https://music.163.com/song?id=66');
  await submit(); await waitReady();
  await page.waitForFunction(() => document.querySelector('[data-collection-id="99"] small').textContent === '66');
  await menu(1, '下移'); await waitReady();
  assert.deepEqual((await firstIds()).slice(0, 3), [2, 1, 3]);
  await menu(1, '上移'); await waitReady();
  assert.deepEqual((await firstIds()).slice(0, 3), [1, 2, 3]);
  const dragStart = await row(1).locator('.track-title-name').boundingBox();
  const dragEnd = await row(3).boundingBox();
  const writesBeforePreview = await app.evaluate(() => globalThis.cloudManageQA.writes.length);
  await page.mouse.move(dragStart.x + 15, dragStart.y + dragStart.height / 2);
  await page.mouse.down();
  await page.mouse.move(dragStart.x + 25, dragStart.y + dragStart.height / 2, { steps: 3 });
  await page.mouse.move(dragStart.x + 25, dragEnd.y + dragEnd.height - 4, { steps: 12 });
  await page.mouse.move(dragStart.x + 26, dragEnd.y + dragEnd.height - 4);
  await page.locator('.netease-tracks tbody[data-reorder-preview]').waitFor();
  await page.waitForTimeout(220);
  assert.equal(await row(2).getAttribute('data-reorder-shift'), 'true');
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.writes.length), writesBeforePreview, 'cloud hover makes no write');
  const previewY = (await row(2).boundingBox()).y;
  await capture('cloud-reorder-preview');
  await app.evaluate(() => { globalThis.cloudManageQA.reorderBlock = true; });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.netease-tracks button')?.disabled);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.netease-tracks tbody[data-reorder-preview]').count(), 1, 'preview remains during the remote write');
  assert.ok(Math.abs((await row(2).boundingBox()).y - previewY) < 1, 'neighbour does not flash back while saving');
  await app.evaluate(() => { const qa = globalThis.cloudManageQA; qa.reorderBlock = false; qa.reorderRelease(); });
  await page.waitForFunction(() => document.querySelector('.netease-tracks tbody tr:nth-child(3)')?.dataset.trackUrl === 'kilikili-netease:1');
  await waitReady();
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  assert.ok(Math.abs((await row(2).boundingBox()).y - previewY) < 1, 'committed cloud order matches preview without returning to old slots');
  // Failed writes restore the real order and release all drag styles.
  await app.evaluate(() => { globalThis.cloudManageQA.failReorder = true; });
  const failFrom = await row(1).locator('.track-title-name').boundingBox(), failTo = await row(2).boundingBox();
  await page.mouse.move(failFrom.x + 15, failFrom.y + failFrom.height / 2); await page.mouse.down();
  await page.mouse.move(failFrom.x + 30, failFrom.y + failFrom.height / 2, { steps: 5 });
  await page.mouse.move(failTo.x + failTo.width / 3, failTo.y + 3, { steps: 12 });
  await page.mouse.move(failTo.x + failTo.width / 3 + 1, failTo.y + 3);
  await page.locator('.netease-tracks tbody[data-reorder-preview]').waitFor(); await page.mouse.up();
  await waitReady();
  await page.waitForFunction(() => !document.querySelector('[data-reorder-preview], [data-reorder-shift]'));
  assert.deepEqual((await firstIds()).slice(0, 3), [2, 3, 1], 'failed reorder preserves server order');
  await app.evaluate(() => { globalThis.cloudManageQA.failReorder = false; });
  await button('网易云歌曲下一页').click(); await row(51).waitFor(); await waitReady();
  await menu(51, '上移'); await waitReady();
  assert.equal((await app.evaluate(() => globalThis.cloudManageQA.tracks['99'])).length, 66);
  assert.equal((await app.evaluate(() => globalThis.cloudManageQA.tracks['99']))[49], 51);
  assert.equal(await row(50).count(), 1, 'cross-page move brings previous-page boundary song into this page');
  await capture('cross-page-order');
  await button('网易云歌曲上一页').click(); await row(2).waitFor(); await waitReady();
  await menu(2, '移动到网易云歌单');
  const target = dialog().getByRole('combobox', { name: '目标网易云歌单' });
  await target.locator('option[value="100"]').waitFor({ state: 'attached' });
  assert.equal(await target.locator('option[value="99"]').count(), 0);
  await target.selectOption('100'); await capture('move-target');
  await submit(); await row(2).waitFor({ state: 'hidden' }); await waitReady();
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.tracks['99'].includes(2)), false);
  const copyWrites = await app.evaluate(() => globalThis.cloudManageQA.writes.filter(write => write.operation === 'add' && write.id === '100'));
  assert.deepEqual(copyWrites, [], 'moving an already present target song does not duplicate-add it');

  await row(3).locator('.track-title-name').click();
  await row(4).locator('.track-title-name').click({ modifiers: ['Control'] });
  await button('将所选歌曲移动到网易云歌单').click();
  await target.locator('option[value="100"]').waitFor({ state: 'attached' });
  await target.selectOption('100'); await submit();
  await row(3).waitFor({ state: 'hidden' }); await row(4).waitFor({ state: 'hidden' });
  assert.deepEqual(await app.evaluate(() => globalThis.cloudManageQA.tracks['100']), [2, 3, 4]);
  await waitReady();
  await page.evaluate(() => {
    document.addEventListener('dragstart', event => {
      const data = event.dataTransfer.getData('application/x-kilikili-playlist-tracks');
      if (data) window.lastCloudDrag = data;
    });
  });
  const writesBeforeDrop = await app.evaluate(() => globalThis.cloudManageQA.writes.length);
  await (await dragSong(5, '99'))();
  assert.equal(await dialog().count(), 0, 'self drop does not open a move dialog');
  await (await dragSong(5, '97'))();
  assert.equal(await dialog().count(), 0, 'subscribed target rejects song drops');
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('application/x-kilikili-remote-tracks', 'true');
    dataTransfer.setData('application/x-kilikili-playlist-tracks', window.lastCloudDrag);
    document.querySelector('[data-collection-id="100"]').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
  });
  assert.equal(await dialog().count(), 0, 'stale tokens cannot move songs');
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.writes.length), writesBeforeDrop);
  let releaseDrop = await dragSong(5, '100');
  await page.locator('[data-collection-id="100"].playlist-drop-target').waitFor();
  assert.equal(await page.locator('.netease-tracks .drop-before, .netease-tracks .drop-after').count(), 0);
  await capture('song-drop-target');
  await releaseDrop();
  await target.locator('option[value="100"]').waitFor({ state: 'attached' });
  assert.equal(await target.inputValue(), '100', 'dropped target is preselected, not the first owned playlist');
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.writes.length), writesBeforeDrop, 'drop awaits confirmation');
  await capture('song-drop-confirmation');
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.writes.length), writesBeforeDrop);
  await (await dragSong(5, '100'))();
  await target.locator('option[value="100"]').waitFor({ state: 'attached' });
  await submit(); await row(5).waitFor({ state: 'hidden' }); await waitReady();
  await row(6).locator('.track-title-name').click();
  await row(7).locator('.track-title-name').click({ modifiers: ['Control'] });
  await (await dragSong(6, '100'))();
  await dialog().getByText('已选择 2 首歌曲', { exact: true }).waitFor();
  await target.locator('option[value="100"]').waitFor({ state: 'attached' });
  await submit(); await row(6).waitFor({ state: 'hidden' }); await row(7).waitFor({ state: 'hidden' });
  assert.deepEqual(await app.evaluate(() => globalThis.cloudManageQA.tracks['100']), [2, 3, 4, 5, 6, 7]);
  await waitReady();
  const cloudWritesBeforeLocalCopy = await app.evaluate(() => globalThis.cloudManageQA.writes.length);
  await (await dragSong(8, '我喜欢的', true))();
  await page.waitForFunction(async () => (await window.shengban.loadLibrary()).playlists[0].tracks.length === 1);
  assert.equal(await row(8).count(), 1, 'drop into an ordinary playlist copies without removing the source');
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.writes.length), cloudWritesBeforeLocalCopy);
  await menu(1, '移动到网易云歌单');
  await target.locator('option[value="100"]').waitFor({ state: 'attached' }); await target.selectOption('100');
  await app.evaluate(() => { globalThis.cloudManageQA.failRemoval = true; });
  await dialog().getByRole('button', { name: '确定', exact: true }).click();
  await dialog().getByRole('alert').filter({ hasText: '已确认歌曲在目标歌单中' }).waitFor();
  assert.equal(await dialog().getByRole('button', { name: '确定', exact: true }).isDisabled(), true);
  assert.ok(await app.evaluate(() => globalThis.cloudManageQA.tracks['99'].includes(1) && globalThis.cloudManageQA.tracks['100'].includes(1)));
  await capture('partial-move');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setSize(960, 650);
  });
  await page.waitForTimeout(200);
  assert.equal(await dialog().evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top < 0 || rect.bottom > innerHeight || rect.left < 0 || rect.right > innerWidth || node.scrollWidth > node.clientWidth;
  }), false);
  await capture('partial-move-compact');
  await dialog().getByRole('button', { name: '关闭', exact: true }).click();
  await app.evaluate(() => { globalThis.cloudManageQA.failRemoval = false; });
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setSize(1480, 912);
  });

  await button('新建网易云歌单').click();
  await dialog().getByRole('textbox', { name: '歌单名称' }).fill('新建云端歌单');
  await capture('create-playlist');
  await submit(); await collectionButton('101').waitFor();
  assert.ok((await page.evaluate(() => window.shengban.loadNeteaseVisibility('42'))).includes('101'));
  await collectionButton('101').click(); await button('重命名歌单').waitFor();
  await collectionButton('101').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '重命名网易云歌单', exact: true }).click();
  await dialog().getByRole('textbox', { name: '歌单名称' }).fill('侧栏改名');
  await submit(); await page.getByRole('heading', { name: '侧栏改名', exact: true }).waitFor();
  await waitReady();
  await collectionButton('101').focus(); await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: '删除网易云歌单', exact: true }).click();
  await dialog().getByText('确认从你的网易云账号删除「侧栏改名」？').waitFor();
  await capture('delete-playlist');
  const deletes = await app.evaluate(() => globalThis.cloudManageQA.writes.filter(write => write.operation === 'delete').length);
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.writes.filter(write => write.operation === 'delete').length), deletes);
  await button('删除歌单').click();
  await dialog().getByRole('button', { name: '确认删除', exact: true }).click();
  await dialog().waitFor({ state: 'hidden' }); await collectionButton('101').waitFor({ state: 'hidden' });
  assert.ok(!(await page.evaluate(() => window.shengban.loadNeteaseVisibility('42'))).includes('101'));
  await collectionButton('98').click(); await row(90).waitFor();
  assert.equal(await button('删除歌单').count(), 0);
  assert.equal(await button('重命名歌单').count(), 0);
  await collectionButton('98').click({ button: 'right' });
  const systemMenu = page.getByRole('menu', { name: '网易云歌单操作' });
  await systemMenu.getByRole('menuitem', { name: '上移歌单' }).waitFor();
  assert.equal(await systemMenu.getByRole('menuitem', { name: /删除|重命名/ }).count(), 0);
  await page.keyboard.press('Escape');
  await collectionButton('97').click(); await row(91).waitFor();
  assert.equal(await button('删除歌单').count(), 0);
  await button('歌曲操作：管理测试 91').click();
  assert.equal(await page.getByRole('menuitem', { name: '移动到网易云歌单', exact: true }).count(), 0);
  assert.equal(await page.getByRole('menuitem', { name: '上移', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  const writesBeforeReadOnlyDrop = await app.evaluate(() => globalThis.cloudManageQA.writes.length);
  await (await dragSong(91, '98'))();
  assert.equal(await dialog().count(), 0, 'subscribed source cannot be moved out');
  assert.equal(await app.evaluate(() => globalThis.cloudManageQA.writes.length), writesBeforeReadOnlyDrop);

  await collectionButton('99').click(); await row(1).waitFor(); await waitReady();
  await button('重命名歌单').click();
  await dialog().getByRole('textbox', { name: '歌单名称' }).fill('不应保存');
  await app.evaluate(() => { globalThis.cloudManageQA.failRename = true; });
  await dialog().getByRole('button', { name: '确定', exact: true }).click();
  await dialog().getByRole('alert').filter({ hasText: '未能确认' }).waitFor();
  assert.ok(!(await dialog().innerText()).includes('PRIVATE'));
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await app.evaluate(() => { globalThis.cloudManageQA.failRename = false; });
  await button('删除歌单').click();
  await dialog().getByRole('button', { name: '确认删除', exact: true }).click();
  await dialog().waitFor({ state: 'hidden' }); await collectionButton('99').waitFor({ state: 'hidden' });
  // The earlier drag placed 100 first. Deleting the active playlist should open that list.
  await page.waitForFunction(() => document.querySelector('[data-collection-id="100"][aria-current="page"]'));
  await row(2).waitFor();
  assert.deepEqual(await firstIds(), await app.evaluate(() => globalThis.cloudManageQA.tracks['100']));
  assert.equal(await page.getByRole('heading', { name: '云端改名验证', exact: true }).count(), 0);
  const after = await media();
  assert.ok(after && !after.paused && after.time >= before.time && after.src === before.src);
  assert.deepEqual((await page.evaluate(() => window.shengban.loadWorkspace())).queue, queue);
  const local = await page.evaluate(() => window.shengban.loadLibrary());
  assert.equal(local.trash.length, 0);
  assert.deepEqual(local.playlists[0].tracks.map(track => track.url), ['kilikili-netease:8']);
  assert.deepEqual(errors, []);
  await capture('deleted-active-playlist-playback-retained');
  console.log(JSON.stringify({ result: 'passed', packaged,
    checks: ['create rename delete real backend fixture', 'explicit visibility updated', 'single/bulk moves',
      'collection preview/cancel/persist', 'song preview makes no cloud writes', 'slow save retains slots', 'failed save restores order',
      'legacy missing owner hydrated independently of canManage', 'single/bulk sidebar drag with preselected target',
      'drag cancellation makes no writes', 'self/subscribed/stale drops rejected', 'ordinary playlist drop remains copy-only',
      'partial move and duplicate protection', 'up/down and drag order', 'cross-page order preserves unseen songs',
      'system and collected playlist protection', 'delete cancellation', 'playback queue/time retained', 'cloud edits preserve local tracks'], output }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ fixture: await app?.evaluate(() => ({ ...globalThis.cloudManageQA, release: undefined })),
    errors, html: await page?.locator('body').innerText() }, null, 2));
  if (app && page) await capture('failure');
  throw error;
} finally {
  await app?.close().catch(() => {}); await server.close();
}
