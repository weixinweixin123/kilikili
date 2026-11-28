import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.KILIKILI_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(import.meta.dirname, '..');
const packaged = process.argv.includes('--packaged-ui');
const vortexOnly = process.argv.includes('--vortex-only');
if (packaged && !process.env.KILIKILI_ELECTRON_PATH) throw new Error('Set KILIKILI_ELECTRON_PATH');
const profile = await mkdtemp(path.join(tmpdir(), 'kilikili-styles-'));
const output = path.join(root, `output/playwright/inspiration-styles${packaged ? '-packaged' : ''}`);
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5199 } });
let app;
try {
  await mkdir(output, { recursive: true });
  if (!packaged) await server.listen();
  const env = { ...process.env, SHENGBAN_TEST_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  if (packaged) delete env.VITE_DEV_SERVER_URL;
  else env.VITE_DEV_SERVER_URL = server.resolvedUrls.local[0];
  app = await _electron.launch({
    executablePath: process.env.KILIKILI_ELECTRON_PATH || require('electron'),
    args: process.env.KILIKILI_ELECTRON_PATH ? ['--smoke-test'] : ['.', '--smoke-test'], cwd: root, env,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('library:metadata');
    ipcMain.handle('library:metadata', () => null);
  });
  const logo = await readFile(path.join(root, 'assets/kilikili.png'));
  const colors = await page.evaluate(() => ['#e43858', '#3478ef', '#34bfa1', '#f6bc46'].map(color => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const context = canvas.getContext('2d');
    context.fillStyle = color; context.fillRect(0, 0, 96, 96);
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  await page.route('**/inspiration-style-*.png', route => {
    const index = Number(route.request().url().match(/style-(\d+)/)[1]);
    return route.fulfill({ status: 200, contentType: 'image/png', body: index % 5 === 4 ? logo : Buffer.from(colors[index % 4], 'base64') });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.waitForFunction(() => !document.querySelector('.mode-switch button')?.disabled);
  await button('听歌').click();
  await page.evaluate(async () => {
    localStorage.setItem('shengban:play-mode', 'single');
    await window.shengban.saveLibrary({ version: 1, playlists: [{
      id: 'favorites', name: '我喜欢的', tracks: Array.from({ length: 32 }, (_, index) => ({
        url: `https://www.bilibili.com/video/av${index + 901}/`, title: `样式歌曲 ${index + 1}`,
        artist: `音乐人 ${index + 1}`, customTitle: true, duration: 200,
        cover: `https://i2.hdslb.com/bfs/archive/inspiration-style-${index % 5}.png`,
      })),
    }], trash: [] });
  });
  await page.reload();
  await page.getByRole('row', { name: '样式歌曲 1', exact: true }).waitFor();
  const reveal = async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.isVisible()).focus());
    await page.mouse.move(100, 100);
    await page.mouse.move(await page.evaluate(() => innerWidth - 25), 25, { steps: 8 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.inspiration-reveal')).opacity === '1', undefined, { polling: 25 });
  };
  const resize = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows().find(win => win.isVisible());
      window.setContentSize(...size);
      window.setPosition(0, 0);
    }, [width, height]);
    await page.waitForTimeout(250);
  };
  const select = async style => {
    await reveal();
    await page.getByRole('combobox', { name: '灵感样式' }).click();
    await page.getByRole('listbox', { name: '灵感样式' }).locator(`[data-value="${style}"]`).click();
    await page.waitForFunction(style => document.querySelector('.inspiration-stage')?.dataset.style === style, style, { polling: 25 });
    await page.mouse.move(await page.evaluate(() => innerWidth - 25), 25);
  };
  const shot = name => page.screenshot({ path: path.join(output, `${name}.png`), scale: 'css' });
  const state = () => page.evaluate(() => ({
    transforms: [...document.querySelectorAll('.inspiration-belt, .inspiration-foreground > .inspiration-orbit')].map(node => node.style.transform),
    urls: [...document.querySelectorAll('.inspiration-tile')].map(node => node.dataset.inspirationUrl),
  }));
  const playback = () => app.evaluate(({ webContents }) => {
    const source = webContents.getAllWebContents().find(contents => contents.getURL().includes('/test-source.html'));
    return source.executeJavaScript(`({ id: performance.timeOrigin, time: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused })`);
  });
  const check = async style => {
    await page.waitForFunction(() => [...document.querySelectorAll('.inspiration-tile img')].some(image => image.naturalWidth > 0), undefined, { polling: 25 });
    assert.equal(await page.locator('.transport').isVisible(), false);
    assert.equal(await page.locator('.workspace-toolbar').isVisible(), false);
    const result = await page.evaluate(style => {
      const stage = document.querySelector('.inspiration-stage').getBoundingClientRect();
      const tiles = [...document.querySelectorAll('.inspiration-tile')];
      const glowing = style === 'vortex' ? document.querySelectorAll('.inspiration-orbit-glow') : document.querySelectorAll('.inspiration-glow-belt');
      const belts = document.querySelectorAll(style === 'vortex' ? '.inspiration-foreground > .inspiration-orbit' : '.inspiration-belt');
      return {
        full: stage.left === 0 && stage.top === 0 && Math.abs(stage.width - innerWidth) < 1 && Math.abs(stage.height - innerHeight) < 1,
        overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
        squares: tiles.every(node => Math.abs(parseFloat(getComputedStyle(node).width) - parseFloat(getComputedStyle(node).height)) < .1),
        glowSynced: [...belts].every((node, index) => node.style.transform === glowing[index]?.style.transform),
        glowAligned: style !== 'vortex' || [...belts].every((node, index) => [...node.children].every((tile, slot) => {
          const a = tile.getBoundingClientRect(), b = glowing[index].children[slot].getBoundingClientRect();
          return Math.abs(a.x - b.x) < .1 && Math.abs(a.y - b.y) < .1;
        })),
        covers: tiles.filter(node => node.querySelector('img')?.naturalWidth > 0).length,
        bounded: tiles.length < (style === 'diagonal' ? 600 : 320),
      };
    }, style);
    assert.deepEqual({ ...result, covers: result.covers > 0 }, {
      full: true, overflow: false, squares: true, glowSynced: true, glowAligned: true, covers: true, bounded: true,
    }, `${style} layout`);
  };
  await resize(1480, 940);
  if (!packaged) {
    await page.getByRole('row', { name: '样式歌曲 1', exact: true }).locator('.track-number button').click();
    await page.waitForFunction(() => document.querySelector('.play-button')?.getAttribute('aria-label') === '暂停' && !document.querySelector('.play-button').disabled);
  }
  await button('灵感模式').click();
  if (packaged) assert.match(page.url(), /^file:.*app\.asar\/dist\/index\.html$/);
  let previousPlayback = !packaged ? await playback() : null;
  for (const style of vortexOnly ? ['vortex'] : ['horizontal', 'vertical', 'diagonal', 'vortex']) {
    await select(style);
    await check(style);
    const before = await state();
    await page.waitForTimeout(450);
    assert.notDeepEqual((await state()).transforms, before.transforms, `${style} moves`);
    if (style === 'vertical') {
      const delta = await page.locator('.inspiration-belt').first().evaluate(node => new DOMMatrix(getComputedStyle(node).transform));
      assert.equal(delta.m41, 0);
      assert.ok(delta.m42 < 0);
    }
    if (!packaged) {
      const current = await playback();
      assert.equal(current.id, previousPlayback.id, 'Switching style preserves the player');
      assert.equal(current.paused, false);
      assert.ok(current.time >= previousPlayback.time || current.time < 1);
      previousPlayback = current;
    }
    await button('暂停流动').click();
    const stopped = await state();
    await page.waitForTimeout(250);
    assert.deepEqual((await state()).transforms, stopped.transforms, `${style} pause`);
    // Covers should occupy the screen away from the corner toolbar.
    await page.mouse.move(2, 2);
    await page.waitForTimeout(220);
    await shot(`${style}-desktop`);
    for (const [width, height] of [[600, 480], [1920, 1080]]) {
      await resize(width, height);
      await check(style);
      await shot(`${style}-${width}x${height}`);
    }
    await resize(1480, 940);
    await reveal();
    await button('继续流动').click();
    const old = (await state()).urls;
    await button('换一批').click();
    assert.notDeepEqual((await state()).urls, old, `${style} reshuffles`);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.querySelector('button[aria-label="暂停流动"]')?.disabled === true);
    const still = await state();
    await page.waitForTimeout(250);
    assert.deepEqual((await state()).transforms, still.transforms, `${style} honors reduced motion`);
    assert.equal(await button('暂停流动').isDisabled(), true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => document.querySelector('button[aria-label="暂停流动"]')?.disabled === false);
    // Hit-test a real visible tile, including rotated tiles in the vortex.
    const point = await page.evaluate(() => {
      for (let y = innerHeight / 2; y < innerHeight - 40; y += 20) {
        for (let x = innerWidth / 2; x < innerWidth - 40; x += 20) {
          const tile = document.elementFromPoint(x, y)?.closest('.inspiration-tile');
          if (tile) return { x, y, url: tile.dataset.inspirationUrl };
        }
      }
      return null;
    });
    assert.ok(point, `${style} has clickable covers`);
    await page.mouse.move(point.x, point.y);
    await page.waitForTimeout(50);
    if (!packaged) {
      await page.mouse.click(point.x, point.y);
      await page.waitForFunction(url => [...document.querySelectorAll('.inspiration-tile.current')].some(node => node.dataset.inspirationUrl === url), point.url);
      assert.equal((await page.evaluate(() => window.shengban.loadWorkspace())).queue.index, Number(point.url.match(/av(\d+)/)[1]) - 901);
      await page.waitForFunction(() => document.querySelector('.play-button')?.getAttribute('aria-label') === '暂停' && !document.querySelector('.play-button').disabled);
      previousPlayback = await playback();
    }
    await reveal();
  }
  await page.keyboard.press('Escape');
  await button('灵感模式').click();
  assert.equal(await page.locator('.inspiration-stage').getAttribute('data-style'), 'vortex', 'Style survives leaving inspiration');
  await page.keyboard.press('Escape');
  await page.reload();
  await button('灵感模式').click();
  assert.equal(await page.locator('.inspiration-stage').getAttribute('data-style'), 'vortex', 'Style survives reloading the app');
  if (!packaged) {
    await page.evaluate(() => {
      const request = window.requestAnimationFrame.bind(window);
      const cancel = window.cancelAnimationFrame.bind(window);
      const callbacks = new Map();
      let serial = 0, now = performance.now();
      window.requestAnimationFrame = callback => { callbacks.set(++serial, callback); return serial; };
      window.cancelAnimationFrame = id => callbacks.delete(id);
      window.advanceStyleFrames = async () => {
        for (let frame = 0; frame < 2400; frame++) {
          now += 50;
          const next = [...callbacks.values()];
          callbacks.clear();
          next.forEach(callback => callback(now));
          if (frame % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
      };
      window.restoreStyleFrames = () => {
        window.requestAnimationFrame = request; window.cancelAnimationFrame = cancel;
        callbacks.forEach(callback => request(callback)); callbacks.clear();
      };
    });
    for (const style of vortexOnly ? ['vortex'] : ['vertical', 'diagonal', 'vortex']) {
      await select(style);
      await page.waitForTimeout(100);
      const before = await state();
      await page.evaluate(() => window.advanceStyleFrames());
      assert.notDeepEqual((await state()).urls, before.urls, `${style} continuously introduces fresh random covers`);
      await check(style);
      await shot(`${style}-after-recycling`);
    }
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.restoreStyleFrames());
  } else await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'passed', packaged, checks: [
    'four styles', 'live switching', 'edge-to-edge responsive layout', 'matching moving glow',
    'pause and shuffle', 'reduced motion', 'style memory after exit and reload',
    ...(!packaged ? ['click identity', 'uninterrupted playback', 'random replenishment in every new style'] : []),
  ], output }, null, 2));
} catch (error) {
  if (app) {
    console.log(await app.evaluate(({ BrowserWindow, screen }) => ({
      bounds: BrowserWindow.getAllWindows().find(win => win.isVisible())?.getBounds(),
      displays: screen.getAllDisplays().map(display => ({ bounds: display.bounds, scaleFactor: display.scaleFactor })),
      cursor: screen.getCursorScreenPoint(),
    })));
    const page = await app.firstWindow();
    await page.evaluate(() => window.restoreStyleFrames?.()).catch(() => {});
    console.log(await page.evaluate(() => ({
      stage: document.querySelector('.inspiration-stage')?.dataset.style,
      toolbar: document.querySelector('.inspiration-reveal')?.getBoundingClientRect().toJSON(),
      opacity: document.querySelector('.inspiration-reveal') && getComputedStyle(document.querySelector('.inspiration-reveal')).opacity,
      hovered: [...document.querySelectorAll(':hover')].map(node => node.className?.baseVal ?? node.className),
      visibility: document.visibilityState,
      focused: document.hasFocus(),
      hit: document.elementFromPoint(innerWidth - 25, 25)?.outerHTML.slice(0, 500),
    })));
    await page.screenshot({ path: path.join(output, 'failure.png'), scale: 'css' }).catch(() => {});
  }
  throw error;
} finally {
  if (app) await app.close().catch(() => {});
  await server.close();
}
