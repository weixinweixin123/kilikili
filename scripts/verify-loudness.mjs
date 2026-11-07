import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = Boolean(process.env.KILIKILI_ELECTRON_PATH);
const output = path.join(root, `output/playwright/loudness${packaged ? '-packaged' : ''}`);
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-loudness-'));
function wave(amplitude) {
  const rate = 48000, frames = rate * 30, buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) buffer.writeInt16LE(Math.round(32767 * amplitude * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  return buffer;
}
const tracks = [];
for (const [index, amplitude] of [0.05, 0.5].entries()) {
  const localPath = path.join(profile, `song-${index}.wav`);
  await writeFile(localPath, wave(amplitude));
  const identity = createHash('sha256').update(path.resolve(localPath).toLowerCase()).digest('hex').slice(0, 32);
  tracks.push({ url: `kilikili-local:${identity}`, kind: 'local', localPath,
    title: index ? '响歌曲' : '轻歌曲', artist: 'QA', duration: 30, cover: '' });
}
await writeFile(path.join(profile, 'library.json'), JSON.stringify({
  version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks }], trash: [],
}));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'listen', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null,
}));
const server = await createServer({ root, optimizeDeps: { include: ['@soundtouchjs/worklet-base'] }, server: {
  host: '127.0.0.1', port: 5213, watch: { ignored: ['**/release/**', '**/output/**'] },
} });
let app, page;
try {
  await mkdir(output, { recursive: true });
  await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile, VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] };
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(packaged ? [] : ['.']), '--smoke-test'], cwd: root, env });
  await app.firstWindow();
  const deadline = Date.now() + 15000;
  while (!page && Date.now() < deadline) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') console.error('Renderer:', message.text()); });
  await page.waitForSelector('.mode-switch button:enabled');
  // Observe the real playback graph without replacing capture, Web Audio or IPC.
  await page.addInitScript(() => {
    window.loudnessQA = { contexts: [], gains: [], sources: [], worklets: [] };
    const NativeContext = window.AudioContext;
    window.AudioContext = class extends NativeContext {
      constructor(options) { super(options); window.loudnessQA.contexts.push(this); }
      createGain() { const gain = super.createGain(); window.loudnessQA.gains.push(gain); return gain; }
      createMediaStreamSource(stream) {
        const source = super.createMediaStreamSource(stream); window.loudnessQA.sources.push(source); return source;
      }
    };
    const NativeWorklet = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends NativeWorklet {
      constructor(context, name, options) { super(context, name, options); window.loudnessQA.worklets.push({ name, node: this }); }
    };
  });
  await page.reload();
  await page.waitForSelector('.mode-switch button:enabled');
  const button = name => page.getByRole('button', { name, exact: true });
  const toggle = page.getByRole('switch', { name: '音量平衡', exact: true });
  await button('设置').click();
  await toggle.click();
  await page.waitForFunction(async () => (await window.shengban.loadAudioSettings()).volumeLeveling);
  await page.screenshot({ path: path.join(output, 'settings.png'), scale: 'css' });
  await button('返回主页面').click();
  const sourceState = () => app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('local-audio.html'));
    return source?.executeJavaScript(`(() => {
      const media = document.querySelector('audio');
      return { volume: media.volume, time: media.currentTime, paused: media.paused };
    })()`);
  });
  const rms = () => page.evaluate(async () => {
    const qa = window.loudnessQA;
    const gain = qa.gains[0];
    if (!gain) throw new Error('capture did not create a playback graph');
    const analyser = gain.context.createAnalyser();
    analyser.fftSize = 2048; gain.connect(analyser);
    let energy = 0, peak = 0, count = 0;
    for (let i = 0; i < 15; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      const data = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(data);
      for (const sample of data) { energy += sample ** 2; peak = Math.max(peak, Math.abs(sample)); count++; }
    }
    gain.disconnect(analyser);
    return { rms: Math.sqrt(energy / count), peak, contextState: gain.context.state, volume: gain.gain.value };
  });
  const waitConnected = async () => {
    await page.waitForFunction(() => window.loudnessQA.gains.length > 0, null, { timeout: 12000 });
    await page.waitForFunction(() => !document.querySelector('.play-button')?.disabled);
    for (let attempt = 0; attempt < 50; attempt++) {
      if ((await sourceState())?.volume === 1) return;
      await page.waitForTimeout(100);
    }
    throw new Error(`normalization did not connect: ${await page.locator('.toast').allTextContents()}`);
  };
  await page.getByRole('row', { name: '轻歌曲', exact: true }).locator('.track-cover').dblclick();
  await waitConnected();
  await page.waitForTimeout(6500);
  const quiet = await rms();
  assert.ok(quiet.rms > 0.015, `real captured output is audible: ${JSON.stringify(quiet)}`);
  const saved = await page.evaluate(() => window.shengban.loadAudioSettings());
  assert.equal(saved.volume, 0.75);
  assert.equal(saved.volumeLeveling, true);
  await page.getByRole('row', { name: '响歌曲', exact: true }).locator('.track-cover').dblclick();
  await waitConnected();
  await page.waitForTimeout(3500);
  const loud = await rms();
  const differenceDb = Math.abs(20 * Math.log10(loud.rms / quiet.rms));
  assert.ok(differenceDb < 2, `real songs converge: ${JSON.stringify({ quiet, loud, differenceDb })}`);
  await page.getByRole('slider', { name: '音量', exact: true }).fill('0.3');
  await page.waitForTimeout(250);
  assert.equal((await sourceState()).volume, 1, 'manual volume is applied once after leveling');
  const lower = await rms();
  assert.ok(Math.abs(lower.rms / loud.rms - 0.4) < 0.08);
  await button('静音').click();
  await page.waitForTimeout(200);
  assert.ok((await rms()).rms < 0.0001);
  await button('取消静音').click();
  await page.waitForTimeout(200);
  assert.ok((await rms()).rms > 0.005);
  await button('设置').click(); await toggle.click();
  await page.waitForTimeout(300);
  assert.equal((await sourceState()).volume, 0.3, 'bypass restores manual media volume');
  await toggle.click(); await waitConnected();
  await button('返回主页面').click();
  // Advance naturally into the next song, without a click supplying user activation.
  await button('播放模式：顺序播放').click();
  await page.evaluate(async () => {
    const workspace = await window.shengban.loadWorkspace();
    window.loudnessPreviousRequest = workspace.queue?.index;
  });
  await app.evaluate(async ({ webContents }) => {
    const source = webContents.getAllWebContents().find(wc => wc.getURL().includes('local-audio.html'));
    await source.executeJavaScript('document.querySelector("audio").currentTime = 29.7');
  });
  await page.waitForTimeout(2200);
  await waitConnected();
  await page.waitForFunction(async () =>
    (await window.shengban.loadWorkspace()).queue?.index !== window.loudnessPreviousRequest);
  assert.equal((await sourceState()).paused, false, 'next song starts without another click');
  assert.equal(await page.evaluate(() => window.shengban.loadAudioSettings().then(s => s.volumeLeveling)), true);
  assert.deepEqual(errors, []);
  assert.equal(await page.locator('.toast').filter({ hasText: /连接失败|接入已结束|处理器已停止/ }).count(), 0);
  // Online playback uses the same native tab capture, not a CORS-sensitive media node.
  if (packaged) {
    const fixture = await readFile(path.join(root, 'tests/fixtures/source.html'), 'utf8');
    await app.evaluate(({ session }, fixture) => {
      session.defaultSession.protocol.handle('https', () => new Response(fixture, { headers: { 'content-type': 'text/html' } }));
    }, fixture);
  }
  await button('K歌').click();
  await page.getByRole('textbox', { name: '搜索B站伴奏', exact: true }).fill('https://www.bilibili.com/video/av1/');
  await button('搜索').click();
  await page.waitForFunction(() => !document.querySelector('input[aria-label="播放进度"]')?.disabled);
  await page.evaluate(() => window.shengban.control('play'));
  await page.waitForTimeout(2000);
  assert.ok((await rms()).rms > 0.01, 'online fixture also has real leveled output');
  const sourcesBeforePitch = await page.evaluate(() => window.loudnessQA.sources.length);
  await button('升高一个半音').click();
  await page.waitForTimeout(350);
  assert.ok((await rms()).rms > 0.01, 'pitch and leveling coexist');
  const processing = page.getByRole('switch', { name: '变调处理', exact: true });
  await processing.click();
  assert.equal(await processing.getAttribute('aria-checked'), 'false');
  assert.equal(await page.evaluate(() => window.loudnessQA.sources.length), sourcesBeforePitch,
    'disabling pitch leaves normalization capture running');
  await page.screenshot({ path: path.join(output, 'playback.png'), scale: 'css' });
  console.log(JSON.stringify({ result: 'passed', packaged, quiet, loud, differenceDb, lower,
    settings: JSON.parse(await readFile(path.join(profile, 'audio-settings.json'), 'utf8')),
    checks: ['real source capture', 'quiet/loud songs converge', 'manual volume once', 'mute',
      'bypass restores source', 'recapture after toggle and automatic next', 'online source capture',
      'pitch and leveling share one capture'], output }, null, 2));
} catch (error) {
  if (page) {
    console.error('Toast:', await page.locator('.toast').allTextContents().catch(() => []));
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  }
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
