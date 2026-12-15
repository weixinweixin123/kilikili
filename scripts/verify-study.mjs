// Silent, offline desktop integration test. Run after building, with an isolated temporary profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const packaged = process.env.KILIKILI_ELECTRON_PATH;
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-study-'));
const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
const tracks = [1, 2].map(i => ({ url: 'kilikili-netease:' + i, kind: 'netease', title: '课文 ' + i, artist: '示例', duration: 6 }));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1,
  playlists: [{ id: 'favorites', name: '我喜欢的', tracks }], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
const wav = Buffer.alloc(44 + 8000 * 6 * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
let app, page;
const errors = [];
const button = name => page.getByRole('button', { name, exact: true });
const fontScope = () => page.getByRole('combobox', { name: '字体应用范围' });
const slider = name => page.getByRole('slider', { name, exact: true });
const media = () => app.evaluate(({ webContents }) => {
  const wc = webContents.getAllWebContents().find(wc => wc.getURL().includes('/remote-audio.html'));
  return wc?.executeJavaScript('(() => {const a=document.querySelector("audio"); return {time:a.currentTime, paused:a.paused,loop:a.loop,ended:a.ended,rate:a.playbackRate,line:globalThis.kilikiliStudyLine?.start}})()');
});
const wait = async (condition, label) => {
  const until = Date.now() + 7000;
  let value;
  do {
    value = await media();
    if (value && condition(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 35));
  } while (Date.now() < until);
  throw new Error(label + ' ' + JSON.stringify(value) + ' ' + (await page.locator('body').innerText()).slice(-420));
};
const pausedAt = async end => {
  const stopped = await wait(s => s.paused && s.line === undefined && s.time > end - .05 && s.time <= end && !s.ended, 'pause at ' + end);
  console.log('Paused at', stopped.time, 'target', end, 'speed', stopped.rate);
};
async function openApp() {
  app = await _electron.launch({
    executablePath: packaged || require('electron'), cwd: path.resolve(import.meta.dirname, '..'), env,
    args: [...(packaged ? [] : ['.']), '--smoke-test', '--hidden', '--mute-audio', '--noerrdialogs',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  });
  page = await mainPage(app);
  page.setDefaultTimeout(7500);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(async ({ app, session, BrowserWindow, ipcMain }, input) => {
    const require = process.mainModule.require, path = require('node:path');
    require(path.join(app.getAppPath(), 'electron/netease-api.cjs')).createNeteaseApi = () => ({
      song_url_v1: args => ({ body: { code: 200, data: [{ id: Number(args.id), code: 200, url: 'https://m701.music.126.net/study.wav' }] } }),
    });
    ipcMain.removeHandler('netease:lyrics');
    ipcMain.handle('netease:lyrics', () => ({
      original: '[00:00.00]時代の風\n[00:01.50]夜空の星\n[00:03.00]明日の道\n[00:04.50]終わり',
      translation: '[00:00.00]时代的风\n[00:01.50]夜空的星', romanized: '',
    }));
    ipcMain.removeHandler('lyrics:japanese-readings');
    ipcMain.handle('lyrics:japanese-readings', (_, lines) => lines.map(text => {
      const words = text.startsWith('時代') ? [{ text: '時代', reading: 'じだい', romanized: 'jidai' },
        { text: 'の風', reading: 'のかぜ', romanized: 'nokaze' }] : [{ text, reading: text, romanized: 'kotoba' }];
      return { words, hiragana: words.map(w => w.reading).join(''), romanized: words.map(w => w.romanized).join(' ') };
    }));
    await session.defaultSession.protocol.handle('https', request => {
      if (!request.url.endsWith('/study.wav')) return new Response('', { status: 404 });
      const bytes = Buffer.from(input, 'base64');
      const range = request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(bytes.length - 1, Number(range[2])) : bytes.length - 1;
      return new Response(bytes.subarray(start, end + 1), { status: range ? 206 : 200,
        headers: { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1),
          ...(range ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}) } });
    });
    for (const win of BrowserWindow.getAllWindows()) if (win.isVisible()) throw Error('Expected hidden test windows');
  }, wav.toString('base64'));
  await button('查看歌词：课文 1').waitFor();
}
async function enterStudy() {
  await button('查看歌词：课文 1').click();
  if (await button('学唱模式').getAttribute('aria-pressed') !== 'true') await button('学唱模式').click();
  await page.locator('.study-aligned-word').first().waitFor();
}
try {
  await openApp();
  await enterStudy();
  const line = index => page.locator('.study-timestamp').nth(index);
  assert.equal(await button('自由批注').count(), 0);
  assert.equal(await button('完成批注').count(), 0);
  await line(1).locator('time').click();
  await wait(s => s.line === 1.5 && !s.paused, 'start without an active track');
  await pausedAt(3);
  await page.evaluate(() => window.shengban.control('rate', 2));
  await button('画笔').click();
  await line(0).locator('svg').click();
  await wait(s => s.line === 0 && s.rate === 2 && !s.paused, 'start from pause with pen');
  await line(2).click();
  await pausedAt(4.5);
  await line(3).click();
  await pausedAt(6);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.now-playing-title').textContent(), '课文 1');
  await page.evaluate(() => window.shengban.control('rate', .5));
  await line(0).click();
  await wait(s => s.line === 0 && !s.paused, 'start before leaving');
  await button('学唱模式').click();
  await wait(s => s.paused && s.line === undefined, 'leave study cancels audition');
  await button('学唱模式').click();
  await button('断句').click();
  const first = page.locator('.study-aligned-original').first();
  await first.locator('.study-phrase').press('Enter');
  assert.equal(await first.textContent(), '時｜代');
  await button('荧光笔').click();
  const rect = await first.boundingBox();
  await page.mouse.move(rect.x + 3, rect.y + rect.height - 4);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width - 3, rect.y + rect.height - 4, { steps: 8 });
  await page.mouse.up();
  const strokes = page.locator('.ink-layer g[data-ink-id]');
  await strokes.waitFor({ state: 'attached' });
  await button('撤销').click();
  await strokes.waitFor({ state: 'detached' });
  await button('撤销').click();
  assert.equal(await first.textContent(), '時代');
  await button('重做').click();
  await button('重做').click();
  await strokes.waitFor({ state: 'attached' });
  await button('文字').click();
  await page.mouse.click(rect.x + 240, rect.y + 12);
  await page.getByLabel('文字批注').fill('换气');
  await page.getByLabel('文字批注').press('Enter');
  await button('点读').click();
  await page.locator('.ink-label').waitFor();
  await button('编辑歌词 時代の風').click();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await button('添加换气').click();
  await page.getByRole('textbox', { name: '换气注释 1', exact: true }).fill('两拍');
  await button('断句').click();
  await button('编辑换气 · 两拍').waitFor();
  await button('点读').click();
  await button('修改「時代」的平假名').click();
  await page.getByLabel('这个词的平假名').fill('とき');
  await page.locator('.study-word-form input[aria-label="这个词的平假名"]').press('Tab');
  await page.locator('.study-word-form button[type="submit"]').click();
  assert.equal(await button('修改「時代」的平假名').textContent(), 'とき');
  await button('关闭歌词').click();
  await button('设置').click();
  await fontScope().selectOption('study');
  await slider('字体粗细').fill('700');
  await slider('字体大小').fill('1.3');
  await fontScope().selectOption('player');
  await slider('字体粗细').fill('300');
  await fontScope().selectOption('global');
  assert.equal(await slider('字体粗细').inputValue(), '400');
  await button('返回主页面').click();
  await app.close();
  app = null;
  await openApp();
  await enterStudy();
  await page.locator('.ink-label').waitFor();
  assert.equal(await page.locator('.ink-label').textContent(), '换气');
  assert.equal(await page.locator('.study-aligned-original').first().textContent(), '時｜代');
  await button('编辑换气 · 两拍').waitFor();
  assert.equal(await button('修改「時代」的平假名').textContent(), 'とき');
  assert.equal(await page.locator('.ink-layer g[data-ink-id]').count(), 1);
  const fonts = await page.evaluate(() => ['.lyrics-page', '.transport', '.listen-sidebar', 'html'].map(selector => {
    const css = getComputedStyle(document.querySelector(selector));
    return [css.getPropertyValue('--font-scale').trim(), css.getPropertyValue('--weight-shift').trim(), css.fontWeight];
  }));
  console.log('Restored page fonts', fonts);
  assert.deepEqual(fonts.map(f => f.slice(0, 2)), [['1.3','300'],['1','-100'],['1','0'],['1','0']]);
  assert.equal(fonts[0][2], '700');
  assert.deepEqual(errors, []);
  console.log('Verified hidden desktop study, silent audio, history, restart and font isolation');
} catch (error) {
  console.error(errors);
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 470));
  throw error;
} finally {
  await app?.close().catch(() => {});
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
