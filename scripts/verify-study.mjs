// Silent, offline desktop integration test. Run after building, with an isolated temporary profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainPage } from './electron-test-helpers.mjs';
import { phraseTools } from '../shared/study-phrasing.mjs';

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
const inkOptions = () => page.getByRole('group', { name: '工具选项', exact: true });
const playerMore = () => page.locator('.transport').getByRole('button', { name: '更多操作', exact: true });
const lyricsOptions = () => page.getByRole('dialog', { name: '歌词选项', exact: true });
const pointVoice = () => page.getByRole('combobox', { name: '点读人声', exact: true });
const spoken = (rate, count) => page.waitForFunction(({ rate, count }) =>
  window.studySpeechRates.filter(value => Math.abs(value - rate) < 0.001).length >= count, { rate, count });
async function playerAction(name) {
  await playerMore().click();
  const menu = page.getByRole('menu', { name: '更多操作', exact: true });
  assert.equal(await menu.getByRole('menuitem', { name: '批注目录', exact: true }).count(), 0);
  await menu.getByRole('menuitem', { name, exact: true }).click();
}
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
    ipcMain.handle('netease:lyrics', (_, url) => url === 'kilikili-netease:2' ? {
      original: '[00:00.00]Stay with me\n[00:03.00]Light the way', translation: '', romanized: '',
    } : ({
      original: '[00:00.00]時代の風\n[00:01.50]夜空の星\n[00:03.00]明日の道\n[00:04.50]終わり',
      translation: '[00:00.00]时代的风\n[00:01.50]夜空的星', romanized: '',
    }));
    ipcMain.removeHandler('lyrics:japanese-readings');
    ipcMain.handle('lyrics:japanese-readings', (_, lines) => lines.map(text => {
      const words = text.startsWith('時代') ? [{ text: '時代', reading: 'じだい', romanized: 'jidai' },
        { text: 'の風', reading: 'のかぜ', romanized: 'nokaze' }] : [{ text, reading: text, romanized: 'kotoba' }];
      return { words, hiragana: words.map(w => w.reading).join(''), romanized: words.map(w => w.romanized).join(' ') };
    }));
    const bytes = Buffer.from(input, 'base64');
    ipcMain.removeHandler('lyrics:study-word');
    ipcMain.handle('lyrics:study-word', (_, word) => ({ headword: word, reading: '', meanings: ['测试释义'] }));
    ipcMain.removeHandler('lyrics:study-voice');
    ipcMain.handle('lyrics:study-voice', (_, word, language, voice) => voice?.startsWith('system:')
      ? require(path.join(app.getAppPath(), 'electron/study-dictionary.cjs')).readStudyWord(word, language, voice)
      : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    await session.defaultSession.protocol.handle('https', request => {
      if (!request.url.endsWith('/study.wav')) return new Response('', { status: 404 });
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
  await page.evaluate(() => {
    const play = Audio.prototype.play;
    window.studySpeechRates = [];
    Audio.prototype.play = function () {
      if (this.src.startsWith('blob:')) window.studySpeechRates.push(this.playbackRate);
      return play.call(this);
    };
  });
}
async function enterStudy() {
  await button('查看歌词：课文 1').click();
  if (await page.locator('.lyrics-page').getAttribute('data-study') !== 'true') await playerAction('学唱模式');
  await page.locator('.study-aligned-word').first().waitFor();
}
try {
  await openApp();
  await page.evaluate(() => {
    const song = 'kilikili:lyric-study:kilikili-netease:1', line = JSON.stringify([0, '時代の風']);
    return window.shengban.saveStudyEdits([
      { song, line, field: 'translation', value: '时代的风（旧译）' },
      { song, line, word: '0:時代', field: 'notes', value: [
        { kind: '换气', text: '两拍' }, { kind: '拖音', text: '' },
      ] },
      { song, line: JSON.stringify([1500, '夜空の星']), field: 'notes', value: [
        { kind: '重音', text: '这里唱重一点' },
      ] },
    ]);
  });
  await enterStudy();
  const line = index => page.locator('.study-timestamp').nth(index);
  const heading = () => page.locator('.lyrics-heading');
  const transport = page.locator('.transport');
  const collect = page.getByRole('dialog', { name: '加入歌单', exact: true });
  assert.deepEqual(await heading().getByRole('button').evaluateAll(buttons => buttons.map(button => button.ariaLabel)), ['关闭歌词']);
  assert.equal(await button('自由批注').count(), 0);
  assert.equal(await button('完成批注').count(), 0);
  await button('点读 時代').click();
  assert.equal(await pointVoice().inputValue(), 'natural');
  await spoken(1, 1);
  await pointVoice().selectOption('warm');
  await spoken(0.89, 1);
  await button('再读一次').click();
  await spoken(0.89, 2);
  await button('关闭词义').click();
  await button('点读 夜空の星').click();
  assert.equal(await pointVoice().inputValue(), 'warm');
  await spoken(0.89, 3);
  await button('关闭词义').click();
  await playerAction('歌词选项');
  await lyricsOptions().waitFor();
  await page.keyboard.press('Escape');
  await lyricsOptions().waitFor({ state: 'hidden' });
  assert.equal(await playerMore().evaluate(node => node === document.activeElement), true);
  await line(1).locator('time').click();
  await wait(s => s.line === 1.5 && !s.paused, 'start without an active track');
  await pausedAt(3);
  for (const name of ['取消喜欢', '加入歌单', '网易云评论']) {
    await transport.getByRole('button', { name, exact: true }).waitFor();
  }
  await playerAction('歌词选项');
  assert.equal(await page.locator('.lyrics-song-actions').count(), 0, 'current-song actions live in the transport');
  await button('关闭歌词选项').click();
  await transport.getByRole('button', { name: '加入歌单', exact: true }).click();
  await collect.waitFor();
  assert.equal(await collect.locator('.collect-track-title').textContent(), '课文 1');
  await button('关闭歌单窗口').click();
  await page.evaluate(() => window.shengban.control('rate', 2));
  await button('画笔').click();
  await inkOptions().getByRole('slider', { name: '粗细', exact: true }).waitFor();
  assert.equal(await button('工具设置').count(), 0);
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
  await playerAction('退出学唱模式');
  await wait(s => s.paused && s.line === undefined, 'leave study cancels audition');
  await playerAction('学唱模式');
  await button('断句').click();
  const first = page.locator('.study-aligned-original').first();
  await first.locator('.study-phrase').press('Enter');
  assert.equal(await first.textContent(), '時｜代');
  await button('荧光笔').click();
  await inkOptions().getByRole('button', { name: '紫色', exact: true }).click();
  await inkOptions().getByRole('button', { name: '粗', exact: true }).click();
  assert.equal(await slider('粗细').inputValue(), '28');
  await slider('粗细').fill('26.5');
  const rect = await first.boundingBox();
  await page.mouse.move(rect.x + 3, rect.y + rect.height - 4);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width - 3, rect.y + rect.height - 4, { steps: 8 });
  await page.mouse.up();
  const strokes = page.locator('.ink-layer g[data-ink-id]');
  await strokes.waitFor({ state: 'attached' });
  assert.equal(await strokes.locator('path').getAttribute('stroke'), '#a16ae3');
  assert.equal(await strokes.locator('path').getAttribute('stroke-width'), '26.5');
  await button('撤销').click();
  await strokes.waitFor({ state: 'detached' });
  await button('撤销').click();
  assert.equal(await first.textContent(), '時代');
  await button('重做').click();
  await button('重做').click();
  await strokes.waitFor({ state: 'attached' });
  await button('文字').click();
  await inkOptions().getByRole('slider', { name: '字号', exact: true }).waitFor();
  const textRect = await first.boundingBox();
  await page.mouse.click(textRect.x + 240, textRect.y + 12);
  await page.getByLabel('文字批注').fill('换气');
  await page.getByLabel('文字批注').press('Enter');
  await button('点读').click();
  await inkOptions().waitFor({ state: 'hidden' });
  await page.locator('.ink-label').waitFor();
  await playerAction('隐藏自由批注');
  await page.locator('.ink-label').waitFor({ state: 'hidden' });
  await playerAction('显示自由批注');
  await page.locator('.ink-label').waitFor();
  const tools = page.getByRole('toolbar', { name: '学唱工具' }).locator('.ink-study');
  assert.deepEqual(await tools.getByRole('button').evaluateAll(buttons => buttons.map(button => button.ariaLabel)),
    ['点读', '断句', '拖音']);
  const sustain = first.locator('[data-phrase-mark="sustain"]');
  const firstPhrase = first.locator('.study-phrase');
  const clickAfter = async (character) => {
    const { width, height } = await character.boundingBox();
    await character.click({ position: { x: width - 2, y: height / 2 } });
  };
  await button('拖音').click();
  assert.equal(await page.locator('.ink-layer[data-tool]').count(), 0);
  await clickAfter(firstPhrase.locator(':scope > span').first());
  assert.equal(await first.textContent(), '時—｜代');
  await sustain.click();
  assert.equal(await first.textContent(), '時｜代');
  await button('撤销').click();
  assert.equal(await first.textContent(), '時—｜代');
  await button('重做').click();
  assert.equal(await first.textContent(), '時｜代');
  await firstPhrase.press('Enter');
  await clickAfter(firstPhrase.locator(':scope > span').last());
  assert.equal(await first.textContent(), '時—｜代—', 'the boundary between separate Japanese words is editable');
  await sustain.last().click();
  await button('断句').click();
  await first.locator('[data-phrase-mark="break"]').click();
  assert.equal(await first.textContent(), '時—代');
  await button('撤销').click();
  assert.equal(await first.textContent(), '時—｜代');

  await button('点读').click();
  await button('编辑换气 · 两拍').waitFor();
  await button('编辑重音 · 这里唱重一点').waitFor();
  await button('编辑拖音').click();
  assert.equal(await page.getByRole('textbox', { name: '拖音注释 2', exact: true }).inputValue(), '');
  await page.locator('.lyric-study-editor').getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await page.locator('.study-text-translation dd').first().textContent(), '时代的风（旧译）');
  await button('编辑批注 時代の風').click();
  await page.getByRole('textbox', { name: '笔记注释 1', exact: true }).fill('记住这一段唱法');
  assert.equal(await page.locator('.study-word-form').count(), 0);
  await page.locator('.lyric-study-editor').getByRole('button', { name: '保存', exact: true }).click();
  await button('编辑笔记 · 记住这一段唱法').waitFor();
  await button('点读').click();
  await button('修改「時代」的平假名').click();
  await page.getByLabel('这个词的平假名').fill('とき');
  await page.locator('.study-word-form input[aria-label="这个词的平假名"]').press('Tab');
  await page.locator('.study-word-form button[type="submit"]').click();
  assert.equal(await button('修改「時代」的平假名').textContent(), 'とき');
  await button('拖音').click();
  await button('拖音 とき').press('Enter');
  await button('点读').click();
  assert.equal(await button('修改「時代」的平假名').textContent(), 'と—き');
  await button('修改「時代」的平假名').click();
  assert.equal(await page.getByLabel('这个词的平假名').inputValue(), `と${phraseTools.sustain.mark}き`);
  await page.locator('.study-word-form button[type="submit"]').click();
  await button('关闭歌词').click();
  await button('查看歌词：课文 2').click();
  await button('点读 Stay').waitFor();
  await button('拖音').click();
  const english = button('拖音 Stay');
  await english.press('Enter');
  assert.equal(await english.textContent(), 'S—tay');
  await english.locator('[data-phrase-mark="sustain"]').click();
  assert.equal(await english.textContent(), 'Stay');
  await button('点读').click();
  assert.equal(await page.locator('.now-playing-title').textContent(), '课文 1');
  await button('点读 Stay').click();
  assert.equal(await pointVoice().inputValue(), 'natural', 'English has its own preference');
  await spoken(1, 2);
  const nativeEnglish = await page.evaluate(async () => (await window.shengban.listSystemStudyVoices()).find(voice => voice.language === 'en'));
  if (nativeEnglish) {
    await pointVoice().selectOption(nativeEnglish.id);
    await spoken(1, 3);
    assert.equal(await pointVoice().inputValue(), nativeEnglish.id);
  }
  await button('关闭词义').click();
  assert.equal(await heading().locator('.lyrics-song-actions').count(), 0);
  await playerAction('裁剪歌曲');
  const trim = page.getByRole('dialog', { name: '裁剪歌曲', exact: true });
  assert.equal(await trim.locator('#song-trim-track strong').textContent(), '课文 2');
  await button('关闭裁剪设置').click();
  await playerAction('歌词选项');
  const previewActions = page.getByRole('group', { name: '歌曲操作：课文 2', exact: true });
  await previewActions.getByRole('button', { name: '歌词页加入歌单', exact: true }).click();
  await collect.waitFor();
  assert.equal(await collect.locator('.collect-track-title').textContent(), '课文 2');
  await button('关闭歌单窗口').click();
  await button('关闭歌词').click();
  await button('设置').click();
  assert.equal(await page.getByRole('combobox', { name: '日语点读人声' }).inputValue(), 'warm');
  assert.equal(await page.getByRole('combobox', { name: '英语点读人声' }).inputValue(), nativeEnglish?.id ?? 'natural');
  await page.getByRole('combobox', { name: '英语点读人声' }).selectOption('bright');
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
  assert.deepEqual(await page.evaluate(async () => (await window.shengban.loadStartupSettings()).studyVoices),
    { ja: 'warm', en: 'bright' });
  await enterStudy();
  await page.locator('.ink-label').waitFor();
  assert.equal(await page.locator('.ink-label').textContent(), '换气');
  assert.equal(await page.locator('.study-aligned-original').first().textContent(), '時—｜代');
  await button('编辑换气 · 两拍').waitFor();
  await button('编辑重音 · 这里唱重一点').waitFor();
  await button('编辑拖音').waitFor();
  await button('编辑笔记 · 记住这一段唱法').waitFor();
  assert.equal(await page.locator('.study-text-translation dd').first().textContent(), '时代的风（旧译）');
  assert.equal(await button('修改「時代」的平假名').textContent(), 'と—き');
  assert.equal(await page.locator('.ink-layer g[data-ink-id]').count(), 1);
  const fonts = await page.evaluate(() => ['.lyrics-page', '.transport', '.listen-sidebar', 'html'].map(selector => {
    const css = getComputedStyle(document.querySelector(selector));
    return [css.getPropertyValue('--font-scale').trim(), css.getPropertyValue('--weight-shift').trim(), css.fontWeight];
  }));
  console.log('Restored page fonts', fonts);
  assert.deepEqual(fonts.map(f => f.slice(0, 2)), [['1.3','300'],['1','-100'],['1','0'],['1','0']]);
  assert.equal(fonts[0][2], '700');
  const toolbar = page.getByRole('toolbar', { name: '学唱工具' });
  await button('画笔').click();
  for (const width of [1280, 900, 640, 600]) {
    await app.evaluate(({ BrowserWindow }, width) => {
      const win = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      win.setContentSize(width, 680);
      if (win.isVisible()) throw Error('Expected hidden study window');
    }, width);
    await page.waitForFunction(width => Math.abs(innerWidth - width) <= 3, width);
    assert.equal(await heading().evaluate(node => {
      const title = node.querySelector('.lyrics-title').getBoundingClientRect();
      const back = node.querySelector('.icon-button').getBoundingClientRect();
      return node.scrollWidth <= node.clientWidth + 1 && title.width > 0 &&
        Math.abs(title.top + title.height / 2 - back.top - back.height / 2) <= 1;
    }), true, `study heading stays on one row at ${width}px`);
    assert.equal(await toolbar.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const strip = node.querySelector('.ink-strip');
      const stripBounds = strip.getBoundingClientRect();
      return node.scrollWidth <= node.clientWidth + 1 && [...node.querySelectorAll('button, input')].every(control => {
        const rect = control.getBoundingClientRect();
        const insideStrip = strip.contains(control);
        const left = insideStrip ? stripBounds.left - strip.scrollLeft : bounds.left;
        const right = insideStrip ? left + strip.scrollWidth : bounds.right;
        return rect.left >= left - 1 && rect.right <= right + 1 &&
          rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
      });
    }), true, `study tools stay reachable at ${width}px`);
    if (process.env.KILIKILI_STUDY_PREVIEW_DIR) await page.screenshot({
      path: path.join(process.env.KILIKILI_STUDY_PREVIEW_DIR, `study-${width}.png`),
    });
  }
  await button('形状').click();
  await inkOptions().getByRole('button', { name: '椭圆', exact: true }).click();
  assert.equal(await inkOptions().getByRole('button', { name: '椭圆', exact: true }).getAttribute('aria-pressed'), 'true');
  await button('橡皮擦').click();
  await inkOptions().getByRole('button', { name: '局部', exact: true }).click();
  assert.equal(await inkOptions().getByRole('button', { name: '局部', exact: true }).getAttribute('aria-pressed'), 'true');
  await button('点读').click();
  await playerAction('歌词选项');
  assert.equal(await lyricsOptions().evaluate(node => {
    const page = node.closest('.lyrics-page').getBoundingClientRect();
    const panel = node.getBoundingClientRect();
    return panel.left >= page.left && panel.right <= page.right && panel.top >= page.top && panel.bottom <= page.bottom;
  }), true, 'the options panel fits inside the narrow lyrics page');
  await page.keyboard.press('Escape');
  await button('关闭歌词').click();
  await button('当前歌曲更多操作').click();
  assert.deepEqual(await page.getByRole('menu', { name: '歌曲操作', exact: true }).getByRole('menuitem').allTextContents(),
    ['裁剪歌曲']);
  await page.keyboard.press('Escape');
  await button('查看当前歌曲歌词').click();
  await playerMore().waitFor();
  assert.deepEqual(errors, []);
  console.log('Verified hidden desktop study, inline brush controls, footer options, annotation visibility, restart and font isolation');
} catch (error) {
  console.error(errors);
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 470));
  throw error;
} finally {
  await app?.close().catch(() => {});
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
