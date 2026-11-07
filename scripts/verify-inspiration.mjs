import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packagedUI = process.argv.includes('--packaged-ui');
if (packagedUI && !process.env.KILIKILI_ELECTRON_PATH) throw new Error('Set KILIKILI_ELECTRON_PATH');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-inspiration-'));
const output = path.join(root, `output/playwright/inspiration-atmosphere${packagedUI ? '-packaged' : ''}`);
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5198 } });
let app;
try {
  await mkdir(output, { recursive: true });
  if (!packagedUI) await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
  if (packagedUI) delete env.VITE_DEV_SERVER_URL;
  else env.VITE_DEV_SERVER_URL = server.resolvedUrls.local[0];
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: process.env.KILIKILI_ELECTRON_PATH ? ['--smoke-test'] : ['.', '--smoke-test'], cwd: root, env,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const art = await readFile(path.join(root, 'assets/kilikili.png'));
  await page.route('https://i2.hdslb.com/bfs/archive/inspiration-*', route =>
    route.fulfill({ status: 200, contentType: 'image/png', body: art }));
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('library:metadata');
    ipcMain.handle('library:metadata', () => null);
  });
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  const colors = await page.evaluate(() => ['#e43858', '#3478ef', '#34bfa1', '#f6bc46'].map(color => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    context.fillStyle = color; context.fillRect(0, 0, 64, 64);
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  await page.route('**/inspiration-color-*.png', route => {
    const index = Number(route.request().url().match(/color-(\d+)/)[1]);
    return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(colors[index], 'base64') });
  });
  await page.route('**/inspiration-failed.png', route => route.abort());
  const button = name => page.getByRole('button', { name, exact: true });
  await button('听歌').click();
  await page.evaluate(async () => {
    const tracks = Array.from({ length: 16 }, (_, index) => ({
      url: `https://www.bilibili.com/video/av${index + 801}/`, title: `歌曲 ${index + 1}`, customTitle: true,
      artist: `音乐人 ${index + 1}`, duration: 200,
      cover: index === 14 ? '' : index === 15 ? 'https://i2.hdslb.com/bfs/archive/inspiration-failed.png'
        : `https://i2.hdslb.com/bfs/archive/inspiration-${index % 3 ? `color-${index % 4}` : 'art'}.png`,
    }));
    await window.shengban.saveLibrary({ version: 1, playlists: [
      { id: 'favorites', name: '我喜欢的', tracks },
      { id: 'empty', name: '空歌单', tracks: [] },
      { id: 'single', name: '单首歌单', tracks: [tracks[0]] },
      ...[0, 1].map(index => ({ id: `glow-${index}`, name: `光晕 ${index}`, tracks: [{
        ...tracks[0], cover: `https://i2.hdslb.com/bfs/archive/inspiration-color-${index}.png`,
      }] })),
      { id: 'large', name: '大歌单', tracks: Array.from({ length: 500 }, (_, index) => ({ ...tracks[index % tracks.length],
        url: `https://www.bilibili.com/video/av${index + 2001}/`, title: `大歌单 ${index + 1}` })) },
    ], trash: [] });
  });
  await page.reload();
  await page.getByRole('row', { name: '歌曲 1', exact: true }).waitFor();
  const nav = title => page.locator(`.playlist-links > button[title="${title}"]`);
  const reveal = async () => {
    await page.mouse.move(await page.evaluate(() => innerWidth - 25), 25);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.inspiration-reveal')).opacity === '1', undefined, { polling: 25 });
  };
  const enter = async () => { await button('灵感模式').click(); await page.locator('.inspiration-stage').waitFor(); };
  const exit = async () => { await page.keyboard.press('Escape'); await button('灵感模式').waitFor(); };
  const hoverTile = async tile => {
    const rect = await tile.boundingBox();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.waitForFunction(point => document.elementFromPoint(point.x, point.y)?.closest('.inspiration-tile')?.matches(':hover'),
      { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, { polling: 25 });
  };
  const shot = name => page.screenshot({ path: path.join(output, `${name}.png`), scale: 'css' });
  const transforms = () => page.locator('.inspiration-belt').evaluateAll(belts => belts.map(belt => new DOMMatrix(getComputedStyle(belt).transform).m41));
  const unhover = async () => {
    const point = await page.evaluate(() => {
      const group = document.querySelector('.inspiration-belt > .inspiration-group:nth-child(2)');
      const tiles = [...group.querySelectorAll('.inspiration-tile')].map(tile => tile.getBoundingClientRect());
      const tile = tiles.find(rect => rect.right > 30 && rect.right < innerWidth - 40);
      return { x: tile.right + 8, y: tile.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
  };
  const resize = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows().find(win => win.isVisible());
      window.setContentSize(...size);
      window.setPosition(0, 0);
    }, [width, height]);
    await page.waitForTimeout(200);
  };
  const fit = async () => {
    const geometry = await page.evaluate(() => {
      const stage = document.querySelector('.inspiration-stage').getBoundingClientRect();
      const lanes = [...document.querySelectorAll('.inspiration-lane')].map(node => node.getBoundingClientRect());
      return {
        full: Math.abs(stage.left) < 1 && Math.abs(stage.top) < 1 && Math.abs(stage.right - innerWidth) < 1 && Math.abs(stage.bottom - innerHeight) < 1,
        rowsFill: Math.abs(lanes[0].top) < 1 && Math.abs(lanes.at(-1).bottom - innerHeight) < 1,
        noOverflow: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight,
      };
    });
    assert.deepEqual(geometry, { full: true, rowsFill: true, noOverflow: true });
    for (const selector of ['.transport', '.workspace-toolbar', '.listen-sidebar', '.listen-workspace', '.queue-panel']) {
      assert.equal(await page.locator(selector).isVisible(), false, `${selector} is hidden`);
    }
    assert.equal(await page.locator('.inspiration-tile').evaluateAll(tiles => tiles.every(tile => {
      const rect = tile.getBoundingClientRect();
      return Math.abs(rect.width - rect.height) < .1 && !tile.textContent.trim();
    })), true);
    assert.equal(await page.locator('.inspiration-belt').evaluateAll(belts => belts.every(belt => belt.style.transform ===
      document.querySelectorAll('.inspiration-glow-belt')[[...document.querySelectorAll('.inspiration-belt')].indexOf(belt)].style.transform)), true);
  };
  await resize(1480, 940);
  if (await button('切换浅色模式').count()) await button('切换浅色模式').click();
  assert.equal(await button('灵感模式').evaluate(node => Boolean(node.closest('.transport'))), true);
  await enter();
  if (packagedUI) assert.match(page.url(), /^file:.*app\.asar\/dist\/index\.html$/);
  await fit();
  await unhover();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.inspiration-reveal').evaluate(node => getComputedStyle(node).opacity), '0', 'Controls are hidden on entry');
  const flow = await transforms();
  await page.waitForTimeout(500);
  const moving = await transforms();
  assert.ok(moving[0] - flow[0] < -6);
  assert.ok(moving[1] - flow[1] > 6);
  await shot('light');
  const tile = page.locator('.inspiration-belt > .inspiration-group:nth-child(2)').first().locator('.inspiration-tile').nth(1);
  await hoverTile(tile);
  const hovered = await transforms();
  await page.waitForTimeout(350);
  const afterHover = await transforms();
  assert.equal(afterHover[0], hovered[0]);
  assert.notEqual(afterHover[1], hovered[1]);
  const urls = () => page.locator('.inspiration-belt').first().locator('.inspiration-tile').evaluateAll(nodes => nodes.map(node => node.dataset.inspirationUrl));
  const original = await urls();
  await exit();
  await enter();
  assert.notDeepEqual(await urls(), original, 'Entering immediately shuffles the playlist');
  if (!packagedUI) {
    await hoverTile(tile);
    const url = await tile.getAttribute('data-inspiration-url');
    await tile.click();
    await page.waitForFunction(value => document.querySelector('.inspiration-tile.current')?.dataset.inspirationUrl === value, url);
    const expectedIndex = Number(url.match(/av(\d+)/)[1]) - 801;
    await page.waitForFunction(index => document.querySelector('.now-playing strong')?.textContent === `歌曲 ${index + 1}`, expectedIndex);
    assert.equal((await page.evaluate(() => window.shengban.loadWorkspace())).queue.index, expectedIndex);
    const playback = () => app.evaluate(({ webContents }) => {
      const source = webContents.getAllWebContents().find(contents => contents.getURL().includes('/test-source.html'));
      return source.executeJavaScript(`({ id: performance.timeOrigin, time: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused })`);
    });
    await page.waitForFunction(() => document.querySelector('button[aria-label="暂停"]')?.disabled === false);
    for (let attempt = 0; (await playback()).paused && attempt < 100; attempt++) await page.waitForTimeout(50);
    const before = await playback();
    assert.equal(before.paused, false, 'Clicked cover starts playback before testing exit');
    await exit();
    const after = await playback();
    assert.equal(after.id, before.id);
    assert.equal(after.paused, false);
    assert.ok(after.time >= before.time);
    await button('返回正在播放的视频').click();
    await enter();
    const nativeViews = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).contentView.children.map(view => view.getVisible()));
    assert.equal(nativeViews.some(Boolean), false);
    await exit();
  } else await exit();
  await button('切换深色模式').click();
  await enter();
  await fit();
  await unhover();
  await shot('dark');
  await reveal();
  await button('暂停流动').click();
  await unhover();
  const stopped = await transforms();
  await page.waitForTimeout(350);
  assert.deepEqual(await transforms(), stopped);
  await reveal();
  await button('继续流动').click();
  const oldOrder = await urls();
  await button('换一批').click();
  assert.notDeepEqual(await urls(), oldOrder);
  await page.keyboard.press('Tab');
  const keyboardTile = page.locator('.inspiration-belt > .inspiration-group:nth-child(2)').nth(2).locator('.inspiration-tile').nth(1);
  await keyboardTile.focus();
  const focused = await transforms();
  await page.waitForTimeout(350);
  assert.equal((await transforms())[2], focused[2]);
  await exit();
  assert.equal(await button('灵感模式').evaluate(node => node === document.activeElement), true);
  await enter();
  await reveal();
  await button('退出灵感模式').click();
  await button('灵感模式').waitFor();
  await enter();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const still = await transforms();
  await page.waitForTimeout(350);
  assert.deepEqual(await transforms(), still);
  assert.equal(await button('暂停流动').isDisabled(), true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const [width, height] of [[760, 560], [600, 480], [1920, 1080]]) {
    await resize(width, height);
    await fit();
    await unhover();
    await shot(`${width}x${height}`);
  }
  await exit();
  await resize(760, 560);
  const gapColors = [];
  for (const index of [0, 1]) {
    await nav(`光晕 ${index}`).click();
    await enter();
    await page.waitForFunction(() => [...document.querySelectorAll('.inspiration-glow-texture')].some(canvas => canvas.dataset.ready === 'true'));
    await reveal();
    await button('暂停流动').click();
    await unhover();
    const points = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('.inspiration-lane .inspiration-group:nth-child(2) .inspiration-tile')].map(tile => tile.getBoundingClientRect());
      const tile = tiles.find(rect => rect.left > 0 && rect.right < innerWidth - 20);
      return [{ x: Math.floor(tile.left + tile.width / 2), y: Math.floor(tile.top + tile.height / 2) },
        { x: Math.floor(tile.right + 8), y: Math.floor(tile.top + tile.height / 2) }];
    });
    const png = await page.screenshot({ scale: 'css' });
    const pixels = await app.evaluate(({ nativeImage }, data) => {
      const image = nativeImage.createFromBuffer(Buffer.from(data.png, 'base64'));
      const { width } = image.getSize();
      const bitmap = image.toBitmap();
      return data.points.map(({ x, y }) => [...bitmap.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)]);
    }, { png: png.toString('base64'), points });
    assert.ok(Math.max(...pixels[1]) - Math.min(...pixels[1]) > 30, 'Gap must contain a colored halo');
    const dominant = values => values.indexOf(Math.max(...values));
    assert.equal(dominant(pixels[0]), dominant(pixels[1]), 'Halo matches its cover');
    gapColors.push(pixels[1]);
    await shot(`glow-${index}`);
    await exit();
  }
  assert.notDeepEqual(gapColors[0], gapColors[1], 'Different covers have different glow colors');
  await nav('空歌单').click();
  assert.equal(await button('灵感模式').isDisabled(), true);
  await nav('回收站').click();
  assert.equal(await button('灵感模式').isDisabled(), true);
  await nav('大歌单').click();
  await enter();
  await fit();
  assert.ok(await page.locator('.inspiration-tile').count() < 200, 'Large playlists keep a bounded rendered buffer');
  await shot('large');
  await exit();
  await nav('我喜欢的').click();
  if (!packagedUI) {
    await page.evaluate(() => {
      const request = window.requestAnimationFrame.bind(window);
      const cancel = window.cancelAnimationFrame.bind(window);
      const callbacks = new Map();
      let serial = 0, now = performance.now();
      window.requestAnimationFrame = callback => { callbacks.set(++serial, callback); return serial; };
      window.cancelAnimationFrame = id => callbacks.delete(id);
      window.advanceInspirationFrames = async () => {
        for (let frame = 0; frame < 2400; frame++) {
          now += 50;
          const next = [...callbacks.values()];
          callbacks.clear();
          next.forEach(callback => callback(now));
          if (frame % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
      };
      window.restoreInspirationFrames = () => {
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
        callbacks.forEach(callback => request(callback));
        callbacks.clear();
      };
    });
    await enter();
    await reveal();
    // Keep the pointer on the overlay: a moving tile would eventually reach a stationary gap.
    await page.waitForTimeout(100);
    const batches = () => page.locator('.inspiration-belt').evaluateAll(belts => belts.map(belt =>
      [...belt.children].map(group => ({ id: group.dataset.batch, urls: [...group.children].map(tile => tile.dataset.inspirationUrl) }))));
    const beforeBatches = await batches();
    await page.evaluate(() => window.advanceInspirationFrames());
    const afterBatches = await batches();
    for (let row = 0; row < beforeBatches.length; row++) {
      assert.notDeepEqual(afterBatches[row].map(batch => batch.id), beforeBatches[row].map(batch => batch.id), `Row ${row} recycles unseen segments`);
      assert.notDeepEqual(afterBatches[row].flatMap(batch => batch.urls), beforeBatches[row].flatMap(batch => batch.urls), `Row ${row} draws new random covers`);
    }
    await fit();
    assert.equal(await page.locator('.inspiration-belt').evaluateAll(belts => belts.every(belt => {
      const rect = belt.getBoundingClientRect();
      return rect.left <= 0 && rect.right >= innerWidth;
    })), true, 'Every recycled row remains filled');
    await shot('after-recycling');
    await exit();
    await page.evaluate(() => window.restoreInspirationFrames());
  }
  await page.reload();
  await page.getByRole('heading', { name: '我喜欢的', exact: true }).waitFor();
  assert.equal(await page.locator('.inspiration-workspace').count(), 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packagedUI, checks: [
    'all chrome hidden', 'edge-to-edge square covers', 'hidden corner controls', 'hover pause',
    'random entry', 'glow follows each cover', 'pixel-verified matching glow colors',
    ...(!packagedUI ? ['continuous random offscreen recycling', 'exact randomized click identity', 'playback continuity', 'native views hidden'] : []),
    'keyboard focus and Escape', 'pause/shuffle/exit', 'reduced motion', 'responsive/minimum/1080p',
    'empty/trash/single/500 tracks', 'bounded DOM', 'default list on reload',
  ], output }, null, 2));
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
