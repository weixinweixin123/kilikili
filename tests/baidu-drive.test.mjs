import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { emptyLibrary, normalizeTrack } from '../shared/library.mjs';
import { captureLibraryEdits, emptySyncDocument } from '../shared/library-sync.mjs';
import { captureTrimEdits, materializeSongTrims, mergeTrimRecords } from '../shared/song-trim-sync.mjs';
import { studyEdits, studyPrefix } from '../shared/study-sync.mjs';
import { createStudyStore } from '../electron/study-store.cjs';
const require = createRequire(import.meta.url);
const { createBaiduDrive, checkedConfig, boundedBody } = require('../electron/baidu-drive.cjs');
const { createBaiduTransport, trustedUrl } = await import('../shared/baidu-transport.mjs');
const { authorizationRequest, readAuthorizationCallback, authorizeBaidu } = require('../electron/baidu-oauth.cjs');
const { createLibrarySync } = require('../electron/library-sync.cjs');
const { createLibraryStore } = require('../electron/library-store.cjs');
const config = { clientId: 'KilikiliTestPublicKey', appName: 'kilikili' };
const accountToken = id => `mock-token-user-${id}`;
const auth = id => async () => ({ token: accountToken(id), expiresIn: 3600 });
const encryption = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from([...Buffer.from(value)].map(byte => byte ^ 0x73)),
  decryptString: value => Buffer.from([...value].map(byte => byte ^ 0x73)).toString(),
};
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const library = (...ids) => ({ ...emptyLibrary(), playlists: [{ id: 'favorites', name: '我喜欢的', tracks: ids.map(id =>
  normalizeTrack({ kind: 'netease', url: `kilikili-netease:${id}`, title: `Song ${id}` })) }] });

function fakeCloud() {
  const files = new Map(), uploads = new Map(), calls = [];
  let fileId = 1, failure = null;
  const fetch = async (input, options) => {
    const url = new URL(input), method = url.searchParams.get('method');
    assert.equal(options.headers['User-Agent'], 'pan.baidu.com');
    assert.equal(options.redirect, 'manual');
    calls.push({ url, method, options });
    if (failure) return failure(url, options);
    const token = url.searchParams.get('access_token');
    assert.ok(token?.startsWith('mock-token-user-'), 'only mock credentials are accepted');
    if (method === 'uinfo') return json({ errno: 0, uk: Number(token.split('-').at(-1)), netdisk_name: 'Mock user' });
    const form = options.body instanceof URLSearchParams ? Object.fromEntries(options.body) : null;
    if (method === 'list') return json({ errno: 0, list: [...files.values()].map(file => ({
      path: file.path, fs_id: file.id, isdir: 0, size: Buffer.byteLength(file.content), server_filename: path.posix.basename(file.path) })) });
    if (method === 'filemetas') {
      const id = JSON.parse(url.searchParams.get('fsids'))[0];
      const file = [...files.values()].find(item => item.id === id);
      return json({ errno: 0, list: [{ path: file.path, dlink: `https://download.baidupcs.com/file?path=${encodeURIComponent(file.path)}` }] });
    }
    if (url.hostname === 'download.baidupcs.com') return new Response(files.get(url.searchParams.get('path')).content);
    if (method === 'create' && form.isdir === '1') return json({ errno: 0, path: form.path, isdir: 1 });
    if (method === 'precreate') {
      const id = `upload-${uploads.size + 1}`;
      uploads.set(id, { ...form, parts: [] });
      return json({ errno: 0, path: form.path, uploadid: id, return_type: 1,
        block_list: JSON.parse(form.block_list).map((_, i) => i) });
    }
    if (method === 'locateupload') return json({ error_code: 0, servers: [{ server: 'https://c3.pcs.baidu.com' }] });
    if (method === 'upload') {
      assert.equal(url.hostname, 'c3.pcs.baidu.com');
      const bytes = Buffer.from(await options.body.get('file').arrayBuffer());
      uploads.get(url.searchParams.get('uploadid')).parts[Number(url.searchParams.get('partseq'))] = bytes;
      return json({ md5: createHash('md5').update(bytes).digest('hex') });
    }
    if (method === 'create') {
      const upload = uploads.get(form.uploadid), content = Buffer.concat(upload.parts).toString();
      assert.equal(Buffer.byteLength(content), Number(form.size));
      assert.equal(form.path, upload.path); assert.equal(form.rtype, '3');
      files.set(form.path, { path: form.path, content, id: fileId++ });
      return json({ errno: 0, path: form.path, size: Number(form.size) });
    }
    throw new Error('Unexpected mock endpoint');
  };
  return { files, uploads, calls, fetch, fail: fn => { failure = fn; } };
}
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-baidu-'));
  const remote = fakeCloud(), controllers = [], providers = [];
  t.after(async () => {
    await Promise.all(controllers.map(item => item.dispose()));
    await Promise.all(providers.map(item => item.dispose()));
    await fs.rm(directory, { recursive: true, force: true });
  });
  async function device(name, songTrimSync, studyStore) {
    const filePath = path.join(directory, name, 'baidu-drive.json');
    const provider = createBaiduDrive({ filePath, encryption, fetch: remote.fetch }); providers.push(provider);
    await provider.configure(config); await provider.login(auth(1));
    const store = createLibraryStore(path.join(directory, name, 'library.json'));
    const sync = createLibrarySync({ filePath: path.join(directory, name, 'library-sync.json'), store,
      cloud: provider, songTrimSync, studyStore, intervalMs: 0 }); controllers.push(sync);
    return { provider, sync, store, filePath };
  }
  return { directory, remote, device };
}

