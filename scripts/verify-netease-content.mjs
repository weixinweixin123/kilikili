import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { mainPage, selectTestTheme } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/netease-content${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-netease-content-'));
const tracks = Array.from({ length: 6 }, (_, index) => ({ url: `kilikili-netease:${index + 1}`, kind: 'netease',
  title: `网易歌曲 ${index + 1}`, artist: '测试歌手', duration: 120,
  cover: index === 2 ? '' : `https://p1.music.126.net/${index === 1 ? 'qa-alt' : index === 3 ? 'qa-missing' : 'qa'}.png` }));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1, playlists: [
  { id: 'favorites', name: '我喜欢的', tracks: [...tracks, { url: 'https://www.bilibili.com/video/av170001/',
    title: 'B站歌曲', artist: 'QA', customTitle: true, customArtist: true, duration: 120 }] },
  { id: 'lyric-collection', name: '歌词测试歌单', tracks: [] },
], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'karaoke', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'single', queue: null,
}));
// Refresh/authentication has its own harness; keep this content fixture account stable.
await writeFile(path.join(profile, 'ui-settings.json'), JSON.stringify({ neteaseRefreshMinutes: 0 }));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5222,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
const sampleRate = 8000, duration = 120, wav = Buffer.alloc(44 + sampleRate * duration * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < sampleRate * duration; i++) wav.writeInt16LE(Math.round(Math.sin(i * Math.PI * 880 / sampleRate) * 1000), 44 + i * 2);
let app, page;
verification: try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  page = await mainPage(app);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const html = (await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8'))
    .replace('Math.min(20,', 'Math.min(120,').replace('|| 20)', '|| 120)');
  await app.evaluate(async ({ app, session, BrowserWindow, ipcMain, clipboard, nativeImage }, input) => {
    const require = process.mainModule.require, path = require('node:path');
    const qa = globalThis.contentQA = { calls: [], lyricError: false, commentError: false, emptyComments: false,
      holdLyrics: '', heldLyric: null, holdComments: '', heldComment: null, copied: '', copyFail: false };
    clipboard.writeText = text => {
      if (qa.copyFail) throw new Error('test clipboard unavailable');
      qa.copied = text;
    };
    const ok = data => ({ body: { code: 200, ...data } });
    const song = id => ({ id, name: `网易歌曲 ${id}`, ar: [{ name: '测试歌手' }], dt: 120000,
      al: { picUrl: id === 3 ? '' : `https://p1.music.126.net/${id === 2 ? 'qa-alt' : id === 4 ? 'qa-missing' : 'qa'}.png` } });
    const comment = (id, content, time = 1700000000123) => ({ commentId: id, content, time,
      user: { nickname: '网易听友', avatarUrl: 'https://p1.music.126.net/qa.png' }, likedCount: 128, replyCount: 0 });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => {
      const api = {
        login_status: () => ok({ data: { profile: { userId: 42, nickname: '网易测试账号' } } }),
        user_playlist: () => ok({ more: false, playlist: [{ id: 99, name: '网易远程歌单', trackCount: 6, creator: { nickname: 'QA' } }] }),
        playlist_detail: () => ok({ playlist: { id: 99, name: '网易远程歌单', trackIds: [1, 2, 3, 4, 5, 6].map(id => ({ id })) } }),
        song_detail: args => ok({ songs: args.ids.split(',').map(Number).map(song) }),
        song_url_v1: args => ok({ data: [{ id: Number(args.id), code: 200, url: 'https://m701.music.126.net/qa.wav' }] }),
        lyric: async args => {
          if (qa.holdLyrics === args.id) await new Promise(resolve => { qa.heldLyric = resolve; });
          if (qa.lyricError) throw new Error('private upstream failure');
          if (args.id === '3') return ok({ nolyric: true });
          if (args.id === '4') return ok({});
          if (args.id === '5') return ok({ lrc: { lyric: '没有时间标记的歌词\n仍可完整显示' } });
          return ok({ lrc: { lyric: Array.from({ length: 25 }, (_, index) => `[00:${String(index * 4).padStart(2, '0')}.000]歌曲${args.id} 第${index + 1}句`).join('\n') },
            tlyric: { lyric: '[00:00.000]First line\n[00:04.000]Second line\n[00:08.000]<script>window.lyricUnsafe=true</script>' },
            romalrc: { lyric: '[00:00.000]Dai ichi\n[00:04.000]Dai ni' } });
        },
        comment_new: async args => {
          if (qa.holdComments === args.id) await new Promise(resolve => { qa.heldComment = resolve; });
          if (qa.commentError) throw new Error('private upstream failure');
          return ok({ data: { totalCount: qa.emptyComments ? 0 : 42, hasMore: !qa.emptyComments && args.pageNo === 1,
            comments: qa.emptyComments ? [] : args.pageNo > 1 ? [comment('9002', '第二页网易云评论', 1699999999000)]
              : [{ ...comment('9007199254740993123', `歌曲${args.id} ${args.sortType === 3 ? '最新' : '热门'}网易云评论`),
                replyCount: 24, showFloorComment: { comments: [comment('9000', '网易云回复预览')] } },
              comment('9001', '<script>window.commentUnsafe=true</script>', 1700000000000)] } });
        },
        comment_floor: args => ok({ data: { totalCount: 24, hasMore: args.time === -1,
          time: args.time === -1 ? 1699999998000 : 1699999997000,
          comments: [comment(args.time === -1 ? '9003' : '9004', args.time === -1 ? '网易云楼层第一页' : '网易云楼层第二页')] } }),
      };
      return Object.fromEntries(Object.entries(api).map(([name, method]) => [name, args => {
        qa.calls.push({ name, id: args.id, pageNo: args.pageNo, cursor: args.cursor, time: args.time, root: args.parentCommentId });
        return method(args);
      }]));
    };
    ipcMain.removeHandler('library:metadata');
    ipcMain.handle('library:metadata', () => null);
    // Deterministic opaque artwork makes color bleed and stale-cover regressions observable.
    const cover = alternate => {
      const size = 256, bitmap = Buffer.alloc(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const index = (y * size + x) * 4;
        const colors = alternate ? [[44, 92, 211], [155, 78, 213], [51, 184, 157]]
          : [[232, 92, 103], [225, 173, 74], [42, 154, 148]];
        const color = colors[Math.min(2, Math.floor((x + y * .45) / 125))];
        bitmap[index] = color[2]; bitmap[index + 1] = color[1]; bitmap[index + 2] = color[0]; bitmap[index + 3] = 255;
      }
      return nativeImage.createFromBitmap(bitmap, { width: size, height: size }).toPNG();
    };
    const covers = [cover(false), cover(true)];
    await session.defaultSession.protocol.handle('https', request => {
      const url = new URL(request.url);
      if (url.hostname.endsWith('.music.126.net')) {
        if (url.pathname.endsWith('qa-missing.png')) return new Response('', { status: 404 });
        const audio = url.pathname.endsWith('.wav');
        const bytes = audio ? Buffer.from(input.wav, 'base64') : covers[url.pathname.endsWith('qa-alt.png') ? 1 : 0];
        const range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2] ? Math.min(bytes.length - 1, Number(range[2])) : bytes.length - 1;
        return new Response(bytes.subarray(start, end + 1), { status: range ? 206 : 200,
          headers: { 'content-type': audio ? 'audio/wav' : 'image/png', 'accept-ranges': 'bytes',
            'content-length': String(end - start + 1),
            ...(range ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}) } });
      }
      return new Response(input.html, { headers: { 'content-type': 'text/html' } });
    });
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(1440, 900);
  }, { wav: wav.toString('base64'), html });
  const button = name => page.getByRole('button', { name, exact: true });
  const lyrics = page.getByRole('region', { name: '网易云歌词', exact: true });
  const comments = page.getByRole('complementary', { name: '网易云评论', exact: true });
  const options = page.getByRole('dialog', { name: '歌词选项', exact: true });
  const openOptions = async () => {
    if (await options.isVisible()) return;
    await button('更多操作').click();
    await page.getByRole('menuitem', { name: '歌词选项', exact: true }).click();
  };
  const lyricOption = async name => { await openOptions(); await button(name).click(); };
  const nativeFullscreen = () => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).isFullScreen());
  const waitNativeFullscreen = async value => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await nativeFullscreen() === value) return;
      await page.waitForTimeout(50);
    }
    assert.equal(await nativeFullscreen(), value, 'native fullscreen matches lyrics mode');
  };
  const modeNames = { page: '普通歌词模式', stage: '歌词铺满（保留操作区）', screen: '歌词屏幕全屏' };
  const displayModes = page.getByRole('group', { name: '显示模式', exact: true });
  const lyricMode = async mode => {
    const control = displayModes.getByRole('button', { name: modeNames[mode], exact: true });
    assert.equal(await button(modeNames[mode]).count(), 1, 'lyrics uses a single shared display control per mode');
    assert.equal(await lyrics.getByRole('button', { name: /全屏|铺满|普通歌词模式/ }).count(), 0,
      'lyrics header never duplicates the shared footer display controls');
    await control.click();
    await page.waitForFunction(mode => document.querySelector('.lyrics-page')?.dataset.presentation === mode, mode);
    await waitNativeFullscreen(mode === 'screen');
    await page.waitForFunction(name => !document.querySelector(`[aria-label="${name}"]`)?.disabled, modeNames[mode]);
    assert.equal(await control.getAttribute('aria-pressed'), 'true', 'shared control reflects the active lyrics mode');
    assert.equal(await displayModes.locator('button[aria-pressed="true"]').filter({ has: page.locator('svg.lucide-panel-top, svg.lucide-rectangle-horizontal, svg.lucide-maximize') }).count(), 1,
      'exactly one shared presentation button is selected');
    assert.equal(await control.isVisible(), true, 'shared footer control remains visible in every lyrics mode');
    const hidden = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      return win.contentView.children.filter(view => view.webContents && view.webContents.id !== win.webContents.id)
        .every(view => !view.getVisible());
    });
    assert.equal(hidden, true, 'lyrics presentation never reveals native browser/video views');
    if (mode !== 'page') {
      await lyrics.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))));
      const top = await lyrics.evaluate(node => node.getBoundingClientRect().top - document.querySelector('.app').getBoundingClientRect().top);
      assert.ok(Math.abs(top) <= 1, 'filled lyrics starts at the window top, including small high-zoom layouts');
    }
  };
  const calls = name => app.evaluate((_, name) => globalThis.contentQA.calls.filter(call => call.name === name), name);
  const media = () => app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => /\/(?:remote-audio.html|test-source.html|video\/av170001)/.test(wc.getURL()));
    return wc?.executeJavaScript('({id:performance.timeOrigin,time:document.querySelector("audio").currentTime,paused:document.querySelector("audio").paused})');
  });
  const capture = async name => {
    await page.evaluate(() => Promise.all(document.getAnimations()
      .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {}))));
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      win.show(); win.focus();
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'));
  };
  await page.waitForSelector('.mode-switch button:enabled');
  await button('听歌').click();
  await selectTestTheme(page, '浅色');
  await button('刷新网易云账号').click();
  await page.locator('.netease-collection[data-collection-id="99"]').waitFor();
  await button('播放第 1 首歌曲').click();
  await button('暂停').waitFor();
  await page.waitForFunction(() => document.querySelector('.now-playing-title')?.textContent === '网易歌曲 1');
  const started = await media(), streamCalls = (await calls('song_url_v1')).length;
  await button('查看当前歌曲歌词').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await lyrics.getByText('First line', { exact: true }).waitFor();
  assert.equal((await media()).id, started.id);
  assert.equal((await media()).paused, false);
  assert.equal((await calls('song_url_v1')).length, streamCalls, 'opening lyrics does not resolve/play again');
  const checkReader = async () => {
    assert.equal(await lyrics.locator('.lyrics-reader-footer, .lyrics-reader .lyrics-song-actions').count(), 0);
    assert.ok(await lyrics.locator('.lyrics-reader').evaluate(reader => {
      const viewport = reader.querySelector('.lyrics-viewport');
      const bottom = reader.getBoundingClientRect().bottom - parseFloat(getComputedStyle(reader).paddingBottom);
      return Math.abs(viewport.getBoundingClientRect().bottom - bottom) <= 1;
    }), 'lyrics use the space above the transport');
  };
  await checkReader();
  await openOptions();
  assert.equal(await lyrics.locator('.lyrics-song-actions').count(), 0, 'no duplicate actions for the playing song');
  await page.keyboard.press('Escape');
  const setStyle = async style => {
    await openOptions();
    await button(style === 'immersive' ? '封面沉浸歌词风格' : '经典歌词风格').click();
    assert.equal(await button(style === 'immersive' ? '封面沉浸歌词风格' : '经典歌词风格').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    await page.waitForFunction(style => document.querySelector('.lyrics-page')?.dataset.style === style, style);
  };
  const beforeStyles = (await calls('lyric')).length;
  assert.equal(await lyrics.getAttribute('data-style'), 'classic', 'existing users retain the original style by default');
  const assertGlobalGlow = async () => {
    await page.waitForFunction(() => document.querySelector('.listen-backdrop > .lyrics-ambient img[data-visible="true"]')?.naturalWidth > 0);
    assert.equal(await page.locator('.listen-backdrop > div').count(), 1, 'the hidden playlist never tints the lyrics');
    assert.equal(await page.evaluate(() => {
      const app = document.querySelector('.app').getBoundingClientRect();
      const glow = document.querySelector('.lyrics-ambient').getBoundingClientRect();
      return ['top', 'right', 'bottom', 'left'].every(side => Math.abs(glow[side] - app[side]) <= 1) &&
        ['.workspace-toolbar', '.listen-sidebar', '.listen-workspace', '.lyrics-page'].every(selector =>
          getComputedStyle(document.querySelector(selector)).backgroundColor === 'rgba(0, 0, 0, 0)');
    }), true, 'the song cover spans the toolbar, sidebar, lyric reader and transport');
  };
  await assertGlobalGlow();
  await setStyle('immersive');
  await assertGlobalGlow();
  const artworkFit = await lyrics.evaluate(node => {
    const bounds = node.getBoundingClientRect(), cover = node.querySelector('.lyrics-album-image').getBoundingClientRect();
    return Math.abs(bounds.left - cover.left) < 1 && Math.abs(bounds.top - cover.top) < 1 && Math.abs(bounds.bottom - cover.bottom) < 1;
  });
  assert.equal(artworkFit, true, 'immersive cover fills the entire left side without a frame');
  await capture('lyrics-immersive-light');
  const colorBleed = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    const point = await win.webContents.executeJavaScript(`(() => { const r = document.querySelector('.lyrics-page').getBoundingClientRect();
      return {x:r.right-12,y:r.top+r.height*.4,width:innerWidth,height:innerHeight}; })()`);
    const bitmap = (await win.capturePage()).resize({ width: point.width, height: point.height }).toBitmap();
    const offset = (Math.floor(point.y) * point.width + Math.floor(point.x)) * 4;
    return [...bitmap.subarray(offset, offset + 3)];
  });
  assert.ok(Math.max(...colorBleed) - Math.min(...colorBleed) > 20, `right-side background carries cover color: ${colorBleed}`);
  await setStyle('classic'); await setStyle('immersive');
  assert.equal((await calls('lyric')).length, beforeStyles, 'style switching does not request lyrics again');
  assert.equal((await calls('song_url_v1')).length, streamCalls, 'style switching never resolves audio again');
  assert.equal((await media()).id, started.id);
  assert.equal((await media()).paused, false);
  if (process.env.KILIKILI_VERIFY_LYRICS_STYLES_ONLY === '1') {
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') {
        await button('关闭歌词').click(); await selectTestTheme(page, '深色');
        await button('查看当前歌曲歌词').click();
        await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
      }
      for (const style of ['classic', 'immersive']) {
        await setStyle(style);
        for (const mode of ['stage', 'screen', 'page']) {
          await lyricMode(mode);
          assert.equal((await media()).id, started.id);
          assert.equal((await media()).paused, false);
          await capture(`style-${style}-${theme}-${mode}`);
        }
      }
    }
    await button('暂停').click();
    const pausedStyle = await media();
    await setStyle('classic'); await setStyle('immersive');
    assert.equal((await media()).paused, true);
    assert.ok(Math.abs((await media()).time - pausedStyle.time) < .5, 'style switching preserves paused progress');
    for (const [width, height] of [[1200, 650], [900, 700], [600, 480]]) {
      await app.evaluate(({ BrowserWindow }, [width, height]) => {
        BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(width, height);
      }, [width, height]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await openOptions();
      assert.equal(await options.evaluate(node => {
        const rect = node.getBoundingClientRect(), bounds = node.closest('.lyrics-page').getBoundingClientRect();
        return rect.left >= bounds.left && rect.right <= bounds.right + 1 && rect.top >= bounds.top && rect.bottom <= bounds.bottom + 1;
      }), true);
      await capture(`style-compact-options-${width}x${height}`);
      await page.keyboard.press('Escape');
      await capture(`style-compact-${width}x${height}`);
    }
    await button('关闭歌词').click();
    for (const [id, label] of [[2, '歌曲2 第1句'], [3, '纯音乐，请欣赏'], [4, '暂无歌词']]) {
      await button(`查看歌词：网易歌曲 ${id}`).click();
      await lyrics.getByText(label, { exact: true }).waitFor();
      assert.equal(await lyrics.getAttribute('data-style'), 'immersive', 'style survives song changes');
      if (id === 2) {
        await page.waitForFunction(() => document.querySelector('.lyrics-ambient img[data-visible="true"]')?.getAttribute('src')?.includes('qa-alt.png'));
        assert.equal(await lyrics.locator('.lyrics-album-image .background-wordmark').count(), 0);
      } else {
        await page.waitForFunction(() => {
          const logo = document.querySelector('.lyrics-album-image .background-wordmark');
          return logo && !document.querySelector('.lyrics-ambient img') &&
            getComputedStyle(logo).maskImage.includes('kilikili-wordmark.svg');
        });
      }
      await capture(`style-cover-state-${id}`);
      await button('关闭歌词').click();
    }
    await button('设置').click();
    await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
    await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
    await button('返回主页面').click();
    await button('查看当前歌曲歌词').click();
    await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.ok(await lyrics.locator('.lyrics-scroll').evaluate(node => node.clientHeight) >= 35,
      'immersive leaves usable lyric space at maximum scale');
    await openOptions();
    assert.equal(await options.evaluate(node => {
      const rect = node.getBoundingClientRect(), bounds = node.closest('.lyrics-page').getBoundingClientRect();
      return rect.left >= bounds.left && rect.right <= bounds.right + 1 && rect.top >= bounds.top && rect.bottom <= bounds.bottom + 1;
    }), true, 'style options fit the smallest window at maximum scale');
    await capture('style-small-max-zoom-options');
    await page.keyboard.press('Escape');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setStyle('classic'); await setStyle('immersive');
    assert.equal(await page.locator('.lyrics-ambient img[data-visible="true"]').evaluate(node => getComputedStyle(node).transitionDuration), '0s');
    await capture('style-small-max-zoom');
    await page.reload();
    await button('查看当前歌曲歌词').click();
    await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
    assert.equal(await lyrics.getAttribute('data-style'), 'immersive', 'style survives renderer reload');
    await capture('style-restored-after-reload');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ result: 'passed', packaged, checks: [
      'classic/immersive toggle and persisted preference', 'full-bleed left artwork and actual cover colors on right',
      'all shared fullscreen modes across light/dark themes', 'playing and paused source/time retained',
      'compact layout and style options fit including maximum page/font scales', 'reduced motion respected',
      'alternate/missing/broken cover and instrumental/empty lyrics',
      'style survives close, different song and renderer reload',
    ], output }, null, 2));
    break verification;
  }
  await setStyle('classic');
  if (process.env.KILIKILI_VERIFY_LYRICS_MODES_ONLY === '1') {
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') {
        await button('关闭歌词').click();
        await selectTestTheme(page, '深色');
        await button('查看当前歌曲歌词').click();
        await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
      }
      for (const mode of ['stage', 'screen', 'page']) {
        await lyricMode(mode);
        const current = await media();
        assert.equal(current.id, started.id, 'display modes reuse the same playing media');
        assert.equal(current.paused, false, 'display modes do not interrupt playback');
        await capture(`shared-lyrics-${theme}-${mode}`);
      }
    }
    await lyricMode('screen');
    await page.keyboard.press('Escape');
    await waitNativeFullscreen(false);
    await page.waitForFunction(() => document.querySelector('.lyrics-page')?.dataset.presentation === 'stage');
    assert.equal(await displayModes.getByRole('button', { name: modeNames.stage, exact: true }).getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.lyrics-page')?.dataset.presentation === 'page');
    assert.equal(await displayModes.getByRole('button', { name: modeNames.page, exact: true }).getAttribute('aria-pressed'), 'true');
    await lyricMode('screen');
    await button('关闭歌词').click();
    await waitNativeFullscreen(false);
    assert.equal(await displayModes.getByRole('button', { name: '网页模式', exact: true }).isVisible(), true,
      'closing lyrics restores the same shared video controls');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ result: 'passed', packaged, checks: [
      'lyrics uses the shared bottom-right ordinary/fill/fullscreen controls only',
      'no duplicate header controls; exactly one active mode; controls stay visible in fullscreen',
      'light/dark modes preserve the playing source without restart',
      'Escape steps screen to filled to ordinary and updates shared buttons',
      'closing fullscreen lyrics exits native fullscreen and restores video controls',
    ], output }, null, 2));
    break verification;
  }
  await lyrics.locator('[data-lyric-index="3"]').click();
  await page.waitForFunction(() => document.querySelector('.lyric-line.current')?.dataset.lyricIndex === '3');
  assert.ok((await media()).time >= 12 && (await media()).time < 17, 'timed lyric click uses shared seek');
  assert.equal(await page.evaluate(() => window.lyricUnsafe), undefined);
  await lyricOption('显示歌词翻译');
  assert.equal(await lyrics.getByText('First line', { exact: true }).count(), 0);
  await lyricOption('显示歌词翻译');
  await page.keyboard.press('Escape');
  await capture('lyrics-light');
  await page.locator('.lyrics-scroll').hover();
  await page.mouse.wheel(0, 300);
  await button('定位当前歌词').waitFor();
  await button('定位当前歌词').click();
  await button('定位当前歌词').waitFor({ state: 'hidden' });
  await button('暂停').click();
  const paused = await media();
  await lyricOption('显示歌词罗马音');
  await lyrics.getByText('Dai ichi', { exact: true }).waitFor();
  await openOptions();
  await page.getByRole('slider', { name: '歌词字号', exact: true }).fill('30');
  await button('歌词左对齐').click();
  assert.equal(await lyrics.locator('.lyrics-scroll').getAttribute('data-alignment'), 'left');
  await capture('lyrics-display-options');
  await page.keyboard.press('Escape');
  await options.waitFor({ state: 'hidden' });
  await lyricOption('搜索歌词');
  const search = page.getByRole('searchbox', { name: '搜索歌词文字', exact: true });
  await search.fill('Dai');
  assert.equal(await lyrics.locator('.lyrics-searchbar output').textContent(), '1/2');
  assert.equal(await lyrics.locator('.selected-match').getAttribute('data-lyric-index'), '0');
  await search.press('Enter');
  assert.equal(await lyrics.locator('.selected-match').getAttribute('data-lyric-index'), '1');
  await search.press('Shift+Enter');
  assert.equal(await lyrics.locator('.selected-match').getAttribute('data-lyric-index'), '0');
  await button('下一处歌词匹配').click();
  await button('上一处歌词匹配').click();
  await capture('lyrics-search');
  await search.fill('does-not-exist');
  assert.equal(await lyrics.locator('.lyrics-searchbar output').textContent(), '无匹配');
  assert.equal(await button('下一处歌词匹配').isDisabled(), true);
  assert.ok(Math.abs((await media()).time - paused.time) < .5, 'lyric search never seeks or resumes');
  assert.equal((await calls('song_url_v1')).length, streamCalls);
  await page.keyboard.press('Escape');
  await search.waitFor({ state: 'hidden' });
  await lyricOption('复制歌词');
  await lyrics.getByRole('status').filter({ hasText: '歌词已复制' }).waitFor();
  assert.match(await app.evaluate(() => globalThis.contentQA.copied), /歌曲1 第1句\nDai ichi\nFirst line/);
  for (const invalid of ['', ' ', 42, 'a'.repeat(600001), 'bad\0text']) {
    assert.equal(await page.evaluate(async value => {
      try { await window.shengban.copyLyrics(value); return false; } catch { return true; }
    }, invalid), true, 'clipboard write validates input in native handler');
  }
  await app.evaluate(() => { globalThis.contentQA.copyFail = true; });
  await lyricOption('复制歌词');
  await lyrics.getByRole('status').filter({ hasText: '复制失败' }).waitFor();
  await app.evaluate(() => { globalThis.contentQA.copyFail = false; });
  await lyricOption('复制歌词');
  await lyrics.getByRole('status').filter({ hasText: '歌词已复制' }).waitFor();
  await page.keyboard.press('Escape');
  await lyricMode('stage');
  assert.equal(await page.locator('.app').evaluate(node => node.classList.contains('lyrics-expanded')), true);
  assert.equal(await page.locator('.listen-sidebar').isVisible(), false);
  assert.equal(await page.locator('.workspace-toolbar').isVisible(), false);
  assert.equal(await button('播放').isVisible(), true);
  await capture('lyrics-stage');
  await lyricMode('screen');
  assert.equal((await media()).id, started.id);
  assert.equal((await media()).paused, true);
  assert.ok(Math.abs((await media()).time - paused.time) < .5, 'all fullscreen modes preserve paused audio');
  await capture('lyrics-screen');
  await openOptions();
  await page.keyboard.press('Escape');
  assert.equal(await nativeFullscreen(), true, 'first Escape closes options before leaving fullscreen');
  await lyricOption('搜索歌词');
  await page.keyboard.press('Escape');
  assert.equal(await nativeFullscreen(), true, 'search Escape also takes priority over fullscreen');
  await button('更多操作').click();
  assert.deepEqual(await page.getByRole('menu', { name: '更多操作', exact: true }).getByRole('menuitem').allTextContents(),
    ['歌词选项', '学唱模式', '裁剪歌曲', '打开文件位置']);
  await page.keyboard.press('Escape');
  await button('加入歌单').click();
  await page.getByRole('dialog', { name: '加入歌单', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await nativeFullscreen(), true, 'collection Escape preserves fullscreen');
  await button('网易云评论').click();
  await comments.getByText('歌曲1 热门网易云评论', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await comments.waitFor({ state: 'hidden' });
  assert.equal(await nativeFullscreen(), true, 'comment Escape preserves fullscreen');
  await page.keyboard.press('Escape');
  await waitNativeFullscreen(false);
  assert.equal(await lyrics.getAttribute('data-presentation'), 'stage');
  await page.keyboard.press('Escape');
  assert.equal(await lyrics.getAttribute('data-presentation'), 'page');
  assert.equal(await lyrics.isVisible(), true);
  assert.equal(await page.locator('.listen-sidebar').isVisible(), true);
  await lyricMode('screen');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setFullScreen(false);
  });
  await waitNativeFullscreen(false);
  await page.waitForFunction(() => document.querySelector('.lyrics-page')?.dataset.presentation === 'stage');
  await lyricMode('page');
  await page.keyboard.press('Escape');
  await lyrics.waitFor({ state: 'hidden' });
  const beforeRevisit = (await calls('lyric')).length;
  await button('查看当前歌曲歌词').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await openOptions();
  assert.equal(await button('显示歌词罗马音').getAttribute('aria-pressed'), 'true');
  assert.equal(await lyrics.locator('.lyrics-scroll').getAttribute('data-alignment'), 'left');
  await openOptions();
  assert.equal(await page.getByRole('slider', { name: '歌词字号', exact: true }).inputValue(), '30');
  await page.getByRole('slider', { name: '歌词字号', exact: true }).fill('24');
  await button('歌词居中').click();
  await page.keyboard.press('Escape');
  assert.equal((await calls('lyric')).length, beforeRevisit, 'lyrics revisit cached');
  assert.equal((await media()).paused, true);
  assert.ok(Math.abs((await media()).time - paused.time) < .5, 'opening/closing lyrics retains paused time');
  await button('关闭歌词').click();
  await button('查看歌词：网易歌曲 2').click();
  await lyrics.getByText('歌曲2 第1句', { exact: true }).waitFor();
  assert.equal(await lyrics.locator('.lyric-line:enabled').count(), 0, 'viewing another song cannot seek the playing song');
  assert.equal((await media()).id, started.id, 'row cover never switches playback');
  assert.equal(await page.locator('.now-playing-title').textContent(), '网易歌曲 1');
  await button('关闭歌词').click();
  for (const [id, label] of [[3, '纯音乐，请欣赏'], [4, '暂无歌词'], [5, '没有时间标记的歌词']]) {
    await button(`查看歌词：网易歌曲 ${id}`).click();
    await lyrics.getByText(label, { exact: id !== 5 }).waitFor();
    await button('关闭歌词').click();
  }
  await app.evaluate(() => { globalThis.contentQA.lyricError = true; });
  await button('查看歌词：网易歌曲 6').click();
  await lyrics.getByRole('alert').waitFor();
  await app.evaluate(() => { globalThis.contentQA.lyricError = false; });
  await lyrics.getByRole('button', { name: '重试', exact: true }).click();
  await lyrics.getByText('歌曲6 第1句', { exact: true }).waitFor();
  await button('关闭歌词').click();
  // Hold an uncached old lyric response, then open the current song.
  await app.evaluate(() => { globalThis.contentQA.holdLyrics = '2'; });
  await button('查看歌词：网易歌曲 2').click();
  await lyrics.getByText('歌曲2 第1句', { exact: true }).waitFor();
  await lyricOption('刷新网易云歌词');
  await lyrics.getByRole('status').waitFor();
  await button('关闭歌词').click();
  await button('查看当前歌曲歌词').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.contentQA.holdLyrics = ''; globalThis.contentQA.heldLyric(); });
  await page.waitForTimeout(100);
  assert.equal(await lyrics.locator('h1').textContent(), '网易歌曲 1', 'late response cannot replace new lyrics');
  await lyricMode('screen');
  await button('下一首').click();
  await lyrics.getByText('歌曲2 第1句', { exact: true }).waitFor();
  await button('暂停').waitFor();
  assert.equal(await lyrics.locator('h1').textContent(), '网易歌曲 2', 'footer lyrics follows current song');
  assert.equal(await lyrics.getAttribute('data-presentation'), 'screen', 'next NetEase song retains lyrics fullscreen');
  assert.equal(await nativeFullscreen(), true);
  await lyricMode('page');
  await button('网易云评论').click();
  await comments.getByText('歌曲2 热门网易云评论', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.commentUnsafe), undefined);
  await capture('lyrics-with-comments');
  await comments.getByRole('button', { name: '最新', exact: true }).click();
  await comments.getByText('歌曲2 最新网易云评论', { exact: true }).waitFor();
  await button('下一页评论').click();
  await comments.getByText('第二页网易云评论', { exact: true }).waitFor();
  assert.equal((await calls('comment_new')).at(-1).cursor, 1700000000000);
  await button('上一页评论').click();
  await comments.getByRole('button', { name: '查看全部 24 条回复', exact: true }).click();
  await comments.getByText('网易云楼层第一页', { exact: true }).waitFor();
  await button('下一页回复').click();
  await comments.getByText('网易云楼层第二页', { exact: true }).waitFor();
  assert.equal((await calls('comment_floor')).at(-1).root, '9007199254740993123');
  assert.equal((await calls('comment_floor')).at(-1).time, 1699999998000);
  await page.keyboard.press('Escape');
  await comments.waitFor({ state: 'hidden' });
  assert.equal(await lyrics.isVisible(), true, 'first Escape closes comments, preserving lyrics');
  await page.keyboard.press('Escape');
  await lyrics.waitFor({ state: 'hidden' });
  await button('网易云评论').click();
  await comments.getByText('歌曲2 热门网易云评论', { exact: true }).waitFor();
  const beforeCommentsSwitch = (await media()).id;
  await button('下一首').click();
  await comments.getByText('歌曲3 热门网易云评论', { exact: true }).waitFor();
  assert.notEqual((await media()).id, beforeCommentsSwitch, 'current comments follow actual next song');
  await app.evaluate(() => { globalThis.contentQA.commentError = true; });
  await button('刷新评论').click();
  await comments.getByRole('alert').waitFor();
  await app.evaluate(() => { globalThis.contentQA.commentError = false; globalThis.contentQA.emptyComments = true; });
  await comments.getByRole('button', { name: '重新加载', exact: true }).click();
  await comments.getByText('暂无评论', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.contentQA.emptyComments = false; });
  await button('关闭评论').click();
  await button('歌曲操作：网易歌曲 1').click();
  await page.getByRole('menuitem', { name: '查看网易云评论', exact: true }).click();
  await comments.getByText('歌曲1 热门网易云评论', { exact: true }).waitFor();
  await button('下一首').click();
  assert.equal(await comments.locator('.comments-context > strong').textContent(), '网易歌曲 1', 'explicit row comments stay on selected song');
  await button('关闭评论').click();
  await page.locator('.netease-collection[data-collection-id="99"]').click();
  await page.getByRole('grid', { name: '网易云歌曲列表' }).waitFor();
  await button('查看歌词：网易歌曲 1').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await lyricMode('screen');
  await button('关闭歌词').click();
  await lyrics.waitFor({ state: 'hidden' });
  await waitNativeFullscreen(false);
  await button('查看歌词：网易歌曲 1').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await button('设置').click();
  await lyrics.waitFor({ state: 'hidden' });
  await button('返回主页面').click();
  await button('查看歌词：网易歌曲 1').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await page.locator('.playlist-links > button[title="我喜欢的"]').click();
  await lyrics.waitFor({ state: 'hidden' });
  await button('查看歌词：网易歌曲 1').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await lyricMode('screen');
  await button('播放队列').click();
  await lyrics.waitFor({ state: 'hidden' });
  await waitNativeFullscreen(false);
  await button('关闭播放队列').click();
  await button('查看歌词：网易歌曲 1').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await button('K歌').click();
  await lyrics.waitFor({ state: 'hidden' });
  await button('听歌').click();
  // Real Bilibili footer cover still reveals existing video without reloading it.
  await button('播放第 6 首歌曲').click();
  await button('暂停').waitFor();
  await button('查看当前歌曲歌词').click();
  await lyrics.getByText('歌曲6 第1句', { exact: true }).waitFor();
  await lyricMode('screen');
  await button('下一首').click();
  await lyrics.waitFor({ state: 'hidden' });
  await waitNativeFullscreen(false);
  await button('暂停').waitFor();
  await page.waitForFunction(() => document.querySelector('.now-playing-title')?.textContent === 'B站歌曲');
  const beforeVideo = await media();
  await button('查看歌词：网易歌曲 1').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await lyricMode('screen');
  assert.equal((await media()).id, beforeVideo.id, 'NetEase preview fullscreen never reloads Bilibili playback');
  assert.equal((await media()).paused, false);
  assert.equal(await lyrics.locator('.lyric-line:enabled').count(), 0);
  await button('关闭歌词').click();
  await waitNativeFullscreen(false);
  await button('返回正在播放的视频').click();
  await button('返回歌单').waitFor();
  const afterVideo = await media();
  assert.equal(afterVideo.id, beforeVideo.id);
  assert.equal(afterVideo.paused, false);
  assert.ok(afterVideo.time >= beforeVideo.time);
  await button('视频铺满（保留操作区）').click();
  await page.waitForFunction(() => document.querySelector('[aria-label="视频铺满（保留操作区）"]')?.getAttribute('aria-pressed') === 'true');
  await button('屏幕全屏').click();
  await waitNativeFullscreen(true);
  const videoEscape = () => app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /\/(?:test-source.html|video\/av170001)/.test(wc.getURL()));
    source.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    source.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  });
  await videoEscape();
  await waitNativeFullscreen(false);
  await page.waitForTimeout(250);
  await videoEscape();
  await page.waitForFunction(() => document.querySelector('[aria-label="网页模式"]')?.getAttribute('aria-pressed') === 'true');
  assert.equal((await media()).id, beforeVideo.id, 'existing video fullscreen remains independent of lyrics presentation');
  await button('返回歌单').click();
  await button('播放第 1 首歌曲').click();
  await button('暂停').waitFor();
  await button('查看歌词：网易歌曲 2').click();
  await lyrics.getByText('歌曲2 第1句', { exact: true }).waitFor();
  await checkReader();
  await lyricOption('歌词页加入歌单');
  const collect = page.getByRole('dialog', { name: '加入歌单', exact: true });
  assert.equal(await collect.locator('.collect-track-title').textContent(), '网易歌曲 2');
  await page.getByLabel('目标歌单', { exact: true }).selectOption('lyric-collection');
  await collect.getByRole('button', { name: '确定', exact: true }).click();
  await collect.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(async () => (await window.shengban.loadLibrary()).playlists
    .find(item => item.id === 'lyric-collection').tracks.map(track => track.url)), ['kilikili-netease:2']);
  await lyricOption('歌词页取消喜欢');
  await button('歌词页喜欢歌曲').waitFor();
  const favoriteUrls = await page.evaluate(async () => (await window.shengban.loadLibrary()).playlists[0].tracks.map(track => track.url));
  assert.equal(favoriteUrls.includes('kilikili-netease:2'), false);
  assert.equal(favoriteUrls.includes('kilikili-netease:1'), true);
  await button('歌词页喜欢歌曲').click();
  await button('歌词页取消喜欢').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.now-playing-title').textContent(), '网易歌曲 1', 'song actions use viewed target without switching playback');
  await button('关闭提示').click();
  await button('关闭歌词').click();
  await selectTestTheme(page, '深色');
  await button('查看当前歌曲歌词').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  await capture('lyrics-dark');
  for (const [width, height] of [[1200, 650], [1440, 560], [900, 700]]) {
    await app.evaluate(({ BrowserWindow }, [width, height]) => {
      BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(width, height);
    }, [width, height]);
    const clipped = await lyrics.evaluate(node => {
      const panel = node.getBoundingClientRect();
      return [...node.querySelectorAll('.lyrics-viewport, .lyrics-album-image')].flatMap(child => {
        const rect = child.getBoundingClientRect();
        return rect.width && rect.height && (rect.top < panel.top - 1 || rect.bottom > panel.bottom + 1
          || rect.left < panel.left - 1 || rect.right > panel.right + 1) ? [child.className] : [];
      });
    });
    assert.deepEqual(clipped, [], `artwork and lyrics fit ${width}x${height}`);
    await checkReader();
    await capture(`lyrics-${width}x${height}`);
  }
  await button('设置').click();
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await page.getByRole('slider', { name: '字体大小', exact: true }).fill('1.3');
  await button('返回主页面').click();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup')).setContentSize(600, 480);
  });
  await button('查看当前歌曲歌词').click();
  await lyrics.getByText('歌曲1 第1句', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const overflow = await lyrics.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return [...node.querySelectorAll('button, h1')].flatMap(child => {
      const rect = child.getBoundingClientRect();
      return rect.width && rect.height && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)
        ? [{ label: child.getAttribute('aria-label') || child.textContent, left: rect.left, right: rect.right, bounds: [bounds.left, bounds.right] }] : [];
    });
  });
  assert.deepEqual(overflow, [], 'lyrics controls and lines fit smallest window with maximum scale');
  const compactMetrics = await lyrics.evaluate(node => Object.fromEntries(
    ['.lyrics-heading', '.lyrics-body', '.lyrics-reader', '.lyrics-viewport', '.lyrics-scroll']
      .map(selector => { const child = node.querySelector(selector); return [selector, { height: child.clientHeight,
        display: getComputedStyle(child).display, rect: child.getBoundingClientRect().toJSON() }]; })));
  assert.ok(compactMetrics['.lyrics-scroll'].height >= 35,
    `small-window heading leaves room for lyrics: ${JSON.stringify(compactMetrics)}`);
  await capture('lyrics-small-zoom');
  await openOptions();
  const popoverFits = await options.evaluate(node => {
    const rect = node.getBoundingClientRect(), panel = node.closest('.lyrics-page').getBoundingClientRect();
    return rect.top >= panel.top && rect.bottom <= panel.bottom + 1 && rect.left >= panel.left && rect.right <= panel.right + 1;
  });
  assert.equal(popoverFits, true, 'options remain within smallest zoomed lyrics page');
  await capture('lyrics-small-zoom-options');
  await page.keyboard.press('Escape');
  await lyricMode('stage');
  await capture('lyrics-small-zoom-stage');
  await lyricMode('page');
  await button('网易云评论').click();
  await comments.getByText('歌曲1 热门网易云评论', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await capture('comments-small-zoom');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'real NetEase service/IPC official lyric/comment endpoint adapters',
    'footer and local/remote row cover lyrics without playback changes; timed seek and synchronized highlight',
    'translations, manual scroll/follow, cache, paused time, plain/instrumental/empty/error/retry',
    'romanization, saved size/alignment, search navigation without seek, clipboard validation/success/retry',
    'ordinary/window-filled/native-screen modes; nested Escape priority and OS fullscreen exit',
    'fullscreen keeps paused/playing audio, survives NetEase song switches and releases on close/queue',
    'favorite and collect use explicit lyric target without changing playback',
    'late lyric responses ignored and footer lyrics follow song switches',
    'NetEase hot/latest pagination and exact-ID floor replies with time cursor',
    'safe plain text, comment error/empty/retry; explicit and current targets',
    'settings/sidebar/queue/K歌/Escape navigation; Bilibili cover continuity',
    'light/dark captures and 600x480 at 150% page /130% font without overflow',
  ], output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
