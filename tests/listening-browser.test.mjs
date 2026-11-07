import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { canonicalVideoUrl } from '../shared/library.mjs';
import { isBilibiliUrl } from '../shared/bilibili.mjs';
const { createListeningBrowser } = createRequire(import.meta.url)('../electron/listening-browser.cjs');
function fixture(onActivate = () => {}) {
  const states = [], selected = [], calls = [];
  const wc = new EventEmitter();
  let current = '', destroyed = false;
  Object.assign(wc, {
    isDestroyed: () => destroyed, setAudioMuted: value => calls.push(['mute', value]),
    setUserAgent: () => {}, getUserAgent: () => 'Electron/45',
    setWindowOpenHandler: handler => { wc.popup = handler; },
    getURL: () => current,
    loadURL: async url => { calls.push(['load', url]); current = url; wc.emit('did-stop-loading'); },
    reload: () => calls.push(['reload']), close: () => { destroyed = true; calls.push(['close']); },
    navigationHistory: { canGoBack: () => true, goBack: () => calls.push(['back']) },
  });
  const view = { webContents: wc, setVisible: value => calls.push(['visible', value]) };
  let created = 0;
  const browser = createListeningBrowser({ createView: () => { created++; return view; }, attach: () => {},
    allowed: isBilibiliUrl, videoUrl: canonicalVideoUrl, onSelect: url => selected.push(url),
    onState: state => states.push(state), onChange: () => {}, onActivate });
  return { browser, wc, calls, selected, states, count: () => created };
}
const search = 'https://search.bilibili.com/all?keyword=music';
const video = 'https://www.bilibili.com/video/av202/';
test('search pagination back and reload reuse a muted browser without selecting or resetting playback', async () => {
  const { browser, calls, selected, count } = fixture();
  await browser.open(search);
  assert.equal(browser.active, true);
  await browser.open(`${search}&page=2`);
  browser.back(); browser.reload();
  assert.equal(count(), 1);
  assert.ok(calls.some(call => call[0] === 'mute' && call[1] === true));
  assert.equal(selected.length, 0);
  browser.hide();
  assert.equal(browser.active, false);
  assert.equal(browser.back(), true);
  assert.equal(browser.active, true);
  browser.close();
  assert.equal(await browser.open(search), false);
});
test('same window popup and SPA video links select only verified videos and hide browser', async () => {
  for (const action of ['same', 'popup', 'spa', 'direct']) {
    const { browser, wc, selected } = fixture();
    await browser.open(search);
    let prevented = false;
    if (action === 'same') wc.emit('will-navigate', { preventDefault: () => { prevented = true; } }, video);
    if (action === 'popup') assert.deepEqual(wc.popup({ url: video }), { action: 'deny' });
    if (action === 'spa') wc.emit('did-navigate-in-page', {}, video, true);
    if (action === 'direct') await browser.open(video);
    assert.deepEqual(selected, [video]);
    assert.equal(browser.active, false);
    if (action === 'same') assert.equal(prevented, true);
  }
});
test('unsafe navigation and browser failures do not select tracks or affect playback', async () => {
  const { browser, wc, selected, states } = fixture();
  await browser.open(search);
  let prevented = false;
  wc.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'file:///secret');
  assert.equal(prevented, true);
  assert.equal(await browser.open('https://evil.test/'), false);
  wc.emit('did-fail-load', {}, -105, 'offline', search, true);
  assert.match(states.at(-1).error, /请刷新重试/);
  wc.emit('render-process-gone');
  assert.equal(browser.active, true);
  assert.equal(selected.length, 0);
});
test('leaving playback emits once per browser activation, including hidden back and reload', async () => {
  let activations = 0;
  const { browser } = fixture(() => activations++);
  assert.equal(browser.back(), false);
  assert.equal(browser.reload(), false);
  await browser.open(video);
  assert.equal(activations, 0, 'selecting another song does not leave playback for browsing');
  await browser.open(search);
  assert.equal(activations, 1);
  await browser.open(`${search}&page=2`);
  browser.back();
  browser.reload();
  assert.equal(activations, 1, 'continued browsing does not repeatedly pause manual playback');
  browser.hide();
  browser.back();
  assert.equal(activations, 2);
  browser.hide();
  browser.reload();
  assert.equal(activations, 3);
  browser.close();
  assert.equal(await browser.open(search), false);
  assert.equal(activations, 3);
});

function idleFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const views = [], detached = [], selected = [];
  const makeView = () => {
    const wc = new EventEmitter();
    let destroyed = false, entries = [], index = -1;
    Object.assign(wc, {
      isDestroyed: () => destroyed, setAudioMuted() {}, setUserAgent() {}, getUserAgent: () => 'Electron/45',
      setWindowOpenHandler() {}, getURL: () => entries[index]?.url || '',
      async loadURL(url) { entries = [...entries.slice(0, index + 1), { url, title: 'test' }]; index++; },
      async executeJavaScript(script) { wc.script = script; return { x: 12, y: 480 }; },
      reload() {}, close() { destroyed = true; },
      navigationHistory: {
        getAllEntries: () => entries, getActiveIndex: () => index, canGoBack: () => index > 0, goBack: () => { index--; },
        async restore(value) { entries = value.entries; index = value.index; },
      },
    });
    const view = { webContents: wc, setVisible() {} };
    views.push(view);
    return view;
  };
  const browser = createListeningBrowser({ createView: makeView, attach() {}, detach: view => detached.push(view),
    allowed: isBilibiliUrl, videoUrl: canonicalVideoUrl, onSelect: url => selected.push(url), onState() {}, onChange() {}, idleMs: 100 });
  t.after(() => browser.close());
  const release = async () => { t.mock.timers.tick(100); await Promise.resolve(); await Promise.resolve(); };
  return { browser, views, detached, selected, release };
}

test('hidden browser frees its renderer and restores full history, current entry and scroll position', async t => {
  const { browser, views, detached, release } = idleFixture(t);
  await browser.open(search);
  await browser.open(`${search}&page=2`);
  browser.hide();
  await release();
  assert.equal(browser.view, undefined);
  assert.equal(views[0].webContents.isDestroyed(), true);
  assert.deepEqual(detached, [views[0]]);
  assert.equal(browser.back(), true);
  await Promise.resolve();
  assert.equal(browser.active, true);
  assert.equal(views.length, 2);
  assert.equal(views[1].webContents.getURL(), `${search}&page=2`);
  assert.equal(views[1].webContents.script, 'scrollTo(12, 480)');
  browser.back();
  assert.equal(views[1].webContents.getURL(), search);
  browser.hide();
  await release();
  assert.equal(browser.reload(), true);
  await Promise.resolve();
  assert.equal(views[2].webContents.getURL(), search);
});

test('returning before idle cancels release; new URL discards saved history; closed browsers never resurrect', async t => {
  const { browser, views, release } = idleFixture(t);
  await browser.open(search);
  browser.hide();
  browser.back();
  await release();
  assert.equal(views[0].webContents.isDestroyed(), false);
  browser.hide();
  await release();
  await browser.open('https://www.bilibili.com/');
  assert.equal(views[1].webContents.getURL(), 'https://www.bilibili.com/');
  browser.hide();
  browser.close();
  await release();
  assert.equal(browser.back(), false);
  assert.equal(browser.reload(), false);
  assert.equal(await browser.open(search), false);
  assert.equal(views.length, 2);
});

test('navigation during an asynchronous release cannot destroy the reactivated browser', async t => {
  const { browser, views } = idleFixture(t);
  await browser.open(search);
  let finish;
  views[0].webContents.executeJavaScript = () => new Promise(resolve => { finish = resolve; });
  browser.hide();
  t.mock.timers.tick(100);
  await browser.open(`${search}&page=3`);
  finish({ x: 0, y: 1 });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(browser.view, views[0]);
  assert.equal(views[0].webContents.isDestroyed(), false);
  assert.equal(browser.active, true);
});

test('switching to a playlist or overlay reclaims an active but invisible browser and restores on return', async t => {
  const { browser, views, release } = idleFixture(t);
  await browser.open(search);
  browser.setPageVisible(false);
  await release();
  assert.equal(browser.active, true, 'the selected browser page is retained logically');
  assert.equal(browser.view, undefined);
  browser.setPageVisible(true);
  await Promise.resolve();
  assert.equal(browser.active, true);
  assert.equal(views.length, 2);
  assert.equal(views[1].webContents.getURL(), search);
  assert.equal(views[1].webContents.script, 'scrollTo(12, 480)');
  browser.setPageVisible(false);
  browser.setPageVisible(true);
  await release();
  assert.equal(views[1].webContents.isDestroyed(), false);
});
