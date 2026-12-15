import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { neteaseId, neteaseSongId, neteasePlaylistId, neteaseCover, neteaseStreamUrl, neteaseTrack } from '../shared/netease.mjs';
import { canonicalTrackUrl, emptyLibrary, findTrackInPlaylists, importNeteaseCollection, isBilibiliTrack, normalizeLibrary, normalizeTrack, trashTracks, restoreTrash } from '../shared/library.mjs';
import { normalizeWorkspace, enqueueNext } from '../shared/listening.mjs';
const require = createRequire(import.meta.url);
const { createNeteaseService } = require('../electron/netease.cjs');
const { createNeteaseAuthStore } = require('../electron/netease-auth-store.cjs');
const { createLibraryStore } = require('../electron/library-store.cjs');
const song = id => ({ id, name: `歌曲${id}`, ar: [{ name: '歌手' }], al: { picUrl: 'http://p1.music.126.net/a.jpg' }, dt: 90000 });
const track = id => neteaseTrack(song(id));
const ok = body => Promise.resolve({ body: { code: 200, ...body } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(overrides = {}, authOverrides = {}, options = {}) {
  const calls = [], saves = [];
  const api = new Proxy(overrides, { get: (target, name) => input => {
    calls.push({ name, input });
    return target[name] ? target[name](input) : ok({});
  } });
  return { service: createNeteaseService({ api, auth: {
    load: async () => '', save: async value => { saves.push(value); }, flush: async () => {}, ...authOverrides,
  }, timeout: 100, directoryRetryDelayMs: 0, ...options }), calls, saves };
}

test('logout invalidates a late playlist response before requesting song details', async () => {
  const gate = deferred(), entered = deferred();
  const { service, calls } = fixture({ playlist_detail: () => { entered.resolve(); return gate.promise; } });
  const request = service.playlist('99');
  await entered.promise;
  await service.logout();
  gate.resolve(await ok({ playlist: { id: 99, trackIds: [{ id: 1 }] } }));
  await assert.rejects(request, /账号已变更/);
  assert.equal(calls.filter(call => call.name === 'song_detail').length, 0);
});

test('NetEase identity accepts official song and playlist forms, never spoofed URLs', () => {
  assert.equal(neteaseSongId('https://music.163.com/#/song?id=168091'), '168091');
  assert.equal(neteaseSongId('https://y.music.163.com/m/song?id=168091'), '168091');
  assert.equal(neteasePlaylistId('3778678'), '3778678');
  assert.equal(neteasePlaylistId('https://music.163.com/playlist?id=3778678'), '3778678');
  for (const input of ['0', '-1', '1e2', '01', '9007199254740992']) assert.equal(neteaseId(input), '');
  for (const input of ['https://evil.test/song?id=1', 'https://music.163.com.evil.test/song?id=1',
    'http://music.163.com/song?id=1', 'https://user@music.163.com/song?id=1', 'file:///song?id=1',
    'https://music.163.com:8080/song?id=1', 'javascript:alert(1)']) assert.equal(neteaseSongId(input), '');
});
test('NetEase artwork and ephemeral streams use exact official HTTPS hosts', () => {
  assert.equal(neteaseCover('//p1.music.126.net/a.jpg'), 'https://p1.music.126.net/a.jpg');
  assert.equal(neteaseStreamUrl('http://m701.music.126.net/a.mp3'), 'https://m701.music.126.net/a.mp3');
  for (const input of ['https://evil.test/a', 'https://music.126.net.evil.test/a', 'file:///a', 'https://u:p@p1.music.126.net/a',
    'https://p1.music.126.net:123/a']) {
    assert.equal(neteaseCover(input), '');
    assert.equal(neteaseStreamUrl(input), '');
  }
});
test('mixed provider model persists only logical identities and normalized metadata', async () => {
  const value = track(1);
  assert.equal(canonicalTrackUrl('https://music.163.com/song?id=1'), value.url);
  assert.equal(normalizeTrack({ ...value, kind: undefined }), null);
  assert.equal(isBilibiliTrack(value), false);
  assert.equal(isBilibiliTrack('BV17x411w7KC'), true);
  const local = { url: 'kilikili-local:qa', kind: 'local', localPath: 'C:\\QA.wav', title: '本地' };
  const library = normalizeLibrary({ version: 1, playlists: [{ id: 'favorites', name: '我喜欢的',
    tracks: [value, local, { url: 'BV17x411w7KC', title: 'B站' }] }], trash: [] });
  const folder = await mkdtemp(path.join(tmpdir(), 'netease-model-'));
  const store = createLibraryStore(path.join(folder, 'library.json'));
  await store.save(library);
  assert.deepEqual(await createLibraryStore(path.join(folder, 'library.json')).load(), library);
  const workspace = normalizeWorkspace({ mode: 'listen', listenPage: 'netease', queue: {
    playlistId: 'favorites', tracks: library.playlists[0].tracks, index: 0, past: [],
  } });
  assert.equal(workspace.listenPage, 'netease');
  assert.equal(enqueueNext(workspace.queue, track(2)).nextUrl, 'kilikili-netease:2');
  assert.equal(findTrackInPlaylists(library.playlists, value).playlist.id, 'favorites');
  const removed = trashTracks(library, 'favorites', [value.url]);
  assert.deepEqual(restoreTrash(removed, removed.trash.map(item => item.id)), library);
});
test('NetEase imports split without track loss, refresh stable ids and retain custom edits', () => {
  const initial = emptyLibrary();
  initial.playlists[0].tracks.push({ ...track(1), title: '自定义名称', customTitle: true });
  const values = Array.from({ length: 1001 }, (_, index) => track(index + 1));
  const result = importNeteaseCollection(initial, '99', '远程歌单', values);
  assert.deepEqual(result.playlists.slice(1).map(list => list.tracks.length), [500, 500, 1]);
  assert.equal(result.playlists[1].tracks[0].title, '自定义名称');
  const again = importNeteaseCollection(result, '99', '远程歌单', values);
  assert.deepEqual(again, result);
  const smaller = importNeteaseCollection(result, '99', '远程歌单', [track(1)]);
  assert.deepEqual(smaller.playlists.slice(1).map(list => list.tracks.length), [500, 500, 1]);
  const updated = importNeteaseCollection(result, '99', '远程歌单', [track(1), track(1002)]);
  assert.deepEqual(updated.playlists[1].tracks.slice(0, 2).map(item => item.url), [track(1002).url, track(1).url]);
  assert.equal(updated.playlists[1].tracks[1].title, '自定义名称');
  const full = { ...initial, playlists: Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, name: 'test', tracks: [] })) };
  assert.throws(() => importNeteaseCollection(full, '99', '远程歌单', values), /上限/);
  assert.throws(() => importNeteaseCollection(initial, '99', 'bad', [{ url: 'BV17x411w7KC' }]), /无效/);
});
test('credential store encrypts, orders writes, survives recreation and deletes on logout', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'netease-auth-'));
  const file = path.join(folder, 'auth.json');
  const encryption = { isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from([...value].reverse().join('')), decryptString: value => [...value.toString()].reverse().join('') };
  const store = createNeteaseAuthStore(file, encryption);
  await Promise.all([store.save('MUSIC_U=first'), store.save('MUSIC_U=secret')]);
  const raw = await readFile(file, 'utf8');
  assert.ok(!raw.includes('MUSIC_U') && !raw.includes('secret'));
  assert.equal(await createNeteaseAuthStore(file, encryption).load(), 'MUSIC_U=secret');
  assert.deepEqual(await readdir(folder), ['auth.json']);
  await store.save('');
  assert.equal(await store.load(), '');
  assert.deepEqual(await readdir(folder), []);
  await assert.rejects(createNeteaseAuthStore(file, { isEncryptionAvailable: () => false }).save('secret'), /加密不可用/);
});
test('concurrent initial calls load credentials once; logout cannot resurrect a late disk read', async () => {
  const gate = deferred();
  let loads = 0;
  const { service, calls } = fixture({ cloudsearch: () => ok({ result: { songs: [], songCount: 0 } }) },
    { load: () => { loads++; return gate.promise; } });
  const first = service.search('a'), second = service.search('b');
  await service.logout();
  gate.resolve('MUSIC_U=old');
  await Promise.all([first, second]);
  assert.equal(loads, 1);
  assert.ok(calls.every(call => call.input.cookie === ''));
});
test('search validates inputs, pages by 30 and never returns privileges or cookies', async () => {
  const { service, calls } = fixture({ cloudsearch: () => ok({ cookie: 'private', result: {
    songs: [song(1), { id: 0, name: 'bad' }], songCount: 65,
  } }) });
  const result = await service.search(' test ', 2);
  assert.equal(result.tracks.length, 1);
  assert.equal(result.hasMore, true);
  assert.equal(calls[0].input.offset, 30);
  assert.equal(calls[0].input.keywords, 'test');
  assert.ok(!JSON.stringify(result).includes('private'));
  await assert.rejects(service.search(' '), /关键词/);
  await assert.rejects(service.search('a'.repeat(201)), /关键词/);
  assert.equal(calls.length, 1);
});
test('QR states keep key and cookie private, persist authorization and list account playlists', async () => {
  let code = 801;
  const { service, saves, calls } = fixture({
    login_qr_key: () => ok({ data: { unikey: 'private-key' } }),
    login_qr_create: () => ok({ data: { qrimg: 'data:image/png;base64,YQ==' } }),
    login_qr_check: () => ok({ code, cookie: 'MUSIC_U=private-token' }),
    login_status: () => ok({ data: { profile: { userId: 42, nickname: '用户', avatarUrl: 'http://p1.music.126.net/a' } } }),
    user_playlist: () => ok({ more: true, playlist: [{ id: 99, name: '歌单', trackCount: 6, creator: { nickname: '用户' } }] }),
  });
  assert.deepEqual(await service.startLogin(), { image: 'data:image/png;base64,YQ==' });
  assert.equal((await service.checkLogin()).status, 'waiting');
  code = 802; assert.equal((await service.checkLogin()).status, 'scanned');
  code = 803;
  const state = await service.checkLogin();
  assert.equal(state.status, 'authorized');
  assert.equal(state.profile.id, '42');
  assert.deepEqual(saves, ['MUSIC_U=private-token']);
  assert.ok(!JSON.stringify(state).includes('private'));
  const lists = await service.playlists(2);
  assert.equal(lists.items[0].id, '99');
  assert.equal(calls.at(-1).input.offset, 30);
  assert.equal(calls.at(-1).input.cookie, 'MUSIC_U=private-token');
  await service.logout();
  assert.equal(saves.at(-1), '');
  assert.equal((await service.checkLogin()).status, 'expired');
});
test('canceling an in-flight QR poll cannot persist credentials', async () => {
  const gate = deferred();
  const { service, saves } = fixture({
    login_qr_key: () => ok({ data: { unikey: 'private' } }),
    login_qr_create: () => ok({ data: { qrimg: 'data:image/png;base64,YQ==' } }),
    login_qr_check: () => gate.promise,
  });
  await service.startLogin();
  const poll = service.checkLogin();
  service.cancelLogin();
  gate.resolve({ body: { code: 803, cookie: 'MUSIC_U=never-save' } });
  assert.equal((await poll).status, 'expired');
  assert.deepEqual(saves, []);
});
test('logout during QR credential save ends with no saved account', async () => {
  const gate = deferred(), entered = deferred();
  let saved = '';
  const { service } = fixture({
    login_qr_key: () => ok({ data: { unikey: 'private' } }),
    login_qr_create: () => ok({ data: { qrimg: 'data:image/png;base64,YQ==' } }),
    login_qr_check: () => ok({ code: 803, cookie: 'MUSIC_U=never-save' }),
  }, { save: async value => { if (value) { entered.resolve(); await gate.promise; } saved = value; } });
  await service.startLogin();
  const poll = service.checkLogin();
  await entered.promise;
  await service.logout();
  gate.resolve();
  assert.equal((await poll).status, 'expired');
  assert.equal(saved, '');
});
test('public playlist pagination preserves declared order and complete imports batch by 200', async () => {
  const ids = Array.from({ length: 501 }, (_, index) => index + 1);
  const { service, calls } = fixture({
    playlist_detail: () => ok({ playlist: { id: 99, name: '列表', trackIds: ids.map(id => ({ id })) } }),
    song_detail: input => ok({ songs: input.ids.split(',').map(id => song(Number(id))).reverse() }),
  });
  const page = await service.playlist('99', 2);
  assert.equal(page.tracks[0].url, 'kilikili-netease:51');
  assert.equal(page.tracks.length, 50);
  assert.equal(page.hasMore, true);
  const all = await service.playlist('99', 1, true);
  assert.equal(all.tracks.length, 501);
  assert.equal(all.tracks.at(-1).url, 'kilikili-netease:501');
  assert.deepEqual(calls.filter(call => call.name === 'song_detail').slice(1).map(call => call.input.ids.split(',').length), [200, 200, 101]);
});
test('pinned playlists page by ID without downloading all metadata or changing imports', async () => {
  const { service, calls } = fixture({
    playlist_detail: () => ok({ playlist: { id: 99, trackIds: Array.from({ length: 102 }, (_, i) => ({ id: i + 1 })) } }),
    song_detail: input => ok({ songs: input.ids.split(',').map(id => song(Number(id))) }),
  });
  const pin = 'kilikili-netease:101';
  const pages = await Promise.all([1, 2, 3].map(page => service.playlist('99', page, false, pin)));
  const urls = pages.flatMap(page => page.tracks.map(track => track.url));
  assert.equal(urls[0], pin);
  assert.equal(new Set(urls).size, 102);
  assert.equal(pages[1].beforePage, urls[49]);
  assert.equal(pages[1].afterPage, urls[100]);
  assert.ok(calls.filter(call => call.name === 'song_detail').every(call => call.input.ids.split(',').length <= 50));
  assert.equal((await service.playlist('99', 1, true)).tracks[0].url, 'kilikili-netease:1');
});
test('playlist incomplete reads, unsafe inputs and mismatched identities fail without silent loss', async () => {
  const { service, calls } = fixture({
    playlist_detail: () => ok({ playlist: { id: 99, trackIds: [{ id: 1 }, { id: 2 }] } }),
    song_detail: () => ok({ songs: [song(1)] }),
  });
  await assert.rejects(service.playlist('https://evil.test/playlist?id=99'), /有效/);
  assert.equal(calls.length, 0);
  await assert.rejects(service.playlist('99', 1, true), /不完整/);
  await assert.rejects(service.playlist('98'), /暂不可访问/);
  const partial = fixture({ playlist_detail: () => ok({ playlist: { id: 99, trackCount: 10, trackIds: [{ id: 1 }] } }) });
  await assert.rejects(partial.service.playlist('99', 1, true), /完整读取/);
});
test('playlist reuses complete embedded songs and requests only missing metadata in authoritative order', async () => {
  const { service, calls } = fixture({
    playlist_detail: () => ok({ playlist: { id: 99, trackIds: [{ id: 1 }, { id: 2 }, { id: 3 }],
      tracks: [song(3), { id: 2, name: 'Only a title' }, song(1), song(4)] } }),
    song_detail: () => ok({ songs: [song(2)] }),
  });
  const result = await service.playlist('99');
  assert.deepEqual(result.tracks, [track(1), track(2), track(3)]);
  assert.deepEqual(calls.map(call => [call.name, call.input.ids]), [['playlist_detail', undefined], ['song_detail', '2']]);
});
test('stream resolver enforces permissions and exact official identity without alternative sources', async () => {
  let item = { id: 1, code: 200, url: 'http://m701.music.126.net/test.mp3', fee: 1, time: 10000 };
  const { service, calls } = fixture({ song_url_v1: () => ok({ data: [item] }) });
  assert.equal(await service.stream('kilikili-netease:1'), 'https://m701.music.126.net/test.mp3');
  item = { ...item, freeTrialInfo: { start: 0, end: 30 } };
  await assert.rejects(service.stream('kilikili-netease:1'), /试听/);
  item = { ...item, freeTrialInfo: null, url: 'https://evil.test/a.mp3' };
  await assert.rejects(service.stream('kilikili-netease:1'), /地址不可用/);
  item = { ...item, id: 2 };
  await assert.rejects(service.stream('kilikili-netease:1'), /不可播放/);
  await assert.rejects(service.stream('https://evil.test/a.mp3'), /无效/);
  assert.ok(calls.every(call => call.name === 'song_url_v1' && call.input.level === 'standard' && call.input.crypto === 'weapi'));
});

