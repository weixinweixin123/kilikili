import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/netease-edit${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-cloud-edit-'));
const track = id => ({ url: `kilikili-netease:${id}`, kind: 'netease', title: `测试歌曲 ${id}`, artist: 'QA', duration: 120, cover: '' });
const collection = (id, owner = '42') => ({ id, name: `云端歌单 ${id}`, count: 2, cover: '', owner: 'QA', creatorId: owner });
await writeFile(path.join(profile, 'ui-settings.json'), JSON.stringify({
  neteaseRefreshMinutes: 0, playlistDisplay: { local: 'minimal', netease: 'minimal' },
}));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'netease', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
await writeFile(path.join(profile, 'netease-visibility.json'), JSON.stringify({ version: 1, accounts: [{ id: '42', selected: ['99', '100'] }] }));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({
  version: 1, playlists: [
    { id: 'favorites', name: '我喜欢的', tracks: [] },
    { id: 'mixed', name: '混合歌单', tracks: [{ url: 'BV17x411w7KC', title: 'B站歌曲', customTitle: true }, track(3), track(4)] },
  ], trash: [],
}));
await writeFile(path.join(profile, 'netease-metadata.json'), JSON.stringify({
  version: 1, profile: { id: '42', name: '同步测试账号', avatar: '' }, entries: [
    { key: 'd:1', at: Date.now(), value: { page: 1, hasMore: true, items: [collection('99'), collection('100', '43')] } },
    { key: 'd:2', at: Date.now(), value: { page: 2, hasMore: false, items: [collection('101')] } },
    { key: 'p:99:1', at: Date.now(), value: { id: '99', name: '云端歌单 99', cover: '', creatorId: '42',
      page: 1, total: 2, hasMore: false, tracks: [track(1), track(2)] } },
  ],
}));
const rate = 8000, seconds = 120, wav = Buffer.alloc(44 + rate * seconds * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5224,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, page;
const errors = [];
async function capture(name) {
  await page?.waitForTimeout(300);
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
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.evaluate(async ({ app, safeStorage, session }, audio) => {
    const require = process.mainModule.require, path = require('node:path');
    const qa = globalThis.cloudEditQA = { account: 42, tracks: { '99': [1, 2], '100': [7, 8], '101': [5, 6] },
      writes: [], block: false, release: null, fail: false, failRefresh: false };
    const ok = body => ({ body: { code: 200, ...body } });
    const song = id => ({ id, name: `测试歌曲 ${id}`, ar: [{ name: 'QA' }], dt: 120000 });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      login_status: async () => ok({ data: { profile: qa.account ? { userId: qa.account, nickname: '同步测试账号' } : null } }),
      user_playlist: async input => {
        if (qa.failRefresh) throw new Error('offline fixture');
        return ok({ more: !input.offset, playlist: (input.offset ? [101] : [99, 100]).map(id => ({
          id, name: `云端歌单 ${id}`, trackCount: qa.tracks[id].length, creator: { userId: id === 100 ? 43 : 42, nickname: 'QA' },
        })) });
      },
      playlist_detail: async input => {
        if (qa.failRefresh) throw new Error('offline fixture');
        return ok({ playlist: { id: Number(input.id), name: `云端歌单 ${input.id}`,
          creator: { userId: String(input.id) === '100' ? 43 : 42 },
          trackIds: qa.tracks[input.id].map(id => ({ id })), trackCount: qa.tracks[input.id].length } });
      },
      song_detail: async input => ok({ songs: input.ids.split(',').map(id => song(Number(id))) }),
      cloudsearch: async () => ok({ result: { songs: [song(3), song(4)], songCount: 2 } }),
      song_url_v1: async input => ok({ data: [{ id: Number(input.id), code: 200, url: 'https://m701.music.126.net/edit.wav' }] }),
      playlist_tracks: async input => {
        qa.writes.push({ pid: input.pid, op: input.op, tracks: input.tracks });
        if (qa.block) await new Promise(resolve => { qa.release = resolve; });
        if (qa.fail) return { body: { body: { code: 502, message: 'private fixture' } } };
        const ids = input.tracks.split(',').map(Number), current = qa.tracks[input.pid];
        qa.tracks[input.pid] = input.op === 'add' ? [...new Set([...current, ...ids])] : current.filter(id => !ids.includes(id));
        if (qa.breakReload) qa.failRefresh = true;
        return { body: { status: 200, body: { code: 200 } } };
      },
    });
    await require(path.join(app.getAppPath(), 'electron/netease-auth-store.cjs'))
      .createNeteaseAuthStore(path.join(process.env.SHENGBAN_TEST_DATA_DIR, 'netease-auth.json'), safeStorage).save('MUSIC_U=isolated-edit-fixture');
    await session.defaultSession.protocol.handle('https', request => {
      if (request.url.includes('/edit.wav')) {
        const data = Buffer.from(audio, 'base64'), range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
        const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(data.length - 1, Number(range[2])) : data.length - 1;
        return new Response(data.subarray(start, end + 1), { status: range ? 206 : 200, headers: {
          'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1),
          ...(range ? { 'content-range': `bytes ${start}-${end}/${data.length}` } : {}),
        } });
      }
      return new Response('', { status: 404 });
    });
  }, wav.toString('base64'));
  page = await mainPage(app);
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const collectionButton = id => page.locator(`.netease-collection[data-collection-id="${id}"]`);
  const dialog = () => page.getByRole('dialog');
  const writes = () => app.evaluate(() => globalThis.cloudEditQA.writes);
  const row = id => page.locator(`.netease-tracks tr[data-track-url="kilikili-netease:${id}"]`);
  const openCollect = async id => {
    await button(`歌曲操作：测试歌曲 ${id}`).click();
    await page.getByRole('menuitem', { name: '加入其他歌单', exact: true }).click();
    await dialog().waitFor();
  };
  const cloudTarget = async id => {
    await dialog().getByRole('button', { name: '网易云歌单', exact: true }).click();
    const target = dialog().getByRole('combobox', { name: '目标网易云歌单' });
    await target.locator('option[value="101"]').waitFor({ state: 'attached' });
    assert.deepEqual(await target.locator('option').evaluateAll(nodes => nodes.map(node => node.value)), ['99', '101'],
      'cloud destinations include owned hidden playlists across pages, exclude collected playlists');
    await target.selectOption(id);
  };
  await row(1).waitFor();
  await button('播放第 1 首歌曲').click();
  await page.waitForFunction(() => document.querySelector('.play-button')?.getAttribute('aria-label') === '暂停');
  await page.evaluate(() => window.shengban.control('seek', 20));
  await page.waitForTimeout(200);
  const before = await media();
  assert.ok(before && !before.paused && before.time >= 19);
  const queue = (await page.evaluate(() => window.shengban.loadWorkspace())).queue;
  const search = page.getByRole('textbox', { name: '搜索网易云音乐', exact: true });
  await search.fill('测试'); await search.press('Enter');
  await row(3).waitFor();
  await openCollect(3);
  await cloudTarget('99');
  await capture('cloud-targets');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setSize(960, 650);
  });
  const overflow = await dialog().evaluate(node => {
    const r = node.getBoundingClientRect();
    return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || node.scrollWidth > node.clientWidth;
  });
  assert.equal(overflow, false);
  await capture('cloud-targets-compact');
  await app.evaluate(() => { globalThis.cloudEditQA.block = true; });
  await dialog().getByRole('button', { name: '确定', exact: true }).dblclick();
  await page.waitForFunction(() => document.querySelector('[aria-label="关闭歌单窗口"]')?.disabled);
  await page.keyboard.press('Escape');
  assert.equal(await dialog().count(), 1, 'pending mutation cannot be dismissed/repeated');
  assert.equal((await writes()).length, 1);
  await app.evaluate(() => { globalThis.cloudEditQA.block = false; globalThis.cloudEditQA.release(); });
  await dialog().waitFor({ state: 'hidden' });
  assert.deepEqual(await app.evaluate(() => globalThis.cloudEditQA.tracks['99']), [1, 2, 3]);
  await collectionButton('99').click(); await row(3).waitFor();
  await page.waitForFunction(() => document.querySelector('[data-collection-id="99"] .netease-collection-count')?.textContent === '3');
  assert.equal(await row(3).count(), 1, 'post-write reads bypass both renderer/main caches');
  assert.equal((await media()).src, before.src);
  assert.ok(!(await media()).paused && (await media()).time >= before.time);
  assert.deepEqual((await page.evaluate(() => window.shengban.loadWorkspace())).queue, queue, 'cloud writes do not replace the listening queue');
  await capture('cloud-added');

  await button('歌曲操作：测试歌曲 3').click();
  await page.getByRole('menuitem', { name: '从网易云歌单移除', exact: true }).click();
  await dialog().getByText(/真正的网易云歌单/).waitFor();
  await capture('remove-confirmation');
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  assert.equal((await writes()).length, 1);
  await button('歌曲操作：测试歌曲 3').click();
  await page.getByRole('menuitem', { name: '从网易云歌单移除', exact: true }).click();
  await dialog().getByRole('button', { name: '确认移除', exact: true }).click();
  await row(3).waitFor({ state: 'hidden' });
  assert.deepEqual(await app.evaluate(() => globalThis.cloudEditQA.tracks['99']), [1, 2]);

  await collectionButton('100').click(); await row(7).waitFor();
  await button('歌曲操作：测试歌曲 7').click();
  assert.equal(await page.getByRole('menuitem', { name: '从网易云歌单移除', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await search.fill('批量'); await search.press('Enter'); await row(3).waitFor();
  await row(3).locator('.track-title-name').click();
  await button('全选当前页歌曲').click();
  await button('将所选歌曲加入歌单').click();
  await cloudTarget('101');
  await dialog().getByRole('button', { name: '确定', exact: true }).click();
  await dialog().waitFor({ state: 'hidden' });
  assert.deepEqual(await app.evaluate(() => globalThis.cloudEditQA.tracks['101']), [5, 6, 3, 4]);
  await button('取消选择').click();
  await openCollect(3);
  await dialog().getByRole('combobox', { name: '目标歌单', exact: true }).selectOption('favorites');
  await dialog().getByRole('button', { name: '确定', exact: true }).click();
  const local = await page.evaluate(() => window.shengban.loadLibrary());
  assert.equal(local.playlists.find(list => list.id === 'favorites').tracks[0].url, 'kilikili-netease:3');

  const countBeforeSwitch = (await writes()).length;
  await openCollect(4); await cloudTarget('99');
  await app.evaluate(() => { globalThis.cloudEditQA.account = 43; });
  await page.evaluate(() => window.shengban.neteaseAccount(true));
  await dialog().getByRole('alert').filter({ hasText: '账号已变更' }).waitFor();
  assert.equal(await dialog().getByRole('button', { name: '确定', exact: true }).isDisabled(), true);
  assert.equal((await writes()).length, countBeforeSwitch);
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await app.evaluate(() => { globalThis.cloudEditQA.account = 42; });
  await page.evaluate(() => window.shengban.neteaseAccount(true));
  await collectionButton('99').waitFor();
  await search.fill('切换后'); await search.press('Enter'); await row(4).waitFor();

  await page.locator('.playlist-links > button[title="混合歌单"]').click();
  await button('歌曲操作：B站歌曲').click();
  await page.getByRole('menuitem', { name: '加入其他歌单', exact: true }).click();
  assert.equal(await dialog().getByRole('button', { name: '网易云歌单', exact: true }).count(), 0);
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await page.locator('tr[data-track-url="https://www.bilibili.com/video/BV17x411w7KC/"] .track-title-name').click();
  await button('全选所有歌曲').click(); await button('将所选歌曲加入歌单').click();
  assert.equal(await dialog().getByRole('button', { name: '网易云歌单', exact: true }).count(), 0);
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await search.fill('继续测试'); await search.press('Enter'); await row(4).waitFor();
  await openCollect(4); await cloudTarget('99');
  await app.evaluate(() => { globalThis.cloudEditQA.fail = true; });
  await dialog().getByRole('button', { name: '确定', exact: true }).click();
  await dialog().getByRole('alert').filter({ hasText: /未能确认/ }).waitFor();
  assert.ok(!(await dialog().innerText()).includes('private'));
  assert.deepEqual(await app.evaluate(() => globalThis.cloudEditQA.tracks['99']), [1, 2]);
  await capture('cloud-failure');
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await app.evaluate(() => { globalThis.cloudEditQA.fail = false; });
  await collectionButton('99').click(); await row(1).waitFor();
  await row(1).locator('.track-title-name').click();
  await button('全选当前页歌曲').click();
  await button('从网易云歌单移除所选歌曲').click();
  await dialog().getByRole('button', { name: '确认移除', exact: true }).click();
  await page.getByText('暂无歌曲', { exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.cloudEditQA.tracks['99']), []);

  await search.fill('重新添加'); await search.press('Enter'); await row(3).waitFor();
  await openCollect(3); await cloudTarget('99');
  await dialog().getByRole('button', { name: '确定', exact: true }).click();
  await dialog().waitFor({ state: 'hidden' });
  await collectionButton('99').click(); await row(3).waitFor();
  await button('歌曲操作：测试歌曲 3').click();
  await page.getByRole('menuitem', { name: '从网易云歌单移除', exact: true }).click();
  await app.evaluate(() => { globalThis.cloudEditQA.breakReload = true; });
  await dialog().getByRole('button', { name: '确认移除', exact: true }).click();
  await dialog().waitFor({ state: 'hidden' });
  await page.getByRole('alert').filter({ hasText: '修改已同步到网易云，但歌曲列表刷新失败' }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.cloudEditQA.tracks['99']), []);
  await capture('write-succeeded-refresh-failed');
  assert.deepEqual(errors, []);
  assert.ok(!(await media()).paused);
  console.log(JSON.stringify({ result: 'passed', packaged, writes: await writes(),
    checks: ['single/bulk cloud add/remove', 'fresh owned targets across hidden pages', 'cancel and single flight',
      'cache invalidation and counts', 'local collect unchanged', 'permissions', 'failure and reload failure distinguished',
      'audio and queue continuity', 'compact layout'], output }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ fixture: await app?.evaluate(() => ({ ...globalThis.cloudEditQA, release: undefined })),
    errors, html: await page?.locator('body').innerText() }, null, 2));
  if (app) await capture('failure');
  throw error;
} finally {
  await app?.close().catch(() => {}); await server.close();
}
