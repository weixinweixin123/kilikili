import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { verifyNeteaseVisibility } from './verify-netease-visibility.mjs';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/netease${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-netease-'));
const localPath = path.join(profile, 'netease-qa.wav');
const rate = 16000, seconds = 40;
const wav = Buffer.alloc(44 + rate * seconds * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < rate * seconds; i++) wav.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 1200), 44 + i * 2);
await writeFile(localPath, wav);
const neteaseDirectory = path.join(profile, 'netease-downloads');
await mkdir(neteaseDirectory);
const neteaseLocalPath = path.join(neteaseDirectory, 'downloaded.wav');
const neteaseCorruptPath = path.join(neteaseDirectory, 'corrupt.wav');
const tagText = (id, text) => {
  const bytes = Buffer.concat([Buffer.from([3]), Buffer.from(text)]);
  const header = Buffer.alloc(10); header.write(id); header.writeUInt32BE(bytes.length, 4);
  return Buffer.concat([header, bytes]);
};
const tags = Buffer.concat([tagText('TIT2', '网易歌曲 1031'), tagText('TPE1', '测试歌手'), tagText('TXXX', 'NETEASE_SONG_ID\0' + '1031')]);
const id3Header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (tags.length >> 21) & 127, (tags.length >> 14) & 127, (tags.length >> 7) & 127, tags.length & 127]);
const id3 = Buffer.concat([id3Header, tags]);
const chunkHeader = Buffer.alloc(8); chunkHeader.write('id3 '); chunkHeader.writeUInt32LE(id3.length, 4);
const downloaded = Buffer.concat([wav, chunkHeader, id3, ...(id3.length % 2 ? [Buffer.alloc(1)] : [])]);
downloaded.writeUInt32LE(downloaded.length - 8, 4);
await writeFile(neteaseLocalPath, downloaded);
await writeFile(neteaseCorruptPath, Buffer.alloc(256, 7));
await writeFile(path.join(neteaseDirectory, 'protected.ncm'), 'protected fixture; never decode');
const localRecord = async (file, id) => {
  const info = await stat(file);
  return { file, root: neteaseDirectory, size: info.size, mtimeMs: info.mtimeMs, id,
    title: `网易歌曲 ${id}`, artists: ['测试歌手'], duration: 40 };
};
await writeFile(path.join(profile, 'netease-local.json'), JSON.stringify({
  version: 1, enabled: true, directories: [neteaseDirectory], roots: [neteaseDirectory], excluded: [],
  records: [await localRecord(neteaseLocalPath, '1031'), await localRecord(neteaseCorruptPath, '1035'),
    { ...await localRecord(neteaseLocalPath, '1040'), file: path.join(neteaseDirectory, 'missing.wav') }],
  scannedAt: Date.now(), encrypted: 1,
}));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1, playlists: [
  { id: 'favorites', name: '我喜欢的', tracks: [] },
  { id: 'mixed', name: '混合歌单', tracks: [
    { url: 'BV17x411w7KC', title: 'B站测试' },
    { url: `kilikili-local:${createHash('sha256').update(path.resolve(localPath).toLowerCase()).digest('hex').slice(0, 32)}`,
      kind: 'local', localPath, title: '本地测试', artist: 'QA' },
  ] },
], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'karaoke', listenPage: 'playlist', selectedPlaylistId: 'mixed', playMode: 'order', queue: null,
}));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5216,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, page;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.firstWindow();
  for (let attempt = 0; !page && attempt < 150; attempt++) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.mode-switch button:enabled');
  await page.evaluate(() => {
    globalThis.neteaseStates = [];
    window.shengban.onState(state => { globalThis.neteaseStates.push(state); if (globalThis.neteaseStates.length > 10) globalThis.neteaseStates.shift(); });
  });
  const cover = (await readFile(path.join(root, 'assets/kilikili.png'))).toString('base64');
  const installFixture = async () => app.evaluate(async ({ app, session }, input) => {
    const require = process.mainModule.require;
    const path = require('node:path');
    const fixture = globalThis.neteaseQA = { calls: [], qr: 801, account: 42, unavailable: false, streamDelay: 0, detailDelay: 0, failDetails: false, playlistName: '我的网易歌单' };
    const song = id => ({ id, name: `网易歌曲 ${id}`, ar: [{ name: '测试歌手' }], dt: 40000,
      al: { picUrl: 'https://p1.music.126.net/qa.png' } });
    const ok = body => Promise.resolve({ body: { code: 200, ...body } });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => {
      const api = {
        login_status: input => ok({ data: { profile: input.cookie.includes('MUSIC_U=qa-only')
          ? { userId: fixture.account, nickname: '网易测试账号', avatarUrl: 'https://p1.music.126.net/qa.png' } : null } }),
        login_qr_key: () => ok({ data: { unikey: 'qa-private-key' } }),
        login_qr_create: () => ok({ data: { qrimg: `data:image/png;base64,${input.cover}` } }),
        login_qr_check: () => ok({ code: fixture.qr, cookie: 'MUSIC_U=qa-only' }),
        user_playlist: input => {
          if (fixture.playlistsFail) throw new Error('fixture: playlists offline');
          return ok({ more: !input.offset, playlist: (input.offset ? [100, 101, ...(fixture.extraPlaylist ? [109] : [])] : [99, 102, 103, 104, 105, 106, 107, 108]).map(id => ({
          id, name: id === 99 ? '我的网易歌单' : id === 100 ? '第二页歌单' : `排序歌单 ${id}`,
          coverImgUrl: id === 107 ? undefined : `https://p1.music.126.net/${id === 108 ? 'missing' : 'qa'}.png`,
          trackCount: 501, creator: { nickname: '网易测试账号' },
        })) });
        },
        cloudsearch: input => {
          if (input.keywords === '空结果') return ok({ result: { songs: [], songCount: 0 } });
          return ok({ result: { songs: Array.from({ length: Math.min(30, 65 - input.offset) }, (_, index) => song(1001 + input.offset + index)), songCount: 65 } });
        },
        playlist_detail: async input => {
          await new Promise(resolve => setTimeout(resolve, fixture.detailDelay));
          if (fixture.failDetails) throw new Error('offline fixture');
          return ok({ playlist: { id: Number(input.id), name: String(input.id) === '99' ? fixture.playlistName : `排序歌单 ${input.id}`,
            trackIds: Array.from({ length: 501 }, (_, index) => ({ id: index + (String(input.id) === '99' ? 1 : 2001) })) } });
        },
        song_detail: input => ok({ songs: input.ids.split(',').map(id => song(Number(id))).reverse() }),
        song_url_v1: async input => {
          await new Promise(resolve => setTimeout(resolve, fixture.streamDelay));
          if (String(input.id) === '1031') return ok({ code: -460 });
          return ok({ data: [{ id: Number(input.id), code: fixture.unavailable ? 404 : 200,
            url: fixture.unavailable ? null : 'https://m701.music.126.net/qa.wav' }] });
        },
      };
      return Object.fromEntries(Object.entries(api).map(([name, method]) => [name, input => {
        fixture.calls.push({ name, offset: input.offset, id: input.id });
        return method(input);
      }]));
    };
    await session.defaultSession.protocol.handle('https', request => {
      const url = new URL(request.url);
      if (url.hostname === 'api.bilibili.com' && url.pathname === '/x/web-interface/nav') {
        return Response.json({ code: -101, data: { isLogin: false } });
      }
      if (url.hostname.endsWith('.music.126.net')) {
        if (url.pathname === '/missing.png') return new Response('', { status: 404 });
        const audio = url.pathname.endsWith('.wav');
        const data = Buffer.from(audio ? input.wav : input.cover, 'base64');
        const range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
        const start = range ? Number(range[1]) : 0;
        const end = range && range[2] ? Math.min(data.length - 1, Number(range[2])) : data.length - 1;
        return new Response(data.subarray(start, end + 1), {
          status: range ? 206 : 200,
          headers: { 'content-type': audio ? 'audio/wav' : 'image/png', 'content-length': String(end - start + 1),
            'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${start}-${end}/${data.length}` } : {}) },
        });
      }
      return new Response(input.html, { headers: { 'content-type': 'text/html' } });
    });
  }, { cover, wav: wav.toString('base64'), html: await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8') });
  await installFixture();
  const button = name => page.getByRole('button', { name, exact: true });
  const nav = name => page.locator(`.playlist-links > button[title="${name}"]`);
  const collection = id => page.locator(`.netease-collection[data-collection-id="${id}"]`);
  const collectionIds = () => page.locator('.netease-collection').evaluateAll(nodes => nodes.map(node => node.dataset.collectionId));
  const checkSidebarRows = async () => {
    const rows = await page.locator('.netease-collection').evaluateAll(nodes => {
      const ordinary = document.querySelector('.playlist-link-name');
      return nodes.map(node => {
        const name = node.querySelector('.netease-collection-name'), count = node.querySelector('.netease-collection-count');
        const a = name.getBoundingClientRect(), b = count.getBoundingClientRect(), row = node.getBoundingClientRect();
        return { numeric: /^\d+$/.test(count.textContent), singleRow: Math.abs((a.top + a.bottom - b.top - b.bottom) / 2) < 1,
          countOnRight: b.left > a.left && b.right <= row.right + 1 && row.right - b.right <= 11, nameWidth: a.width,
          weight: getComputedStyle(name).fontWeight, ordinaryWeight: getComputedStyle(ordinary).fontWeight,
          size: getComputedStyle(name).fontSize, ordinarySize: getComputedStyle(ordinary).fontSize, children: node.children.length };
      });
    });
    assert.ok(rows.length && rows.every(row => row.numeric && row.singleRow && row.countOnRight && row.nameWidth > 0
      && row.weight === row.ordinaryWeight && row.size === row.ordinarySize && row.children === 3),
    `NetEase sidebar uses the same one-line name/right count as ordinary playlists: ${JSON.stringify(rows)}`);
  };
  const calls = name => app.evaluate((_, name) => globalThis.neteaseQA.calls.filter(call => call.name === name).length, name);
  const media = () => app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /\/(?:remote|local)-audio.html/.test(wc.getURL()));
    return source?.executeJavaScript('({time:document.querySelector("audio").currentTime,paused:document.querySelector("audio").paused,duration:document.querySelector("audio").duration,volume:document.querySelector("audio").volume,src:document.querySelector("audio").currentSrc,url:location.href})');
  });
  const capture = async name => {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      win.show(); win.focus();
    });
    await page.waitForTimeout(250);
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'));
  };
  const verifyInspiration = async (id, urls, name, styles = ['horizontal']) => {
    const beforeDetails = await calls('playlist_detail'), beforeStreams = await calls('song_url_v1');
    const beforeLibrary = await page.evaluate(() => window.shengban.loadLibrary());
    const scroll = await page.locator('.netease-page').evaluate(node => node.scrollTop);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await button('灵感模式').isEnabled(), true);
    await button('灵感模式').click();
    await page.getByRole('region', { name: '灵感封面墙', exact: true }).waitFor();
    for (const style of styles) {
      await page.locator('.inspiration-reveal').hover();
      await page.getByRole('combobox', { name: '灵感样式', exact: true }).click();
      await page.getByRole('listbox', { name: '灵感样式', exact: true }).locator(`[data-value="${style}"]`).click();
      await page.waitForFunction(style => document.querySelector('.inspiration-stage')?.dataset.style === style, style);
      const rendered = await page.locator('.inspiration-tile').evaluateAll(nodes => nodes.map(node => node.dataset.inspirationUrl));
      assert.ok(rendered.length > 0 && rendered.every(url => urls.includes(url)), `${name}/${style}: only current remote page enters inspiration`);
      await page.waitForFunction(() => [...document.querySelectorAll('.inspiration-tile img')].some(img => img.naturalWidth > 0));
      await capture(`inspiration-${name}-${style}`);
    }
    assert.equal(await calls('playlist_detail'), beforeDetails, 'inspiration uses displayed metadata without re-reading the playlist');
    assert.equal(await calls('song_url_v1'), beforeStreams, 'entering and changing styles never starts audio');
    const point = await page.evaluate(() => {
      for (let y = innerHeight / 2; y < innerHeight - 40; y += 20) {
        for (let x = innerWidth / 3; x < innerWidth - 40; x += 20) {
          const tile = document.elementFromPoint(x, y)?.closest('.inspiration-tile');
          if (tile) return { x, y, url: tile.dataset.inspirationUrl };
        }
      }
      return null;
    });
    assert.ok(point, `${name}: cover can be clicked`);
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(async ({ id, url }) => {
      const queue = (await window.shengban.loadWorkspace()).queue;
      return queue?.playlistId === id && queue.tracks[queue.index]?.url === url;
    }, { id, url: point.url });
    await page.waitForFunction(() => document.querySelector('.play-button')?.getAttribute('aria-label') === '暂停' &&
      !document.querySelector('.play-button').disabled);
    const queue = (await page.evaluate(() => window.shengban.loadWorkspace())).queue;
    assert.deepEqual(queue.tracks.map(track => track.url), urls, 'cover click keeps the exact current-page queue and indices');
    assert.ok(queue.tracks.every(track => track.kind === 'netease'), 'NetEase identity retained');
    assert.equal((await media()).paused, false);
    assert.equal(await page.locator('.inspiration-workspace').isVisible(), true, 'playback metadata does not close inspiration');
    await page.keyboard.press('Escape');
    await page.getByRole('grid', { name: '网易云歌曲列表', exact: true }).waitFor();
    assert.equal(await page.locator('.netease-page').evaluate(node => node.scrollTop), scroll, 'exit preserves remote scroll');
    assert.equal(await page.locator('.inspiration-workspace').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.shengban.loadLibrary()), beforeLibrary, 'inspiration never imports remote songs');
    await button('暂停').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  };
  await button('听歌').click();
  await page.getByRole('region', { name: '网易云歌单', exact: true }).waitFor();
  assert.equal(await page.locator('.netease-nav').count(), 0, 'no extra NetEase directory navigation step');
  assert.equal(await page.locator('.netease-link').count(), 0, 'removed playlist-link form');
  await page.getByText('尚未登录网易云', { exact: true }).waitFor();
  await button('扫码登录').click();
  await page.getByAltText('网易云登录二维码').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await assert.rejects(readFile(path.join(profile, 'netease-auth.json')), /ENOENT/);
  await button('扫码登录').click();
  await page.getByAltText('网易云登录二维码').waitFor();
  await app.evaluate(() => { globalThis.neteaseQA.qr = 802; });
  await page.getByText('已扫码，请在网易云音乐确认', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.neteaseQA.qr = 803; });
  await page.getByText('网易测试账号', { exact: true }).first().waitFor();
  assert.ok(!(await readFile(path.join(profile, 'netease-auth.json'), 'utf8')).includes('MUSIC_U'));
  await collection(99).waitFor();
  assert.equal(await collection(99).evaluate(node => Boolean(node.closest('.listen-sidebar'))), true, 'remote playlists are directly in sidebar');
  assert.equal(await page.locator('.listen-workspace .netease-collection').count(), 0, 'right pane never renders playlist directory');
  assert.equal(await nav('混合歌单').getAttribute('aria-current'), 'page', 'loading sidebar preserves ordinary selection');
  assert.equal(await page.locator('.netease-tracks').count(), 0, 'loading sidebar does not open remote songs');
  assert.equal(await calls('playlist_detail'), 0, 'sidebar loading does not request any songs');
  await page.waitForFunction(() => document.querySelector('.netease-collection')?.draggable);
  if (process.env.KILIKILI_VISIBILITY_ONLY === '1') {
    await verifyNeteaseVisibility({ app, page, capture, calls, media });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ result: 'passed', packaged, checks: ['account-scoped playlist visibility, metadata pagination, cancel, save failure, refresh/reload, playback continuity, visible-only ordering and small-window zoom'], output }, null, 2));
  } else {
  const initialOrder = ['99', '102', '103', '104', '105', '106', '107', '108'];
  assert.deepEqual(await collectionIds(), initialOrder);
  const drag = async (from, to, after, cancel = false, screenshot = false) => {
    const list = await page.locator('.netease-collections-tile').count() === 0;
    await collection(from).scrollIntoViewIfNeeded();
    const source = await collection(from).boundingBox();
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2, { steps: 5 });
    await collection(to).scrollIntoViewIfNeeded();
    const target = await collection(to).boundingBox();
    const x = target.x + target.width * (list ? .5 : after ? .8 : .2);
    const y = target.y + target.height * (list ? after ? .8 : .2 : .3);
    await page.mouse.move(x, y, { steps: 15 });
    await page.mouse.move(x + 1, y + 1, { steps: 3 });
    await page.waitForSelector(after ? '.collection-drop-after' : '.collection-drop-before');
    if (screenshot) await capture('collections-drag-marker');
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('.dragging-collection,.collection-drop-before,.collection-drop-after'));
  };
  const detailsBeforeDrag = await calls('playlist_detail'), streamsBeforeDrag = await calls('song_url_v1');
  await drag(99, 108, true, false, true);
  const savedOrder = ['102', '103', '104', '105', '106', '107', '108', '99'];
  assert.deepEqual(await collectionIds(), savedOrder, 'real cross-row drag inserts after target');
  await drag(99, 102, false, true);
  assert.deepEqual(await collectionIds(), savedOrder, 'Escape cancels a drag');
  await drag(108, 102, false);
  assert.deepEqual(await collectionIds(), ['108', '102', '103', '104', '105', '106', '107', '99'], 'before-target drag');
  await collection(108).focus();
  await page.keyboard.press('Alt+ArrowRight');
  assert.deepEqual(await collectionIds(), ['102', '108', '103', '104', '105', '106', '107', '99']);
  assert.equal(await collection(108).evaluate(node => node === document.activeElement), true, 'keyboard move preserves focus');
  await page.keyboard.press('Alt+ArrowLeft');
  await drag(108, 107, true);
  assert.deepEqual(await collectionIds(), savedOrder);
  assert.equal(await calls('playlist_detail'), detailsBeforeDrag, 'ordering never opens a song list');
  assert.equal(await calls('song_url_v1'), streamsBeforeDrag, 'ordering never starts playback');
  const displayButton = mode => page.getByRole('group', { name: '网易云歌单展示方式', exact: true })
    .getByRole('button', { name: { list: '封面列表', tile: '封面平铺', minimal: '极简列表' }[mode], exact: true });
  let settingsAccountReads = 0;
  const changeDisplay = async mode => {
    const before = await calls('login_status');
    await button('设置').click();
    await button('退出网易云音乐账号').waitFor();
    await page.waitForFunction(() => !document.querySelector('[aria-label="刷新网易云音乐账号状态"]').disabled);
    const after = await calls('login_status');
    settingsAccountReads += after - before;
    await displayButton(mode).click();
    await button('返回主页面').click();
    await page.locator(`.netease-collections-${mode}`).waitFor();
    assert.equal(await calls('login_status'), after, 'display change itself never refreshes account');
  };
  const accountBeforeDisplay = await calls('login_status'), collectionsBeforeDisplay = await calls('user_playlist');
  await changeDisplay('list');
  await checkSidebarRows();
  assert.deepEqual(await collectionIds(), savedOrder, 'switch to list preserves order');
  const listBounds = await page.locator('.netease-collection').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, height: rect.height };
  }));
  assert.ok(listBounds.every((rect, index) => rect.x === listBounds[0].x && rect.height < 100 &&
    (!index || rect.y > listBounds[index - 1].y)), 'list uses compact vertical rows');
  await collection(108).scrollIntoViewIfNeeded();
  await page.waitForFunction(() => !document.querySelector('[data-collection-id="108"] img'));
  assert.equal(await collection(108).locator('.netease-collection-cover svg').count(), 1, 'broken remote cover uses fallback');
  assert.equal(await collection(107).locator('.netease-collection-cover svg').count(), 1, 'missing remote cover uses fallback');
  await capture('collections-list-desktop');
  await drag(99, 102, false);
  assert.deepEqual(await collectionIds(), initialOrder, 'list uses vertical before midpoint');
  await drag(99, 108, true);
  assert.deepEqual(await collectionIds(), savedOrder, 'list uses vertical after midpoint');
  await collection(99).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowDown');
  assert.deepEqual(await collectionIds(), savedOrder, 'list keyboard ordering retains focus');
  await changeDisplay('minimal');
  await checkSidebarRows();
  assert.deepEqual(await collectionIds(), savedOrder, 'minimal preserves remote order');
  assert.equal(await page.locator('.netease-collection-cover, .netease-collection img').count(), 0, 'minimal never renders remote covers');
  assert.equal(await collection(99).locator(':scope > svg').count(), 1, 'minimal retains familiar playlist icon');
  await drag(99, 102, false);
  assert.deepEqual(await collectionIds(), initialOrder, 'minimal uses vertical before midpoint');
  await drag(99, 108, true);
  assert.deepEqual(await collectionIds(), savedOrder, 'minimal uses vertical after midpoint');
  await collection(99).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowDown');
  assert.deepEqual(await collectionIds(), savedOrder);
  await capture('collections-minimal-desktop');
  await changeDisplay('tile');
  assert.deepEqual(await collectionIds(), savedOrder, 'list reorder preserved in tile');
  assert.equal(await calls('login_status'), accountBeforeDisplay + settingsAccountReads, 'only account settings reads status; view changes never re-read account');
  assert.equal(await calls('user_playlist'), collectionsBeforeDisplay, 'view changes never re-read directory');
  assert.equal(await calls('playlist_detail'), detailsBeforeDrag, 'view changes never read songs');
  assert.equal(await calls('song_url_v1'), streamsBeforeDrag, 'view changes never restart playback');
  await button('刷新网易云账号').click();
  await collection(99).waitFor();
  assert.deepEqual(await collectionIds(), savedOrder, 'refresh preserves saved order');
  await capture('collections-desktop');
  await button('网易云歌单下一页').click();
  await page.getByRole('button').filter({ hasText: '第二页歌单' }).waitFor();
  assert.deepEqual(await collectionIds(), ['100', '101'], 'remote page membership unchanged');
  await button('网易云歌单上一页').click();
  await collection(99).waitFor();
  assert.deepEqual(await collectionIds(), savedOrder, 'page round trip preserves order');
  await collection(99).click();
  await page.getByRole('grid', { name: '网易云歌曲列表' }).waitFor();
  assert.equal(await collection(99).getAttribute('aria-current'), 'page');
  assert.equal(await nav('混合歌单').getAttribute('aria-current'), null, 'remote and ordinary never both selected');
  assert.equal(await page.locator('.listen-workspace .netease-collection').count(), 0);
  assert.equal(await page.locator('.netease-tracks tbody tr').count(), 50);
  const remoteRow = id => page.locator(`.netease-tracks tr[data-track-url="kilikili-netease:${id}"]`);
  await collection(102).click();
  await page.getByRole('heading', { name: '排序歌单 102', exact: true }).waitFor();
  await remoteRow(2001).waitFor();
  assert.equal(await remoteRow(1).count(), 0, 'clicking another sidebar playlist replaces right-hand songs');
  assert.equal(await collection(102).getAttribute('aria-current'), 'page');
  assert.equal(await collection(99).getAttribute('aria-current'), null);
  const beforeCachedReturn = await calls('playlist_detail');
  await collection(99).click();
  await remoteRow(1).waitFor();
  assert.equal(await calls('playlist_detail'), beforeCachedReturn, 'sidebar switches reuse cached songs');
  await nav('我喜欢的').click();
  assert.equal(await button('灵感模式').isDisabled(), true, 'empty ordinary playlist disables inspiration');
  await collection(99).click();
  await remoteRow(1).waitFor();
  await page.locator('.netease-page').evaluate(node => { node.scrollTop = 300; });
  await verifyInspiration('netease-playlist-99', Array.from({ length: 50 }, (_, index) => `kilikili-netease:${index + 1}`),
    'playlist', ['horizontal', 'vertical', 'diagonal', 'vortex']);
  assert.equal(await collection(99).getAttribute('aria-current'), 'page', 'exit returns to selected remote playlist, not empty ordinary playlist');
  await page.locator('.listen-sidebar-scroll').evaluate(node => { node.scrollTop = 0; });
  await capture('sidebar-playlist-songs');
  const collectInto = async id => {
    await page.getByRole('dialog').getByRole('combobox').selectOption(id);
    await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
  };
  const localSongs = async id => (await page.evaluate(() => window.shengban.loadLibrary()))
    .playlists.find(list => list.id === id).tracks;
  const streamsBeforeSelection = await calls('song_url_v1');
  assert.equal(await remoteRow(1).getByRole('img', { name: '来自网易云音乐', exact: true }).count(), 1);
  await remoteRow(1).locator('.track-title-name > span').click();
  await remoteRow(3).locator('.track-title-name > span').click({ modifiers: ['Shift'] });
  assert.equal(await page.locator('.netease-tracks tr[aria-selected="true"]').count(), 3);
  await button('将所选歌曲加入歌单').click();
  await collectInto('favorites');
  assert.deepEqual((await localSongs('favorites')).map(track => track.url), [1, 2, 3].map(id => `kilikili-netease:${id}`));
  await button('取消选择').click();
  await remoteRow(4).click({ button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: '重命名歌曲', exact: true }).count(), 0, 'no fake remote mutations');
  assert.equal(await page.getByRole('menuitem', { name: '移入回收站', exact: true }).count(), 0);
  await page.getByRole('menuitem', { name: '加入其他歌单', exact: true }).click();
  await collectInto('favorites');
  assert.equal((await localSongs('favorites')).length, 4);
  await remoteRow(5).locator('.track-title-name > span').click();
  await remoteRow(6).locator('.track-title-name > span').click({ modifiers: ['Control'] });
  assert.equal(await page.locator('.netease-tracks tr[aria-selected="true"]').count(), 2);
  const dragSongs = async target => {
    await remoteRow(5).scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();
    const from = await remoteRow(5).locator('.track-title-name > span').boundingBox(), to = await target.boundingBox();
    await page.mouse.move(from.x + 4, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + from.height / 2, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
    await page.mouse.move(to.x + to.width / 2 + 1, to.y + to.height / 2);
    await page.waitForSelector('.playlist-drop-target');
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('.playlist-drop-target'));
  };
  await dragSongs(nav('我喜欢的'));
  assert.deepEqual((await localSongs('favorites')).map(track => track.url), [1, 2, 3, 4, 5, 6].map(id => `kilikili-netease:${id}`));
  await dragSongs(nav('我喜欢的'));
  assert.equal((await localSongs('favorites')).length, 6, 'repeat multi-drag deduplicates');
  assert.equal(await remoteRow(5).count(), 1, 'remote copy leaves source intact');
  const trash = page.locator('.playlist-links > button[title="回收站"]');
  await remoteRow(5).scrollIntoViewIfNeeded();
  const trashFrom = await remoteRow(5).locator('.track-title-name > span').boundingBox(), trashTo = await trash.boundingBox();
  await page.mouse.move(trashFrom.x + 4, trashFrom.y + trashFrom.height / 2);
  await page.mouse.down();
  await page.mouse.move(trashFrom.x + 20, trashFrom.y + trashFrom.height / 2, { steps: 5 });
  await page.mouse.move(trashTo.x + trashTo.width / 2, trashTo.y + trashTo.height / 2, { steps: 15 });
  await page.mouse.move(trashTo.x + trashTo.width / 2 + 1, trashTo.y + trashTo.height / 2);
  assert.equal(await page.locator('.playlist-drop-target').count(), 0, 'remote songs cannot be removed through local trash');
  await page.mouse.up();
  assert.equal((await page.evaluate(() => window.shengban.loadLibrary())).trash.length, 0);
  await remoteRow(5).focus();
  await page.keyboard.press('Control+a');
  assert.equal(await page.locator('.netease-tracks tr[aria-selected="true"]').count(), 50);
  assert.equal(await button('全选当前页歌曲').isDisabled(), true);
  await page.locator('.netease-page').evaluate(node => { node.scrollTop = 700; });
  const sticky = await page.locator('.playlist-toolbar').boundingBox(), scroller = await page.locator('.netease-page').boundingBox();
  assert.ok(Math.abs(sticky.y - scroller.y) < 2, 'remote bulk toolbar stays frozen during scroll');
  await capture('songs-selected-shared-toolbar');
  await button('网易云歌曲下一页').click();
  await remoteRow(51).waitFor();
  assert.equal(await page.locator('.netease-tracks tr[aria-selected="true"]').count(), 0, 'pagination resets selection');
  await button('网易云歌曲上一页').click();
  await remoteRow(1).waitFor();
  await page.getByRole('textbox', { name: '筛选当前页歌曲', exact: true }).fill('网易歌曲 50');
  assert.equal(await page.locator('.netease-tracks tbody tr').count(), 1);
  await page.getByRole('textbox', { name: '筛选当前页歌曲', exact: true }).fill('');
  assert.equal(await calls('song_url_v1'), streamsBeforeSelection, 'selection and collecting never starts playback');
  const firstDetails = await calls('playlist_detail'), firstSongs = await calls('song_detail');
  await nav('混合歌单').click();
  await app.evaluate(() => { globalThis.neteaseQA.detailDelay = 1200; });
  await collection(99).click();
  assert.equal(await page.getByRole('grid', { name: '网易云歌曲列表' }).isVisible(), true, 'cached rows render without a loading screen');
  assert.equal(await page.getByText('正在读取歌曲', { exact: true }).count(), 0);
  assert.equal(await calls('playlist_detail'), firstDetails, 'revisit does not read playlist again');
  assert.equal(await calls('song_detail'), firstSongs);
  await button('网易云歌曲下一页').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 51', { exact: true }).waitFor();
  const secondPageDetails = await calls('playlist_detail');
  await button('网易云歌曲上一页').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1', { exact: true }).waitFor();
  await button('网易云歌曲下一页').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 51', { exact: true }).waitFor();
  assert.equal(await calls('playlist_detail'), secondPageDetails, 'cached pagination avoids repeated reads');
  await verifyInspiration('netease-playlist-99', Array.from({ length: 50 }, (_, index) => `kilikili-netease:${index + 51}`), 'playlist-page-2');
  const accountReads = await calls('login_status'), collectionReads = await calls('user_playlist');
  await nav('混合歌单').click();
  assert.equal(await page.locator('.netease-tracks').count(), 0, 'inactive page retains no song table DOM');
  await page.locator('.netease-collection').first().waitFor();
  assert.equal(await calls('login_status'), accountReads, 'returning does not re-read account');
  assert.equal(await calls('user_playlist'), collectionReads, 'returning does not re-read collection directory');
  await collection(99).click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1', { exact: true }).waitFor();
  assert.equal(await calls('playlist_detail'), secondPageDetails, 'local navigation retains remote page cache');
  await app.evaluate(() => { globalThis.neteaseQA.playlistName = '已更新的网易歌单'; });
  await button('刷新网易云歌曲列表').click();
  assert.equal(await page.getByRole('grid', { name: '网易云歌曲列表' }).isVisible(), true, 'refresh keeps existing rows visible');
  await page.getByRole('heading', { name: '已更新的网易歌单', exact: true }).waitFor();
  assert.equal(await calls('playlist_detail'), secondPageDetails + 1);
  await app.evaluate(() => { globalThis.neteaseQA.failDetails = true; });
  await button('刷新网易云歌曲列表').click();
  await page.getByRole('alert').filter({ hasText: '网易云请求失败' }).waitFor();
  assert.equal(await page.locator('.netease-tracks tbody tr').count(), 50, 'failed refresh retains last usable rows');
  await app.evaluate(() => {
    globalThis.neteaseQA.failDetails = false; globalThis.neteaseQA.detailDelay = 0; globalThis.neteaseQA.playlistName = '我的网易歌单';
  });
  await button('重试网易云歌曲读取').click();
  await page.getByRole('heading', { name: '我的网易歌单', exact: true }).waitFor();
  await button('网易云歌曲下一页').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 51', { exact: true }).waitFor();
  await button('导入到我的歌单').click();
  await page.getByRole('status').filter({ hasText: '已导入 501 首' }).waitFor();
  assert.equal(await nav('我的网易歌单 (1/2)').count(), 1);
  assert.equal(await nav('我的网易歌单 (2/2)').count(), 1);
  const library = await page.evaluate(() => window.shengban.loadLibrary());
  assert.deepEqual(library.playlists.filter(list => list.id.startsWith('netease-')).map(list => list.tracks.length), [500, 1]);
  assert.ok(!JSON.stringify(library.playlists.filter(list => list.id.startsWith('netease-'))).includes('qa.wav'));
  await page.getByRole('combobox', { name: '搜索来源' }).click();
  await page.getByRole('option', { name: '网易云', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索网易云音乐' }).fill('网易测试');
  await button('搜索').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1001', { exact: true }).waitFor();
  await button('网易云下一页').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1031', { exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.netease-tracks img')].every(img => img.complete && img.naturalWidth > 0));
  await capture('search-desktop');
  await verifyInspiration('netease-search', Array.from({ length: 30 }, (_, index) => `kilikili-netease:${index + 1031}`), 'search-page-2');
  await page.getByRole('textbox', { name: '搜索网易云音乐' }).fill('空结果');
  await button('搜索').click();
  await page.getByRole('heading', { name: '搜索：空结果', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('button[aria-label="灵感模式"]')?.disabled);
  assert.equal(await page.locator('.inspiration-workspace').count(), 0, 'empty remote results never fall back to ordinary songs');
  await page.getByRole('textbox', { name: '搜索网易云音乐' }).fill('网易测试');
  await button('搜索').click();
  await remoteRow(1001).waitFor();
  await button('网易云下一页').click();
  await remoteRow(1031).waitFor();
  const beforeLocal = await calls('song_url_v1');
  await remoteRow(1031).hover();
  await button('播放网易云歌曲：网易歌曲 1031').click();
  await button('暂停').waitFor();
  for (let i = 0; i < 150 && !((await media())?.time > .25); i++) await page.waitForTimeout(100);
  const started = await media();
  assert.equal(started.paused, false);
  assert.ok(started.url.includes('remote-audio.html'));
  assert.ok(started.time > 0);
  assert.equal(started.duration, 40);
  assert.ok(started.src.startsWith('file:///'), 'NetEase playback reads the existing local audio file');
  assert.equal(await calls('song_url_v1'), beforeLocal, 'local hit makes no stream API request, even when remote endpoint would be rate limited');
  await page.getByRole('img', { name: '网易云本地文件播放' }).waitFor();
  assert.equal(await page.evaluate(() => globalThis.neteaseStates.at(-1).url), 'kilikili-netease:1031', 'public identity never leaks filesystem URLs');
  await remoteRow(1040).hover();
  await button('播放网易云歌曲：网易歌曲 1040').click();
  await button('暂停').waitFor();
  assert.ok((await media()).src.startsWith('https:'), 'missing local file falls back to online audio');
  await app.evaluate(() => { globalThis.neteaseQA.streamDelay = 700; });
  await remoteRow(1032).hover();
  await button('播放网易云歌曲：网易歌曲 1032').click();
  await page.waitForTimeout(100);
  await remoteRow(1031).hover();
  await button('播放网易云歌曲：网易歌曲 1031').click();
  await button('暂停').waitFor();
  await page.waitForTimeout(900);
  assert.equal(await page.locator('.now-playing-title').textContent(), '网易歌曲 1031', 'late remote resolution cannot replace a newer local track');
  assert.ok((await media()).src.startsWith('file:///'));
  await app.evaluate(() => { globalThis.neteaseQA.streamDelay = 0; });
  await button('当前歌曲更多操作').click();
  const menu = page.getByRole('menu');
  assert.equal(await menu.getByRole('menuitem').count(), 3);
  assert.equal(await menu.getByRole('menuitem', { name: '查看网易云评论', exact: true }).count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await button('B站评论').count(), 0);
  assert.equal(await button('屏幕全屏').isDisabled(), true);
  await remoteRow(1035).hover();
  await button('下一首播放：网易歌曲 1035').click();
  await button('下一首').click();
  await page.waitForFunction(() => document.querySelector('.now-playing-title')?.textContent === '网易歌曲 1035');
  await button('暂停').waitFor();
  assert.ok((await media()).src.startsWith('https:'), 'undecodable local candidate falls back to official remote audio');
  assert.deepEqual(await readFile(neteaseCorruptPath), Buffer.alloc(256, 7), 'failed local playback never modifies a user download');
  await button('歌曲操作：网易歌曲 1035').click();
  await page.getByRole('menuitem', { name: '加入其他歌单', exact: true }).click();
  await page.getByRole('dialog').getByRole('combobox').selectOption('mixed');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await button('定位正在播放的歌曲').click();
  await page.waitForFunction(() => {
    const row = document.querySelector('tr[data-track-url="kilikili-netease:1035"]');
    return row?.getAttribute('aria-selected') === 'false' && document.activeElement === row;
  });
  assert.equal(await nav('混合歌单').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('tr[data-track-url="kilikili-netease:1035"]').getByRole('img', { name: '来自网易云音乐', exact: true }).count(), 1);
  assert.equal(await page.locator('tr[data-track-url*="bilibili.com"]').getByRole('img', { name: '来自B站', exact: true }).count(), 1);
  assert.equal((await media()).paused, false);
  // A remote song shares transport and automatic completion with local and Bilibili songs.
  await button('播放第 2 首歌曲').click();
  await button('暂停').waitFor();
  assert.ok((await media()).url.includes('local-audio.html'));
  await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().includes('/local-audio.html'));
    await wc.executeJavaScript('document.querySelector("audio").currentTime = 39.9');
  });
  await page.waitForFunction(() => document.querySelector('.now-playing-title')?.textContent === '网易歌曲 1035');
  await button('暂停').waitFor();
  assert.ok((await media()).url.includes('remote-audio.html'));
  await button('播放第 1 首歌曲').click();
  await button('暂停').waitFor();
  await page.waitForFunction(() => document.querySelector('.now-playing-title')?.textContent?.includes('Capture test'));
  await button('播放第 3 首歌曲').click();
  await button('暂停').waitFor();
  // Slider updates transport once at commit, not at every drag event.
  const seek = page.getByRole('slider', { name: '播放进度', exact: true });
  await seek.focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(300);
  // Select another search song before the ended track advances.
  await collection(99).click();
  await page.getByRole('textbox', { name: '搜索网易云音乐' }).fill('网易测试');
  await button('搜索').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1001', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.neteaseQA.unavailable = true; });
  await remoteRow(1001).hover();
  await button('播放网易云歌曲：网易歌曲 1001').click();
  await page.getByRole('status').filter({ hasText: '暂不可播放' }).waitFor();
  assert.equal(await page.getByRole('region', { name: '网易云音乐', exact: true }).isVisible(), true);
  await app.evaluate(() => { globalThis.neteaseQA.unavailable = false; });
  await remoteRow(1002).hover();
  await button('播放网易云歌曲：网易歌曲 1002').click();
  await button('暂停').waitFor();
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.33');
  await page.waitForTimeout(400);
  assert.ok(Math.abs((await media()).volume - .33) < .01);
  await button('设置').click();
  const localSettings = page.getByRole('region', { name: '网易云音乐下载文件夹', exact: true });
  await localSettings.scrollIntoViewIfNeeded();
  await page.getByRole('switch', { name: '优先使用网易云本地音乐', exact: true }).waitFor();
  await button('重新扫描').click();
  await page.waitForFunction(() => document.querySelector('[aria-labelledby="settings-netease-local-title"]')?.textContent?.includes('1 首可匹配'));
  assert.equal(await page.evaluate(() => document.querySelector('[aria-labelledby="settings-netease-local-title"]').textContent.includes('NCM')), true);
  await capture('local-settings-desktop');
  await page.getByRole('switch', { name: '优先使用网易云本地音乐', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="优先使用网易云本地音乐"]')?.getAttribute('aria-checked') === 'false');
  assert.equal((await page.evaluate(() => window.shengban.neteaseLocalStatus())).enabled, false);
  await page.getByRole('switch', { name: '优先使用网易云本地音乐', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="优先使用网易云本地音乐"]')?.getAttribute('aria-checked') === 'true');
  const configuredDirectory = (await page.evaluate(() => window.shengban.neteaseLocalStatus())).directories[0];
  await button(`移除音乐文件夹：${configuredDirectory}`).click();
  await page.waitForFunction(() => document.querySelector('[aria-labelledby="settings-netease-local-title"]')?.textContent?.includes('0 首可匹配'));
  await app.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
  }, neteaseDirectory);
  await button('添加文件夹').click();
  await page.waitForFunction(() => document.querySelector('[aria-labelledby="settings-netease-local-title"]')?.textContent?.includes('1 首可匹配'));
  await button('返回主页面').click();
  await remoteRow(1001).hover();
  await button('播放网易云歌曲：网易歌曲 1001').click();
  await button('暂停').waitFor();
  // The indexed local ID remains available through the playlist page after settings/rescan.
  await button('网易云下一页').click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1031', { exact: true }).waitFor();
  const afterScanCalls = await calls('song_url_v1');
  await remoteRow(1031).hover();
  await button('播放网易云歌曲：网易歌曲 1031').click();
  await button('暂停').waitFor();
  assert.ok((await media()).src.startsWith('file:///'));
  assert.equal(await calls('song_url_v1'), afterScanCalls);
  const localVolume = page.getByRole('slider', { name: '音量', exact: true });
  await localVolume.fill('0.33');
  await page.waitForTimeout(300);
  assert.ok(Math.abs((await media()).volume - .33) < .01, 'local NetEase uses shared volume control');
  const localSeek = page.getByRole('slider', { name: '播放进度', exact: true });
  await localSeek.fill('20');
  await localSeek.dispatchEvent('pointerup');
  await page.waitForTimeout(400);
  assert.ok((await media()).time >= 19 && (await media()).time < 23, 'local NetEase uses shared seek control');
  await button('设置').click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name: '深色', exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(600, 480);
  });
  await page.waitForTimeout(300);
  await button('返回主页面').click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  if (await button('关闭提示').count()) await button('关闭提示').click();
  await page.locator('.netease-page').evaluate(node => { node.scrollTop = 350; });
  assert.ok(await page.locator('.netease-tracks .track-title-name').first().evaluate(node => node.getBoundingClientRect().width > 35));
  await capture('search-small-zoom');
  await button('设置').click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1');
  await button('返回主页面').click();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(1250, 820);
  });
  await page.reload();
  await page.waitForSelector('.mode-switch button:enabled');
  await page.getByText('网易测试账号', { exact: true }).first().waitFor();
  assert.equal(await nav('我的网易歌单 (1/2)').count(), 1);
  await collection(99).waitFor();
  assert.deepEqual(await collectionIds(), savedOrder, 'renderer reload restores order');
  await collection(99).click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.neteaseQA.detailDelay = 1000; });
  await button('网易云歌曲下一页').click();
  await button('退出网易云登录').click();
  await page.getByText('尚未登录网易云', { exact: true }).waitFor();
  await page.waitForTimeout(1300);
  assert.equal(await page.locator('.netease-tracks').count(), 0, 'late private response cannot reappear after logout');
  assert.equal(await button('灵感模式').isDisabled(), true, 'logout clears private inspiration candidates');
  const afterLogout = await calls('playlist_detail');
  await assert.rejects(readFile(path.join(profile, 'netease-auth.json')), /ENOENT/);
  await button('扫码登录').click();
  await page.getByText('网易测试账号', { exact: true }).first().waitFor();
  await collection(99).waitFor();
  assert.deepEqual(await collectionIds(), savedOrder, 'same-account login keeps ordering');
  await collection(99).click();
  await page.locator('.netease-tracks').getByText('网易歌曲 1', { exact: true }).waitFor();
  assert.equal(await calls('playlist_detail'), afterLogout + 1, 'logout clears cached song metadata');
  await nav('混合歌单').click();
  await app.evaluate(() => { globalThis.neteaseQA.account = 43; });
  await button('刷新网易云账号').click();
  await collection(99).waitFor();
  await page.waitForFunction(() => document.querySelector('.netease-collection')?.draggable);
  assert.deepEqual(await collectionIds(), initialOrder, 'different account does not inherit order');
  await collection(99).focus();
  await page.keyboard.press('Alt+ArrowRight');
  await app.evaluate(() => { globalThis.neteaseQA.account = 42; });
  await button('刷新网易云账号').click();
  await collection(99).waitFor();
  await page.waitForFunction(() => document.querySelector('.netease-collection')?.draggable);
  assert.deepEqual(await collectionIds(), savedOrder, 'returning account restores its own order');
  await button('设置').click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(600, 480);
  });
  await button('返回主页面').click();
  await page.locator('.listen-sidebar-scroll').evaluate(node => { node.scrollTop = 0; });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await page.locator('.netease-collections').evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return [...node.children].every(child => {
      const card = child.getBoundingClientRect();
      return card.width > 0 && card.left >= bounds.left - 1 && card.right <= bounds.right + 1;
    });
  }), true, 'small-window cards remain inside the collection grid');
  await page.locator('.netease-collection').first().scrollIntoViewIfNeeded();
  await capture('collections-small-zoom');
  await changeDisplay('list');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await checkSidebarRows();
  await page.locator('.netease-collection').first().scrollIntoViewIfNeeded();
  await capture('collections-list-small-zoom');
  await changeDisplay('minimal');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await checkSidebarRows();
  await page.locator('.netease-collection').first().scrollIntoViewIfNeeded();
  await capture('collections-minimal-small-zoom');
  await button('设置').click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1');
  await button('返回主页面').click();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(1250, 820);
  });
  await nav('混合歌单').click();
  await page.waitForTimeout(350);
  await app.close(); app = null;
  const workspace = JSON.parse(await readFile(path.join(profile, 'workspace.json'), 'utf8'));
  await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ ...workspace, mode: 'karaoke' }));
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.firstWindow();
  page = undefined;
  for (let attempt = 0; !page && attempt < 150; attempt++) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page);
  page.on('pageerror', error => errors.push(error.message));
  await installFixture();
  await page.waitForSelector('.mode-switch button:enabled');
  await button('听歌').click();
  await collection(99).waitFor();
  await page.locator('.netease-collections-minimal').waitFor();
  assert.deepEqual(await collectionIds(), savedOrder, 'full process restart restores saved order');
  assert.deepEqual(await page.evaluate(() => window.shengban.loadPlaylistDisplay()), { local: 'list', netease: 'minimal' },
    'full process restart restores independent display settings');
  await capture('collections-restarted');
  await verifyNeteaseVisibility({ app, page, capture, calls, media });
  await app.close(); app = null;
  const visibilityWorkspace = JSON.parse(await readFile(path.join(profile, 'workspace.json'), 'utf8'));
  await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ ...visibilityWorkspace, mode: 'karaoke' }));
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await installFixture();
  await page.waitForSelector('.mode-switch button:enabled');
  await button('听歌').click();
  await collection(100).waitFor();
  assert.deepEqual(await collectionIds(), ['100', '99'], 'selected sidebar entries persist after a full process restart');
  assert.deepEqual(await page.evaluate(() => window.shengban.loadNeteaseVisibility('43')), ['102'], 'other account selection also survives restart');
  await capture('playlist-visibility-restarted');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'QR cancellation, scanning, real Windows encrypted storage, account playlist pages and logout',
    '501-song complete import split and persistence', 'search pagination, play/next/collect',
    'real HTML audio output and shared transport', 'local -> NetEase completion and Bilibili transitions',
    'current song location preserved', 'unavailable-song permissions without video fallback',
    '600x480 at 150% zoom and dark theme', 'reload restores library and encrypted session',
    'instant cached revisits and pagination without repeated requests',
    'local navigation retains data without hidden song DOM or account re-reads',
    'explicit refresh retains rows; failures retain cached rows and retry',
    'logout clears metadata and rejects late private UI updates',
    'link form removed; physical cross-row before/after drag with insertion markers and Escape cancellation',
    'keyboard ordering and focus, no song reads or playback changes during drag',
    'remote pagination preserved; account-specific order survives refresh, login, reload and full process restart',
    'existing NetEase local audio preferred without stream API calls despite rate limiting',
    'missing/corrupt local audio falls back without changing files; rapid online/local switches reject stale results',
    'local index scan, folder removal/addition, enable switch, NCM status, real tag parsing and shared seek/volume',
    'cover tile/list/minimal switching without account/song reads, cover fallbacks, physical vertical ordering, keyboard and restart persistence',
    'shared selection, Shift/Ctrl/Ctrl+A, sticky toolbar, context/ellipsis collection and current-page filter',
    'remote single/multi drag into local playlists, duplicate protection, rejected trash and page selection reset',
    'NetEase/Bilibili origins retained in ordinary playlists and local playback',
    'all remote playlists directly in left sidebar; right pane only songs; exclusive selection and lazy song reads',
    'NetEase playlist/search inspiration with empty ordinary playlist, four styles, current-page identities and exact queue playback',
    'inspiration exit preserves remote page and scroll; no re-read/import/audio on entry; empty search and logout clear candidates',
    'secondary playlist picker: search, cross-page selection, all/none, cancel, failure recovery, new hidden playlists, account isolation and full restart persistence',
    'hiding playing playlist preserves real audio and queue; visible-only ordering and compact high-zoom layout',
  ], output }, null, 2));
  }
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  if (app) console.log(JSON.stringify(await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().includes('/remote-audio.html'));
    return { states: await webContents.getAllWebContents().find(wc => /^(https?:|file:)/.test(wc.getURL()) && !wc.getURL().endsWith('#taskbar-popup') && !wc.getURL().includes('/remote-audio.html'))?.executeJavaScript('globalThis.neteaseStates'),
      remote: wc && { url: wc.getURL(), media: await wc.executeJavaScript('({duration:document.querySelector("audio").duration,time:document.querySelector("audio").currentTime,error:document.querySelector("audio").error?.message,paused:document.querySelector("audio").paused,ready:document.querySelector("audio").readyState,network:document.querySelector("audio").networkState,buffered:document.querySelector("audio").buffered.length})') } };
  }).catch(() => null), null, 2));
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