test('cleanup and playback distinguish unavailable songs from membership, incomplete metadata and throttling', async () => {
  let detailCode = 200;
  const { service } = fixture({
    song_detail: () => ok({ code: detailCode, songs: [song(1), song(2), song(3)], privileges: [
      { id: 1, st: -200, pl: 0 }, { id: 2, st: 0, pl: 0, fee: 1 }, { id: 3, st: 0, pl: 128000 },
    ] }),
    song_url_v1: ({ id }) => ok({ data: [{ id, code: 404, url: null }] }),
  });
  const [one, two, three, four] = [1, 2, 3, 4].map(id => track(id).url);
  assert.deepEqual((await service.checkTracks([one, two, three, four])).map(result => result.status),
    ['invalid', 'unknown', 'valid', 'unknown']);
  await assert.rejects(service.stream(one), { code: 'NETEASE_TRACK_UNAVAILABLE' });
  await assert.rejects(service.stream(two), error => error.code !== 'NETEASE_TRACK_UNAVAILABLE' && /暂不可播放/.test(error.message));
  detailCode = 429;
  await assert.rejects(service.stream(one), { code: 'NETEASE_RATE_LIMITED' });
});

test('cloud cleanup reads the entire owned playlist identity list without requiring complete song details', async () => {
  const { service, calls } = fixture({
    login_status: () => ok({ data: { profile: { userId: 42 } } }),
    playlist_detail: () => ok({ playlist: { id: 99, creator: { userId: 42 }, trackIds: [{ id: 9 }, { id: 8 }] } }),
  });
  assert.deepEqual(await service.cleanupPlaylist({ account: '42', id: '99' }), [track(9).url, track(8).url]);
  assert.deepEqual(calls.map(call => call.name), ['login_status', 'playlist_detail']);
  await assert.rejects(service.cleanupPlaylist({ account: '43', id: '99' }), /账号已变更/);
});
test('errors and timeouts are sanitized; private response and cookie never escape', async () => {
  for (const endpoint of [
    () => Promise.reject({ body: { code: 301 }, cookie: 'MUSIC_U=secret' }),
    () => Promise.reject({ body: { code: -460 }, cookie: 'MUSIC_U=secret' }),
    () => Promise.reject(new Error('MUSIC_U=secret')),
    () => new Promise(() => {}),
  ]) {
    const { service } = fixture({ cloudsearch: endpoint });
    await assert.rejects(service.search('test'), error => !error.message.includes('secret') && /网易云/.test(error.message));
  }
});

