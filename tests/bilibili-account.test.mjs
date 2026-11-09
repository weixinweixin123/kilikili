import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const { createBilibiliAccount, normalizeAccount, allowedLoginUrl, isAuthCookie } = createRequire(import.meta.url)('../electron/bilibili-account.cjs');
const signedOut = { code: -101, data: { isLogin: false } };
const signedIn = { code: 0, data: { isLogin: true, mid: 42, uname: '测试账号', face: 'http://i0.hdslb.com/a.png', cookie: 'secret' } };
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const calls = [], windows = [];
  const cookies = Object.assign(new EventEmitter(), {
    get: async () => [
      { name: 'SESSDATA', domain: '.bilibili.com', path: '/' },
      { name: 'bili_jct', domain: 'www.bilibili.com', path: '/test' },
      { name: 'theme', domain: '.bilibili.com', path: '/' },
      { name: 'SESSDATA', domain: 'evilbilibili.com', path: '/' },
      { name: 'MUSIC_U', domain: '.music.163.com', path: '/' },
    ],
    remove: async (...args) => calls.push(['remove', ...args]),
    flushStore: async () => calls.push(['flush']),
  });
  const session = { cookies, fetch: async (...args) => {
    calls.push(['fetch', ...args]); return { ok: true, json: async () => signedOut };
  } };
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.destroyed = false;
      this.webContents = Object.assign(new EventEmitter(), {
        setAudioMuted: value => { this.muted = value; },
        getUserAgent: () => 'Chrome/1 Electron/45 kilikili/1',
        setUserAgent: value => { this.ua = value; },
        setWindowOpenHandler: value => { this.popup = value; },
      });
      windows.push(this);
    }
    isDestroyed() { return this.destroyed; }
    show() { this.shown = true; }
    focus() {}
    loadURL(url) { this.url = url; return Promise.resolve(); }
    destroy() { this.destroyed = true; this.emit('closed'); }
    close() { this.destroy(); }
  }
  let changes = 0;
  const service = createBilibiliAccount({ session, BrowserWindow: Window, parent: 'main', onChange: () => changes++ });
  return { service, session, calls, windows, Window, changes: () => changes };
}
test('Bilibili profiles are sanitized and failures never masquerade as signed out', () => {
  assert.deepEqual(normalizeAccount(signedOut), { profile: null });
  assert.deepEqual(normalizeAccount(signedIn), { profile: { id: '42', name: '测试账号', avatar: 'https://i0.hdslb.com/a.png' } });
  for (const body of [null, {}, { code: -412 }, { code: 0, data: { isLogin: false } },
    { code: 0, data: { isLogin: true, mid: '42', uname: 'test' } }]) assert.throws(() => normalizeAccount(body));
  for (const face of ['javascript:alert(1)', 'https://evilhdslb.com/a', 'https://user@i0.hdslb.com/a', 'https://i0.hdslb.com:8080/a']) {
    assert.equal(normalizeAccount({ ...signedIn, data: { ...signedIn.data, face } }).profile.avatar, '');
  }
});
test('login navigation is limited to official HTTPS Bilibili hosts', () => {
  for (const url of ['https://passport.bilibili.com/login', 'https://bilibili.com/']) assert.equal(allowedLoginUrl(url), true);
  for (const url of ['http://bilibili.com', 'https://evilbilibili.com', 'https://bilibili.com.evil.com',
    'file:///test', 'https://user@bilibili.com', 'https://bilibili.com:8000', 'invalid']) assert.equal(allowedLoginUrl(url), false);
  assert.equal(isAuthCookie({ name: 'SESSDATA', domain: '.bilibili.com' }), true);
  assert.equal(isAuthCookie({ name: 'SESSDATA', domain: '.evilbilibili.com' }), false);
});
test('status uses fixed session endpoint and errors on network/http failures', async () => {
  const f = fixture();
  assert.deepEqual(await f.service.account(), { profile: null });
  const [, endpoint, options] = f.calls[0];
  assert.equal(endpoint, 'https://api.bilibili.com/x/web-interface/nav');
  assert.equal(options.credentials, 'include'); assert.equal(options.redirect, 'error');
  assert.equal(options.cache, 'no-store'); assert.ok(options.signal);
  f.session.fetch = async () => ({ ok: false });
  await assert.rejects(f.service.account());
  f.session.fetch = async () => { throw new Error('offline'); };
  await assert.rejects(f.service.account(), /offline/);
  f.service.dispose();
});
test('logout only clears corresponding authentication cookies and flushes persistence', async () => {
  const f = fixture();
  assert.deepEqual(await f.service.logout(), { profile: null });
  assert.deepEqual(f.calls, [
    ['remove', 'https://bilibili.com/', 'SESSDATA'],
    ['remove', 'https://www.bilibili.com/test', 'bili_jct'], ['flush'],
  ]);
  f.session.cookies.flushStore = async () => { throw new Error('disk'); };
  await assert.rejects(f.service.logout(), /disk/);
  f.service.dispose();
});
test('late status responses are rejected after cookie change or logout', async () => {
  const f = fixture();
  let resolve;
  f.session.fetch = () => new Promise(done => { resolve = done; });
  for (const change of [() => f.session.cookies.emit('changed', {}, { name: 'SESSDATA', domain: '.bilibili.com' }),
    () => f.service.logout()]) {
    const task = f.service.account(); await change();
    resolve({ ok: true, json: async () => signedIn });
    await assert.rejects(task, /已变化/);
  }
  f.service.dispose();
});
test('login singleton shares session but isolates privileges, audio and navigation', async () => {
  const f = fixture();
  const task = f.service.login();
  assert.equal(f.service.login(), task); assert.equal(f.windows.length, 1);
  const win = f.windows[0];
  assert.deepEqual(win.options.webPreferences, { session: f.session, contextIsolation: true, sandbox: true, nodeIntegration: false });
  assert.equal(win.options.parent, 'main'); assert.equal(win.muted, true);
  assert.equal(win.ua, 'Chrome/1');
  let prevented = false;
  win.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'https://evil.com');
  assert.equal(prevented, true);
  assert.deepEqual(win.popup({ url: 'https://evil.com' }), { action: 'deny' });
  assert.equal(win.url, 'https://passport.bilibili.com/login');
  win.close(); assert.deepEqual(await task, { profile: null });
  f.service.dispose();
});
test('old login completion cannot settle a newer login or leak listeners on dispose', async () => {
  const f = fixture();
  let resolve;
  f.session.fetch = () => new Promise(done => { resolve = done; });
  const first = f.service.login(); f.windows[0].close();
  const second = f.service.login();
  resolve({ ok: true, json: async () => signedOut });
  await first;
  let settled = false; void second.then(() => { settled = true; });
  await tick(); assert.equal(settled, false);
  f.service.dispose();
  assert.deepEqual(await second, { profile: null });
  assert.equal(f.session.cookies.listenerCount('changed'), 0);
  assert.equal(f.windows[1].isDestroyed(), true);
});
test('failed login load rejects and logout closes pending login', async () => {
  const f = fixture();
  const task = f.service.login();
  await f.service.logout(); assert.deepEqual(await task, { profile: null });
  assert.equal(f.windows[0].isDestroyed(), true);
  f.service.dispose();
  const failed = fixture();
  failed.Window.prototype.loadURL = async () => { throw new Error('offline'); };
  await assert.rejects(failed.service.login(), /打开失败/);
  assert.equal(failed.windows[0].isDestroyed(), true);
  failed.service.dispose();
});
