import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { emptyLibrary, saveQQMusicPlaylist } from '../shared/library.mjs';
import { createQQMusicRefresh, readQQMusicPlaylistAfterDirectoryMiss } from '../shared/qqmusic-refresh.mjs';

async function loadMobileSources(t, settings = {}) {
  const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === './douyin-collections' ? './douyin-collections.ts' : specifier, context);
  } });
  t.after(() => hooks.deregister());
  globalThis.window = { KilikiliAndroid: {}, addEventListener() {}, setTimeout, clearTimeout, ...settings };
  t.after(() => { delete globalThis.window; });
  return import('../mobile/sources.ts');
}

test('Android does not sync a selected QQ Music playlist superseded by a newer directory', async t => {
  const id = '2180241470';
  const track = mid => ({ url: 'https://y.qq.com/n/ryqq/songDetail/' + mid, title: mid, kind: 'qqmusic' });
  const initial = { id: 'qqmusic-' + id, name: '账号歌单', tracks: [track('004dPfPq4VgCmz')] };
  const updated = { ...initial, tracks: [...initial.tracks, track('000bIM8N4OJ4eR')] };
  const state = { playlist: initial, count: 1, cache: undefined, dispose: undefined };
  const fixtureKey = Symbol.for('kilikili-test:qq-directory');
  globalThis[fixtureKey] = state;
  globalThis.window = new EventTarget();
  const fixture = "const fixture = globalThis[Symbol.for('kilikili-test:qq-directory')];\n";
  const modules = {
    react: `
      export const useRef = current => ({ current });
      export const useState = initial => [initial, () => {}];
      export const useCallback = callback => callback;
      export const useEffect = callback => { fixture.dispose = callback(); };
    `,
    './library-store': `
      export const readData = async () => fixture.cache;
      export const updateData = async (key, change) => { fixture.cache = structuredClone(change(fixture.cache)); };
    `,
    './sources': `
      export class QQMusicLoginExpired extends Error {}
      export const readQQAccount = async () => '1001';
      export const readQQAccountDirectory = async () => [{ id: '${id}', name: fixture.playlist.name, dir: 7, count: fixture.count }];
      export const readQQAccountPlaylist = async () => fixture.playlist;
      export const readQQPublicPlaylist = async () => null;
    `,
  };
  const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('/mobile/qqmusic-account.ts') && Object.hasOwn(modules, specifier)) {
      return { url: 'data:text/javascript,' + encodeURIComponent(fixture + modules[specifier]), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  } });
  t.after(() => { state.dispose?.(); hooks.deregister(); delete globalThis[fixtureKey]; delete globalThis.window; });
  const { useQQMusicAccount } = await import('../mobile/qqmusic-account.ts');
  const account = useQQMusicAccount(true);
  await account.refreshDirectory();
  const readSelection = () => new Promise(resolve => account.select(id, (_id, read) => read().then(resolve)));
  const stale = await readSelection();
  assert.deepEqual(stale.tracks, initial.tracks);
  assert.equal(stale.isCurrent?.(), true);
  let library = saveQQMusicPlaylist(emptyLibrary(), { ...initial, tracks: [] });
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => null,
    async updateLibrary(change) {
      if (state.count === 1) {
        state.playlist = updated;
        state.count = 2;
        await account.refreshDirectory();
      }
      library = change(library);
    },
  });
  t.after(() => refresh.dispose());
  await refresh.syncAccountPlaylist(id, async () => stale);
  assert.deepEqual(library.playlists.find(playlist => playlist.id === initial.id).tracks, []);
  assert.equal(stale.isCurrent(), false);
  const current = await readSelection();
  assert.equal(current.isCurrent(), true);
  assert.deepEqual(current.tracks, updated.tracks);
  await refresh.syncAccountPlaylist(id, async () => current);
  assert.deepEqual(library.playlists.find(playlist => playlist.id === initial.id).tracks.map(item => item.url),
    updated.tracks.map(item => item.url));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(state.cache.playlists, [updated]);

  state.count = 3;
  state.playlist = { ...initial, partial: true };
  await account.refreshDirectory();
  const partial = await readSelection();
  assert.equal(partial.partial, true);
  await refresh.syncAccountPlaylist(id, async () => partial);
  assert.equal(library.playlists.find(playlist => playlist.id === initial.id).tracks.length, 2);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(state.cache.playlists, [updated], 'partial reads must not displace a complete account playlist');
  assert.deepEqual(state.cache.stale, [id]);
});