test('playback rejection pauses repeat playback requests while search and cached lyrics remain available', async () => {
  let time = 1000, blocked = true;
  const { service, calls } = fixture({
    song_url_v1: () => blocked ? Promise.reject({ body: { code: -460, message: 'PRIVATE' } })
      : ok({ data: [{ id: 1, code: 200, url: 'https://m701.music.126.net/test.mp3' }] }),
    lyric: () => ok({ lrc: { lyric: 'cached lyric' } }),
  }, {}, { now: () => time });
  const identity = 'kilikili-netease:1';
  assert.equal((await service.lyrics(identity)).original, 'cached lyric');
  await assert.rejects(service.stream(identity), { code: 'NETEASE_RATE_LIMITED', message: /播放请求，约 60 秒后/ });
  const until = service.rateLimitedUntil();
  time += 5000;
  await assert.rejects(service.stream(identity), /约 55 秒/);
  assert.deepEqual((await service.search('track')).tracks, []);
  assert.equal((await service.lyrics(identity)).original, 'cached lyric');
  assert.deepEqual(calls.map(({ name }) => name), ['lyric', 'song_url_v1', 'cloudsearch']);
  assert.equal(service.rateLimitedUntil(), until, 'blocked clicks must not extend the pause');
  time = until; blocked = false;
  assert.equal(await service.stream(identity), 'https://m701.music.126.net/test.mp3');
  assert.deepEqual(calls.map(({ name }) => name), ['lyric', 'song_url_v1', 'cloudsearch', 'song_url_v1']);
});

