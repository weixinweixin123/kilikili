import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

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
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1, playlists: [
  { id: 'favorites', name: '我喜欢的', tracks: [] },
  { id: 'mixed', name: '混合歌单', tracks: [
    { url: 'BV17x411w7KC', title: 'B站测试' },
    { url: `kilikili-local:${createHash('sha256').update(path.resolve(localPath).toLowerCase()).digest('hex').slice(0, 32)}`,
      kind: 'local', localPath, title: '本地测试', artist: 'QA' },
  ] },
], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'mixed', playMode: 'order', queue: null,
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
  await app.evaluate(async ({ app, session }, input) => {
    const require = process.mainModule.require;
    const path = require('node:path');
    const fixture = globalThis.neteaseQA = { calls: [], qr: 801, unavailable: false };
    const song = id => ({ id, name: `网易歌曲 ${id}`, ar: [{ name: '测试歌手' }], dt: 40000,
      al: { picUrl: 'https://p1.music.126.net/qa.png' } });
    const ok = body => Promise.resolve({ body: { code: 200, ...body } });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => {
      const api = {
        login_status: input => ok({ data: { profile: input.cookie.includes('MUSIC_U=qa-only')
          ? { userId: 42, nickname: '网易测试账号', avatarUrl: 'https://p1.music.126.net/qa.png' } : null } }),
        login_qr_key: () => ok({ data: { unikey: 'qa-private-key' } }),
        login_qr_create: () => ok({ data: { qrimg: `data:image/png;base64,${input.cover}` } }),
        login_qr_check: () => ok({ code: fixture.qr, cookie: 'MUSIC_U=qa-only' }),
        user_playlist: input => ok({ more: !input.offset, playlist: [{ id: input.offset ? 100 : 99, name: input.offset ? '第二页歌单' : '我的网易歌单',
          coverImgUrl: 'https://p1.music.126.net/qa.png', trackCount: 501, creator: { nickname: '网易测试账号' } }] }),
        cloudsearch: input => {
          if (input.keywords === '空结果') return ok({ result: { songs: [], songCount: 0 } });
          return ok({ result: { songs: Array.from({ length: Math.min(30, 65 - input.offset) }, (_, index) => song(1001 + input.offset + index)), songCount: 65 } });
        },
        playlist_detail: input => ok({ playlist: { id: Number(input.id), name: '我的网易歌单',
          trackIds: Array.from({ length: 501 }, (_, index) => ({ id: index + 1 })) } }),
        song_detail: input => ok({ songs: input.ids.split(',').map(id => song(Number(id))).reverse() }),
        song_url_v1: input => ok({ data: [{ id: Number(input.id), code: fixture.unavailable ? 404 : 200,
          url: fixture.unavailable ? null : 'https://m701.music.126.net/qa.wav' }] }),
      };
      return Object.fromEntries(Object.entries(api).map(([name, method]) => [name, input => {
        fixture.calls.push({ name, offset: input.offset, id: input.id });
        return method(input);
      }]));
    };
    await session.defaultSession.protocol.handle('https', request => {
      const url = new URL(request.url);
      if (url.hostname.endsWith('.music.126.net')) {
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
  const button = name => page.getByRole('button', { name, exact: true });
  const nav = name => page.locator(`.playlist-links > button[title="${name}"]`);
  const cloud = () => page.locator('.netease-nav').click();
  const media = () => app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /\/(?:remote|local)-audio.html/.test(wc.getURL()));
    return source?.executeJavaScript('({time:document.querySelector("audio").currentTime,paused:document.querySelector("audio").paused,duration:document.querySelector("audio").duration,volume:document.querySelector("audio").volume,url:location.href})');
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
  await cloud();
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
  await button('网易云下一页').click();
  await page.getByRole('button').filter({ hasText: '第二页歌单' }).waitFor();
  await button('网易云上一页').click();
  await page.locator('.netease-collection').first().click();
  await page.getByRole('table', { name: '网易云歌曲列表' }).waitFor();
  assert.equal(await page.locator('.netease-tracks tbody tr').count(), 50);
  await button('网易云下一页').click();
  await page.getByText('网易歌曲 51', { exact: true }).waitFor();
  await button('导入到我的歌单').click();
  await page.getByRole('status').filter({ hasText: '已导入 501 首' }).waitFor();
  assert.equal(await nav('我的网易歌单 (1/2)').count(), 1);
  assert.equal(await nav('我的网易歌单 (2/2)').count(), 1);
  const library = await page.evaluate(() => window.shengban.loadLibrary());
  assert.deepEqual(library.playlists.filter(list => list.id.startsWith('netease-')).map(list => list.tracks.length), [500, 1]);
  assert.ok(!JSON.stringify(library.playlists.filter(list => list.id.startsWith('netease-'))).includes('qa.wav'));
  await page.getByRole('combobox', { name: '搜索来源' }).selectOption('netease');
  await page.getByRole('textbox', { name: '搜索网易云音乐' }).fill('网易测试');
  await button('搜索').click();
  await page.getByText('网易歌曲 1001', { exact: true }).waitFor();
  await button('网易云下一页').click();
  await page.getByText('网易歌曲 1031', { exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.netease-tracks img')].every(img => img.complete && img.naturalWidth > 0));
  await capture('search-desktop');
  await button('播放网易云歌曲：网易歌曲 1031').click();
  await button('暂停').waitFor();
  for (let i = 0; i < 150 && !((await media())?.time > .25); i++) await page.waitForTimeout(100);
  const started = await media();
  assert.equal(started.paused, false);
  assert.ok(started.url.includes('remote-audio.html'));
  assert.ok(started.time > 0);
  assert.equal(started.duration, 40);
  await button('当前歌曲更多操作').click();
  const menu = page.getByRole('menu');
  assert.equal(await menu.getByRole('menuitem').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await button('B站评论').count(), 0);
  assert.equal(await button('屏幕全屏').isDisabled(), true);
  await button('下一首播放：网易歌曲 1035').click();
  await button('下一首').click();
  await page.waitForFunction(() => document.querySelector('.now-playing-title')?.textContent === '网易歌曲 1035');
  await button('暂停').waitFor();
  await button('收藏网易云歌曲：网易歌曲 1035').click();
  await page.getByRole('dialog').getByRole('combobox').selectOption('mixed');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await button('定位正在播放的歌曲').click();
  await page.waitForFunction(() => document.querySelector('tr[data-track-url="kilikili-netease:1035"]')?.getAttribute('aria-selected') === 'true');
  assert.equal(await nav('混合歌单').getAttribute('aria-current'), 'page');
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
  await cloud();
  await page.getByRole('textbox', { name: '搜索网易云音乐' }).fill('网易测试');
  await button('搜索').click();
  await page.getByText('网易歌曲 1001', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.neteaseQA.unavailable = true; });
  await button('播放网易云歌曲：网易歌曲 1001').click();
  await page.getByRole('status').filter({ hasText: '暂不可播放' }).waitFor();
  assert.equal(await page.getByRole('region', { name: '网易云音乐', exact: true }).isVisible(), true);
  await app.evaluate(() => { globalThis.neteaseQA.unavailable = false; });
  await button('播放网易云歌曲：网易歌曲 1002').click();
  await button('暂停').waitFor();
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.33');
  await page.waitForTimeout(400);
  assert.ok(Math.abs((await media()).volume - .33) < .01);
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
  await button('退出网易云登录').click();
  await page.getByText('尚未登录网易云', { exact: true }).waitFor();
  await assert.rejects(readFile(path.join(profile, 'netease-auth.json')), /ENOENT/);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'QR cancellation, scanning, real Windows encrypted storage, account playlist pages and logout',
    '501-song complete import split and persistence', 'search pagination, play/next/collect',
    'real HTML audio output and shared transport', 'local -> NetEase completion and Bilibili transitions',
    'current song location preserved', 'unavailable-song permissions without video fallback',
    '600x480 at 150% zoom and dark theme', 'reload restores library and encrypted session',
  ], output }, null, 2));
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