test('Baidu upload and download preserve study ink, corrected words and offline deletions after retry', async t => {
  const { directory, device, remote } = await fixture(t);
  const sender = createStudyStore(path.join(directory, 'study-a.json'));
  const receiver = createStudyStore(path.join(directory, 'study-b.json'));
  const a = await device('first', undefined, sender);
  const b = await device('second', undefined, receiver);
  await a.sync.configureCloud();
  await b.sync.configureCloud();
  const song = studyPrefix + 'kilikili-netease:42', line = '[12000,"時代"]';
  const page = {
    entries: { [line]: { words: { '0:時代': { hiragana: 'とき', notes: [{ kind: '拖音', text: '两拍' }] } } } },
    marks: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'marker', color: '#f4b526', size: 12,
      path: 'M-20.0 0.0L20.0 0.0', anchor: { line, x: .5, y: .3 } }],
  };
  await sender.edit(studyEdits(song, {}, page));
  await a.sync.sync();
  await b.sync.sync();
  assert.deepEqual(await receiver.read(song), page);
  await receiver.edit(studyEdits(song, page, {}));
  remote.fail(() => { throw new Error('offline'); });
  await assert.rejects(b.sync.sync());
  remote.fail(null);
  await b.sync.sync();
  await a.sync.sync();
  assert.deepEqual(await sender.read(song), { entries: {}, marks: [] });
});