test('a metadata rejection does not block playback; frequency limits still pause all API requests', async () => {
  for (const code of [-460, 429]) {
    const { service, calls } = fixture({
      cloudsearch: () => Promise.reject({ body: { code } }),
      song_url_v1: () => ok({ data: [{ id: 1, code: 200, url: 'https://m701.music.126.net/test.mp3' }] }),
    });
    await assert.rejects(service.search('track'), { code: 'NETEASE_RATE_LIMITED' });
    await assert.rejects(service.search('track'), { code: 'NETEASE_RATE_LIMITED' });
    if (code === 429) {
      await assert.rejects(service.stream('kilikili-netease:1'), { code: 'NETEASE_RATE_LIMITED' });
      assert.deepEqual(calls.map(({ name }) => name), ['cloudsearch']);
    } else {
      assert.equal(await service.stream('kilikili-netease:1'), 'https://m701.music.126.net/test.mp3');
      assert.deepEqual(calls.map(({ name }) => name), ['cloudsearch', 'song_url_v1']);
      assert.equal(service.rateLimitedUntil(['login_status', 'user_playlist', 'playlist_detail', 'song_detail']), 0);
    }
  }
});

test('web playback uses the current login cookie and never retries a rejected song with another identity', async () => {
  const { service, calls } = fixture({ song_url_v1: input => {
    assert.equal(input.crypto, 'weapi'); assert.equal(input.cookie, 'MUSIC_U=private');
    return Promise.reject({ body: { code: -460 } });
  } }, { load: async () => 'MUSIC_U=private' });
  await assert.rejects(service.stream('kilikili-netease:1'), { code: 'NETEASE_RATE_LIMITED' });
  assert.equal(calls.length, 1);
});

