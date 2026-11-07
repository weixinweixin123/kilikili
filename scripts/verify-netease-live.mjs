import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-netease-live-'));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5220,
  watch: { ignored: ['**/release/**', '**/output/**'] } } });
let app;
try {
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (process.env.KILIKILI_ELECTRON_PATH) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(process.env.KILIKILI_ELECTRON_PATH ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.firstWindow();
  let page;
  for (let i = 0; !page && i < 150; i++) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page);
  await page.waitForSelector('.mode-switch button:enabled');
  await page.getByRole('button', { name: '听歌', exact: true }).click();
  const metadataOnly = process.env.KILIKILI_LIVE_METADATA_ONLY === '1';
  const result = await page.evaluate(async metadataOnly => {
    const bridge = window.shengban;
    const search = await bridge.neteaseSearch('贝多芬 月光奏鸣曲');
    const playlist = await bridge.neteasePlaylist('3778678');
    const qr = await bridge.neteaseLoginStart();
    await bridge.neteaseLoginCancel();
    if (metadataOnly) return { total: search.total, playlist: playlist.name, count: playlist.tracks.length, qr: Boolean(qr?.image) };
    const track = { url: 'kilikili-netease:5276808', kind: 'netease', title: '月光奏鸣曲', artist: '', duration: 0, cover: '' };
    const opened = await bridge.openNetease(track, 'live-netease-qa');
    return { total: search.total, playlist: playlist.name, count: playlist.tracks.length, qr: Boolean(qr?.image), opened };
  }, metadataOnly);
  if (metadataOnly) {
    assert.ok(result.total > 0 && result.count > 0 && result.qr);
    console.log(JSON.stringify({ result: 'passed', metadataOnly, ...result }, null, 2));
  } else {
  assert.ok(result.total > 0 && result.count > 0 && result.qr && result.opened);
  await page.waitForFunction(() => Number(document.querySelector('input[aria-label="播放进度"]')?.max) > 0);
  assert.equal(await page.evaluate(() => window.shengban.control('play')), true);
  await page.waitForTimeout(1200);
  const media = await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().includes('remote-audio.html'));
    return wc.executeJavaScript('({time:document.querySelector("audio").currentTime,duration:document.querySelector("audio").duration,paused:document.querySelector("audio").paused,host:new URL(document.querySelector("audio").src).hostname})');
  });
  assert.ok(media.time > .5 && media.duration > 30 && !media.paused);
  console.log(JSON.stringify({ result: 'passed', ...result, media }, null, 2));
  }
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
