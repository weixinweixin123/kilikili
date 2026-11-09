import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const name = process.argv[2] || 'sample';
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-performance-'));
const output = path.join(root, 'output/playwright/performance');
const file = path.join(profile, 'performance.wav');
const rate = 16000, seconds = 180;
const wav = Buffer.alloc(44 + rate * seconds * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < rate * seconds; i++) wav.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 1000), 44 + i * 2);
await writeFile(file, wav);
const url = `kilikili-local:${createHash('sha256').update(path.resolve(file).toLowerCase()).digest('hex').slice(0, 32)}`;
const tracks = Array.from({ length: 500 }, (_, index) => ({
  kind: 'local', url: index ? `kilikili-local:performance-${index}` : url,
  localPath: index ? `C:\\QA\\performance-${index}.wav` : file,
  title: `Performance song ${index + 1}`, artist: 'Performance fixture', customTitle: true, duration: seconds,
}));
await writeFile(path.join(profile, 'library.json'), JSON.stringify({ version: 1, playlists: [
  { id: 'favorites', name: '我喜欢的', tracks },
], trash: [] }));
await writeFile(path.join(profile, 'workspace.json'), JSON.stringify({
  version: 1, mode: 'karaoke', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'single', queue: null,
}));
let app;
async function run() {
try {
  await mkdir(output, { recursive: true });
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL;
  const began = performance.now();
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: [...(process.env.KILIKILI_ELECTRON_PATH ? [] : ['.']), '--smoke-test'], cwd: root, env,
  });
  await app.firstWindow();
  let page;
  for (let attempt = 0; attempt < 150 && !page; attempt++) {
    page = app.windows().find(window => /^(https?:|file:)/.test(window.url()) && !window.url().endsWith('#taskbar-popup'));
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page, 'main renderer');
  await page.waitForSelector('.mode-switch button:enabled');
  const readyMS = performance.now() - began;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow, session }) => {
    const host = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
    host.show(); host.unmaximize(); host.setContentSize(1250, 820);
    session.defaultSession.protocol.handle('https', () => new Response(`<!doctype html><html><body>
      <h1>Deterministic browsing fixture</h1><script>
      window.fixture = new Float64Array(1500000).fill(1.25);
      for(let i=0;i<3000;i++){const node=document.createElement('p');node.textContent='Browser fixture '+i;document.body.append(node);}
      <\/script></body></html>`, { headers: { 'content-type': 'text/html' } }));
  });
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.__performanceIPC = { source: 0, popupHidden: 0, popupVisible: 0 };
    for (const window of BrowserWindow.getAllWindows()) {
      const contents = window.webContents, send = contents.send.bind(contents);
      contents.send = (channel, ...args) => {
        if (channel === 'source:state') globalThis.__performanceIPC.source++;
        if (channel === 'taskbar-popup:state') {
          globalThis.__performanceIPC[window.isVisible() ? 'popupVisible' : 'popupHidden']++;
        }
        return send(channel, ...args);
      };
    }
  });
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
  const processes = () => app.evaluate(({ app }) => app.getAppMetrics().map(item => ({
    pid: item.pid, type: item.type, cpu: item.cpu.percentCPUUsage,
    workingSetKB: item.memory.workingSetSize, privateKB: item.memory.privateBytes,
  })));
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const sample = async label => {
    await page.waitForTimeout(2000);
    const ipcStart = await app.evaluate(() => ({ ...globalThis.__performanceIPC }));
    const start = await metrics();
    await processes();
    const readings = [];
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(1000);
      readings.push(await processes());
    }
    const end = await metrics();
    const ipcEnd = await app.evaluate(() => ({ ...globalThis.__performanceIPC }));
    const result = { label, seconds: end.Timestamp - start.Timestamp,
      ipc: Object.fromEntries(Object.keys(ipcStart).map(key => [key, ipcEnd[key] - ipcStart[key]])),
      privateMB: median(readings.map(items => items.reduce((sum, item) => sum + (item.privateKB || 0), 0) / 1024)),
      workingSetMB: median(readings.map(items => items.reduce((sum, item) => sum + item.workingSetKB, 0) / 1024)),
      cpu: median(readings.map(items => items.reduce((sum, item) => sum + item.cpu, 0))),
      taskMS: (end.TaskDuration - start.TaskDuration) * 1000,
      scriptMS: (end.ScriptDuration - start.ScriptDuration) * 1000,
      layoutMS: (end.LayoutDuration - start.LayoutDuration) * 1000,
      heapMB: end.JSHeapUsedSize / 1024 / 1024, processes: readings.at(-1),
    };
    console.log(JSON.stringify(result));
    return result;
  };
  const button = name => page.getByRole('button', { name, exact: true });
  const results = [await sample('startup-karaoke')];
  const verify = process.env.KILIKILI_VERIFY_OPTIMIZATIONS === '1';
  if (verify) assert.equal(await page.locator('.track-table tbody tr').count(), 0, 'unused listening workspace stays unmounted');
  await button('听歌').click();
  await page.waitForSelector('.track-table tbody tr');
  assert.equal(await page.getByRole('grid', { name: '歌曲列表', exact: true }).getAttribute('aria-rowcount'), verify ? '501' : null);
  if (verify) assert.ok(await page.locator('tr[data-track-url]').count() < 80, 'long playlist DOM is bounded');
  else assert.equal(await page.locator('.track-table tbody tr').count(), 500);
  results.push(await sample('playlist-500-idle'));
  await button('播放第 1 首歌曲').click();
  await button('暂停').waitFor();
  await page.waitForFunction(() => Number(document.querySelector('input[aria-label="播放进度"]').value) > 1);
  results.push(await sample('playlist-500-playing'));
  await button('暂停').click();
  results.push(await sample('playlist-500-paused'));
  if (verify) {
    const subscribed = await page.evaluate(() => new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error('paused source did not reach new subscriber')); }, 4000);
      const off = window.shengban.onState(state => {
        clearTimeout(timer); off(); resolve({ available: state.available, paused: state.paused });
      });
    }));
    assert.deepEqual(subscribed, { available: true, paused: true }, 'a new subscriber receives paused state');
  }
  await button('播放').click();
  if (process.env.KILIKILI_TRACE === '1') {
    await session.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReturnAsStream' });
    await page.waitForTimeout(3000);
    const completed = new Promise(resolve => session.once('Tracing.tracingComplete', resolve));
    await session.send('Tracing.end');
    const { stream } = await completed;
    let trace = '';
    for (;;) {
      const chunk = await session.send('IO.read', { handle: stream });
      trace += chunk.data;
      if (chunk.eof) break;
    }
    await session.send('IO.close', { handle: stream });
    await writeFile(path.join(output, `${name}-trace.json`), trace);
    if (process.env.KILIKILI_CSS_PROBE === '1') {
      const probes = {
        containment: '.playlist-page { contain: layout paint style; }',
        rows: '.track-table tbody tr { content-visibility: auto; contain-intrinsic-size: auto 47px; }',
        cells: '.track-table tbody td { content-visibility: auto; contain-intrinsic-size: auto 47px; }',
        promotion: '.playing-bars i, .track-art.is-playing svg { will-change: transform; }',
        noAnimation: '.playing-bars i, .track-art.is-playing svg { animation: none; }',
      };
      for (const [probe, css] of Object.entries(probes)) {
        const style = await page.addStyleTag({ content: css });
        await page.waitForTimeout(500);
        const start = await metrics();
        await page.waitForTimeout(3000);
        const end = await metrics();
        console.log(JSON.stringify({ probe, taskMS: (end.TaskDuration - start.TaskDuration) * 1000,
          scriptMS: (end.ScriptDuration - start.ScriptDuration) * 1000,
          layoutMS: (end.LayoutDuration - start.LayoutDuration) * 1000 }));
        await style.evaluate(node => node.remove());
      }
    }
    if (process.env.KILIKILI_TRACE_ONLY === '1') return;
  }
  const popup = app.windows().find(window => window.url().endsWith('#taskbar-popup'));
  assert.ok(popup);
  const popupSession = await popup.context().newCDPSession(popup);
  await popupSession.send('Performance.enable');
  const popupMetrics = Object.fromEntries((await popupSession.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
  if (verify) assert.equal(await popup.evaluate(() => performance.getEntriesByType('resource')
    .some(item => /\/(?:App-|audio-processor|loudness-processor)/.test(item.name))), false, 'popup never loads the primary app graph');
  await button('B站首页').click();
  await page.waitForTimeout(2000);
  results.push(await sample('browser-active'));
  await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().startsWith('https://www.bilibili.com/'));
    await wc.executeJavaScript('scrollTo(0, 480)');
  });
  await button('定位正在播放的歌曲').click();
  results.push(await sample('browser-hidden'));
  await page.waitForTimeout(35000);
  results.push(await sample('browser-hidden-idle'));
  if (verify) assert.equal(await app.evaluate(({ webContents }) => webContents.getAllWebContents()
    .filter(wc => wc.getURL().startsWith('https://www.bilibili.com/')).length), 0, 'hidden browsing renderer is released');
  assert.equal(await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find(wc => wc.getURL().includes('local-audio.html'));
    return wc.executeJavaScript('document.querySelector("audio").paused');
  }), false, 'browser reclamation preserves playback');
  await button('最小化').click();
  results.push(await sample('minimized-playing'));
  if (verify) {
    await app.evaluate(({ BrowserWindow }) => {
      const host = BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().endsWith('#taskbar-popup'));
      host.restore(); host.show();
    });
    await button('B站返回上一页').click();
    let restored;
    for (let i = 0; i < 50; i++) {
      restored = await app.evaluate(async ({ webContents }) => {
        const wc = webContents.getAllWebContents().find(wc => wc.getURL().startsWith('https://www.bilibili.com/'));
        return wc ? wc.executeJavaScript('({url: location.href, scroll: scrollY})').catch(() => null) : null;
      });
      if (restored?.scroll === 480) break;
      await page.waitForTimeout(100);
    }
    assert.equal(restored?.url, 'https://www.bilibili.com/');
    assert.equal(restored?.scroll, 480, 'browser scroll restores after real renderer disposal');
    await button('定位正在播放的歌曲').click();
    const firstRow = page.locator(`tr[data-track-url="${url}"]`);
    await firstRow.focus();
    await page.keyboard.press('End');
    const lastRow = page.locator('tr[data-track-url="kilikili-local:performance-499"]');
    await lastRow.waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-track-url') === 'kilikili-local:performance-499');
    await page.keyboard.press('Shift+Home');
    await page.getByText('已选 500 首', { exact: true }).waitFor();
    await button('取消选择').click();
    const search = page.getByRole('textbox', { name: '搜索歌单', exact: true });
    await search.fill('Performance song 49');
    await page.getByRole('row', { name: 'Performance song 49', exact: true }).focus();
    await page.keyboard.press('Control+a');
    await page.getByText('已选 11 首', { exact: true }).waitFor();
    await button('全选所有歌曲').click();
    await page.getByText('已选 500 首', { exact: true }).waitFor();
    await button('取消选择').click();
    await search.fill('');
    await button('定位正在播放的歌曲').click();
    assert.ok(await page.locator('tr[data-track-url]').count() < 80, 'filter and keyboard navigation retain bounded DOM');
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await firstRow.dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
    await firstRow.dispatchEvent('dragstart', { dataTransfer: transfer });
    await page.waitForFunction(() => document.querySelectorAll('tr[data-track-url]').length === 500);
    await page.getByRole('region', { name: '歌单内容', exact: true }).evaluate(node => { node.scrollTop = node.scrollHeight; });
    const bounds = await lastRow.boundingBox();
    await lastRow.dispatchEvent('drop', { dataTransfer: transfer, clientY: bounds.y + bounds.height - 2 });
    await page.waitForFunction(async url => (await window.shengban.loadLibrary()).playlists[0].tracks.at(-1).url === url, url);
    await transfer.dispose();
    await button('定位正在播放的歌曲').click();
    await firstRow.waitFor({ state: 'visible' });
    assert.ok(await page.locator('tr[data-track-url]').count() < 80, 'long-distance drag returns to bounded rendering');
  }
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, `${name}.json`), JSON.stringify({
    name, executable: process.env.KILIKILI_ELECTRON_PATH || 'development', readyMS,
    viewport: [1250, 820], fixture: '500 local rows + real 180s PCM playback + deterministic browser',
    popupHeapMB: popupMetrics.JSHeapUsedSize / 1024 / 1024, results,
  }, null, 2));
  console.log(JSON.stringify({ result: 'passed', name, readyMS, output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
}
}
await run();