test('resolved account restrictions preserve the last valid profile and cached lyrics', async () => {
  let time = 1000, code = 200;
  const { service, calls } = fixture({
    login_status: () => ({ body: { data: code === 200 ? { code, profile: { userId: 42 } } : { code } } }),
    lyric: () => ok({ lrc: { lyric: 'cached lyric' } }),
  }, {}, { now: () => time });
  assert.equal((await service.account()).profile.id, '42');
  await service.lyrics('kilikili-netease:1');
  for (const restriction of [-460, 429]) {
    code = restriction;
    await assert.rejects(service.account(), { code: 'NETEASE_RATE_LIMITED' });
    assert.equal((await service.lyrics('kilikili-netease:1')).original, 'cached lyric');
    time = service.rateLimitedUntil();
    await service.playlists();
  }
  assert.deepEqual(calls.map(({ name }) => name), ['login_status', 'lyric', 'login_status', 'user_playlist', 'login_status', 'user_playlist']);
});

test('directory reads retry a temporary failure once without repeating a successful mutation', async () => {
  let reads = 0;
  const { service, calls } = fixture({
    login_status: () => ok({ profile: { userId: 42 } }),
    playlist_create: () => ok({ id: 99 }),
    user_playlist: () => ++reads === 1 ? Promise.reject({ body: { code: 502, msg: 'PRIVATE' }, cookie: 'PRIVATE' })
      : ok({ playlist: [{ id: 99, name: 'New' }] }),
  }, { load: async () => 'MUSIC_U=PRIVATE' });
  await service.managePlaylist({ account: '42', operation: 'create', name: 'New' });
  assert.equal((await service.playlists()).items[0].name, 'New');
  assert.equal(reads, 2); assert.equal(calls.filter(call => call.name === 'playlist_create').length, 1);
});

