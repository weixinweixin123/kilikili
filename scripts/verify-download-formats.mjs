// Run after npm run build, or set KILIKILI_ELECTRON_PATH to a packaged executable.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const packaged = process.env.KILIKILI_ELECTRON_PATH;
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-formats-'));
const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
const errors = [];
let app;

async function start() {
  app = await _electron.launch({
    executablePath: packaged || require('electron'), cwd: path.resolve(import.meta.dirname, '..'), env,
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--hidden', '--mute-audio', '--noerrdialogs',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  });
  const page = await mainPage(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('.app.listen-mode .listen-backdrop').waitFor({ state: 'attached' });
  page.setDefaultTimeout(10000);
  return page;
}

try {
  const sample = path.join(profile, '本地歌曲.m4a');
  const ffmpeg = path.resolve('node_modules/@seankit/ffmpeg-win32-x64/bin/ffmpeg.exe');
  execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-t', '1', '-c:a', 'aac', sample], { windowsHide: true });
  const local = { url: 'kilikili-local:' + createHash('sha256').update(sample.toLowerCase()).digest('hex').slice(0, 32),
    kind: 'local', title: 'Imported', localPath: sample, artist: 'A', duration: 1 };
  const song = { url: 'https://www.bilibili.com/video/av123/', title: 'Download', customTitle: true, artist: 'A', duration: 1 };
  await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1,
    playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [local, song] }], trash: [] }));
  await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ version: 1, mode: 'listen',
    listenPage: 'playlist', selectedPlaylistId: 'favorites' }));
  const page = await start();
  await app.evaluate(({ session, shell, BrowserWindow }, bytes) => {
    if (BrowserWindow.getAllWindows().some(win => win.isVisible())) throw Error('Hidden test required');
    globalThis.reveals = [];
    const capture = file => globalThis.reveals.push(file);
    shell.showItemInFolder = capture;
    if (shell.showItemInFolder !== capture) throw Error('Explorer must stay closed');
    session.defaultSession.fetch = async url => {
      if (url.includes('/x/web-interface/view')) return Response.json({ code: 0, data: { aid: 123, pages: [{ page: 1, cid: 12 }] } });
      if (url.includes('/x/player/playurl')) return Response.json({ code: 0, data: { dash: { audio: [
        { mimeType: 'audio/mp4', codecs: 'mp4a.40.2', baseUrl: 'https://test.bilivideo.com/test.m4a' },
      ] } } });
      if (url === 'https://test.bilivideo.com/test.m4a') return new Response(Buffer.from(bytes, 'base64'), { headers: { 'content-type': 'audio/mp4' } });
      return new Response('', { status: 404 });
    };
  }, (await readFile(sample)).toString('base64'));
  const button = name => page.getByRole('button', { name, exact: true });
  const row = track => page.locator('tr[data-track-url="' + track.url + '"]');
  const action = async (track, name) => {
    await row(track).click({ button: 'right' });
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await button('设置').click();
  await button('MP3').click();
  await button('返回主页面').click();
  await action(local, '打开文件位置');
  await action(song, '下载歌曲');
  await row(song).locator('.track-downloaded').waitFor();
  await page.reload();
  await row(song).locator('.track-downloaded').waitFor();
  await action(song, '打开文件位置');
  await button('设置').click();
  assert.equal(await button('MP3').getAttribute('aria-pressed'), 'true');
  const paths = await app.evaluate(() => globalThis.reveals);
  assert.equal(paths.length, 2);
  assert.equal(paths[0], sample);
  assert.equal(path.extname(paths[1]), '.mp3');
  execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', paths[1], '-f', 'null', '-'], { windowsHide: true });
  assert.deepEqual(errors, []);
  console.log('Passed packaged conversion, reload, imported and downloaded song reveal paths');
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 4 });
}
