import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { canonicalVideoUrl, canonicalWebVideoUrl } from '../shared/library.mjs';
import { isBilibiliUrl } from '../shared/bilibili.mjs';
import { isDouyinUrl, leavesDouyinPage } from '../shared/douyin.mjs';
const { createListeningBrowser } = createRequire(import.meta.url)('../electron/listening-browser.cjs');
function fixture(onActivate = () => {}, { allowed = isBilibiliUrl, videoUrl = canonicalVideoUrl, onLeave, leavesPage } = {}) {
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
    navigationHistory: { canGoBack: () => true, goBack: () => calls.push(['back']), getActiveIndex: () => 0 },
  });
  const view = { webContents: wc, setVisible: value => calls.push(['visible', value]) };
  let created = 0;
  const browser = createListeningBrowser({ createView: () => { created++; return view; }, attach: () => {},
    allowed, videoUrl, onSelect: url => selected.push(url),
    onState: state => states.push(state), onChange: () => {}, onActivate, onLeave, leavesPage });
  return { browser, wc, calls, selected, states, count: () => created };
}
const search = 'https://search.bilibili.com/all?keyword=music';
const video = 'https://www.bilibili.com/video/av202/';

test('leaving a visible Douyin page reports the last browse URL once, even after a temporary overlay', async t => {
  const pages = [];
  const { browser } = fixture(undefined, { allowed: isDouyinUrl, videoUrl: canonicalWebVideoUrl, onLeave: url => pages.push(url) });
  t.after(() => browser.close());
  const url = 'https://www.douyin.com/user/self?showTab=favorite_collection';
  await browser.open(url);
  browser.setPageVisible(false, false);
  assert.deepEqual(pages, []);
  browser.setPageVisible(false);
  browser.hide();
  assert.deepEqual(pages, [url]);
  browser.back();
  await browser.open('https://www.douyin.com/video/7321000000000000001');
  assert.deepEqual(pages, [url, url]);
});

test('switching the same browser from Douyin to Bilibili checks collections once', async t => {
  const pages = [];
  const favorites = 'https://www.douyin.com/user/self?showTab=favorite_collection';
  const douyinSearch = 'https://www.douyin.com/search/music?type=video';
  const { browser, wc } = fixture(undefined, {
    allowed: url => isBilibiliUrl(url) || isDouyinUrl(url),
    videoUrl: canonicalWebVideoUrl,
    onLeave: url => { if (isDouyinUrl(url)) pages.push(url); },
    leavesPage: leavesDouyinPage,
  });
  t.after(() => browser.close());

  await browser.open(douyinSearch);
  wc.emit('did-navigate-in-page', {}, favorites, true);
  assert.deepEqual(pages, []);
  await browser.open(search);
  wc.emit('did-navigate', {}, search);
  browser.setPageVisible(false);
  assert.deepEqual(pages, [favorites]);

  await browser.open(favorites);
  wc.emit('did-navigate', {}, search);
  browser.hide();
  assert.deepEqual(pages, [favorites, favorites]);

  await browser.open(favorites);
  browser.setPageVisible(false);
  await browser.open(search);
  assert.deepEqual(pages, [favorites, favorites, favorites]);
});

test('changing Douyin profile tabs checks favorites without waiting to leave the site', async t => {
  const pages = [];
  const favorites = 'https://www.douyin.com/user/self?showTab=favorite_collection';
  const collectionSubpage = favorites + '&from_tab_name=main';
  const posts = 'https://www.douyin.com/user/self?showTab=post';
  const { browser, wc } = fixture(undefined, { allowed: isDouyinUrl, videoUrl: canonicalWebVideoUrl,
    leavesPage: leavesDouyinPage, onLeave: url => pages.push(url) });
  t.after(() => browser.close());

  await browser.open(favorites);
  wc.emit('did-navigate-in-page', {}, collectionSubpage, true);
  wc.emit('did-navigate-in-page', {}, posts, false);
  assert.deepEqual(pages, []);
  wc.emit('did-navigate-in-page', {}, posts, true);
  assert.deepEqual(pages, [collectionSubpage]);
  assert.equal(browser.active, true);
});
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

test('Douyin search opens an in-page video once and returns to the same results', async t => {
  const results = 'https://www.douyin.com/search/music?type=video';
  const first = '7580653655075990790', second = '7580653655075990791';
  const { browser, wc, calls, selected } = fixture(undefined, { allowed: isDouyinUrl, videoUrl: canonicalWebVideoUrl });
  t.after(() => browser.close());
  await browser.open(results);
  wc.navigationHistory.getActiveIndex = () => 1;
  wc.navigationHistory.getEntryAtIndex = index => index === 0 ? { url: results } : null;
  wc.emit('did-navigate-in-page', {}, results + '&modal_id=' + first, false);
  assert.deepEqual(selected, []);
  wc.emit('did-navigate-in-page', {}, results + '&modal_id=' + first, true);
  assert.deepEqual(selected, ['https://www.douyin.com/video/' + first]);
  assert.deepEqual(calls.at(-1), ['back']);
  assert.equal(browser.active, false);

  wc.emit('did-navigate-in-page', {}, results + '&modal_id=' + second, true);
  wc.popup({ url: 'https://www.douyin.com/video/' + second });
  assert.equal(selected.length, 1, 'a hidden results page cannot change the playing video');
  browser.back();
  assert.equal(browser.active, true);
  wc.navigationHistory.getActiveIndex = () => 0;
  wc.emit('did-navigate-in-page', {}, results + '&modal_id=' + second, true);
  assert.deepEqual(selected, [first, second].map(id => 'https://www.douyin.com/video/' + id));
  assert.deepEqual(calls.at(-1), ['load', results], 'a replaced history entry reloads the same search');
});

test('returning from a video only reopens hidden results from the same platform', async t => {
  const douyinSearch = 'https://www.douyin.com/search/music?type=video';
  const { browser, calls } = fixture(undefined, {
    allowed: url => isBilibiliUrl(url) || isDouyinUrl(url),
    videoUrl: canonicalWebVideoUrl,
  });
  t.after(() => browser.close());

  await browser.open(search);
  browser.hide();
  assert.equal(browser.back(isDouyinUrl), false);
  assert.equal(browser.active, false);
  assert.equal(browser.back(isBilibiliUrl), true);
  assert.equal(browser.active, true);

  await browser.open(douyinSearch);
  assert.equal(browser.back(isBilibiliUrl), true, 'an already visible browser still navigates its own history');
  assert.deepEqual(calls.at(-1), ['back']);
  browser.hide();
  assert.equal(browser.back(isBilibiliUrl), false);
  assert.equal(browser.back(isDouyinUrl), true);
});

test('a delayed Douyin share cannot select a video after leaving the video view', async t => {
  const { browser, selected } = fixture(undefined, { allowed: isDouyinUrl, videoUrl: canonicalWebVideoUrl });
  t.after(() => browser.close());
  const video = 'https://www.douyin.com/video/7321000000000000001';
  const resolution = Promise.withResolvers();
  const opening = browser.openResolved(() => resolution.promise);
  browser.cancelPendingOpen();
  resolution.resolve(video);
  assert.equal(await opening, false);
  assert.deepEqual(selected, []);

  const obsolete = Promise.withResolvers();
  const olderOpening = browser.openResolved(() => obsolete.promise);
  assert.equal(await browser.openResolved(async () => video), true);
  obsolete.reject(new Error('抖音分享链接解析失败'));
  assert.equal(await olderOpening, false);
  assert.deepEqual(selected, [video]);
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
