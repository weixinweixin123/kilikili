import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/audio-cache${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-cache-qa-'));
const server = await createServer({ root, optimizeDeps: { entries: ['index.html'] }, server: { host: '127.0.0.1', port: 5202 } });
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0], SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--test-audio-cache', '--mute-audio'], cwd: root, env, timeout: 45000,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  // Produce a real, decodable MP4 fixture without contacting Bilibili.
  const audio = await page.evaluate(async () => {
    const candidates = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4;codecs=opus', 'audio/mp4'];
    const mimeType = candidates.find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error(`No MP4 recorder: ${candidates.map(type => [type, MediaRecorder.isTypeSupported(type)])}`);
    const context = new AudioContext(), source = context.createOscillator(), destination = context.createMediaStreamDestination();
    await context.resume();
    source.connect(destination); source.start();
    const recorder = new MediaRecorder(destination.stream, { mimeType, audioBitsPerSecond: 96000 });
    const chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const done = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    await new Promise(resolve => setTimeout(resolve, 12000));
    recorder.stop(); await done;
    source.stop(); await context.close();
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    return btoa(Array.from(bytes, value => String.fromCharCode(value)).join(''));
  });
  assert.equal(Buffer.from(audio, 'base64').toString('ascii', 4, 8), 'ftyp');
  await app.evaluate(({ session, ipcMain }, base64) => {
    const data = Buffer.from(base64, 'base64');
    const ses = session.defaultSession, original = ses.fetch.bind(ses);
    globalThis.cacheQA = { requested: [], deny: new Set() };
    ipcMain.removeHandler('library:metadata');
    ipcMain.handle('library:metadata', () => null);
    ses.fetch = async (url, options) => {
      if (url.includes('/x/web-interface/view')) {
        const aid = Number(new URL(url).searchParams.get('aid'));
        globalThis.cacheQA.requested.push(aid);
        if (globalThis.cacheQA.deny.has(aid)) return Response.json({ code: -403 });
        return Response.json({ code: 0, data: { aid, title: `缓存歌曲 ${aid}`, pages: [{ page: 1, cid: aid }] } });
      }
      if (url.includes('/x/player/playurl')) {
        const aid = new URL(url).searchParams.get('avid');
        return Response.json({ code: 0, data: { dash: { audio: [
          { mimeType: 'audio/mp4', codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: `https://qa.bilivideo.com/${aid}.m4a` },
        ] } } });
      }
      if (url.startsWith('https://qa.bilivideo.com/')) return new Response(data, {
        headers: { 'content-type': 'audio/mp4', 'content-length': String(data.length) },
      });
      return original(url, options);
    };
  }, audio);
  await button('听歌').click();
  await page.evaluate(async () => {
    localStorage.setItem('shengban:play-mode', 'order');
    await window.shengban.saveLibrary({ version: 1, playlists: [{ id: 'favorites', name: '我喜欢的',
      tracks: [701, 702, 703].map(aid => ({ url: `https://www.bilibili.com/video/av${aid}/`,
        title: `缓存歌曲 ${aid}`, artist: '缓存歌手', customTitle: true, customArtist: true, duration: 20, cover: '' })) }], trash: [] });
  });
  await page.reload();
  const row = aid => page.getByRole('row', { name: `缓存歌曲 ${aid}`, exact: true });
  const start = aid => row(aid).locator('.track-number button').click();
  const ready = () => page.waitForFunction(() => document.querySelector('.play-button')?.getAttribute('aria-label') === '暂停' && !document.querySelector('.play-button').disabled);
  const cacheCount = async count => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if ((await page.evaluate(() => window.shengban.audioCacheStats())).count === count) return;
      await page.waitForTimeout(100);
    }
    throw new Error(`Cache count did not reach ${count}: ${JSON.stringify(await page.evaluate(() => window.shengban.audioCacheStats()))}`);
  };
  const sourceState = () => app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /local-audio\.html|test-source\.html/.test(wc.getURL()));
    if (!source) return null;
    return source.executeJavaScript(`(() => { const a = document.querySelector('audio');
      return { url: location.href, time: a.currentTime, paused: a.paused, volume: a.volume, duration: a.duration }; })()`);
  });
  console.log('fixture ready');
  await start(701); await ready();
  assert.match((await sourceState()).url, /test-source\.html/, 'uncached falls back online');
  await app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('/test-source.html'));
    return source.executeJavaScript(`Object.defineProperty(document.querySelector('audio'), 'buffered', { configurable: true, value: { length: 0 } })`);
  });
  await page.waitForTimeout(3200);
  assert.equal((await page.evaluate(() => window.shengban.audioCacheStats())).count, 0, 'insufficient playback buffer defers prefetch');
  await app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('/test-source.html'));
    return source.executeJavaScript(`delete document.querySelector('audio').buffered`);
  });
  await cacheCount(2);
  assert.deepEqual(await app.evaluate(() => globalThis.cacheQA.requested.slice(0, 2)), [702, 701], 'next cached before current');
  await app.evaluate(() => globalThis.cacheQA.deny.add(703));
  await button('下一首').click(); await ready();
  await page.getByRole('img', { name: '本地缓存播放' }).waitFor();
  let cached = await sourceState();
  assert.match(cached.url, /local-audio\.html/);
  assert.ok(cached.time < 2, 'cached song starts at zero');
  console.log('decoded fixture', { duration: cached.duration, time: cached.time });
  assert.ok(cached.duration > 6, 'real cached MP4 decodes');
  assert.equal(await page.locator('.now-playing strong').textContent(), '缓存歌曲 702');
  assert.equal(await page.locator('.now-playing small').innerText(), '缓存歌手');
  await page.evaluate(() => window.shengban.control('seek', 4));
  await page.evaluate(() => window.shengban.control('pause'));
  await page.waitForTimeout(400);
  await page.evaluate(() => window.shengban.control('volume', .37));
  const fixtureFilter = { urls: [new URL('/test-source.html*', server.resolvedUrls.local[0]).href] };
  await app.evaluate(({ session }, filter) => {
    session.defaultSession.webRequest.onBeforeRequest(filter, (details, respond) => respond({ cancel: details.resourceType === 'mainFrame' }));
  }, fixtureFilter);
  try {
    const error = await page.evaluate(() => window.shengban.ensureVideo().then(() => '', error => error.message));
    assert.match(error, /视频加载失败，已恢复缓存音频/);
    const restored = await sourceState();
    assert.match(restored.url, /local-audio\.html/);
    assert.ok(Math.abs(restored.time - 4) < .2, 'fallback retains position');
    assert.equal(restored.paused, true);
    assert.ok(Math.abs(restored.volume - .37) < .01, 'fallback retains volume');
    assert.equal(await page.locator('.now-playing strong').textContent(), '缓存歌曲 702');
  } finally {
    await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest(null));
  }
  await button('视频').click();
  await page.evaluate(() => window.shengban.ensureVideo());
  const video = await sourceState();
  assert.match(video.url, /test-source\.html/);
  assert.ok(Math.abs(video.time - 4) < .2, `video resumes at position: ${video.time}`);
  assert.equal(video.paused, true);
  assert.ok(Math.abs(video.volume - .37) < .01);
  await page.evaluate(() => window.shengban.control('play'));
  await ready();
  console.log('cache hit and paused video handoff passed');
  await button('歌单').click();
  await start(702); await ready();
  await page.getByRole('img', { name: '本地缓存播放' }).waitFor();
  await page.evaluate(() => window.shengban.control('seek', 3));
  await button('返回正在播放的视频').click();
  await page.evaluate(() => window.shengban.ensureVideo());
  const playingVideo = await sourceState();
  assert.equal(playingVideo.paused, false);
  assert.ok(playingVideo.time >= 3 && playingVideo.time < 5, 'playing handoff retains progress');
  assert.equal(await page.locator('.toast').filter({ hasText: /请先选择一个视频|无法切换视频模式/ }).count(), 0, 'UI presentation waits for handoff');
  await button('歌单').click();
  // A cached completion must advance the application's queue using Bili identity.
  await start(701); await ready();
  await page.getByRole('img', { name: '本地缓存播放' }).waitFor();
  await page.evaluate(time => window.shengban.control('seek', time), (await sourceState()).duration - .05);
  await page.waitForFunction(() => document.querySelector('.now-playing strong')?.textContent === '缓存歌曲 702', undefined, { timeout: 10000 });
  await ready();
  await page.getByRole('img', { name: '本地缓存播放' }).waitFor();
  await button('音频缓存').click();
  await page.getByRole('menu', { name: '音频缓存' }).waitFor();
  await page.screenshot({ path: path.join(output, 'cache-menu.png'), scale: 'css' });
  await page.getByRole('menuitem', { name: /^清空缓存/ }).click();
  await page.locator('.toast').filter({ hasText: '当前播放的缓存将在切歌后清除' }).waitFor();
  assert.equal((await sourceState()).paused, false, 'clear does not interrupt playback');
  await button('下一首').click(); await ready();
  assert.match((await sourceState()).url, /test-source\.html/, 'cleared next falls back online');
  await cacheCount(0);
  console.log('queue completion and clear passed');
  // Corrupt a persisted cache and ensure decoding failure falls back rather than hanging.
  await page.evaluate(() => window.shengban.planAudioCache(['https://www.bilibili.com/video/av701/']));
  await cacheCount(1);
  const indexPath = path.join(profile, 'audio-cache/index.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  const name = (await readdir(path.dirname(indexPath))).find(name => name.endsWith('.m4a'));
  const corruptPath = path.join(path.dirname(indexPath), name);
  await writeFile(corruptPath, Buffer.alloc(index.entries[0].bytes));
  await start(701); await ready();
  assert.match((await sourceState()).url, /test-source\.html/, 'undecodable cache falls back');
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
    win.setContentSize(600, 480); win.setPosition(0, 0);
  });
  await page.waitForTimeout(300);
  await button('音频缓存').click();
  await page.getByRole('menu', { name: '音频缓存' }).waitFor();
  const fits = await page.evaluate(() => ['.transport', '.now-playing', '.playback-buttons', '.display-modes', '.action-menu'].every(selector => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
  }));
  assert.ok(fits, 'cache UI fits minimum window');
  await page.screenshot({ path: path.join(output, 'cache-minimum.png'), scale: 'css' });
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'uncached fallback', 'low-buffer deferral', 'next-track priority', 'real MP4 cache playback', 'starts from zero',
    'original identity and metadata', 'paused and playing video handoff', 'seek and volume',
    'queue auto advancement', 'clear preserves playback', 'corrupt cache fallback', 'minimum window UI',
  ], output }, null, 2));
} catch (error) {
  if (app) {
    const page = await app.firstWindow();
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  }
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
