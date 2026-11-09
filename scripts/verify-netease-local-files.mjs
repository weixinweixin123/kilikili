import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, open } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { scanNeteaseLocal } = require('../electron/netease-local-scan.cjs');
const { createNcmAudioSource, audioType } = require('../electron/netease-ncm.cjs');
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const directories = process.argv.slice(2).map(directory => path.resolve(directory));
assert.ok(directories.length, 'Pass the existing music directories to inspect read-only');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, 'output/playwright/netease-local-files');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-local-files-'));
const scanned = await scanNeteaseLocal({ defaults: directories });
const samples = ['.mp3', '.flac'].map(extension => scanned.records.find(record =>
  record.id && path.extname(record.file).toLowerCase() === extension)).filter(Boolean);
const probe = createNcmAudioSource(), formats = new Set();
try {
  for (const record of scanned.records.filter(record => record.id && path.extname(record.file).toLowerCase() === '.ncm')) {
    const url = await probe.open(record.file);
    const response = await probe.handle(new Request(url, { method: 'HEAD' }));
    const mime = response.headers.get('content-type');
    if (!formats.has(mime)) { formats.add(mime); samples.push({ ...record, mime }); }
    if (formats.size === 2) break;
  }
} finally { await probe.dispose(); }
for (const record of scanned.records.filter(record => path.extname(record.file).toLowerCase() === '.mp3')) {
  const file = await open(record.file, 'r'), header = Buffer.alloc(16);
  try { await file.read(header, 0, header.length, 0); }
  finally { await file.close(); }
  if (audioType(header) === 'audio/flac') {
    samples.push({ ...record, id: record.id || '99990001', mislabeled: true });
    break;
  }
}
assert.ok(samples.length, 'No directly playable local files with exact NetEase IDs found');
const hashFile = async file => {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
};
const originalHashes = await Promise.all(samples.map(record => hashFile(record.file)));
await writeFile(path.join(profile, 'netease-local.json'), JSON.stringify({ version: 1, enabled: true,
  directories, excluded: [], ...scanned }));
await writeFile(path.join(profile, 'audio-settings.json'), JSON.stringify({ version: 1, volume: 0.03, muted: true, volumeLeveling: true }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1, playlists: [{
  id: 'favorites', name: '我喜欢的', tracks: samples.map(record => ({ url: `kilikili-netease:${record.id}`, kind: 'netease',
    title: record.title || '本地网易云音频', artist: record.artists.join(' / '), duration: record.duration, cover: '' })),
}], trash: [] }));
let app, page;
const server = await createServer({ root, optimizeDeps: { include: ['@soundtouchjs/worklet-base'] },
  server: { host: '127.0.0.1', port: 5228,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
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
  await app.evaluate(({ app, session }) => {
    const require = process.mainModule.require;
    globalThis.localStreamCalls = 0;
    process.mainModule.require(require('node:path').join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      login_status: async () => ({ body: { code: 200, data: { profile: null } } }),
      song_url_v1: async () => {
        globalThis.localStreamCalls++;
        throw new Error('Local playback must not resolve an online audio URL');
      },
    });
    session.defaultSession.protocol.handle('https', () => new Response('', { status: 404 }));
  });
  await page.waitForSelector('.mode-switch button:enabled');
  const media = () => app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().includes('/remote-audio.html'));
    return wc?.executeJavaScript('(() => { const a=document.querySelector("audio"); return {src:a.currentSrc,time:a.currentTime,paused:a.paused,duration:a.duration,volume:a.volume,error:a.error?.message}; })()');
  });
  const played = [];
  for (let index = 0; index < samples.length; index++) {
    if (index) await page.getByRole('button', { name: '静音', exact: true }).click();
    await page.getByRole('button', { name: `播放第 ${index + 1} 首歌曲`, exact: true }).click();
    await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => window.shengban.loadAudioSettings().then(value => value.volumeLeveling)), true,
      'initially muted local playback preserves leveling without attempting a silent native source');
    assert.equal(await page.locator('.toast').filter({ hasText: /连接失败|接入已结束|处理器已停止/ }).count(), 0);
    await page.getByRole('button', { name: '取消静音', exact: true }).click();
    for (let attempt = 0; attempt < 80; attempt++) {
      const current = await media();
      if (current?.time > .15 && current.volume === 1) break;
      await page.waitForTimeout(100);
    }
    const state = await media();
    assert.ok(state.src.startsWith(path.extname(samples[index].file).toLowerCase() === '.ncm' ? 'kilikili-ncm:' : 'file:///'));
    assert.ok(state.duration > 0 && state.time > .15 && !state.paused && !state.error);
    assert.equal(state.volume, 1, 'real local files connect to the shared audio processing graph');
    assert.equal(await page.evaluate(() => window.shengban.loadAudioSettings().then(value => value.volumeLeveling)), true);
    assert.equal(await page.locator('.toast').filter({ hasText: /连接失败|接入已结束|处理器已停止/ }).count(), 0);
    await page.getByRole('img', { name: '网易云本地文件播放' }).waitFor();
    const progress = page.getByRole('slider', { name: '播放进度', exact: true }), box = await progress.boundingBox();
    const before = await media();
    await page.mouse.move(box.x + box.width * .2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .7, box.y + box.height / 2, { steps: 10 });
    const during = await media();
    assert.ok(Math.abs(during.time - before.time) < 3, 'dragging must not seek until release');
    await page.mouse.up();
    await page.waitForTimeout(400);
    const after = await media();
    assert.ok(Math.abs(after.time - before.duration * .7) < 3, 'release seeks the actual local audio');
    played.push({ extension: path.extname(samples[index].file), mime: samples[index].mime, mislabeled: samples[index].mislabeled,
      duration: state.duration, played: true, seek: true });
  }
  assert.deepEqual(await Promise.all(samples.map(record => hashFile(record.file))), originalHashes, 'local originals remain untouched');
  assert.equal(await app.evaluate(() => globalThis.localStreamCalls), 0);
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('region', { name: '网易云音乐下载文件夹', exact: true }).scrollIntoViewIfNeeded();
  await page.getByText(`${scanned.records.length} 首可匹配`, { exact: false }).waitFor();
  const capture = async filename => {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      win.show(); win.focus();
    });
    await page.waitForTimeout(250);
    const image = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      return (await win.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(path.join(output, filename), Buffer.from(image, 'base64'));
  };
  await capture('real-directories-settings.png');
  await page.getByRole('slider', { name: '页面缩放', exact: true }).fill('1.5');
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    if (win.isMaximized()) win.unmaximize();
    win.setContentSize(600, 480);
  });
  await page.waitForTimeout(300);
  await page.getByRole('region', { name: '网易云音乐下载文件夹', exact: true }).scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await capture('local-settings-small-zoom.png');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, matchedFiles: scanned.records.length,
    exactIdFiles: scanned.records.filter(record => record.id).length, unsupportedNcm: scanned.encrypted,
    ncmCount: scanned.records.filter(record => path.extname(record.file).toLowerCase() === '.ncm').length,
    played, onlineAudioCalls: 0, originalsUnchanged: true, output }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  if (app) console.log(await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().includes('/remote-audio.html'));
    return { streamCalls: globalThis.localStreamCalls, media: wc && await wc.executeJavaScript(
      '(() => {const a=document.querySelector("audio");return {src:a.currentSrc,error:a.error?.message,time:a.currentTime,duration:a.duration,paused:a.paused};})()') };
  }).catch(() => null));
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
