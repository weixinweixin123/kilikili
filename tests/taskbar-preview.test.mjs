import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createTaskbarPreview, fitThumbnail, loadCover, THUMBNAIL_MESSAGE } = require('../electron/taskbar-preview.cjs');
const { safeCover, createTaskbarController } = require('../electron/taskbar.cjs');

const url = 'https://i0.hdslb.com/current.jpg';
function picture(width = 640, height = 360) {
  return { getSize: () => ({ width, height }), isEmpty: () => false,
    resize: size => picture(size.width, size.height || Math.round(height * size.width / width)) };
}
const response = () => ({ ok: true, headers: new Headers({ 'content-type': 'image/png' }),
  body: (async function* () { yield Buffer.from([1, 2, 3]); })() });
function fixture(fetch = async () => response(), options = {}) {
  const window = new EventEmitter();
  const handlers = new Map(), calls = [], errors = [];
  const buffer = Buffer.alloc(8); buffer.writeBigUInt64LE(123n);
  window.getNativeWindowHandle = () => buffer;
  window.isDestroyed = () => false;
  window.hookWindowMessage = (id, listener) => handlers.set(id, listener);
  window.unhookWindowMessage = id => handlers.delete(id);
  const api = { enable: (...args) => calls.push(['enable', ...args]),
    invalidate: (...args) => calls.push(['invalidate', ...args]),
    show: (handle, image) => calls.push(['show', handle, image.getSize()]) };
  const preview = createTaskbarPreview(window, { api, platform: 'win32', fetch,
    nativeImage: { createFromBuffer: () => picture() }, onError: (...args) => errors.push(args), ...options });
  const emit = () => { const bounds = Buffer.alloc(8); bounds.writeUInt32LE((320 << 16) | 180); handlers.get(THUMBNAIL_MESSAGE)?.(Buffer.alloc(8), bounds); };
  return { window, handlers, calls, errors, preview, emit, api };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('only official HTTPS artwork is fetched and redirects are disabled', async () => {
  assert.equal(safeCover('//i0.hdslb.com/a.jpg'), 'https://i0.hdslb.com/a.jpg');
  assert.equal(safeCover('http://i0.hdslb.com/a.jpg'), 'https://i0.hdslb.com/a.jpg');
  for (const value of ['file:///C:/secret', 'https://evil.test/a',
    'https://i0.hdslb.com.evil.test/a', 'https://user@i0.hdslb.com/a', 'https://i0.hdslb.com:8443/a']) assert.equal(safeCover(value), '');
  const f = fixture(async (_url, options) => { assert.equal(options.redirect, 'error'); return response(); });
  try {
    f.preview.update('file:///C:/secret');
    assert.deepEqual(f.calls, []);
    f.preview.update(url); await settle();
    assert.deepEqual(f.calls, [['enable', 123n, true], ['invalidate', 123n]]);
    f.emit();
    assert.deepEqual(f.calls.at(-1), ['show', 123n, { width: 320, height: 180 }]);
    f.preview.update(url); await settle();
    assert.equal(f.calls.length, 3);
    f.preview.update('');
    assert.deepEqual(f.calls.slice(-2), [['enable', 123n, false], ['invalidate', 123n]]);
    assert.deepEqual(f.errors, []);
  } finally { f.preview.dispose(); }
});

test('Douyin and QQ Music song artwork reaches the taskbar with the correct referrer', async () => {
  const sources = [
    ['https://p3.douyinpic.com/example.webp', 'https://www.douyin.com/'],
    ['https://p26.douyincdn.com/example.jpeg', 'https://www.douyin.com/'],
    ['https://p3.byteimg.com/example.jpeg', 'https://www.douyin.com/'],
    ['https://y.gtimg.cn/music/photo_new/example.jpg', 'https://y.qq.com/'],
    ['https://p1.music.126.net/example.jpg', 'https://music.163.com/'],
    [url, 'https://www.bilibili.com/'],
  ];
  const requested = [];
  const f = fixture(async (input, options) => {
    requested.push([input, options.headers.Referer]);
    assert.equal(options.redirect, 'error');
    return response();
  });
  try {
    for (const [cover] of sources) {
      f.preview.update(cover);
      await settle();
      f.emit();
      assert.equal(f.calls.at(-1)[0], 'show');
    }
    assert.deepEqual(requested, sources);
    for (const cover of ['https://p3.douyinpic.com.example/a', 'https://user@p3.douyinpic.com/a',
      'https://y.gtimg.cn/other/path.jpg', 'https://y.gtimg.cn.example/music/photo_new/a.jpg']) {
      assert.equal(safeCover(cover), '');
      await assert.rejects(loadCover(cover, null, () => assert.fail('unexpected request')), /Invalid cover URL/);
    }
  } finally { f.preview.dispose(); }
});

test('a late image from the previous song cannot replace the new cover', async () => {
  const requests = [];
  const f = fixture((_url, options) => new Promise(resolve => requests.push({ resolve, signal: options.signal })));
  try {
    f.preview.update(url);
    f.preview.update('https://i0.hdslb.com/next.jpg');
    assert.equal(requests[0].signal.aborted, true);
    requests[1].resolve(response()); await settle();
    requests[0].resolve(response()); await settle();
    assert.equal(f.calls.filter(([name]) => name === 'enable').length, 1);
    f.preview.dispose();
    assert.equal(requests[1].signal.aborted, true);
    assert.equal(f.handlers.size, 0);
    assert.equal(f.window.listenerCount('show'), 0);
  } finally { f.preview.dispose(); }
});

test('thumbnail fits wide and tall covers without distortion; oversized and invalid files fail closed', async () => {
  assert.deepEqual(fitThumbnail(picture(640, 480), 320, 180).getSize(), { width: 240, height: 180 });
  assert.deepEqual(fitThumbnail(picture(300, 600), 320, 180).getSize(), { width: 90, height: 180 });
  const image = { createFromBuffer: () => picture() };
  await assert.rejects(loadCover(url, image, async () => ({ ...response(), headers: new Headers({ 'content-type': 'text/html' }) })), /Invalid/);
  await assert.rejects(loadCover(url, image, async () => ({ ...response(), body: (async function* () { yield Buffer.alloc(5 * 1024 * 1024 + 1); })() })), /5 MB/);
  const f = fixture(async () => { throw new Error('offline'); });
  try { f.preview.update(url); await settle(); assert.equal(f.errors.length, 1); f.emit(); assert.ok(!f.calls.some(([name]) => name === 'show')); }
  finally { f.preview.dispose(); }
});

test('unsupported native cover formats fall back to the browser decoder', async () => {
  const original = Buffer.from([1, 2, 3]), decoded = Uint8Array.from([4, 5, 6]);
  const nativeImage = {
    createFromBuffer(bytes) {
      return bytes.equals(original) ? { isEmpty: () => true } : picture(32, 48);
    },
  };
  const actual = await loadCover('https://p3.douyinpic.com/example.webp', nativeImage, async () => response(),
    undefined, async bytes => {
      assert.deepEqual(bytes, original);
      return decoded;
    });
  assert.deepEqual(actual.getSize(), { width: 32, height: 48 });
});

test('taskbar forwards artwork independently of titles and resets it when idle', () => {
  const window = new EventEmitter(), covers = [];
  window.isDestroyed = () => false;
  window.setTitle = window.setThumbnailToolTip = () => {};
  window.setThumbarButtons = () => true;
  const controller = createTaskbarController(window, { icons: {}, dispatch() {}, platform: 'win32',
    preview: { update: cover => covers.push(cover), dispose() {} } });
  controller.update({ title: 'song', available: true, cover: url });
  controller.update({ title: 'song', available: true, cover: 'https://i0.hdslb.com/next.jpg' });
  controller.reset();
  assert.deepEqual(covers, ['', url, 'https://i0.hdslb.com/next.jpg', '']);
  controller.dispose();
});

test('native draw failure restores the normal preview and repeated disposal is harmless', async () => {
  const f = fixture();
  try {
    f.preview.update(url); await settle();
    const original = f.window.unhookWindowMessage;
    let removed = 0;
    f.window.unhookWindowMessage = id => { removed++; original(id); };
    f.api.show = () => { throw new Error('DWM bitmap unavailable'); };
    f.emit();
    assert.equal(f.errors.length, 1);
    assert.deepEqual(f.calls.slice(-2), [['enable', 123n, false], ['invalidate', 123n]]);
    f.emit();
    assert.equal(f.errors.length, 1);
    f.preview.dispose();
    f.preview.dispose();
    assert.equal(removed, 1);
    assert.deepEqual(f.calls.slice(-2), [['enable', 123n, false], ['invalidate', 123n]]);
  } finally { f.preview.dispose(); }
});

test('interactive hover receives native thumbnail requests even without artwork and can refresh cached previews', () => {
  let requests = 0;
  const f = fixture(undefined, { fallbackImage: picture(256, 256), onThumbnailRequested: () => { requests++; } });
  try {
    f.emit();
    assert.equal(requests, 1);
    assert.equal(f.calls.at(-1)[0], 'show');
    f.preview.invalidate();
    assert.equal(f.calls.at(-1)[0], 'invalidate');
    f.preview.update('');
    f.emit();
    assert.equal(requests, 2);
    f.preview.dispose();
    f.emit();
    assert.equal(requests, 2);
  } finally { f.preview.dispose(); }
});