test('Android auto-refreshes imported QQ Music playlists and resolves Douyin shares on WebView without AbortSignal.timeout', async t => {
  const timeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
  t.after(() => Object.defineProperty(AbortSignal, 'timeout', timeout));
  const timers = new Map();
  const { readQQPublicPlaylist, searchTracks } = await loadMobileSources(t, {
    setTimeout(callback, delay) {
      const id = Symbol();
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  const playlistId = '2180241470';
  const songs = ['004dPfPq4VgCmz', '000bIM8N4OJ4eR'];
  const video = 'https://www.douyin.com/video/6961737553342991651';
  const offsets = [];
  let paginationSignal;
  t.mock.method(globalThis, 'fetch', async (input, { signal }) => {
    const request = new URL(input, 'https://kilikili.local');
    assert.ok(signal instanceof AbortSignal);
    if (request.pathname === '/api/qqmusic/playlist') {
      assert.equal(request.searchParams.get('id'), playlistId);
      paginationSignal = undefined;
      const [{ callback, delay }] = timers.values();
      assert.equal(delay, 12_000);
      callback();
      signal.throwIfAborted();
    }
    if (request.pathname === '/api/qqmusic/playlist-page') {
      const offset = Number(request.searchParams.get('offset'));
      assert.equal(request.searchParams.get('id'), playlistId);
      offsets.push(offset);
      paginationSignal ??= signal;
      assert.equal(signal, paginationSignal);
      assert.deepEqual([...timers.values()].map(timer => timer.delay), [45_000]);
      return Response.json({ code: 0, list: { code: 0, data: {
        code: 0, dirinfo: { id: playlistId, title: '公开歌单' }, total_song_num: songs.length,
        songlist: [{ mid: songs[offset] }], hasmore: Number(offset + 1 < songs.length),
      } } });
    }
    assert.equal(request.pathname, '/api/douyin/resolve');
    assert.deepEqual([...timers.values()].map(timer => timer.delay), [20_000]);
    return new Response(video);
  });
  const playlist = await readQQPublicPlaylist(playlistId);
  assert.equal(playlist.partial, false);
  assert.deepEqual(playlist.tracks.map(track => track.url.split('/').at(-1)), songs);
  assert.deepEqual(offsets, [0, 1]);
  assert.equal(timers.size, 0);

  let library = saveQQMusicPlaylist(emptyLibrary(), playlist);
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: url => readQQPublicPlaylist(new URL(url).pathname.split('/').at(-1)),
    updateLibrary: async change => { library = change(library); },
  });
  t.after(() => refresh.dispose());
  songs.push('002L2k2n3TcPrc');
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(item => item.id === playlist.id).tracks.map(track => track.url.split('/').at(-1)), songs);
  assert.deepEqual(offsets, [0, 1, 0, 1, 2]);
  assert.equal(timers.size, 0);

  const { tracks } = await searchTracks('复制链接 https://v.douyin.com/kilikili/', 'douyin');
  assert.deepEqual(tracks.map(track => track.url), [video]);
  assert.equal(timers.size, 0);
});

