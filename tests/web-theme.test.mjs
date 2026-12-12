import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';

const { createWebThemeController, installWebTheme } = createRequire(import.meta.url)('../electron/web-theme.cjs');
function fixture(url = 'https://www.bilibili.com/') {
  const wc = new EventEmitter(), messages = [], backgrounds = [];
  let current = url;
  Object.assign(wc, { isDestroyed: () => false, getURL: () => current,
    send: (channel, theme) => messages.push({ channel, theme }) });
  const view = { webContents: wc, setBackgroundColor: color => backgrounds.push(color) };
  return { view, wc, messages, backgrounds, navigate: url => { current = url; wc.emit('dom-ready'); } };
}
test('independent web theme updates both source and browser without navigating or changing playback', async () => {
  const controller = createWebThemeController({ appTheme: 'dark' });
  const source = fixture('https://www.bilibili.com/video/av1/'), browser = fixture('https://search.bilibili.com/all');
  controller.attach(source.view); controller.attach(browser.view);
  assert.equal(source.messages[0].theme, 'dark');
  await controller.setPreference('light');
  for (const f of [source, browser]) {
    assert.equal(f.messages.at(-1).channel, 'web-theme:changed');
    assert.equal(f.messages.at(-1).theme, 'light');
    assert.equal(f.backgrounds.at(-1), '#ffffff');
  }
  await controller.setAppTheme('dark');
  assert.equal(source.messages.at(-1).theme, 'light');
  await controller.setPreference('app');
  assert.equal(source.messages.at(-1).theme, 'dark');
  browser.navigate('https://www.bilibili.com/');
  assert.equal(browser.messages.at(-1).theme, 'dark');
  browser.wc.emit('destroyed');
  const count = browser.messages.length;
  await controller.setPreference('light');
  assert.equal(browser.messages.length, count);
});
test('web theme is never injected into local audio, login frames on other domains or lookalike hosts', async () => {
  for (const url of ['file:///audio.html', 'https://bilibili.com.example.com/', 'https://www.douyin.com.example.com/',
    'https://open.douyin.com/player/video', 'https://example.com/', 'about:blank', 'http://www.bilibili.com/']) {
    const controller = createWebThemeController();
    const f = fixture(url);
    controller.attach(f.view);
    await controller.setPreference('dark');
    assert.equal(f.messages.length, 0);
    assert.equal(controller.initialTheme({ sender: f.wc, senderFrame: { url } }), null);
  }
});
test('Douyin browse and video routes share the existing preference with Bilibili', async () => {
  const controller = createWebThemeController({ appTheme: 'light' });
  const browse = fixture('https://www.douyin.com/'), video = fixture('https://www.douyin.com/video/6961737553342991651');
  for (const f of [browse, video]) {
    controller.attach(f.view);
    assert.equal(controller.initialTheme({ sender: f.wc, senderFrame: { url: f.wc.getURL() } }), 'light');
  }
  await controller.setPreference('dark');
  for (const f of [browse, video]) assert.deepEqual(f.messages.at(-1), { channel: 'web-theme:changed', theme: 'dark' });
  browse.navigate('https://www.douyin.com/search/music?type=video');
  assert.equal(browse.messages.at(-1).theme, 'dark');
});
test('document-start theme is restricted to attached Bilibili frames and uses current preference', async () => {
  const controller = createWebThemeController();
  const f = fixture();
  const event = { sender: f.wc, senderFrame: { url: 'https://www.bilibili.com/' } };
  assert.equal(controller.initialTheme(event), null);
  controller.attach(f.view);
  await controller.setPreference('dark');
  assert.equal(controller.initialTheme(event), 'dark');
  f.navigate('https://search.bilibili.com/');
  assert.equal(f.messages.at(-1).theme, 'dark');
  f.wc.emit('destroyed');
  assert.equal(controller.initialTheme(event), null);
});
test('native class and stylesheet update idempotently with no media filters or broad DOM observers', () => {
  const classes = new Set(), observers = [], root = { style: {}, appendChild(node) { node.isConnected = true; },
    classList: { toggle: (name, active) => active ? classes.add(name) : classes.delete(name) } };
  const makeLink = href => ({ tagName: 'LINK', href, sheet: {}, events: {},
    addEventListener(name, callback) { this.events[name] = callback; }, removeEventListener(name) { delete this.events[name]; } });
  let link = makeLink('https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css');
  const guard = {}, events = {};
  const context = { window: { addEventListener() {} }, setTimeout: () => 1, clearTimeout() {},
    document: { documentElement: root, head: root, readyState: 'loading',
    createElement: () => guard, addEventListener: (name, callback) => { events[name] = callback; },
    getElementById: name => name === '__css-map__' ? link : null },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(target, options) { this.target = target; this.options = options; }
      disconnect() {}
    },
  };
  const run = theme => runInNewContext(`(${installWebTheme.toString()})(${JSON.stringify(theme)})`, context);
  run('dark');
  assert.match(guard.textContent, /visibility:hidden/);
  assert.ok(link.href.endsWith('/dark.css'));
  link.events.load();
  assert.ok(classes.has('bili_dark'));
  assert.equal(root.style.colorScheme, 'dark');
  events.DOMContentLoaded();
  assert.doesNotMatch(guard.textContent, /visibility:hidden/);
  const count = observers.length;
  run('light');
  link.events.load();
  assert.equal(classes.has('bili_dark'), false);
  assert.ok(link.href.endsWith('/light.css'));
  assert.equal(observers.length, count, 'updates reuse the existing observers');
  assert.ok(observers.every(observer => !observer.options?.subtree));
  link = makeLink('');
  run('dark');
  assert.ok(link.href.endsWith('/dark.css'), 'replacement style map is picked up');
  link.events.load();
  assert.equal(root.style.filter, undefined);
  link.sheet = null;
  run('light');
  assert.ok(classes.has('bili_dark'), 'retain current class while the replacement palette is loading');
  link.sheet = {};
  link.events.load();
  assert.equal(classes.has('bili_dark'), false);
});

test('document-start waits for the root and head without accessing missing nodes', () => {
  const observers = [], classes = new Set(), guard = {};
  const root = { style: {}, appendChild(node) { node.isConnected = true; },
    classList: { toggle: (name, active) => active ? classes.add(name) : classes.delete(name) } };
  const context = { window: { addEventListener() {} }, setTimeout: () => 1, clearTimeout() {},
    document: { documentElement: null, head: null, readyState: 'loading', createElement: () => guard,
      addEventListener() {}, getElementById: () => null },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(target, options) { assert.ok(target); this.target = target; this.options = options; }
      disconnect() {}
    } };
  runInNewContext(`(${installWebTheme.toString()})("dark")`, context);
  context.document.documentElement = root;
  observers.find(observer => observer.target === context.document).callback();
  assert.ok(classes.has('bili_dark'));
  assert.match(guard.textContent, /#17181a/);
  assert.match(guard.textContent, /visibility:hidden/);
});
