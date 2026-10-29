import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output/playwright/audio-download');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-download-qa-'));
const target = path.join(profile, 'exported-song.m4a');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5195 } });
const live = process.env.KILIKILI_LIVE_DOWNLOAD === '1';
let app;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0], SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: process.env.KILIKILI_ELECTRON_PATH ? ['--smoke-test'] : ['.', '--smoke-test'], cwd: root, env,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await page.getByRole('button', { name: '听歌', exact: true }).click();
  await page.evaluate(async () => {
    await window.shengban.saveLibrary({ version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [
      { url: 'https://www.bilibili.com/video/av170001/', title: '下载测试歌曲', customTitle: true, artist: 'QA', duration: 200, cover: '' },
      { url: 'https://www.bilibili.com/video/av170002/', title: '另一首歌曲', customTitle: true, artist: 'QA', duration: 20, cover: '' },
      { url: 'kilikili-local:qa', kind: 'local', localPath: 'C:\\QA\\local.wav', title: '本地歌曲', artist: 'QA', duration: 20, cover: '' },
    ] }] });
  });
  await app.evaluate(({ dialog }, filePath) => {
    globalThis.downloadQA = { path: filePath, dialog: null, mode: 'success', release: null };
    dialog.showSaveDialog = async (_window, options) => {
      globalThis.downloadQA.dialog = options;
      return globalThis.downloadQA.mode === 'cancel-dialog' ? { canceled: true } : { filePath: globalThis.downloadQA.path };
    };
  }, target);
  await page.reload();
  await page.getByRole('button', { name: '歌曲操作：下载测试歌曲', exact: true }).waitFor();
  const rowMenu = title => page.getByRole('button', { name: `歌曲操作：${title}`, exact: true }).click();
  const exportRow = async title => {
    await rowMenu(title);
    await page.getByRole('menuitem', { name: '导出歌曲音频', exact: true }).click();
  };
  const snapshot = async name => {
    await page.screenshot({ path: path.join(output, `${name}.png`), scale: 'css' });
  };
  const fit = async () => page.evaluate(() => {
    for (const selector of ['.audio-export-status', '.transport']) {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      if (rect && (rect.x < 0 || rect.y < 0 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1)) throw new Error(`${selector} clipped`);
    }
  });
  if (live) {
    await exportRow('下载测试歌曲');
    await page.locator('.toast').filter({ hasText: '音频已导出' }).waitFor({ timeout: 120000 });
    const bytes = await readFile(target);
    assert.equal(bytes.toString('ascii', 4, 8), 'ftyp');
    const decoded = await page.evaluate(async base64 => {
      const data = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      const context = new AudioContext();
      try {
        const audio = await context.decodeAudioData(data.buffer);
        return { duration: audio.duration, channels: audio.numberOfChannels,
          hasSignal: audio.getChannelData(0).some(sample => Math.abs(sample) > 0.001) };
      } finally { await context.close(); }
    }, bytes.toString('base64'));
    assert.ok(decoded.duration > 100 && decoded.duration < 300);
    assert.ok(decoded.hasSignal && decoded.channels > 0);
    assert.equal(await page.locator('.now-playing strong').textContent(), '未选择视频');
    console.log('Live download:', { bytes: bytes.length, duration: decoded.duration });
  }
  await app.evaluate(({ session }) => {
    const ses = session.defaultSession;
    const original = ses.fetch.bind(ses);
    const data = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), Buffer.alloc(2048)]);
    ses.fetch = async (url, options) => {
      if (url.includes('/x/web-interface/view')) {
        const video = new URL(url);
        const aid = Number(video.searchParams.get('aid'));
        return Response.json({ code: 0, data: { aid, title: 'QA song', pages: [{ page: 1, cid: 1 }] } });
      }
      if (url.includes('/x/player/playurl')) return Response.json({ code: 0, data: {
        dash: { audio: [{ mimeType: 'audio/mp4', codecs: 'mp4a.40.2', baseUrl: 'https://qa.bilivideo.com/audio.m4a' }] },
      } });
      if (url.startsWith('https://qa.bilivideo.com/')) {
        if (globalThis.downloadQA.mode === 'hold') {
          return new Response(new ReadableStream({
            start(controller) {
              controller.enqueue(data);
              globalThis.downloadQA.release = () => { controller.enqueue(data); controller.close(); };
              options.signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')), { once: true });
            },
          }), { headers: { 'content-type': 'audio/mp4', 'content-length': String(data.length * 2) } });
        }
        if (globalThis.downloadQA.mode === 'error') return new Response('denied', { status: 403 });
        return new Response(data, { headers: { 'content-type': 'audio/mp4', 'content-length': String(data.length) } });
      }
      return original(url, options);
    };
  });
  await rowMenu('下载测试歌曲');
  await snapshot('row-menu');
  await page.keyboard.press('Escape');
  await rowMenu('本地歌曲');
  assert.equal(await page.getByRole('menuitem', { name: '导出歌曲音频', exact: true }).count(), 0);
  await page.keyboard.press('Escape');

  await app.evaluate(() => { globalThis.downloadQA.mode = 'cancel-dialog'; });
  await exportRow('下载测试歌曲');
  await page.locator('.toast').filter({ hasText: '音频导出已取消' }).waitFor();
  assert.equal(await page.locator('.audio-export-status').count(), 0);

  await app.evaluate(() => { globalThis.downloadQA.mode = 'hold'; });
  await exportRow('下载测试歌曲');
  await page.locator('.audio-export-status').filter({ hasText: '正在下载' }).waitFor();
  if (await page.getByRole('button', { name: '切换浅色模式' }).count()) await page.getByRole('button', { name: '切换浅色模式' }).click();
  await fit(); await snapshot('download-light');
  await page.getByRole('button', { name: '切换深色模式' }).click();
  await fit(); await snapshot('download-dark');
  await page.getByRole('button', { name: '播放第 2 首歌曲', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '播放', exact: true }).waitFor();
  assert.equal(await page.getByRole('slider', { name: '音量', exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole('button', { name: '下一首', exact: true }).isEnabled(), true);
  await rowMenu('另一首歌曲');
  assert.equal(await page.getByRole('menuitem', { name: '导出歌曲音频', exact: true }).isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '当前歌曲更多操作', exact: true }).click();
  assert.equal(await page.getByRole('menuitem', { name: '导出歌曲音频', exact: true }).isDisabled(), true);
  await page.keyboard.press('Escape');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(600, 480));
  await fit(); await snapshot('download-small');
  await page.getByRole('button', { name: 'K歌', exact: true }).click();
  await page.locator('.audio-export-status').waitFor();
  await fit(); await snapshot('download-karaoke');
  await page.getByRole('button', { name: '取消音频导出', exact: true }).click();
  await page.locator('.audio-export-status').waitFor({ state: 'hidden' });
  assert.equal((await readdir(profile)).some(name => name.endsWith('.part')), false);
  await page.getByRole('button', { name: '听歌', exact: true }).click();
  await app.evaluate(() => { globalThis.downloadQA.mode = 'error'; });
  await exportRow('下载测试歌曲');
  await page.locator('.toast').filter({ hasText: '音轨下载失败' }).waitFor();
  await app.evaluate(() => { globalThis.downloadQA.mode = 'success'; });
  await page.getByRole('button', { name: '当前歌曲更多操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '导出歌曲音频', exact: true }).click();
  await page.locator('.toast').filter({ hasText: '音频已导出' }).waitFor();
  assert.equal((await readFile(target)).toString('ascii', 4, 8), 'ftyp');
  assert.equal((await readdir(profile)).some(name => name.endsWith('.part')), false);
  const options = await app.evaluate(() => globalThis.downloadQA.dialog);
  assert.deepEqual(options.filters[0].extensions, ['m4a']);
  await app.evaluate(() => { globalThis.downloadQA.mode = 'hold'; });
  await exportRow('下载测试歌曲');
  await page.locator('.audio-export-status').filter({ hasText: '正在下载' }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '歌曲操作：下载测试歌曲', exact: true }).waitFor();
  assert.equal(await page.locator('.audio-export-status').count(), 0);
  assert.equal((await readdir(profile)).some(name => name.endsWith('.part')), false);
  await exportRow('下载测试歌曲');
  await page.locator('.audio-export-status').filter({ hasText: '正在下载' }).waitFor();
  await app.close();
  app = null;
  assert.equal((await readdir(profile)).some(name => name.endsWith('.part')), false);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', live, checks: ['row-menu', 'footer-menu', 'unplayed-export', 'cancel-dialog', 'cancel-download', 'progress',
    'playback-unlocked', 'switch-mode', 'local-hidden', 'error-recovery', 'saved-container', 'reload-cleanup', 'close-cleanup'], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