test('directory failure reports bounded safe causes and does not retry auth, rate or malformed responses', async () => {
  for (const [code, pattern, count] of [[301, /登录已失效/, 1], [-460, /限制/, 1], [429, /过于频繁/, 1],
    [503, /服务暂不可用（503）/, 2], [400, /接口返回异常（400）/, 1]]) {
    let reads = 0;
    const { service } = fixture({ login_status: () => ok({ profile: { userId: 42 } }),
      user_playlist: () => { reads++; return Promise.reject({ body: { code, msg: 'PRIVATE' }, cookie: 'PRIVATE' }); } });
    await assert.rejects(service.playlists(), error => pattern.test(error.message) && !error.message.includes('PRIVATE'));
    assert.equal(reads, count);
  }
  const { service, calls } = fixture({ login_status: () => ok({ profile: { userId: 42 } }), user_playlist: async () => ({ body: null }) });
  await assert.rejects(service.playlists(), /返回的数据异常/);
  assert.equal(calls.filter(call => call.name === 'user_playlist').length, 1);
});

test('directory timeouts recover once and an account change cancels the delayed retry', async () => {
  let reads = 0;
  const recovered = fixture({ login_status: () => ok({ profile: { userId: 42 } }),
    user_playlist: () => ++reads === 1 ? new Promise(() => {}) : ok({ playlist: [] }),
  }, {}, { timeout: 10 });
  assert.deepEqual((await recovered.service.playlists()).items, []); assert.equal(reads, 2);
  const entered = deferred();
  const changed = fixture({ login_status: () => ok({ profile: { userId: 42 } }),
    user_playlist: () => { entered.resolve(); return Promise.reject({ body: { code: 502 } }); },
  }, {}, { directoryRetryDelayMs: 10 });
  const pending = changed.service.playlists(); await entered.promise; await changed.service.logout();
  await assert.rejects(pending, /账号已变更/);
  assert.equal(changed.calls.filter(call => call.name === 'user_playlist').length, 1);
});