test('desktop and a trim-only client exchange edits and restorations without replacing each other’s snapshots', async t => {
  const { remote, device } = await fixture(t);
  const url = 'kilikili-netease:42';
  const video = 'https://www.bilibili.com/video/BV1234567890/?p=2';
  let desktop = captureTrimEdits(emptySyncDocument('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), [
    { url, trim: { head: 30, tail: 30 } },
  ]);
  const windows = await device('windows', {
    read: () => desktop,
    apply: incoming => { desktop = { ...desktop, clock: incoming.clock, songTrims: mergeTrimRecords([desktop, incoming]) }; },
  });
  await windows.sync.saveLibrary(library(42));
  await windows.sync.configureCloud();
  await windows.sync.sync();

  const mobileTransport = createBaiduTransport({
    appName: config.appName, token: accountToken(1),
    md5: bytes => createHash('md5').update(bytes).digest('hex'),
    async request(url, options) {
      let body = options.body;
      if (options.block) {
        body = new FormData();
        body.append('file', new Blob([options.block]));
      }
      const response = await remote.fetch(url, { ...options, body, redirect: 'manual', headers: { 'User-Agent': 'pan.baidu.com' } });
      return response.json();
    },
  });
  const [{ document: peer }] = await mobileTransport.read();
  assert.deepEqual(materializeSongTrims(peer), { [url]: { head: 30, tail: 30 } });
  const mobile = captureTrimEdits({
    ...emptySyncDocument('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), clock: peer.clock, songTrims: peer.songTrims,
  }, [{ url, trim: null }, { url: video, trim: { head: 4, tail: 1.5 } }]);
  await mobileTransport.write(mobile);
  await windows.sync.sync();
  assert.deepEqual(materializeSongTrims(desktop), { [video]: { head: 4, tail: 1.5 } });
  const merged = await mobileTransport.read();
  assert.equal(merged.length, 2);
  assert.equal(merged.find(item => item.document.device === mobile.device).document.records.length, 0);
  assert.ok(merged.some(item => item.document.records.length > 0));
});

test('OAuth uses an unpredictable state and public AppKey only; callbacks require exact origin, state and netdisk scope', () => {
  const first = authorizationRequest(config.clientId), second = authorizationRequest(config.clientId);
  const url = new URL(first.url);
  assert.notEqual(first.state, second.state);
  assert.equal(url.searchParams.get('response_type'), 'token');
  assert.equal(url.searchParams.get('redirect_uri'), 'oob');
  assert.ok(!first.url.includes('secret'));
  const callback = `https://openapi.baidu.com/oauth/2.0/login_success#access_token=${accountToken(1)}&expires_in=3600&scope=basic+netdisk&state=${first.state}`;
  assert.deepEqual(readAuthorizationCallback(callback, first.state), { token: accountToken(1), expiresIn: 3600 });
  assert.equal(readAuthorizationCallback(callback.replace('openapi.baidu.com', 'openapi.baidu.com.evil.test'), first.state), null);
  assert.equal(readAuthorizationCallback(callback.replace('/login_success', '/other'), first.state), null);
  assert.throws(() => readAuthorizationCallback(callback, second.state), /校验失败/);
  assert.throws(() => readAuthorizationCallback(callback.replace('basic+netdisk', 'basic'), first.state), /权限/);
  assert.throws(() => readAuthorizationCallback(callback.replace('expires_in=3600', 'expires_in=NaN'), first.state));
});

test('authorization stays in an isolated sandboxed window; token callback is intercepted before navigation', async () => {
  const { EventEmitter } = require('node:events'); let win, request;
  const session = { fromPartition: name => {
    assert.equal(name, 'persist:kilikili-baidu-oauth');
    return { setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {} };
  } };
  class Window extends EventEmitter {
    constructor(options) { super(); win = this; this.options = options; this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = handler => assert.deepEqual(handler(), { action: 'deny' }); }
    isDestroyed() { return Boolean(this.destroyed); }
    destroy() { this.destroyed = true; this.emit('closed'); }
    show() { this.shown = true; }
    async loadURL(url) { request = new URL(url); this.emit('ready-to-show'); }
  }
  const pending = authorizeBaidu({ BrowserWindow: Window, session, clientId: config.clientId });
  assert.equal(win.options.webPreferences.preload, undefined);
  assert.equal(win.options.webPreferences.nodeIntegration, false);
  assert.equal(win.options.webPreferences.sandbox, true);
  let blocked = false;
  win.webContents.emit('will-redirect', { preventDefault: () => { blocked = true; } },
    `http://openapi.baidu.com/oauth/2.0/login_success#access_token=${accountToken(1)}&expires_in=3600&scope=netdisk&state=${request.searchParams.get('state')}`);
  assert.equal((await pending).token, accountToken(1)); assert.ok(blocked && win.destroyed);
  const canceled = authorizeBaidu({ BrowserWindow: Window, session, clientId: config.clientId });
  const callback = `https://openapi.baidu.com/oauth/2.0/login_success#access_token=${accountToken(1)}&expires_in=3600&scope=netdisk&state=${request.searchParams.get('state')}`;
  let childBlocked = false;
  win.webContents.emit('will-redirect', { url: callback, isMainFrame: false, preventDefault: () => { childBlocked = true; } });
  assert.equal(childBlocked, true);
  assert.equal(win.isDestroyed(), false);
  win.destroy(); await assert.rejects(canceled, /取消/);
});

test('tokens are encrypted at rest and never returned to the renderer; restart and expiry work', async t => {
  const { remote, device } = await fixture(t), { provider, filePath } = await device('one');
  const status = await provider.status(), text = await fs.readFile(filePath, 'utf8');
  assert.equal(status.account.name, 'Mock user'); assert.ok(status.loggedIn);
  assert.ok(!JSON.stringify(status).includes(accountToken(1)) && !text.includes(accountToken(1)));
  const reopened = createBaiduDrive({ filePath, encryption, fetch: remote.fetch });
  assert.equal((await reopened.status()).loggedIn, true); await reopened.dispose();
  const expired = createBaiduDrive({ filePath, encryption, fetch: remote.fetch, now: () => Date.now() + 7200000 });
  assert.equal((await expired.status()).loggedIn, false);
  await assert.rejects(expired.openTransport(status.scope), /登录/); await expired.dispose();
});

test('direct cloud transport merges two devices additions and deletions with no local shared folder', async t => {
  const { remote, device } = await fixture(t), a = await device('a'), b = await device('b');
  await a.sync.saveLibrary(library(1)); await a.sync.configureCloud(); await a.sync.sync();
  await b.sync.configureCloud(); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks[0].title, 'Song 1');
  const baseA = await a.store.load(), baseB = await b.store.load();
  await a.sync.saveLibrary(library(1, 2), baseA); await b.sync.saveLibrary(library(1, 3), baseB);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual((await a.store.load()).playlists, (await b.store.load()).playlists);
  assert.equal((await a.store.load()).playlists[0].tracks.length, 3);
  await a.sync.saveLibrary(library(2, 3)); await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks.length, 2);
  assert.equal((await b.store.load()).trash.length, 1);
  assert.equal((await a.sync.status()).backend, 'baidu'); assert.equal((await a.sync.status()).directory, '');
  assert.ok([...remote.files.keys()].every(file => /^\/apps\/kilikili\/kilikili-playlists\/[a-f0-9-]{36}\.json$/.test(file)));
});

