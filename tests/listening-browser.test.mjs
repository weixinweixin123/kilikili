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