test('Android retries a QQ account playlist by playlist ID and keeps the same account and song order', async t => {
  const { readQQAccountPlaylist, QQMusicLoginExpired } = await loadMobileSources(t);
  const entry = { id: '982734567890123456', name: '账号歌单', dir: 7, count: 2 };
  const songs = ['000bIM8N4OJ4eR', '004dPfPq4VgCmz'];
  const requests = [];
  let status = 502;
  let directoryTracks = 0;
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input, 'https://kilikili.local');
    assert.equal(url.pathname, '/api/qqmusic/account-playlist');
    assert.equal(url.searchParams.get('account'), '42');
    assert.equal(url.searchParams.get('id'), entry.id);
    const dir = url.searchParams.get('dir');
    const offset = Number(url.searchParams.get('offset'));
    requests.push([dir, offset]);
    if (dir && status) return new Response(null, { status });
    const trackCount = dir ? directoryTracks : songs.length;
    return Response.json({ code: 0, list: { code: 0, data: {
      code: 0, dirinfo: { id: entry.id }, total_song_num: trackCount,
      songlist: trackCount ? [{ mid: songs[offset] }] : [], hasmore: Number(offset + 1 < trackCount),
    } } });
  });

  for (const response of [502, 0]) {
    status = response;
    requests.length = 0;
    const result = await readQQAccountPlaylist('42', entry);
    assert.deepEqual(requests, [['7', 0], [null, 0], [null, 1]]);
    assert.equal(result.name, entry.name);
    assert.deepEqual(result.tracks.map(track => track.url.split('/').at(-1)), songs);
  }
  requests.length = 0;
  directoryTracks = 1;
  const fresh = await readQQAccountPlaylist('42', entry, count => count !== entry.count);
  assert.deepEqual(requests, [['7', 0], [null, 0], [null, 1]]);
  assert.deepEqual(fresh.tracks.map(track => track.url.split('/').at(-1)), songs);
  requests.length = 0;
  status = 401;
  await assert.rejects(readQQAccountPlaylist('42', entry), QQMusicLoginExpired);
  assert.deepEqual(requests, [['7', 0]]);
  requests.length = 0;
  status = 429;
  await assert.rejects(readQQAccountPlaylist('42', entry), /暂时限制/);
  assert.deepEqual(requests, [['7', 0]]);
});

test('Android keeps newly available QQ songs until the full directory count is reached', async t => {
  const { readQQAccountPlaylist } = await loadMobileSources(t);
  const entry = { id: '2180241470', name: '新建歌单', dir: 8, count: 3 };
  const songs = ['000bIM8N4OJ4eR', '004dPfPq4VgCmz', '003dPfPq4VgCmz'].map(mid => ({ mid }));
  let complete = false;
  let dirid = 8;
  const routes = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input, 'https://kilikili.local');
    assert.equal(url.searchParams.get('id'), entry.id);
    if (url.pathname === '/api/qqmusic/playlist') {
      routes.push('legacy');
      return Response.json({ code: 0, cdlist: [{ disstid: entry.id, dirid, songnum: 2, songlist: songs.slice(0, 2) }] });
    }
    assert.equal(url.pathname, '/api/qqmusic/account-playlist');
    assert.equal(url.searchParams.get('account'), '42');
    const byDir = url.searchParams.has('dir');
    routes.push(byDir ? 'directory' : 'id');
    const count = complete ? 3 : byDir ? 0 : 1;
    return Response.json({ code: 0, list: { code: 0, data: { code: 0, dirinfo: { id: entry.id, dirid: 8 },
      total_song_num: count, songlist: songs.slice(0, count), hasmore: 0 } } });
  });
  const read = () => readQQAccountPlaylist('42', entry);
  const partial = await read();
  assert.equal(partial.partial, true);
  assert.equal(partial.tracks.length, 2);
  assert.deepEqual(routes.splice(0), ['directory', 'id', 'legacy']);
  dirid = 9;
  assert.equal((await read()).tracks.length, 1, 'another directory cannot supply songs');
  routes.length = 0;
  complete = true;
  const updated = await read();
  assert.ok(!updated.partial);
  assert.equal(updated.tracks.length, 3);
  assert.deepEqual(routes, ['directory']);
});

test('Android reads an authorized private link by its exact playlist ID', async t => {
  const { readQQAccountPlaylist, readQQPublicPlaylist } = await loadMobileSources(t);
  const id = '982734567890123456';
  const acceptedAccount = '42';
  const reads = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input, 'https://kilikili.local');
    if (!url.pathname.endsWith('/account-playlist')) return new Response(null, { status: 404 });
    assert.equal(url.searchParams.get('id'), id);
    assert.equal(url.searchParams.has('dir'), false);
    reads.push(url.searchParams.get('account'));
    if (reads.at(-1) !== acceptedAccount) return new Response(null, { status: 403 });
    return Response.json({ code: 0, list: { code: 0, data: {
      code: 0, dirinfo: { id, title: '分享的私有歌单' }, total_song_num: 1,
      songlist: [{ mid: '004dPfPq4VgCmz', title: '新歌曲' }], hasmore: 0,
    } } });
  });
  const read = account => readQQMusicPlaylistAfterDirectoryMiss(() => readQQPublicPlaylist(id),
    async () => null, () => true, () => readQQAccountPlaylist(account, { id }));
  const result = await read(acceptedAccount);
  assert.equal(result.id, 'qqmusic-' + id);
  assert.equal(result.name, '分享的私有歌单');
  assert.equal(result.tracks.length, 1);
  await assert.rejects(read('43'));
  assert.deepEqual(reads, ['42', '43']);
});

