import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/audio-download${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-download-qa-'));
let directory = path.join(profile, 'kilikili');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5195,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app, audio;
const errors = [];
async function mainPage() {
  await app.firstWindow();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (page) return page;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Primary window was not created');
}
async function capture(name) {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    return (await window.webContents.capturePage()).toPNG().toString('base64');
  });
  await writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'));
}
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0], SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () => _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--test-audio-cache'], cwd: root, env,
  });
  const setup = async () => {
    const page = await mainPage();
    await page.route('**/download-qa.png', route => route.fulfill({ contentType: 'image/png', path: path.join(root, 'assets/kilikili.png') }));
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
    await app.evaluate(({ dialog, shell, session, ipcMain }, base64) => {
      globalThis.downloadQA = { mode: 'success', requested: [], saveDialogs: 0, folder: '', choice: null };
      dialog.showSaveDialog = async () => { globalThis.downloadQA.saveDialogs++; return { canceled: true }; };
      dialog.showOpenDialog = async () => globalThis.downloadQA.choice
        ? { canceled: false, filePaths: [globalThis.downloadQA.choice] } : { canceled: true, filePaths: [] };
      shell.openPath = async folder => { globalThis.downloadQA.folder = folder; return ''; };
      ipcMain.removeHandler('library:metadata');
      ipcMain.handle('library:metadata', () => null);
      const ses = session.defaultSession, original = ses.fetch.bind(ses);
      const data = Buffer.from(base64, 'base64');
      ses.fetch = async (url, options) => {
        if (url.includes('/x/web-interface/view')) {
          const aid = Number(new URL(url).searchParams.get('aid'));
          globalThis.downloadQA.requested.push(aid);
          return Response.json({ code: 0, data: { aid, title: 'QA song', pages: [{ page: 1, cid: aid }] } });
        }
        if (url.includes('/x/player/playurl')) {
          const aid = new URL(url).searchParams.get('avid');
          return Response.json({ code: 0, data: { dash: { audio: [{
            mimeType: 'audio/mp4', codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: `https://qa.bilivideo.com/${aid}.m4a`,
          }] } } });
        }
        if (url.startsWith('https://qa.bilivideo.com/')) {
          if (globalThis.downloadQA.mode === 'hold') return new Response(new ReadableStream({
            start(controller) {
              controller.enqueue(data);
              options.signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')), { once: true });
            },
          }), { headers: { 'content-type': 'audio/mp4', 'content-length': String(data.length * 2) } });
          if (globalThis.downloadQA.mode === 'error') return new Response('denied', { status: 403 });
          return new Response(data, { headers: { 'content-type': 'audio/mp4', 'content-length': String(data.length) } });
        }
        return original(url, options);
      };
    }, audio);
    return page;
  };
  app = await launch();
  let page = await mainPage();
  await page.waitForFunction(() => Boolean(window.shengban));
  // A real decodable MP4 verifies local playback, not merely a simulated download flag.
  audio = await page.evaluate(async () => {
    const mimeType = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
    const context = new AudioContext(), source = context.createOscillator(), destination = context.createMediaStreamDestination();
    await context.resume(); source.connect(destination); source.start();
    const recorder = new MediaRecorder(destination.stream, { mimeType, audioBitsPerSecond: 96000 });
    const chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    const done = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start(); await new Promise(resolve => setTimeout(resolve, 12000));
    recorder.stop(); await done; source.stop(); await context.close();
    return btoa(Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()), value => String.fromCharCode(value)).join(''));
  });
  page = await setup();
  const button = name => page.getByRole('button', { name, exact: true });
  const menuitem = name => page.getByRole('menuitem', { name, exact: true });
  const theme = async name => {
    await button('设置').click();
    await page.getByRole('group', { name: '颜色主题', exact: true }).getByRole('button', { name, exact: true }).click();
    await button('返回主页面').click();
  };
  const row = aid => page.getByRole('row', { name: `下载歌曲 ${aid}`, exact: true });
  const menu = async aid => button(`歌曲操作：下载歌曲 ${aid}`).click();
  const download = async aid => { await menu(aid); await menuitem('下载歌曲').click(); };
  const badge = aid => row(aid).getByRole('img', { name: '已下载', exact: true });
  const ready = () => page.waitForFunction(() => document.querySelector('.play-button')?.getAttribute('aria-label') === '暂停' && !document.querySelector('.play-button').disabled);
  const sourceState = () => app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => /local-audio\.html|test-source\.html/.test(wc.getURL()));
    return source?.executeJavaScript(`(() => { const audio = document.querySelector('audio');
      return { url: location.href, time: audio.currentTime, paused: audio.paused, duration: audio.duration }; })()`);
  });
  const fit = () => page.evaluate(() => {
    for (const selector of ['.audio-export-status', '.transport', '.action-menu', '.track-downloaded']) {
      for (const element of document.querySelectorAll(selector)) {
        const rect = element.getBoundingClientRect();
        if (rect.width && (rect.x < 0 || rect.y < 0 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1)) throw new Error(`${selector} clipped`);
      }
    }
  });
  await button('听歌').click();
  await page.evaluate(async () => {
    const tracks = [801, 802, 803].map(aid => ({ url: `https://www.bilibili.com/video/av${aid}/`,
      title: `下载歌曲 ${aid}`, customTitle: true, artist: '下载歌手', customArtist: true, duration: 20,
      cover: aid === 801 ? 'https://i2.hdslb.com/bfs/archive/download-qa.png' : '' }));
    await window.shengban.saveLibrary({ version: 1, playlists: [
      { id: 'favorites', name: '我喜欢的', tracks: [...tracks,
        { url: 'kilikili-local:qa', kind: 'local', localPath: 'C:\\QA\\local.wav', title: '本地歌曲', artist: '', duration: 20, cover: '' }] },
      { id: 'other', name: '第二歌单', tracks: [tracks[0]] },
    ], trash: [] });
  });
  await page.reload(); await row(801).waitFor();
  await button('歌曲操作：本地歌曲').click();
  assert.equal(await menuitem('下载歌曲').count(), 0);
  await page.keyboard.press('Escape');
  await app.evaluate(() => { globalThis.downloadQA.mode = 'hold'; });
  await download(801);
  await page.locator('.audio-export-status').filter({ hasText: '正在下载' }).waitFor();
  await app.evaluate((_, folder) => { globalThis.downloadQA.choice = folder; }, path.join(profile, 'chosen-downloads'));
  const switchError = await page.evaluate(async () => {
    try { await window.shengban.chooseDownloadsDirectory(); return ''; } catch (error) { return error.message; }
  });
  assert.match(switchError, /正在下载/);
  assert.equal(await page.evaluate(() => window.shengban.downloadsDirectory()), directory);
  await theme('浅色');
  await fit(); await capture('download-light');
  await theme('深色');
  await fit(); await capture('download-dark');
  await menu(802); assert.ok(await menuitem('下载歌曲').isDisabled()); await page.keyboard.press('Escape');
  await row(802).locator('.track-number button').click(); await ready();
  assert.ok(await button('下一首').isEnabled());
  assert.ok(await page.getByRole('slider', { name: '音量', exact: true }).isEnabled());
  await button('暂停').click();
  await button('取消歌曲下载').click();
  await page.locator('.audio-export-status').waitFor({ state: 'hidden' });
  assert.equal(await badge(801).count(), 0);
  assert.equal((await readdir(directory)).some(name => name.endsWith('.part')), false);
  await app.evaluate(() => { globalThis.downloadQA.mode = 'error'; });
  await download(801);
  await page.locator('.toast').filter({ hasText: '音轨下载失败' }).waitFor();
  await app.evaluate(() => { globalThis.downloadQA.mode = 'success'; });
  await download(801); await badge(801).waitFor();
  await row(801).getByRole('img', { name: '来自B站', exact: true }).waitFor();
  await button('设置').click();
  await page.getByRole('switch', { name: '显示已下载标志', exact: true }).click();
  await button('返回主页面').click();
  assert.equal(await badge(801).count(), 0, 'download badge can be hidden independently');
  assert.equal(await row(801).getByRole('img', { name: '来自B站', exact: true }).count(), 1);
  await menu(801); assert.ok(await menuitem('已下载').isDisabled()); await page.keyboard.press('Escape');
  assert.ok((await page.evaluate(() => window.shengban.listDownloadedAudio())).includes('https://www.bilibili.com/video/av801/'));
  await button('设置').click();
  await page.getByRole('switch', { name: '显示歌曲来源标志', exact: true }).click();
  await button('返回主页面').click();
  assert.equal(await page.locator('.track-badges').count(), 0, 'both disabled reclaim title space');
  await page.reload(); await row(801).waitFor();
  assert.equal(await page.locator('.track-badges').count(), 0, 'hidden badges survive reload');
  await button('设置').click();
  await page.getByRole('switch', { name: '显示已下载标志', exact: true }).click();
  await button('返回主页面').click();
  await badge(801).waitFor();
  assert.equal(await page.locator('.track-source').count(), 0);
  await button('设置').click();
  await page.getByRole('switch', { name: '显示歌曲来源标志', exact: true }).click();
  await button('返回主页面').click();
  await row(801).getByRole('img', { name: '来自B站', exact: true }).waitFor();
  assert.equal(await app.evaluate(() => globalThis.downloadQA.saveDialogs), 0);
  const index = JSON.parse(await readFile(path.join(directory, '.downloads.json'), 'utf8'));
  let target = path.join(directory, index.entries[0].filename);
  assert.equal((await readFile(target)).toString('ascii', 4, 8), 'ftyp');
  await page.locator('.playlist-links button[title="第二歌单"]').click(); await badge(801).waitFor();
  await page.reload(); await badge(801).waitFor();
  await menu(801); assert.ok(await menuitem('已下载').isDisabled()); await page.keyboard.press('Escape');
  await row(801).locator('.track-number button').click(); await ready();
  await page.getByRole('img', { name: '已下载歌曲播放', exact: true }).waitFor();
  assert.match((await sourceState()).url, /local-audio\.html/);
  assert.ok((await sourceState()).duration > 6);
  assert.ok((await sourceState()).time < 2);
  await page.evaluate(() => window.shengban.clearAudioCache());
  await page.evaluate(() => window.shengban.planAudioCache(['https://www.bilibili.com/video/av801/']));
  await page.waitForTimeout(400);
  assert.equal((await page.evaluate(() => window.shengban.audioCacheStats())).count, 0, 'downloaded song skips cache');
  await page.evaluate(() => window.shengban.clearAudioCache());
  assert.ok((await readFile(target)).length > 1000);
  await page.evaluate(() => window.shengban.control('seek', 4));
  await page.evaluate(() => window.shengban.control('pause'));
  await button('视频').click(); await page.evaluate(() => window.shengban.ensureVideo());
  assert.match((await sourceState()).url, /test-source\.html/);
  assert.ok(Math.abs((await sourceState()).time - 4) < .25);
  assert.equal((await sourceState()).paused, true);
  await button('歌单').click();
  await row(801).locator('.track-number button').click(); await ready();
  await button('当前歌曲更多操作').click();
  await menuitem('打开文件位置').waitFor();
  assert.equal(await menuitem('下载歌曲').count(), 0);
  await page.keyboard.press('Escape');
  await button('设置').click();
  await button('打开文件夹').click();
  assert.equal(await app.evaluate(() => globalThis.downloadQA.folder), directory);
  await button('返回主页面').click();
  await button('暂停').click();
  await fit(); await capture('downloaded-dark');
  await theme('浅色');
  await fit(); await capture('downloaded-light');
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => win.isVisible());
    win.setContentSize(600, 480); win.setPosition(0, 0);
  });
  await page.waitForTimeout(300);
  await button('当前歌曲更多操作').click(); await menuitem('打开文件位置').waitFor();
  await fit(); await capture('downloaded-minimum');
  await page.keyboard.press('Escape');
  const originalTarget = target;
  const nextDirectory = path.join(profile, 'chosen-downloads');
  await app.evaluate((_, folder) => { globalThis.downloadQA.choice = folder; }, nextDirectory);
  assert.equal(await page.evaluate(() => window.shengban.chooseDownloadsDirectory()), nextDirectory);
  await badge(801).waitFor({ state: 'hidden' });
  assert.ok((await readFile(originalTarget)).length > 1000, 'switch preserves original download');
  await download(801); await badge(801).waitFor();
  directory = nextDirectory;
  const nextIndex = JSON.parse(await readFile(path.join(directory, '.downloads.json'), 'utf8'));
  target = path.join(directory, nextIndex.entries[0].filename);
  assert.notEqual(target, originalTarget);
  assert.ok((await readFile(target)).length > 1000);
  await app.close(); app = await launch(); page = await setup();
  assert.equal(await page.evaluate(() => window.shengban.downloadsDirectory()), nextDirectory, 'folder preference survives full restart');
  await badge(801).waitFor();
  await row(801).locator('.track-number button').click(); await ready();
  await page.getByRole('img', { name: '已下载歌曲播放', exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.downloadQA.requested), [], 'restart local playback uses no download API');
  // Removing the file externally must remove the badge and fall back online.
  await page.locator('.playlist-links button[title="我喜欢的"]').click();
  await row(802).locator('.track-number button').click(); await ready();
  await unlink(target);
  await page.evaluate(() => window.shengban.listDownloadedAudio());
  await badge(801).waitFor({ state: 'hidden' });
  await row(801).locator('.track-number button').click(); await ready();
  assert.match((await sourceState()).url, /test-source\.html/);
  await button('暂停').click();
  // Reload and shutdown cancel incomplete downloads without a completed badge.
  await app.evaluate(() => { globalThis.downloadQA.mode = 'hold'; });
  await download(803); await page.locator('.audio-export-status').filter({ hasText: '正在下载' }).waitFor();
  await page.reload(); await row(803).waitFor();
  assert.equal(await badge(803).count(), 0);
  assert.equal((await readdir(directory)).some(name => name.endsWith('.part')), false);
  await download(803); await page.locator('.audio-export-status').filter({ hasText: '正在下载' }).waitFor();
  await app.close(); app = null;
  assert.equal((await readdir(directory)).some(name => name.endsWith('.part')), false);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: ['chosen directory + full restart persistence',
    'directory switch refused during download', 'old files preserved on switch', 'no save dialog', 'cancel and errors',
    'unlocked playback', 'local hidden', 'cross-playlist badges', 'reload and restart persistence',
    'real MP4 playback from zero', 'skip downloaded cache', 'cache clear preserves downloads',
    'video progress handoff', 'folder action', 'light/dark/minimum UI', 'missing file fallback', 'reload/close cleanup'], output }, null, 2));
} catch (error) {
  if (app) await capture('failure').catch(() => {});
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