test('API errors and malformed peer data preserve local songs and never trigger cloud uploads', async t => {
  const { remote, device } = await fixture(t), a = await device('a');
  await a.sync.saveLibrary(library(1)); await a.sync.configureCloud(); await a.sync.sync();
  const original = [...remote.files.values()].map(file => file.content), calls = remote.calls.length;
  remote.fail(() => json({ errno: 31024, error_msg: `secret ${accountToken(1)}` }));
  await assert.rejects(a.sync.sync(), /上传权限/);
  assert.ok(!JSON.stringify(await a.sync.status()).includes(accountToken(1)));
  assert.equal(remote.calls.length, calls + 1);
  await a.sync.saveLibrary(library(1, 2));
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
  remote.fail(null);
  for (const file of remote.files.values()) file.content = '{partial';
  const uploads = remote.uploads.size;
  await assert.rejects(a.sync.sync(), /不完整/);
  assert.equal(remote.uploads.size, uploads);
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
  assert.ok(original.length);
});

test('expired authorization, logout and account changes block old transports without uploading', async t => {
  const { remote, device } = await fixture(t), { provider } = await device('one');
  const original = await provider.status(), transport = await provider.openTransport(original.scope);
  await provider.logout();
  await assert.rejects(transport.read(), /连接失败|变化/);
  assert.ok(!(await provider.status()).loggedIn);
  await provider.login(auth(1));
  await provider.logout(); await provider.login(auth(2));
  await assert.rejects(provider.openTransport(original.scope), /更换/);
  await provider.configure({ ...config, clientId: 'DifferentApplicationKey' });
  await provider.login(auth(1));
  await assert.rejects(provider.openTransport(original.scope), /更换/);
  const current = await provider.openTransport((await provider.status()).scope);
  remote.fail(() => json({ errno: 110 }));
  await assert.rejects(current.read(), /过期/);
  assert.equal((await provider.status()).loggedIn, false);
});

test('provider URLs and redirects cannot send credentials outside trusted HTTPS hosts', async t => {
  for (const url of ['http://c.pcs.baidu.com', 'https://pcs.baidu.com.evil.test', 'https://user@c.pcs.baidu.com',
    'https://127.0.0.1', 'https://c.pcs.baidu.com:9443']) assert.throws(() => trustedUrl(url, 'upload'));
  assert.throws(() => trustedUrl('https://download.baidupcs.com', 'upload'));
  assert.equal(trustedUrl('https://download.baidupcs.com/file', 'download').hostname, 'download.baidupcs.com');
  const { remote, device } = await fixture(t), a = await device('a');
  await a.sync.saveLibrary(library(1)); await a.sync.configureCloud(); await a.sync.sync();
  remote.fail(url => {
    if (url.searchParams.get('method') === 'list') return new Response('', { status: 302, headers: { location: 'https://evil.test' } });
    throw new Error('must never reach the redirect host');
  });
  await assert.rejects(a.sync.sync(), /不完整/);
  assert.ok(remote.calls.every(call => call.url.hostname !== 'evil.test'));
});

test('download streaming limits and invalid config fail closed; missing Windows encryption prevents login', async t => {
  assert.throws(() => checkedConfig({ ...config, appName: '../other' }));
  assert.throws(() => checkedConfig({ ...config, clientId: 'bad' }));
  await assert.rejects(boundedBody(new Response('12345'), 4), /不完整/);
  await assert.rejects(boundedBody(new Response('abc', { headers: { 'content-length': '100' } }), 4));
  const { directory, remote } = await fixture(t);
  const provider = createBaiduDrive({ filePath: path.join(directory, 'unencrypted.json'), fetch: remote.fetch,
    encryption: { isEncryptionAvailable: () => false } });
  try {
    await provider.configure(config); await assert.rejects(provider.login(auth(1)), /加密不可用/);
    assert.equal((await provider.status()).loggedIn, false); assert.equal(remote.calls.length, 0);
  } finally { await provider.dispose(); }
});