test('Android can save a specific Douyin folder while signed out, and identifies all favorites by account', async t => {
  const id = '7345613456789012345';
  const favorites = 'favorites-0123456789abcdef01234567';
  const favoritesLink = 'https://www.douyin.com/user/self?showTab=favorite_collection';
  const { resolveBindingSource } = await loadMobileSources(t, { KilikiliAndroid: { douyinFavoritesId: () => '' } });
  assert.equal(await resolveBindingSource('douyin', id), id);
  await assert.rejects(resolveBindingSource('douyin', favoritesLink), /请先登录抖音/);
  window.KilikiliAndroid.douyinFavoritesId = () => favorites;
  assert.equal(await resolveBindingSource('douyin', favoritesLink), favorites);
});

test('Android shares in-flight Douyin sources only within the current login session', async t => {
  const folder = '7345613456789012345';
  let version = 1;
  const requests = [];
  await loadMobileSources(t, {
    setTimeout: (callback, delay) => setTimeout(callback, delay).unref(),
    KilikiliAndroid: {
      douyinFavoritesId: () => 'favorites-0123456789abcdef01234567',
      douyinCollectionSession: () => version,
      readDouyinCollections: (request, source) => requests.push({ request, source }),
    },
  });
  const { readDouyinCollection } = await import('../mobile/douyin-collections.ts?bridge-test');
  const first = readDouyinCollection(folder);
  const shared = readDouyinCollection(folder);
  assert.equal(requests.length, 1);
  const guarded = Promise.allSettled([first, shared]);
  version++;
  const next = readDouyinCollection(folder);
  assert.deepEqual(requests.map(item => item.source), [folder, folder]);
  window.kilikiliDouyinCollections(requests[0].request, '', '');
  assert.ok((await guarded).every(result => result.status === 'rejected' && /抖音账号已变化/.test(result.reason.message)));
  const nextShared = readDouyinCollection(folder);
  assert.equal(requests.length, 2, 'finishing an old login must not remove the new request');
  window.kilikiliDouyinCollections(requests[1].request, JSON.stringify({ id: folder, tracks: [] }), '');
  assert.equal((await next).id, folder);
  assert.equal((await nextShared).isCurrent(), true);
});

test('Android discards the Douyin directory when the native account switches before binding', async t => {
  const folder = '7345613456789012345';
  let version = 1;
  let favorites = 'favorites-0123456789abcdef01234567';
  await loadMobileSources(t, {
    KilikiliAndroid: {
      douyinFavoritesId: () => favorites,
      douyinCollectionSession: () => version,
      readDouyinCollections: request => window.kilikiliDouyinCollections(request,
        JSON.stringify({ folders: [{ id: folder, name: '收藏夹' }] }), ''),
    },
  });
  const { listDouyinCollections, readDouyinCollectionsAccount, guardDouyinSession } =
    await import('../mobile/douyin-collections.ts?directory-test');
  const directory = await listDouyinCollections();
  const account = readDouyinCollectionsAccount();
  assert.equal(directory.folders[0].id, folder);
  assert.equal(directory.isCurrent(), true);
  assert.equal(guardDouyinSession(account)(), true);

  // Android updates its native session before dispatching the renderer's account change event.
  version++;
  favorites = 'favorites-fedcba9876543210fedcba98';
  assert.equal(directory.isCurrent(), false);
  assert.equal(guardDouyinSession(account)(), false);
  assert.equal((await listDouyinCollections()).isCurrent(), true);
});
