import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const name = process.argv[2] || 'content';
const output = path.join(root, 'output/playwright/performance');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-content-performance-'));
const track = { kind: 'netease', url: 'kilikili-netease:1', title: 'Content performance', artist: 'Fixture', duration: 180 };
const playlists = Array.from({ length: 40 }, (_, index) => ({
  id: index ? `list-${index}` : 'favorites', name: `Playlist ${index + 1}`, tracks: [track],
}));
const trash = Array.from({ length: 500 }, (_, index) => ({
  id: `trash-${index}`, playlistId: 'favorites', playlistName: 'Playlist 1', deletedAt: Date.now(),
  index, previousUrl: '', nextUrl: '',
  track: { ...track, url: `kilikili-netease:${index + 2}`, title: `Trash song ${index + 1}` },
}));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1, playlists, trash }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'karaoke', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'single', queue: null,
}));
const rate = 8000, wav = Buffer.alloc(44 + rate * 180 * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < rate * 180; i++) wav.writeInt16LE(Math.round(Math.sin(i * Math.PI * 880 / rate) * 1000), 44 + i * 2);
let app;
try {
  await mkdir(output, { recursive: true });
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(process.env.KILIKILI_ELECTRON_PATH ? [] : ['.']), '--smoke-test'], cwd: root, env,
  });
  await app.firstWindow();
  let page;
  for (let i = 0; i < 150 && !page; i++) {
    page = app.windows().find(page => /^(file:|https?:)/.test(page.url()) && !page.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page);
  await page.waitForSelector('.mode-switch button:enabled');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ app, BrowserWindow, ipcMain, session }, audio) => {
    const require = process.mainModule.require, path = require('node:path');
    const ok = data => ({ body: { code: 200, ...data } });
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      login_status: () => ok({ data: { profile: null } }),
      song_detail: () => ok({ songs: [{ id: 1, name: 'Content performance', ar: [{ name: 'Fixture' }], dt: 180000, al: {} }] }),
      song_url_v1: () => ok({ data: [{ id: 1, code: 200, url: 'https://m701.music.126.net/performance.wav' }] }),
    });
    const original = Array.from({ length: 1500 }, (_, i) => {
      const seconds = i * 4;
      return `[${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.000]Performance lyric ${i + 1}`;
    }).join('\n');
    ipcMain.removeHandler('netease:lyrics');
    ipcMain.handle('netease:lyrics', () => ({ original, translation: '', romanized: '', instrumental: false }));
    const items = Array.from({ length: 50 }, (_, i) => ({
      id: String(i), author: `Listener ${i + 1}`, avatar: '', created: 1700000000, likes: i,
      replyCount: 0, replies: [], emotes: [], pinned: false,
      message: `Comment ${i + 1}: ` + 'Deterministic comment content. '.repeat(12),
    }));
    ipcMain.removeHandler('netease:comments');
    ipcMain.handle('netease:comments', () => ({ items, page: 1, total: 50, hasMore: false }));
    session.defaultSession.protocol.handle('https', request => {
      const bytes = Buffer.from(audio, 'base64');
      const match = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
      const start = Number(match?.[1] || 0), end = match?.[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
      return new Response(bytes.subarray(start, end + 1), {
        status: match ? 206 : 200, headers: { 'content-type': 'audio/wav', 'accept-ranges': 'bytes',
          'content-length': String(end - start + 1),
          ...(match ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}) },
      });
    });
    const window = BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().endsWith('#taskbar-popup'));
    window.show(); window.unmaximize(); window.setContentSize(1250, 820);
  }, wav.toString('base64'));
  const button = name => page.getByRole('button', { name, exact: true });
  await button('听歌').click();
  await button('播放第 1 首歌曲').click();
  await button('暂停').waitFor();
  await page.waitForFunction(() => Number(document.querySelector('input[aria-label="播放进度"]').value) > 1);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
  const results = [];
  const sample = async label => {
    await page.waitForTimeout(1500);
    const start = await metrics();
    await page.waitForTimeout(5000);
    const end = await metrics();
    const result = { label, seconds: end.Timestamp - start.Timestamp,
      taskMS: (end.TaskDuration - start.TaskDuration) * 1000,
      scriptMS: (end.ScriptDuration - start.ScriptDuration) * 1000,
      layoutMS: (end.LayoutDuration - start.LayoutDuration) * 1000,
      heapMB: end.JSHeapUsedSize / 1024 / 1024 };
    results.push(result);
    console.log(JSON.stringify(result));
  };
  await sample('sidebar-40-playing');
  await button('查看当前歌曲歌词').click();
  await page.waitForFunction(() => document.querySelectorAll('.lyric-line').length === 1500);
  await sample('lyrics-1500-playing');
  await button('网易云评论').click();
  await page.waitForFunction(() => document.querySelectorAll('.comments-list > .comment').length === 50);
  await sample('lyrics-1500-comments-50-playing');
  await button('关闭评论').click();
  await button('关闭歌词').click();
  await page.locator('.playlist-trash-link').click();
  await page.waitForFunction(() => document.querySelector('.trash-table')?.getAttribute('aria-rowcount') === '501'
    && document.querySelector('[data-trash-id][aria-rowindex="2"]'));
  assert.ok(await page.locator('[data-trash-id]').count() < 100);
  await sample('trash-500-playing');
  await page.screenshot({ path: path.join(output, `${name}.png`) });
  await page.locator('.trash-page').evaluate(page => { page.scrollTop = page.scrollHeight; });
  await page.locator('[data-trash-id][aria-rowindex="501"]').waitFor();
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, `${name}.json`), JSON.stringify({
    name, executable: process.env.KILIKILI_ELECTRON_PATH || 'development', results,
  }, null, 2));
  console.log(JSON.stringify({ result: 'passed', name }));
} finally {
  await app?.close().catch(() => {});
}