test('a failed upload is retried and a no-change sync does not upload again', async t => {
  const { remote, device } = await fixture(t), a = await device('a');
  await a.sync.saveLibrary(library(1)); await a.sync.configureCloud();
  remote.fail(url => url.searchParams.get('method') === 'list' ? json({ errno: 0, list: [] }) : json({ errno: 31024 }));
  await assert.rejects(a.sync.sync());
  assert.equal((await a.store.load()).playlists[0].tracks.length, 1);
  remote.fail(null); await a.sync.sync();
  const uploads = remote.uploads.size; await a.sync.sync();
  assert.equal(remote.uploads.size, uploads);
});

test('uploads exceeding one block reconstruct byte-for-byte and only our own device snapshot is overwritten', async t => {
  const { remote, device } = await fixture(t), { provider } = await device('a');
  const transport = await provider.openTransport((await provider.status()).scope);
  const document = emptySyncDocument('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa');
  document.records = Array.from({ length: 28000 }, (_, i) => ({ key: JSON.stringify([`p${i}`, 'name']),
    at: i, by: document.device, value: '测试歌单'.repeat(10) })); document.clock = 28000;
  await transport.write(document);
  assert.ok(remote.uploads.values().next().value.parts.length > 1);
  const incoming = await transport.read();
  assert.equal(incoming.length, 1); assert.deepEqual(incoming[0].document, document);
  await transport.write({ ...document, clock: 28001 });
  assert.equal(remote.files.size, 1);
});

test('download redirects remain on trusted hosts and an invalid target is never contacted', async t => {
  const { remote, device } = await fixture(t), a = await device('a');
  await a.sync.saveLibrary(library(1)); await a.sync.configureCloud(); await a.sync.sync();
  let hostile = false, followed = false;
  const wrappedFetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'download.baidupcs.com') return new Response('', { status: 302,
      headers: { location: hostile ? 'https://evil.test/stolen'
        : `https://cdn.baidupcs.com/final?path=${encodeURIComponent(url.searchParams.get('path'))}` } });
    if (url.hostname === 'cdn.baidupcs.com') {
      assert.equal(url.searchParams.get('access_token'), accountToken(1)); followed = true;
      return new Response(remote.files.get(url.searchParams.get('path')).content);
    }
    return remote.fetch(input, options);
  };
  const second = createBaiduDrive({ filePath: a.filePath, encryption, fetch: wrappedFetch });
  try {
    const transport = await second.openTransport((await second.status()).scope);
    assert.equal((await transport.read()).length, 1); assert.ok(followed);
    hostile = true;
    await assert.rejects(transport.read(), /不完整/);
    assert.ok(remote.calls.every(call => call.url.hostname !== 'evil.test'));
  } finally { await second.dispose(); }
});

test('a peer outside the app directory or excessive device files cannot cause library changes', async t => {
  const { remote, device } = await fixture(t), a = await device('a');
  await a.sync.saveLibrary(library(1)); await a.sync.configureCloud();
  const makeEntry = filePath => ({ path: filePath, isdir: 0, fs_id: 1, size: 1 });
  remote.fail(() => json({ errno: 0, list: [makeEntry('/private/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa.json')] }));
  await assert.rejects(a.sync.sync(), /不完整/);
  remote.fail(() => json({ errno: 0, list: Array.from({ length: 33 }, () => makeEntry('invalid')) }));
  await assert.rejects(a.sync.sync());
  assert.equal(remote.uploads.size, 0); assert.equal((await a.store.load()).playlists[0].tracks.length, 1);
});

test('a peer download is bounded by its listed size even without a Content-Length header', async t => {
  const { remote, device } = await fixture(t), a = await device('a');
  await a.sync.saveLibrary(library(1)); await a.sync.configureCloud(); await a.sync.sync();
  const [peer, file] = remote.files.entries().next().value;
  const uploadCount = remote.uploads.size;
  remote.fail(url => {
    if (url.searchParams.get('method') === 'list') return json({ errno: 0, list: [
      { path: peer, isdir: 0, fs_id: file.id, size: Buffer.byteLength(file.content) - 1 },
    ] });
    if (url.searchParams.get('method') === 'filemetas') return json({ errno: 0, list: [
      { path: peer, dlink: 'https://download.baidupcs.com/fixture' },
    ] });
    if (url.hostname === 'download.baidupcs.com') return new Response(file.content);
    assert.fail('A failed download must not start an upload');
  });
  await assert.rejects(a.sync.sync(), /不完整/);
  assert.equal(remote.uploads.size, uploadCount);
  assert.equal((await a.store.load()).playlists[0].tracks.length, 1);
});
