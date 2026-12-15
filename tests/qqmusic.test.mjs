import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as links from '../shared/qqmusic.mjs';
import { emptyLibrary, importQQMusicCollection, normalizeTrack, saveQQMusicPlaylist, trackIdentity } from '../shared/library.mjs';
import { bindingSourceId } from '../shared/playlist-bindings.mjs';
import { applyBindingCollection } from '../shared/mobile-binding-refresh.mjs';
import { captureLibraryEdits, checkedSyncDocument, emptySyncDocument, materializeLibrary, mergeSyncDocuments, wireSyncDocument } from '../shared/library-sync.mjs';
import { portablePlayback } from '../shared/playback-sync.mjs';
import { createQQMusic } from '../electron/qqmusic.cjs';
import { createQQMusicAccount } from '../electron/qqmusic-account.cjs';
import { createQQMusicPreviewRefresh, createQQMusicRefresh } from '../shared/qqmusic-refresh.mjs';
import { captureVisibilityEdits, mergeQQMusicPreferences } from '../shared/netease-visibility-sync.mjs';
import { filterSyncDocument, normalizeSyncCategories } from '../shared/sync-categories.mjs';

const id = '004dPfPq4VgCmz';
const url = links.qqMusicSongUrl(id);
const song = normalizeTrack({ url, title: '钢琴曲', duration: 165 });

test('QQ Music profile is optional, shared between views and scoped to the current login', async t => {
  let user = '42';
  const cookies = new EventEmitter();
  cookies.get = async () => user ? [{ name: 'uin', value: user }, { name: 'qqmusic_key', value: 'test' }] : [];
  const calls = [];
  const session = { cookies, fetch: async href => {
    const url = new URL(href);
    calls.push(url.searchParams.get('userid'));
    return Response.json({ code: 0, data: { creator: { uin: user, nick: ' 昵称 ' + user,
      headpic: user === '42' ? 'http://thirdqq.qlogo.cn/avatar' : 'https://invalid.example/img' } } });
  } };
  const service = createQQMusicAccount({ session });
  t.after(() => service.dispose());
  assert.equal((await service.account()).profile.id, '42');
  assert.deepEqual(calls, []);
  const [first, second] = await Promise.all([service.account(true), service.account(true)]);
  assert.deepEqual(first.profile, { id: '42', name: '昵称 42', avatar: 'https://thirdqq.qlogo.cn/avatar' });
  assert.deepEqual(second, first);
  assert.deepEqual(await service.account(true), first);
  user = '43';
  assert.deepEqual((await service.account(true)).profile, { id: '43', name: '昵称 43', avatar: '' });
  user = '';
  assert.equal((await service.account(true)).profile, null);
  assert.deepEqual(calls, ['42', '43']);
});

test('QQ Music retries missing profiles and discards a late response after account change', async t => {
  let user = '42';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: user }, { name: 'qqmusic_key', value: 'test' }];
  const session = { cookies, fetch: async () => { throw Error('offline'); } };
  const service = createQQMusicAccount({ session });
  t.after(() => service.dispose());
  const fallback = { id: '42', name: 'QQ 音乐用户', avatar: '' };
  assert.deepEqual((await service.account(true)).profile, fallback);
  session.fetch = async () => Response.json({ code: 0, data: { creator: { uin: '43', nick: '其他人' } } });
  assert.deepEqual((await service.account(true)).profile, fallback);
  session.fetch = async () => {
    user = '43';
    return Response.json({ code: 0, data: { creator: { uin: '42', nick: '旧昵称' } } });
  };
  await assert.rejects(service.account(true), /账号已变化/);
  assert.equal((await service.account()).profile.id, '43');
});

test('following a QQ Music playlist rechecks the login at save time and preserves an existing followed copy', async t => {
  const sourceId = '2180241470';
  const source = { id: 'qqmusic-' + sourceId, name: '公开歌单', tracks: [song] };
  let signedIn = false;
  const cookies = new EventEmitter();
  cookies.get = async () => signedIn ? [{ name: 'uin', value: '42' }, { name: 'qqmusic_key', value: 'test' }] : [];
  const account = createQQMusicAccount({ session: { cookies }, lookupPlaylist: async () => source });
  t.after(() => account.dispose());
  let library = emptyLibrary();
  await assert.rejects(account.followPlaylist(sourceId, undefined, async change => {
    signedIn = true;
    library = await change(library);
  }), /账号或歌单已变化/);
  assert.equal(library.playlists.some(item => item.id === source.id), false);

  signedIn = false;
  const update = async change => { library = await change(library); return library; };
  await account.followPlaylist(sourceId, undefined, update);
  assert.deepEqual(library.playlists.find(item => item.id === source.id)?.tracks, source.tracks);
  const newer = { ...source, name: '同步后的名称', tracks: [] };
  library = saveQQMusicPlaylist(library, newer);
  await account.followPlaylist(sourceId, undefined, update);
  assert.deepEqual(library.playlists.find(item => item.id === source.id), newer);
});

test('QQ Music closes sign-in after validating the account but keeps account management open', { timeout: 5000 }, async t => {
  const cookies = new EventEmitter();
  let signedIn = false;
  cookies.get = async () => signedIn ? [{ name: 'uin', value: 'o00042' }, { name: 'qqmusic_key', value: 'test' }] : [];
  const windows = [];
  class AccountWindow extends EventEmitter {
    constructor({ title }) {
      super();
      this.title = title;
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, { getUserAgent: () => 'Test', setUserAgent() {}, setAudioMuted() {}, setWindowOpenHandler() {} });
      windows.push(this);
    }
    async loadURL() {}
    show() {}
    focus() {}
    isDestroyed() { return Boolean(this.destroyed); }
    close() { this.destroy(); }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  let requests = 0;
  const directoryRequested = Promise.withResolvers();
  const verifiedDirectory = Promise.withResolvers();
  const followedId = 'qqmusic-2180241470';
  const original = { id: followedId, name: '已关注歌单', tracks: [] };
  let library = saveQQMusicPlaylist(emptyLibrary(), original), timer;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => ({ ...original, tracks: [song] }),
    updateLibrary: async change => { library = change(library); },
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  refresh.setMinutes(30);
  t.after(() => refresh.dispose());
  let browseCloses = 0;
  const service = createQQMusicAccount({ BrowserWindow: AccountWindow, onBrowseClosed: () => {
    browseCloses++;
    refresh.requestRefresh();
  }, session: {
    cookies,
    async fetch(url) {
      requests++;
      if (requests === 1) {
        directoryRequested.resolve();
        await verifiedDirectory.promise;
      }
      return Response.json({ code: 0, data: new URL(url).pathname.endsWith('fcg_user_created_diss')
        ? { total: 0, disslist: [] } : { totaldiss: 0, cdlist: [] } });
    },
  } });
  t.after(() => { verifiedDirectory.resolve(); return service.dispose(); });
  assert.equal((await service.login()).profile, null);
  const first = windows[0];
  const closed = once(first, 'closed');
  signedIn = true;
  const announceSession = () => cookies.emit('changed', null, { name: 'qqmusic_key', domain: '.qq.com' });
  announceSession();
  await directoryRequested.promise;
  assert.equal(first.isDestroyed(), false);
  verifiedDirectory.resolve();
  await closed;
  assert.equal(requests, 2);
  assert.equal(browseCloses, 0, 'the verified sign-in window uses the existing account-change event');
  assert.equal((await service.login()).profile.id, '42');
  const manager = windows[1];
  assert.equal(manager.title, 'QQ 音乐账号');
  announceSession();
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(manager.isDestroyed(), false);
  assert.equal(requests, 2);
  manager.close();
  assert.equal(browseCloses, 1, 'closing the account manager can refresh playlists even when credentials stay the same');
  assert.equal(timer.delay, 0, 'closing the manager triggers a refresh before the regular interval');
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(list => list.id === followedId).tracks, [song]);
  await service.login();
  await service.dispose();
  assert.equal(browseCloses, 1, 'closing the management window during application shutdown does not refresh playlists');
});

test('visible public QQ Music playlists refresh without overwriting a complete list with partial or stale data', async () => {
  const published = [], failures = [];
  let resolve, reject;
  const preview = createQQMusicPreviewRefresh(() => new Promise((finish, fail) => { resolve = finish; reject = fail; }),
    result => published.push(result), id => failures.push(id));
  const result = { id: 'qqmusic-12345', name: '公开歌单', tracks: [song] };
  preview.select('12345');
  const partial = preview.refresh(() => true);
  resolve({ ...result, partial: true });
  assert.equal(await partial, false);
  const offline = preview.refresh(() => true);
  preview.select('12345');
  reject(new Error('offline'));
  assert.equal(await offline, false);
  const stale = preview.refresh(() => true);
  preview.select(undefined);
  preview.select('12345');
  reject(new Error('offline'));
  assert.equal(await stale, true);
  assert.deepEqual(published, []);
  const current = preview.refresh(() => true);
  resolve(result);
  assert.equal(await current, true);
  assert.deepEqual(published, [result]);
  assert.deepEqual(failures, ['12345', '12345']);
});

test('a late QQ Music preview response cannot replace a newer refresh of the same playlist', async () => {
  const requests = [], published = [];
  const preview = createQQMusicPreviewRefresh(() => {
    const request = Promise.withResolvers();
    requests.push(request);
    return request.promise;
  }, result => published.push(result.name));
  const playlist = { id: 'qqmusic-12345', name: '较早的歌单', tracks: [song] };
  preview.select('12345');
  const earlier = preview.refresh(() => true);
  const later = preview.refresh(() => true);
  requests[1].resolve({ ...playlist, name: '已更新的歌单' });
  await later;
  requests[0].resolve(playlist);
  await earlier;
  assert.deepEqual(published, ['已更新的歌单']);
});

test('manual QQ Music sync refreshes a visible public playlist with automatic sync disabled', async t => {
  const playlist = { id: 'qqmusic-12345', name: '公开歌单', tracks: [song] };
  const published = [];
  let response = { ...playlist, partial: true };
  const preview = createQQMusicPreviewRefresh(async () => response, result => published.push(result));
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => emptyLibrary(), lookup: async () => { throw new Error('unexpected followed playlist'); },
    updateLibrary: async () => { throw new Error('unexpected library write'); },
    refreshPreview: preview.refresh,
  });
  t.after(() => refresh.dispose());
  preview.select('12345');
  assert.equal(await refresh.syncAll(), false);
  assert.deepEqual(published, []);
  response = playlist;
  assert.equal(await refresh.syncAll(), true);
  assert.deepEqual(published, [playlist]);
});

test('an automatic QQ Music preview rejects a snapshot already superseded by a cloud sync', async t => {
  const old = { id: 'qqmusic-12345', name: '较早的歌单', tracks: [song] };
  const current = { ...old, name: '跨设备更新后的歌单' };
  const requests = Promise.withResolvers(), started = Promise.withResolvers();
  const published = [], scheduled = [];
  const preview = createQQMusicPreviewRefresh(() => {
    started.resolve();
    return requests.promise;
  }, result => published.push(result));
  const library = saveQQMusicPlaylist(emptyLibrary(), current);
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library, lookup: async () => current,
    updateLibrary: async change => change(library),
    refreshPreview: preview.refresh,
    setTimer(callback, delay) { scheduled.push({ callback, delay }); return scheduled.length; },
    clearTimer() {},
  });
  t.after(() => refresh.dispose());
  preview.select('12345');
  refresh.setMinutes(30);
  const cycle = refresh.refreshFollowed();
  await started.promise;
  await refresh.refreshReceived(saveQQMusicPlaylist(emptyLibrary(), old), library);
  requests.resolve(old);
  await cycle;
  assert.deepEqual(published, []);
  assert.equal(scheduled.at(-1).delay, 60_000);
});

test('an incomplete public QQ Music preview retries without refreshing the account again', async () => {
  const scheduled = [];
  let previews = 0, accounts = 0;
  const firstPreview = Promise.withResolvers();
  const accountRead = Promise.withResolvers();
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => emptyLibrary(), lookup: async () => { throw new Error('unexpected followed playlist'); },
    updateLibrary: async () => { throw new Error('unexpected library write'); },
    refreshAccount: async () => { accounts++; accountRead.resolve(); return true; },
    refreshPreview: async () => ++previews === 1 ? firstPreview.promise : true,
    setTimer(callback, delay) { scheduled.push({ callback, delay }); return scheduled.length; },
    clearTimer() {}, now: () => 0,
  });
  refresh.setMinutes(30);
  assert.equal(scheduled.at(-1).delay, 5000);
  scheduled.at(-1).callback();
  await accountRead.promise;
  firstPreview.resolve(false);
  await refresh.refreshFollowed();
  assert.equal(scheduled.at(-1).delay, 60_000);
  scheduled.at(-1).callback();
  await refresh.refreshFollowed();
  assert.deepEqual([previews, accounts], [2, 1]);
  assert.equal(scheduled.at(-1).delay, 30 * 60_000);
  await refresh.dispose();
});

test('QQ Music routes direct and short playlist links to the same account lookup', async () => {
  const playlistId = '982734567890123456';
  const direct = links.qqMusicPlaylistUrl('qqmusic-' + playlistId);
  const short = 'https://c.y.qq.com/base/fcgi-bin/u?__=accountPreview';
  const service = createQQMusic({ links, normalizeTrack, maxTracks: 10, fetch: async address => {
    assert.equal(address, short);
    return new Response(null, { status: 302, headers: { location: direct } });
  } });
  const accountPlaylist = { id: 'qqmusic-' + playlistId, name: '账号歌单', tracks: [song] };
  const openPlaylist = async value => {
    assert.equal(value, playlistId);
    return accountPlaylist;
  };
  assert.equal(await service.lookup(direct, 1, openPlaylist), accountPlaylist);
  assert.equal(await service.lookup(short, 1, openPlaylist), accountPlaylist);
});

test('QQ Music shares cached lyrics between viewers and keeps the last result when a refresh fails', async () => {
  let body = { code: 0, lyric: '[00:10.00]歌词', trans: '[00:10.00]译文' };
  let requests = 0;
  const qq = createQQMusic({ links, fetch: async address => {
    assert.equal(new URL(address).searchParams.get('songmid'), id);
    requests++;
    return Response.json(body);
  } });
  const [page, popup] = await Promise.all([qq.lyrics(url), qq.lyrics(url)]);
  assert.deepEqual(page, { original: body.lyric, translation: body.trans, romanized: '', instrumental: false });
  assert.deepEqual(popup, page);
  assert.equal(requests, 1);

  body = { code: 0, lyric: '[00:10.00]已更新的歌词' };
  assert.equal((await qq.lyrics(url)).original, page.original);
  assert.equal((await qq.lyrics(url, true)).original, body.lyric);
  assert.equal(requests, 2);

  body = { code: -1 };
  await assert.rejects(qq.lyrics(url, true), /歌词暂时无法读取/);
  assert.equal((await qq.lyrics(url)).original, '[00:10.00]已更新的歌词');
  assert.equal(requests, 3);
  await assert.rejects(qq.lyrics(url, 'true'), /无效的 QQ 音乐歌词请求/);
});

test('QQ Music display and order preferences survive the Windows and Android cloud round trip', () => {
  const desktopId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  const mobileId = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
  const account = '42', anotherAccount = '93', first = '982734567890123456', second = '982734567890123457';
  let desktop = captureVisibilityEdits(emptySyncDocument(desktopId),
    [{ id: account, selected: [second] }, { id: anotherAccount, selected: [first] }], 100, false, 'qqMusicVisibility');
  desktop = captureVisibilityEdits(desktop, [{ id: account, selected: [second, first] }], 110, false, 'qqMusicOrder');
  let mobile = mergeQQMusicPreferences(emptySyncDocument(mobileId), checkedSyncDocument(wireSyncDocument(desktop)));
  assert.equal(mobile.device, mobileId);
  assert.equal(mobile.clock, 110);
  assert.deepEqual(mobile.qqMusicOrder[0].selected, [second, first]);
  assert.deepEqual(mobile.qqMusicVisibility.find(item => item.id === account).selected, [second]);

  mobile = captureVisibilityEdits(mobile, [{ id: account, selected: [] }], 105, false, 'qqMusicVisibility');
  mobile = captureVisibilityEdits(mobile, [{ id: account, selected: [first, second] }], 105, false, 'qqMusicOrder');
  const outgoing = mergeQQMusicPreferences(emptySyncDocument(mobileId), mobile);
  const synced = mergeSyncDocuments(desktop, [checkedSyncDocument(wireSyncDocument(outgoing))]);
  assert.deepEqual(synced.qqMusicVisibility.find(item => item.id === account).selected, []);
  assert.deepEqual(synced.qqMusicVisibility.find(item => item.id === anotherAccount).selected, [first]);
  assert.deepEqual(synced.qqMusicOrder[0].selected, [first, second]);
  assert.equal(mergeQQMusicPreferences(mobile, desktop), mobile, 'stale peer values must not overwrite newer local edits');
  const filtered = filterSyncDocument(outgoing, normalizeSyncCategories({ netease: false }), desktop);
  assert.deepEqual(filtered.qqMusicVisibility, desktop.qqMusicVisibility);
  assert.deepEqual(filtered.qqMusicOrder, desktop.qqMusicOrder);
});

test('QQ Music imports a complete collection into a local playlist while preserving local edits', () => {
  const collection = { id: 'qqmusic-982734567890123456', name: '歌单', tracks: [song] };
  const initial = saveQQMusicPlaylist(emptyLibrary(), collection);
  const copy = importQQMusicCollection(initial, collection);
  const local = copy.playlists.at(-1);
  assert.equal(local.id, 'qqmusic-playlist-982734567890123456');
  assert.equal(links.qqMusicPlaylistId(local.id), '');
  assert.deepEqual(local.tracks, [song]);
  const manual = normalizeTrack({ url: 'BV17x411w7KC' });
  local.tracks.push(manual);
  local.tracks[0] = { ...song, title: '手动修改', customTitle: true };
  const again = importQQMusicCollection(copy, collection);
  assert.deepEqual(again.playlists.at(-1).tracks, [local.tracks[0], manual]);
  assert.deepEqual(again.playlists[1].tracks, [song]);
  assert.throws(() => importQQMusicCollection(initial, { ...collection, partial: true }), /未完整读取/);
});

test('QQ Music comment and reply pages preserve the platform cursor without rounding', async () => {
  const sequence = '1084502088614300928';
  const root = '1!public-comment.root';
  const qq = createQQMusic({ links, fetch: async (address, options) => {
    assert.equal(options.credentials, 'omit');
    const endpoint = new URL(address);
    if (endpoint.hostname === 'c.y.qq.com') return Response.json({ code: 0, data: [{ mid: id, id: 294415236 }] });
    const { req } = JSON.parse(endpoint.searchParams.get('data'));
    const replies = req.method === 'GetReplyCommentList';
    const { PageNum, LastCommentSeqNo, LastRankScore } = req.param;
    assert.equal(LastCommentSeqNo, PageNum ? sequence : '');
    if (replies) {
      assert.equal(req.param.RootCmId, root);
      assert.equal(LastRankScore, PageNum ? '599' : '');
    } else {
      assert.equal(req.param.BizId, '294415236');
      assert.equal(req.method, 'GetHotCommentList');
    }
    return Response.json({ code: 0, req: { code: 0, data: { TotalCmNum: 20, CommentList: {
      Total: 8, HasMore: PageNum ? 0 : 1, Comments: [{ CmId: replies ? '1!public-comment.reply' : root,
        SeqNo: sequence, RankScore: '599', Content: '歌曲评论', ReplyCnt: replies ? 0 : 8 }],
    } } } });
  } });

  const comments = await qq.comments({ url, sort: 'hot', page: 1 });
  assert.equal(comments.total, 20);
  assert.equal(comments.nextCursor, sequence);
  assert.equal((await qq.comments({ url, sort: 'hot', page: 2, cursor: comments.nextCursor })).hasMore, false);
  const replies = await qq.comments({ url, root: comments.items[0].id, page: 1 });
  assert.equal(replies.total, 8);
  assert.equal(replies.nextCursor, sequence + ':599');
  assert.equal((await qq.comments({ url, root, page: 2, cursor: replies.nextCursor })).hasMore, false);
});

test('QQ Music refresh updates opened account playlists, retains the last complete data and clears it on account change', async t => {
  const first = '982734567890123456', second = '982734567890123457';
  const cookies = new EventEmitter();
  let account = '42', offline = false, partial = false, firstName = '原始歌单', lists = [first, second];
  cookies.get = async () => account ? [{ name: 'uin', value: `o00${account}` }, { name: 'qm_keyst', value: 'test' }] : [];
  const checked = [], updates = [];
  const service = createQQMusicAccount({ session: { cookies, fetch: async address => {
    if (offline) throw new Error('offline');
    if (new URL(address).pathname.endsWith('fcg_user_created_diss')) {
      return Response.json({ code: 0, data: { total: lists.length,
        disslist: lists.map(tid => ({ tid, ...(tid === first ? { diss_name: firstName } : { song_cnt: 0 }) })) } });
    }
    return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
  } }, lookupPlaylist: async id => {
    checked.push(id);
    return { id: `qqmusic-${id}`, name: id === first ? '原始歌单' : '第二张歌单', tracks: partial ? [] : [song], partial };
  }, onChange: () => {}, onPlaylist: value => updates.push(value) });
  t.after(() => service.dispose());

  const items = (await service.collections()).items;
  assert.deepEqual(items.map(item => item.id), [first, second]);
  assert.equal(items[0].count, undefined);
  assert.equal(items[1].count, 0);
  await service.playlist('42', first);
  await service.playlist('42', second);
  firstName = '新名称';
  await service.refresh();
  assert.deepEqual(checked, [first, second, first, second]);
  assert.deepEqual(updates.map(update => update.playlistId), [first, second]);
  assert.equal(updates[0].result.name, '新名称', 'older song responses cannot replace the directory name');
  assert.equal((await service.playlist('42', first)).name, '新名称');
  assert.equal(checked.length, 4, 'clicking an already-opened playlist reuses its updated tracks');

  firstName = 'QQ 音乐歌单';
  await service.collections(true);
  partial = true;
  const incomplete = await service.playlist('42', first, true);
  assert.equal(incomplete.partial, true);
  assert.equal(incomplete.name, firstName);
  assert.deepEqual(incomplete.tracks, [song]);
  offline = true;
  assert.equal(await service.refresh(), false);
  assert.equal((await service.collections()).accountId, '42');
  assert.deepEqual((await service.playlist('42', second)).tracks, [song]);

  offline = false; partial = false; lists = [second];
  await service.refresh();
  await assert.rejects(service.playlist('42', first), /从账号中移除/);
  account = '43';
  await assert.rejects(service.playlist('42', second), /已不可用/);
  offline = true;
  await assert.rejects(service.playlist('43', second), /offline/, 'a different account cannot read the previous account cache');
});

test('missing QQ Music directory counts do not reject complete track lists or imply removals', () => {
  const old = [{ id: '1', count: 3 }, { id: '2' }, { id: '3', count: 2 }];
  const latest = [{ id: '1' }, { id: '2', count: 0 }, { id: '3', count: 1 }, { id: '4' }];
  assert.deepEqual(links.changedQQMusicPlaylistCounts(old, latest), ['2', '3']);
  assert.equal(links.qqMusicPlaylistCountIsStale(undefined, 3, 3), false);
  assert.equal(links.qqMusicPlaylistCountIsStale(0, 3, 3), true);
});

test('a forced QQ Music refresh can publish a result from an already running account playlist read', async t => {
  const listId = '7707261125';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let lookups = 0;
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const updates = [];
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created
      ? { total: 1, disslist: [{ tid: listId, diss_name: '账号歌单', song_cnt: 1 }] }
      : { totaldiss: 0, cdlist: [] } });
  } }, async lookupPlaylist() {
    lookups++;
    started.resolve();
    return response.promise;
  }, onPlaylist: update => updates.push(update) });
  t.after(() => { response.resolve(null); return service.dispose(); });

  const opening = service.playlist('42', listId);
  await started.promise;
  const refreshing = service.playlist('42', listId, true);
  await new Promise(resolve => setImmediate(resolve));
  const expected = { id: 'qqmusic-' + listId, name: '账号歌单', tracks: [song], partial: false };
  response.resolve(expected);
  assert.deepEqual(await Promise.all([opening, refreshing]), [expected, expected]);
  assert.equal(lookups, 1);
  assert.deepEqual(updates, [{ accountId: '42', playlistId: listId, result: expected }]);
});

test('an empty account playlist response cannot overwrite a playlist that still has songs', async t => {
  const id = '7707261125';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let directoryCount = 1;
  let tracks = [];
  let reads = 0;
  const service = createQQMusicAccount({ session: { cookies, async fetch(url) {
    const created = new URL(url).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created
      ? { total: 1, disslist: [{ tid: id, dirid: 12, song_cnt: directoryCount }] }
      : { totaldiss: 0, cdlist: [] } });
  } }, async lookupPlaylist() {
    reads++;
    return { id: 'qqmusic-' + id, name: '账号歌单', tracks, partial: false };
  } });
  t.after(() => service.dispose());

  await assert.rejects(service.playlist('42', id), /未完整读取/);
  tracks = [song];
  assert.deepEqual((await service.playlist('42', id)).tracks, [song]);
  tracks = [];
  const incomplete = await service.playlist('42', id, true);
  assert.equal(incomplete.partial, true);
  assert.deepEqual(incomplete.tracks, [song]);

  tracks = [song];
  assert.equal((await service.playlist('42', id)).partial, false);
  assert.equal(reads, 4, 'reopening a stale playlist makes a fresh request');
  directoryCount = 0;
  tracks = [];
  await service.collections(true);
  const emptied = await service.playlist('42', id);
  assert.equal(emptied.partial, false);
  assert.deepEqual(emptied.tracks, []);
});

test('new QQ account playlists use the best matching read-only snapshot until all tracks are available', async t => {
  const playlistId = '982734567890123456';
  const songs = Array.from({ length: 99 }, (_, n) => ({ mid: '00' + String(n).padStart(12, '0'), id: n + 1 }));
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const routes = [];
  let count = 0, directorySongs = 0, byId = 97, legacy = 98, directoryFailure = 0;
  const session = { cookies, async fetch(address, options) {
    assert.equal(options.cache, 'no-store');
    const request = new URL(address);
    if (directoryFailure && request.pathname.endsWith('fcg_user_created_diss')) {
      return new Response(null, { status: directoryFailure });
    }
    if (request.pathname.endsWith('fcg_user_created_diss')) return Response.json({ code: 0, data: {
      total: 1, disslist: [{ tid: playlistId, dirid: 8, song_cnt: count, diss_name: '新建歌单' }],
    } });
    if (request.pathname.endsWith('fcg_get_profile_order_asset.fcg')) return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
    if (request.pathname.endsWith('fcg_ucc_getcdinfo_byids_cp.fcg')) {
      routes.push('legacy');
      assert.equal(request.searchParams.get('disstid'), playlistId);
      return Response.json({ code: 0, cdlist: [{ disstid: playlistId, dirid: 8, songnum: legacy, songlist: songs.slice(0, legacy) }] });
    }
    const data = request.searchParams.get('data');
    const dir = JSON.parse(data).list.param.dirid;
    routes.push(dir ? 'directory' : 'id');
    if (!dir) assert.ok(data.includes('"disstid":' + playlistId));
    const length = dir ? directorySongs : byId;
    return Response.json({ code: 0, list: { code: 0, data: {
      code: 0, dirinfo: { id: playlistId, dirid: 8 }, total_song_num: length, songlist: songs.slice(0, length), hasmore: 0,
    } } });
  } };
  const qq = createQQMusic({ links, normalizeTrack, fetchAccount: session.fetch });
  const service = createQQMusicAccount({ session, lookupPlaylist: qq.lookupPlaylist });
  t.after(() => service.dispose());
  const read = (force = false) => service.playlist('42', playlistId, force);
  assert.equal((await read()).tracks.length, 0);
  assert.deepEqual(routes.splice(0), ['directory']);
  count = 99;
  const partial = await service.refreshPlaylist('42', playlistId);
  assert.equal(partial.name, '新建歌单');
  assert.equal(partial.partial, true);
  assert.deepEqual(partial.tracks.map(track => track.url), songs.slice(0, 98).map(item => links.qqMusicSongUrl(item.mid)));
  assert.deepEqual(routes.splice(0), ['directory', 'id', 'legacy']);
  assert.throws(() => importQQMusicCollection(emptyLibrary(), partial), /未完整读取/);
  byId = 99;
  const full = await read();
  assert.equal(full.partial, false);
  assert.equal(full.tracks.length, 99);
  assert.deepEqual(await read(), full);
  assert.deepEqual(routes.splice(0), ['directory', 'id']);
  directorySongs = 96; byId = 97; legacy = 94;
  assert.deepEqual(await read(true), { ...full, partial: true });
  directorySongs = 99;
  assert.deepEqual(await read(), full);
  directoryFailure = 503;
  assert.deepEqual(await service.refreshPlaylist('42', playlistId), full, 'a temporary directory outage still permits a known playlist read');
  directoryFailure = 429;
  routes.length = 0;
  await assert.rejects(service.refreshPlaylist('42', playlistId), error => error.httpStatus === 429);
  assert.deepEqual(routes, []);
  await assert.rejects(service.refreshPlaylist('43', playlistId), /账号已变化/);
});

test('QQ account fallback rejects a mismatched playlist or directory and never supplies write references', async () => {
  const owner = { accountId: '42', dirId: 8 };
  const playlistId = '1234';
  const attempts = [];
  let alternate = { disstid: '1235', dirid: 8 };
  const qq = createQQMusic({ links, normalizeTrack, fetchAccount: async address => {
    const request = new URL(address);
    if (!request.searchParams.has('data')) {
      attempts.push('legacy');
      return Response.json({ code: 0, cdlist: [{ ...alternate, songnum: 1, songlist: [{ mid: id }] }] });
    }
    const dir = JSON.parse(request.searchParams.get('data')).list.param.dirid;
    attempts.push(dir ? 'directory' : 'id');
    return Response.json({ code: 0, list: { code: 0, data: { code: 0,
      dirinfo: { id: playlistId, dirid: 9 }, total_song_num: 1, songlist: [{ mid: id, id: 12 }], hasmore: 0,
    } } });
  } });
  const read = (write = false) => qq.lookupPlaylist(playlistId, owner, write, count => count !== 1);
  await assert.rejects(read(), /无法读取/);
  alternate = { disstid: playlistId, dirid: 7 };
  await assert.rejects(read(), /无法读取/);
  assert.deepEqual(attempts.splice(0), ['directory', 'id', 'legacy', 'directory', 'id', 'legacy']);
  alternate.dirid = 8;
  await assert.rejects(read(true), /无法读取/);
  assert.deepEqual(attempts, ['directory']);
});

test('a QQ account playlist stops at a login or request limit response', async () => {
  for (const status of [401, 403, 429, 1000]) {
    let attempts = 0;
    const qq = createQQMusic({ links, normalizeTrack, fetchAccount: async () => {
      attempts++;
      return status === 1000 ? Response.json({ code: 1000 }) : new Response(null, { status });
    } });
    await assert.rejects(qq.lookupPlaylist('1234', { accountId: '42', dirId: 8 }, false, () => true),
      error => error.httpStatus === status || error.code === status);
    assert.equal(attempts, 1);
  }
});

test('an incomplete QQ Music final page can be displayed but cannot be used for song edits', async () => {
  const page = async () => ({ code: 0, list: { code: 0, data: { code: 0, dirinfo: { id: '1234' },
    total_song_num: 2, songlist: [{ mid: id, id: 12 }], hasmore: 0 } } });
  const readOnly = await links.readQQMusicPlaylistPages('1234', 100, page);
  assert.equal(readOnly.partial, true);
  assert.equal(readOnly.tracks[0].url, url);
  assert.equal(await links.readQQMusicPlaylistPages('1234', 100, page, true), null);
});

test('QQ Music applies an account directory only after both sources finish consistent pagination', async t => {
  const owned = '1001', saved = '1002', added = '1003';
  const cover = 'https://qpic.y.qq.com/music_cover/example/300?n=1';
  const firstPage = Array.from({ length: 50 }, (_, index) => ({ dissid: String(3000 + index) }));
  let scenario = 'initial';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: 'o0042' }, { name: 'qm_keyst', value: 'test' }];
  const service = createQQMusicAccount({ session: { cookies, fetch: async address => {
    const request = new URL(address);
    const page = data => Response.json({ code: 0, data });
    if (request.pathname.endsWith('fcg_user_created_diss')) {
      return page({ totoal: 3, disslist: [{ dirid: 205, tid: 0 }, { dirid: 206 },
        { tid: owned, dirid: 12, diss_name: '自建歌单', diss_cover: cover.replace('https:', 'http:') }] });
    }
    assert.equal(Number(request.searchParams.get('ein')), Number(request.searchParams.get('sin')) + 50);
    if (scenario === 'initial') return page({ totaldiss: 1, cdlist: [{ dissid: saved }] });
    if (request.searchParams.get('sin') === '0') {
      return page({ totaldiss: 52, cdlist: scenario === 'short' ? firstPage.slice(0, 49) : firstPage });
    }
    const totaldiss = scenario === 'changed-total' ? 51 : '52';
    const cdlist = scenario === 'duplicate' ? [firstPage[0], { dissid: added }]
      : scenario === 'changed-total' ? [{ dissid: added }]
      : [{ dissid: owned, dissname: '收藏歌单' }, { dissid: added }];
    return page({ totaldiss, cdlist });
  } }, lookupPlaylist: async id => ({ id: `qqmusic-${id}`, name: '已缓存歌单', tracks: [song], partial: false }),
  onChange: () => {} });
  t.after(() => service.dispose());

  await service.playlist('42', saved);
  for (scenario of ['changed-total', 'duplicate', 'short']) {
    assert.equal(await service.refresh(), false);
    assert.deepEqual((await service.collections()).items.map(entry => entry.id), [owned, saved]);
    assert.deepEqual((await service.playlist('42', saved)).tracks, [song]);
  }

  scenario = 'recovered';
  await service.refresh();
  const directory = (await service.collections()).items;
  assert.equal(directory.length, 52);
  assert.deepEqual(directory[0], { id: owned, name: '自建歌单', cover, canManage: true });
  assert.equal(directory.at(-1).id, added);
  await assert.rejects(service.playlist('42', saved), /从账号中移除/);
});

test('QQ Music account playlist artwork accepts known image locations and upgrades legacy URLs', () => {
  assert.equal(links.qqMusicPlaylistCover('//qpic.y.qq.com/music_cover/example/300'), 'https://qpic.y.qq.com/music_cover/example/300');
  assert.equal(links.qqMusicPlaylistCover('https://y.gtimg.cn/mediastyle/y/img/cover_love_300.jpg'), 'https://y.gtimg.cn/mediastyle/y/img/cover_love_300.jpg');
  for (const url of ['https://qpic.y.qq.com.evil.test/music_cover/example/300', 'https://qpic.y.qq.com/account',
    'https://user@qpic.y.qq.com/music_cover/example/300']) assert.equal(links.qqMusicPlaylistCover(url), '');
});

test('QQ Music automatically refreshes persisted account playlists and drops them on removal or session expiry', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kilikili-qqmusic-'));
  const cacheFilePath = join(root, 'playlists.json');
  const playlistId = '7707261125', removedId = '7707261126';
  let account = '42', offline = false, expired = false;
  let items = [playlistId, removedId], tracks = [song];
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: account }, { name: 'qm_keyst', value: 'test' }];
  const replies = [];
  let lookups = [];
  const session = { cookies, async fetch(address) {
    if (offline) throw new Error('offline');
    if (expired) return Response.json({ code: 1000 });
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created
      ? { total: items.length, disslist: items.map(tid => ({ tid })) }
      : { totaldiss: 0, cdlist: [] } });
  } };
  const open = () => createQQMusicAccount({ session, cacheFilePath, lookupPlaylist: async id => {
    lookups.push(id);
    if (offline) throw new Error('offline');
    return { id: 'qqmusic-' + id, name: '账号歌单', tracks, partial: false };
  }, onPlaylist: value => replies.push(value) });
  let service = open();
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });

  await service.playlist('42', playlistId);
  await service.playlist('42', removedId);
  await service.dispose();

  service = open();
  offline = true;
  lookups = [];
  assert.deepEqual((await service.collections()).items.map(item => item.id), items);
  assert.deepEqual((await service.playlist('42', playlistId)).tracks, [song]);
  assert.equal(await service.refresh(), false);
  assert.deepEqual(lookups.toSorted(), [playlistId, removedId].toSorted());
  lookups = [];

  offline = false;
  tracks = [song, added];
  items = [playlistId];
  const followedId = 'qqmusic-' + playlistId;
  let library = saveQQMusicPlaylist(emptyLibrary(), { id: followedId, name: '账号歌单', tracks: [song] });
  let timer;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => assert.fail('The followed copy should reuse the account result'),
    updateLibrary: async change => { library = change(library); }, refreshAccount: service.refresh,
    setTimer: callback => { timer = callback; return 1; }, clearTimer: () => { timer = undefined; },
  });
  refresh.setMinutes(30);
  timer();
  await refresh.refreshFollowed();
  await refresh.dispose();
  assert.deepEqual(lookups, [playlistId]);
  assert.deepEqual(replies[0].result.tracks, tracks);
  assert.deepEqual(library.playlists.find(list => list.id === followedId).tracks, tracks);
  await service.dispose();

  service = open();
  offline = true;
  assert.deepEqual((await service.playlist('42', playlistId)).tracks, tracks);
  await assert.rejects(service.playlist('42', removedId), /从账号中移除/);
  offline = false;
  expired = true;
  await assert.rejects(service.refresh(), /登录已失效/);
  assert.equal((await service.account()).profile, null);
  assert.deepEqual((await service.collections()).items, []);
  await service.dispose();

  service = open();
  offline = true;
  await assert.rejects(service.collections(), /offline/, 'an expired session cannot restore the old disk cache');
  account = '43';
  await assert.rejects(service.playlist('43', playlistId), /offline/);
});

test('disabling automatic QQ Music refresh discards in-flight account updates and lets manual reads finish', async t => {
  const id = '100', accountId = '42';
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: accountId }, { name: 'qm_keyst', value: 'test' }];
  let title = '原歌单', tracks = [song], directoryGate, playlistGate, lookups = 0;
  const directories = [], playlists = [];
  const gate = () => ({ started: Promise.withResolvers(), release: Promise.withResolvers() });
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    if (created && directoryGate) {
      directoryGate.started.resolve();
      await directoryGate.release.promise;
    }
    return Response.json({ code: 0, data: created
      ? { total: 1, disslist: [{ tid: id, diss_name: title, song_cnt: tracks.length }] }
      : { totaldiss: 0, cdlist: [] } });
  } }, async lookupPlaylist(id) {
    lookups++;
    if (playlistGate) {
      playlistGate.started.resolve();
      await playlistGate.release.promise;
    }
    return { id: 'qqmusic-' + id, name: title, tracks, partial: false };
  }, onDirectory: value => directories.push(value), onPlaylist: value => playlists.push(value) });
  const refresh = createQQMusicRefresh({ loadLibrary: async () => null, refreshAccount: service.refresh,
    lookup: async () => assert.fail('No followed playlists'), updateLibrary: async () => {} });
  t.after(async () => { await refresh.dispose(); await service.dispose(); });
  await service.playlist(accountId, id);

  title = '新歌单';
  directoryGate = gate();
  refresh.setMinutes(30);
  const readingDirectory = refresh.refreshFollowed();
  await directoryGate.started.promise;
  refresh.setMinutes(0);
  directoryGate.release.resolve();
  await readingDirectory;
  directoryGate = undefined;
  assert.equal((await service.collections()).items[0].name, '原歌单');
  assert.equal(directories.at(-1).items[0].name, '原歌单');

  playlistGate = gate();
  refresh.setMinutes(30);
  const readingSongs = refresh.refreshFollowed();
  await playlistGate.started.promise;
  refresh.setMinutes(0);
  tracks = [added];
  playlistGate.release.resolve();
  await readingSongs;
  assert.deepEqual((await service.playlist(accountId, id)).tracks, [song]);
  assert.deepEqual(playlists, []);

  playlistGate = gate();
  refresh.setMinutes(30);
  const readingTogether = refresh.refreshFollowed();
  await playlistGate.started.promise;
  const manual = service.playlist(accountId, id, true);
  await new Promise(resolve => setImmediate(resolve));
  refresh.setMinutes(0);
  playlistGate.release.resolve();
  assert.deepEqual((await manual).tracks, [added]);
  await readingTogether;
  assert.equal(lookups, 3);
  assert.deepEqual(playlists.map(value => value.result.tracks), [[added]]);
});

test('a visible QQ Music playlist recovers from an initial failure and keeps its refreshed data under cache pressure', async t => {
  const playlistId = '100';
  const otherIds = Array.from({ length: 22 }, (_, index) => String(101 + index));
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let available = false, tracks = [song], lookups = [], updates = [];
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created
      ? { total: 1 + otherIds.length, disslist: [playlistId, ...otherIds].map(tid => ({
        tid, diss_name: tid === playlistId ? '当前歌单' : '其他歌单', song_cnt: tid === playlistId ? tracks.length : 1,
      })) }
      : { totaldiss: 0, cdlist: [] } });
  } }, lookupPlaylist: async id => {
    lookups.push(id);
    if (id === playlistId && !available) throw new Error('offline');
    return { id: 'qqmusic-' + id, name: '歌单', tracks: id === playlistId ? tracks : [song], partial: false };
  }, onPlaylist: value => updates.push(value) });
  t.after(() => service.dispose());

  service.setVisiblePlaylist('42', playlistId);
  await assert.rejects(service.playlist('42', playlistId), /offline/);
  assert.equal(await service.refresh(), false);
  assert.deepEqual(updates.splice(0), [{ accountId: '42', playlistId, error: 'QQ 音乐歌单更新失败，请稍后重试' }]);
  for (const id of otherIds) await service.playlist('42', id);
  available = true;
  tracks = [added, song];
  lookups = [];
  assert.equal(await service.refresh(), true);
  assert.equal(lookups[0], playlistId);
  assert.deepEqual(updates[0].result.tracks, tracks);
  lookups = [];
  assert.deepEqual((await service.playlist('42', playlistId)).tracks, tracks);
  assert.deepEqual(lookups, []);

  service.setVisiblePlaylist();
  for (const id of otherIds) await service.playlist('42', id);
  lookups = [];
  await service.refresh();
  assert.ok(!lookups.includes(playlistId));
});

test('uncached QQ Music account distinguishes a loading directory from a confirmed empty directory', async t => {
  const cookies = new EventEmitter();
  let id = '42';
  cookies.get = async () => id ? [{ name: 'uin', value: id }, { name: 'qm_keyst', value: 'test' }] : [];
  const fetchStarted = Promise.withResolvers();
  const releaseFetch = Promise.withResolvers();
  const directories = [];
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    fetchStarted.resolve();
    await releaseFetch.promise;
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created ? { total: 0 } : { totaldiss: 0 } });
  } }, onDirectory: value => directories.push(value) });
  t.after(() => service.dispose());

  const reading = service.collections();
  await fetchStarted.promise;
  releaseFetch.resolve();
  assert.deepEqual(directories, [{ accountId: '42', items: [], loading: true }]);
  const empty = await reading;
  assert.deepEqual(empty, { accountId: '42', items: [] });
  id = '';
  await service.account();
  assert.deepEqual(directories.slice(1), [empty, { accountId: '', items: [] }]);
});

test('QQ Music publishes background directory errors and keeps the last complete directory until retry succeeds', async t => {
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let offline = true;
  let name = '原歌单';
  const directories = [];
  const refreshed = [];
  const trackReads = [];
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    if (offline) return new Response(null, { status: 503 });
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created
      ? { total: 1, disslist: [{ tid: '100', dirid: 12, diss_name: name, song_cnt: 0 }] }
      : { totaldiss: 0, cdlist: [] } });
  } }, lookupPlaylist: async (id, owner) => {
    trackReads.push({ id, owner });
    return { id: 'qqmusic-' + id, name, tracks: [song] };
  }, onDirectory: value => directories.push(value) });
  t.after(() => service.dispose());

  await assert.rejects(service.refresh(), { httpStatus: 503, message: /暂不可用/ });
  const firstFailure = directories.at(-1);
  assert.deepEqual(directories[0], { accountId: '42', items: [], loading: true });
  assert.equal(firstFailure.accountId, '42');
  assert.equal(firstFailure.loading, undefined);
  assert.deepEqual(firstFailure.items, []);
  assert.match(firstFailure.error, /请重试/);

  offline = false;
  const cached = await service.collections(true);
  assert.equal(cached.items[0].name, '原歌单');
  assert.equal(cached.error, undefined);
  offline = true;
  assert.equal(await service.refresh(undefined, result => refreshed.push(result), ['100']), false);
  assert.deepEqual(directories.at(-1), { ...cached, error: firstFailure.error });
  assert.deepEqual(service.cachedDirectory(), directories.at(-1));
  assert.deepEqual(await service.collections(), directories.at(-1));
  assert.deepEqual(trackReads, [{ id: '100', owner: { accountId: '42', dirId: 12 } }]);
  assert.deepEqual(refreshed[0].tracks, [song]);
  assert.deepEqual((await service.playlist('42', '100')).tracks, [song]);

  name = '更新后的歌单';
  offline = false;
  assert.equal(await service.refresh(), true);
  assert.equal(directories.at(-1).items[0].name, '更新后的歌单');
  assert.equal(directories.at(-1).error, undefined);
});

test('QQ Music sync rechecks a same-count reorder when a previous song request is still in flight', async t => {
  const playlistId = '100';
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '另一首歌' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const oldLookup = Promise.withResolvers();
  const lookupStarted = Promise.withResolvers();
  const directoryRefreshed = Promise.withResolvers();
  let lookupCount = 0, directoryReads = 0;
  const updates = [];
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created
      ? { total: 1, disslist: [{ tid: playlistId, dirid: 12, song_cnt: 2 }] }
      : { totaldiss: 0, cdlist: [] } });
  } }, async lookupPlaylist(id) {
    const initial = ++lookupCount === 1;
    lookupStarted.resolve();
    if (initial) await oldLookup.promise;
    return { id: 'qqmusic-' + id, name: '歌单', tracks: initial ? [song, added] : [added, song], partial: false };
  }, onDirectory(directory) {
    if (directory.accountId && !directory.loading && ++directoryReads === 2) directoryRefreshed.resolve();
  }, onPlaylist: update => updates.push(update.result.tracks) });
  t.after(() => service.dispose());

  service.setVisiblePlaylist('42', playlistId);
  const opening = service.playlist('42', playlistId);
  await lookupStarted.promise;
  const syncing = service.refresh();
  await directoryRefreshed.promise;
  oldLookup.resolve();
  assert.deepEqual((await opening).tracks, [song, added]);
  assert.equal(await syncing, true);
  assert.equal(lookupCount, 2);
  assert.deepEqual(updates, [[added, song]]);
  assert.deepEqual((await service.playlist('42', playlistId)).tracks, [added, song]);
});

test('opening a known stale QQ Music playlist refreshes it even after restart and retains the previous songs on failure', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kilikili-qqmusic-stale-'));
  const cacheFilePath = join(root, 'playlists.json');
  const playlistId = '7707261125';
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let count = 1, lookups = 0, offline = false, songs = [song];
  const updates = [];
  const session = { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created
      ? { total: 1, disslist: [{ tid: playlistId, dirid: 12, song_cnt: count }] }
      : { totaldiss: 0, cdlist: [] } });
  } };
  const open = () => createQQMusicAccount({ session, cacheFilePath, lookupPlaylist: async id => {
    lookups++;
    if (offline) throw new Error('offline');
    return { id: 'qqmusic-' + id, name: '账号歌单', tracks: songs, partial: false };
  }, onPlaylist: ({ result }) => updates.push(result) });
  let service = open();
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });

  await service.playlist('42', playlistId);
  assert.equal(lookups, 1);
  count = 2;
  assert.equal((await service.collections(true)).items[0].count, 2);
  await service.dispose();

  service = open();
  const lagging = await service.playlist('42', playlistId);
  assert.equal(lagging.partial, true);
  assert.deepEqual(lagging.tracks, [song]);
  offline = true;
  assert.deepEqual(await service.playlist('42', playlistId), lagging);
  offline = false;
  await service.refresh();
  assert.deepEqual(updates, [lagging], 'an open playlist can report an incomplete background refresh');
  songs = [song, added];
  await service.refresh();
  const updated = updates.at(-1);
  assert.deepEqual(updated.tracks, songs);
  assert.equal(updated.partial, false);
  assert.equal(lookups, 5);
  assert.deepEqual(await service.playlist('42', playlistId), updated);
  assert.equal(lookups, 5);
});

test('QQ Music public source reads can finish while the account directory is still loading', { timeout: 5000 }, async t => {
  const publicId = '1001', privateId = '1002', ownedPublicId = '1003';
  const staleSong = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '已移除的歌曲' });
  const reads = [];
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const directoryStarted = Promise.withResolvers();
  const directoryReady = Promise.withResolvers();
  const account = createQQMusicAccount({
    session: { cookies, async fetch(address) {
      if (!new URL(address).pathname.endsWith('fcg_user_created_diss')) {
        return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
      }
      directoryStarted.resolve();
      await directoryReady.promise;
      return Response.json({ code: 0, data: {
        total: 2, disslist: [
          { tid: privateId, dirid: 10, song_cnt: 1, diss_name: '私有歌单' },
          { tid: ownedPublicId, dirid: 11, song_cnt: 1, diss_name: '账号下的公开歌单' },
        ],
      } });
    } },
    async lookupPlaylist(id, owner) {
      reads.push([id, owner]);
      if (id === privateId && !owner) throw new Error('私有歌单');
      return { id: 'qqmusic-' + id, name: '歌单', tracks: id === ownedPublicId && !owner ? [staleSong] : [song] };
    },
  });
  t.after(() => { directoryReady.resolve(); return account.dispose(); });
  const loading = account.collections(true);
  await directoryStarted.promise;
  const privateList = account.readSourcePlaylist(privateId);
  const ownedList = account.readSourcePlaylist(ownedPublicId, () => true, { confirmDirectory: true, guardBinding: true });
  assert.deepEqual((await account.readSourcePlaylist(publicId)).tracks, [song]);
  assert.equal(reads.some(([id]) => id === ownedPublicId), false, 'a binding read waits before using the public source');
  directoryReady.resolve();
  await loading;
  assert.deepEqual((await privateList).tracks, [song]);
  const bindingSource = await ownedList;
  assert.deepEqual(bindingSource.tracks, [song]);
  assert.deepEqual(reads.filter(([id]) => id === ownedPublicId), [[ownedPublicId, { accountId: '42', dirId: 11 }]]);
  assert.equal(bindingSource.isCurrent(), true);
  const credential = { name: 'qm_keyst', domain: '.qq.com', path: '/', value: 'test' };
  cookies.emit('changed', null, credential, 'overwrite', true);
  assert.equal(bindingSource.isCurrent(), true, 'removing the old cookie during overwrite preserves the snapshot');
  cookies.emit('changed', null, credential, 'explicit', false);
  assert.equal(bindingSource.isCurrent(), true, 'renewing the expiration of the same cookie preserves the snapshot');
  cookies.emit('changed', null, credential, 'overwrite', true);
  cookies.emit('changed', null, { ...credential, value: 'renewed-session' }, 'explicit', false);
  assert.equal(bindingSource.isCurrent(), false, 'a source read cannot be applied after the account session changes');
  const restoredSource = await account.readSourcePlaylist(ownedPublicId, () => true, { guardBinding: true });
  cookies.emit('changed', null, credential, 'explicit', true);
  assert.equal(restoredSource.isCurrent(), false, 'explicit sign-out invalidates a queued update');
});

test('QQ Music playlist links recover private playlists missing from a cached directory', async t => {
  const privateId = '1001', publicId = '1002', missingId = '1003';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let created = false, directoryReads = 0;
  const entries = [];
  const publicError = new Error('Outside the public playlist directory');
  const account = createQQMusicAccount({
    session: { cookies, async fetch(address) {
      const own = new URL(address).pathname.endsWith('fcg_user_created_diss');
      if (own) directoryReads++;
      return Response.json({ code: 0, data: own ? { total: Number(created), disslist: created
        ? [{ tid: privateId, dirid: 10, song_cnt: 1, diss_name: '新私有歌单' }] : [] } : { totaldiss: 0, cdlist: [] } });
    } },
    async lookupPlaylist(id, owner) {
      entries.push([id, owner]);
      if (id === missingId) throw publicError;
      return { id: `qqmusic-${id}`, name: '新歌单', tracks: [song], partial: id === privateId && !owner };
    },
  });
  t.after(() => account.dispose());
  assert.equal((await account.collections()).items.length, 0);
  created = true;
  const publicList = await account.readSourcePlaylist(publicId, undefined, { identifyAccount: true });
  assert.equal(publicList.partial, false);
  assert.equal(publicList.accountPlaylist, undefined);
  assert.equal(directoryReads, 1, 'a complete public read leaves the account directory untouched');
  const linked = await account.readSourcePlaylist(privateId, undefined, { identifyAccount: true });
  assert.deepEqual(linked.tracks, [song]);
  assert.deepEqual(linked.accountPlaylist, { accountId: '42', playlistId: privateId });
  assert.deepEqual(entries.slice(-2), [[privateId, undefined], [privateId, { accountId: '42', dirId: 10 }]]);
  assert.equal(directoryReads, 2);
  assert.equal((await account.readSourcePlaylist(privateId)).accountPlaylist, undefined);
  await assert.rejects(account.readSourcePlaylist(missingId), error => error === publicError);
  assert.equal(directoryReads, 2, 'another miss reuses the recent recovery refresh');
});

test('a QQ Music source read uses the account playlist discovered during a public lookup', { timeout: 5000 }, async t => {
  const playlistId = '1004';
  const oldSong = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '旧曲目' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const publicStarted = Promise.withResolvers();
  const publicReady = Promise.withResolvers();
  let inDirectory = false, waitForDirectory = false;
  const reads = [];
  const account = createQQMusicAccount({
    session: { cookies, async fetch(address) {
      if (!new URL(address).pathname.endsWith('fcg_user_created_diss')) {
        return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
      }
      const disslist = inDirectory ? [{ tid: playlistId, dirid: 11, song_cnt: 1, diss_name: '账号歌单' }] : [];
      return Response.json({ code: 0, data: { total: disslist.length, disslist } });
    } },
    async lookupPlaylist(id, owner) {
      reads.push(owner);
      if (!owner && waitForDirectory) {
        publicStarted.resolve();
        await publicReady.promise;
      }
      return { id: 'qqmusic-' + id, name: '歌单', tracks: owner ? [song] : [oldSong] };
    },
  });
  t.after(() => { publicReady.resolve(); return account.dispose(); });

  await account.collections(true);
  const publicSnapshot = await account.readSourcePlaylist(playlistId, () => true, { confirmDirectory: true, guardBinding: true });
  assert.deepEqual(publicSnapshot.tracks, [oldSong]);
  assert.equal(publicSnapshot.isCurrent(), true);
  waitForDirectory = true;
  const pending = account.readSourcePlaylist(playlistId, () => true, { confirmDirectory: true, guardBinding: true });
  await publicStarted.promise;
  inDirectory = true;
  await account.collections(true);
  assert.equal(publicSnapshot.isCurrent(), false);
  publicReady.resolve();

  const result = await pending;
  assert.deepEqual(reads, [undefined, undefined, { accountId: '42', dirId: 11 }]);
  assert.deepEqual(result.tracks, [song]);
  assert.equal(result.isCurrent(), true);
});

test('QQ Music automatically refreshes an authorized link outside the account directory', async t => {
  const sourceId = '982734567890123456';
  const id = 'qqmusic-' + sourceId;
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const cookies = new EventEmitter();
  let signedIn = true, permitted = true, tracks = [song];
  cookies.get = async () => signedIn ? [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }] : [];
  const accessError = new Error('歌单未公开');
  const reads = [];
  const account = createQQMusicAccount({
    session: { cookies, async fetch(address) {
      const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
      return Response.json({ code: 0, data: created ? { total: 0, disslist: [] } : { totaldiss: 0, cdlist: [] } });
    } },
    async lookupPlaylist(playlistId, owner) {
      assert.equal(playlistId, sourceId);
      reads.push(owner);
      if (!owner || !permitted) throw accessError;
      assert.deepEqual(owner, { accountId: '42' });
      return { id, name: '通过分享链接访问的歌单', tracks };
    },
  });
  t.after(() => account.dispose());
  const read = shouldContinue => account.readSourcePlaylist(sourceId, shouldContinue, { confirmDirectory: true, guardBinding: true });
  const initial = await read();
  assert.equal(initial.isCurrent(), true);
  assert.deepEqual(initial.tracks, [song]);
  assert.deepEqual(reads, [undefined, { accountId: '42' }]);
  let library = saveQQMusicPlaylist(emptyLibrary(), initial);
  const published = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: (_, shouldContinue) => read(shouldContinue),
    updateLibrary: async change => { library = change(library); },
    onSourceRefreshed: (_, result) => published.push(result.tracks),
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  tracks = [song, added];
  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, tracks);
  assert.deepEqual(published, [tracks]);

  permitted = false;
  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, tracks);
  assert.equal(published.length, 1);
  signedIn = false;
  cookies.emit('changed', null, { name: 'qqmusic_key', domain: '.qq.com' });
  assert.equal(initial.isCurrent(), false);
  reads.length = 0;
  await assert.rejects(read(), error => error === accessError);
  assert.deepEqual(reads, [undefined]);
});

test('automatic QQ Music refresh reads an authorized playlist while the account directory is unavailable', async t => {
  const sourceId = '982734567890123456';
  const id = 'qqmusic-' + sourceId;
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const credential = { name: 'qm_keyst', domain: '.qq.com', path: '/', value: 'test' };
  let tracks = [song, added];
  let allowed = true;
  const reads = [];
  const account = createQQMusicAccount({
    session: { cookies, fetch: async () => new Response(null, { status: 502 }) },
    async lookupPlaylist(playlistId, owner) {
      reads.push({ playlistId, owner });
      if (!owner) return { id, name: '过期公开快照', tracks: [song] };
      if (!allowed) throw new Error('账号无权访问歌单');
      cookies.emit('changed', null, credential, 'overwrite', true);
      cookies.emit('changed', null, credential, 'explicit', false);
      return { id, name: '授权歌单', tracks };
    },
  });
  t.after(() => account.dispose());
  let library = saveQQMusicPlaylist(emptyLibrary(), { id, name: '授权歌单', tracks: [song] });
  const published = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: (_, shouldContinue) => account.readSourcePlaylist(sourceId, shouldContinue, { confirmDirectory: true, guardBinding: true }),
    refreshAccount: account.refresh,
    updateLibrary: async change => { library = change(library); },
    onSourceRefreshed: (_, result) => published.push(result.tracks),
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);

  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, [song, added]);
  assert.deepEqual(published, [[song, added]]);

  allowed = false;
  tracks = [];
  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, [song, added]);
  assert.equal(published.length, 1);
  assert.deepEqual(reads, Array.from({ length: 2 }, () => ({ playlistId: sourceId, owner: { accountId: '42' } })));
});

test('a queued QQ Music source snapshot is invalidated when the account directory changes its count or name', async t => {
  const playlistId = '1004';
  const next = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增曲目' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let name = '账号歌单', tracks = [song];
  const account = createQQMusicAccount({
    session: { cookies, async fetch(address) {
      if (!new URL(address).pathname.endsWith('fcg_user_created_diss')) {
        return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
      }
      return Response.json({ code: 0, data: { total: 1, disslist: [
        { tid: playlistId, dirid: 11, song_cnt: tracks.length, diss_name: name },
      ] } });
    } },
    async lookupPlaylist(id) { return { id: 'qqmusic-' + id, name, tracks }; },
  });
  t.after(() => account.dispose());
  const read = () => account.readSourcePlaylist(playlistId, () => true, { guardBinding: true });
  await account.collections(true);
  const original = await read();
  await account.collections(true);
  assert.equal(original.isCurrent(), true, 'an unchanged directory keeps the queued snapshot valid');

  tracks = [...tracks, next];
  await account.collections(true);
  assert.equal(original.isCurrent(), false, 'an older song list cannot be imported once the new count is known');
  const updated = await read();
  assert.deepEqual(updated.tracks, tracks);
  assert.equal(updated.isCurrent(), true);

  name = '新歌单名';
  await account.collections(true);
  assert.equal(updated.isCurrent(), false, 'an older name cannot overwrite an updated binding name');
  assert.equal((await read()).name, name);
});

test('bulk QQ Music sync discards an account result changed before the followed playlist write', async t => {
  const playlistId = '1004';
  const id = 'qqmusic-' + playlistId;
  const original = { id, name: '账号歌单', tracks: [] };
  let library = saveQQMusicPlaylist(emptyLibrary(), original);
  const next = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增曲目' });
  let name = original.name, tracks = [song];
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const account = createQQMusicAccount({
    session: { cookies, async fetch(address) {
      if (!new URL(address).pathname.endsWith('fcg_user_created_diss')) {
        return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
      }
      return Response.json({ code: 0, data: { total: 1, disslist: [
        { tid: playlistId, dirid: 11, song_cnt: tracks.length, diss_name: name },
      ] } });
    } },
    async lookupPlaylist() { return { ...original, name, tracks }; },
  });
  let changeWhileWriting = true;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => assert.fail('The account supplies the requested playlist'),
    refreshAccount: account.refresh,
    guardSourceSnapshot: account.guardSourceSnapshot,
    async updateLibrary(change) {
      if (changeWhileWriting) {
        changeWhileWriting = false;
        name = '更新后的歌单';
        tracks = [next];
        await account.collections(true);
      }
      library = change(library);
    },
  });
  t.after(async () => { await refresh.dispose(); await account.dispose(); });
  assert.equal(await refresh.syncAll(), false);
  assert.deepEqual(library.playlists.find(list => list.id === id), original);
  assert.equal(await refresh.syncAll(), true);
  assert.deepEqual(library.playlists.find(list => list.id === id), { ...original, name: '更新后的歌单', tracks: [next] });
});

test('QQ Music confirms misses from a restored account directory before importing a public snapshot', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kilikili-qqmusic-confirm-directory-'));
  const cacheFilePath = join(root, 'playlists.json');
  const ownedId = '1001', publicId = '1002';
  const staleSong = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '已移除的歌曲' });
  await writeFile(cacheFilePath, JSON.stringify({ version: 1, directory: { accountId: '42', items: [] }, playlists: [] }));
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let directoryReads = 0, offline = true;
  const reads = [];
  const account = createQQMusicAccount({
    cacheFilePath,
    session: { cookies, async fetch(address) {
      if (!new URL(address).pathname.endsWith('fcg_user_created_diss')) {
        return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
      }
      directoryReads++;
      if (offline) throw new Error('账号目录网络暂不可用');
      return Response.json({ code: 0, data: { total: 1, disslist: [{ tid: ownedId, dirid: 10, song_cnt: 1 }] } });
    } },
    async lookupPlaylist(id, owner) {
      reads.push([id, owner]);
      if (offline) return { id: 'qqmusic-' + id, name: '歌单', tracks: [staleSong], partial: true };
      return { id: 'qqmusic-' + id, name: '歌单', tracks: id === ownedId && !owner ? [staleSong] : [song] };
    },
  });
  t.after(async () => { await account.dispose(); await rm(root, { recursive: true, force: true }); });
  const read = id => account.readSourcePlaylist(id, () => true, { confirmDirectory: true });
  assert.deepEqual((await account.collections()).items, []);
  assert.equal(directoryReads, 0);
  await assert.rejects(read(ownedId), /账号目录网络暂不可用/);
  assert.deepEqual(reads, [[ownedId, { accountId: '42' }]], 'an incomplete authenticated read never falls back to the stale public snapshot');
  reads.length = 0;
  offline = false;
  const [owned, external] = await Promise.all([read(ownedId), read(publicId)]);
  assert.deepEqual(owned.tracks, [song]);
  assert.deepEqual(external.tracks, [song]);
  assert.deepEqual(reads.filter(([id]) => id === ownedId), [[ownedId, { accountId: '42', dirId: 10 }]]);
  assert.equal(directoryReads, 2, 'concurrent checks share one directory request after a failed attempt');
  await read(publicId);
  assert.equal(directoryReads, 2, 'a completed directory serves other public reads in the same batch');
});

test('QQ Music refreshes changed unopened playlists and retries a lagging song list after restart', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kilikili-qqmusic-unopened-'));
  const cacheFilePath = join(root, 'playlists.json');
  const changed = '1001', unchanged = '1002';
  const extra = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let count = 1, tracks = [song];
  const calls = [], updates = [];
  const session = { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    return Response.json({ code: 0, data: created ? { total: 2, disslist: [
      { tid: changed, dirid: 10, song_cnt: count }, { tid: unchanged, dirid: 11, song_cnt: 1 },
    ] } : { totaldiss: 0, cdlist: [] } });
  } };
  const open = () => createQQMusicAccount({ session, cacheFilePath, lookupPlaylist: async id => {
    calls.push(id);
    return { id: 'qqmusic-' + id, name: '账号歌单', tracks, partial: false };
  }, onPlaylist: update => updates.push(update) });
  let service = open();
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });

  assert.equal(await service.refresh(), true);
  assert.deepEqual(calls, []);
  count = 2;
  assert.equal(await service.refresh(), false);
  assert.deepEqual(calls, [changed]);
  assert.equal(updates.at(-1).result.partial, true);
  await service.dispose();

  service = open();
  tracks = [song, extra];
  assert.equal(await service.refresh(), true);
  assert.deepEqual(calls, [changed, changed]);
  assert.deepEqual(updates.at(-1).result.tracks, tracks);
  assert.deepEqual((await service.playlist('42', changed)).tracks, tracks);
  assert.deepEqual(calls, [changed, changed]);
});

test('QQ Music promptly checks remaining changed account playlists after the first automatic batch', async t => {
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const ids = Array.from({ length: 10 }, (_, index) => String(1001 + index));
  const changed = new Set(ids.slice(4));
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增歌曲' });
  const reads = new Set(), published = new Map();
  let updated = false, timer;
  const account = createQQMusicAccount({ session: { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    const rows = ids.map((tid, index) => ({ tid, dirid: index + 10, song_cnt: updated && changed.has(tid) ? 2 : 1 }));
    return Response.json({ code: 0, data: created ? { total: rows.length, disslist: rows } : { totaldiss: 0, cdlist: [] } });
  } }, lookupPlaylist: async id => {
    reads.add(id);
    return { id: 'qqmusic-' + id, name: id, tracks: updated && changed.has(id) ? [song, added] : [song] };
  } });
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => emptyLibrary(), updateLibrary: async () => {}, refreshAccount: account.refresh,
    lookup: async () => { throw new Error('No followed public playlists'); },
    onSourceRefreshed: (id, result) => published.set(id, result.tracks),
    setTimer: (run, delay) => { timer = { run, delay }; return timer; }, clearTimer: () => { timer = undefined; },
  });
  t.after(async () => { await refresh.dispose(); await account.dispose(); });

  assert.equal(await account.refresh(), true);
  updated = true;
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.deepEqual(ids.filter(id => !reads.has(id)), ids.slice(8));
  assert.equal(timer.delay, 60_000);

  timer.run();
  await refresh.refreshFollowed();
  for (const id of changed) assert.deepEqual(published.get(id), [song, added]);
});

test('QQ Music rotates through unchanged unopened playlists across restarts without evicting the opened cache', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kilikili-qqmusic-scan-'));
  const cacheFilePath = join(root, 'playlists.json');
  const ids = Array.from({ length: 26 }, (_, index) => String(1001 + index));
  const opened = ids.slice(0, 20);
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const items = ids.map((id, index) => ({ id, name: id, count: index === 24 ? 0 : 1, dirId: 10 + index }));
  await writeFile(cacheFilePath, JSON.stringify({ version: 1, directory: { accountId: '42', items },
    playlists: opened.map(id => ({ id: 'qqmusic-' + id, name: id, tracks: [song] })) }));
  const replacement = normalizeTrack({ url: links.qqMusicSongUrl('0039MnYb0qxYhV'), title: '等量换曲' });
  const calls = [], refreshed = [];
  const session = { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    const rows = items.map(item => ({ tid: item.id, dirid: item.dirId, diss_name: item.name,
      ...(item.id === ids[24] ? {} : { song_cnt: item.count }) }));
    return Response.json({ code: 0, data: created ? { total: rows.length, disslist: rows } : { totaldiss: 0, cdlist: [] } });
  } };
  const open = () => createQQMusicAccount({ session, cacheFilePath, lookupPlaylist: async id => {
    calls.push(id);
    return { id: 'qqmusic-' + id, name: id, tracks: [id === ids[24] ? replacement : song] };
  } });
  let service = open();
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });

  // The current playlist leads, followed and bound sources precede the extra batch.
  service.setVisiblePlaylist('42', opened[3]);
  assert.equal(await service.refresh(undefined, undefined, [opened[8], opened[9]], undefined, 'batch'), true);
  assert.deepEqual(calls.slice(0, 3), [opened[3], opened[8], opened[9]]);
  assert.deepEqual(calls.slice(20), ids.slice(20, 24));
  await service.dispose();

  service = open();
  calls.length = 0;
  assert.equal(await service.refresh(undefined, result => refreshed.push(result), [], undefined, 'batch'), true);
  assert.deepEqual(calls.slice(20), [...ids.slice(24), ...ids.slice(20, 22)]);
  assert.deepEqual(refreshed.find(list => list.id === 'qqmusic-' + ids[24])?.tracks, [replacement],
    'an unopened playlist may contain songs even when its directory entry omitted the count');
  const reads = calls.length;
  for (const id of opened) await service.playlist('42', id);
  assert.equal(calls.length, reads);
});

test('QQ Music retries an unchanged unopened playlist when the network returns', async t => {
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const ids = Array.from({ length: 6 }, (_, index) => String(1001 + index));
  const [failed] = ids;
  const reads = [], published = [];
  let online = false, timer;
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    const rows = ids.map((tid, index) => ({ tid, dirid: index + 10, song_cnt: 1 }));
    return Response.json({ code: 0, data: created ? { total: rows.length, disslist: rows } : { totaldiss: 0, cdlist: [] } });
  } }, lookupPlaylist: async id => {
    reads.push(id);
    if (id === failed && !online) throw new Error('连接已中断');
    return { id: 'qqmusic-' + id, name: id, tracks: [song] };
  } });
  const refresh = createQQMusicRefresh({ loadLibrary: async () => emptyLibrary(), updateLibrary: async () => {},
    lookup: async () => { throw new Error('No followed public playlists'); }, refreshAccount: service.refresh,
    onSourceRefreshed: id => published.push(id),
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  t.after(async () => { await refresh.dispose(); await service.dispose(); });

  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.deepEqual(reads, ids.slice(0, 4));
  assert.equal(published.includes(failed), false);
  assert.equal(timer.delay, 60_000);

  online = true;
  reads.length = 0;
  assert.equal(refresh.retryAfterReconnect(), true);
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(reads.filter(id => id === failed).length, 1);
  assert.equal(reads.includes(ids[4]), false);
  assert.equal(published.includes(failed), true);
  assert.equal(refresh.retryAfterReconnect(), false);
});

test('manual QQ Music sync reads the full account directory and reports an unreadable unopened playlist', async t => {
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const ids = Array.from({ length: 7 }, (_, index) => String(1001 + index));
  const reads = [];
  let failing = true;
  const service = createQQMusicAccount({ session: { cookies, async fetch(address) {
    const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
    const rows = ids.map((tid, index) => ({ tid, dirid: index + 10, diss_name: tid, song_cnt: 1 }));
    return Response.json({ code: 0, data: created ? { total: rows.length, disslist: rows } : { totaldiss: 0, cdlist: [] } });
  } }, lookupPlaylist: async id => {
    reads.push(id);
    if (failing && id === ids.at(-1)) throw new Error('playlist temporarily unavailable');
    return { id: 'qqmusic-' + id, name: id, tracks: [song] };
  } });
  t.after(() => service.dispose());
  const refresh = createQQMusicRefresh({ loadLibrary: async () => emptyLibrary(), updateLibrary: async () => {},
    lookup: async () => { throw new Error('No followed public playlists'); }, refreshAccount: service.refresh });
  t.after(() => refresh.dispose());
  assert.equal(await refresh.syncAll(), false);
  assert.deepEqual(reads, ids);
  failing = false;
  reads.length = 0;
  assert.equal(await refresh.syncAll(), true);
  assert.deepEqual(reads, ids);
});

test('QQ Music directs playlist writes to the signed-in owner and refreshes its directory', async t => {
  const ownedId = '982734567890123456', collectedId = '982734567890123457', createdId = '982734567890123458';
  const cookies = new EventEmitter();
  let account = '42', created = false, deleted = false, title = '旧名称';
  cookies.get = async () => [{ name: 'uin', value: account }, { name: 'qm_keyst', value: 'test' }];
  const writes = [], directories = [], playlistUpdates = [];
  const added = normalizeTrack({ url: links.qqMusicSongUrl('0039MnYb0qxYhV'), title: '新增歌曲' });
  let tracks = [song, added];
  const service = createQQMusicAccount({
    session: { cookies, async fetch(url, options) {
      const request = new URL(url);
      if (request.host === 'c.y.qq.com') {
        if (request.pathname.endsWith('fcg_user_created_diss')) {
          const disslist = [
            ...(!deleted ? [{ tid: ownedId, dirid: 13, diss_name: title, song_cnt: tracks.length }] : []),
            ...(created ? [{ tid: createdId, dirid: 14, diss_name: '新歌单' }] : []),
          ];
          return Response.json({ code: 0, data: { total: disslist.length, disslist } });
        }
        return Response.json({ code: 0, data: { totaldiss: 1, cdlist: [{ dissid: collectedId, dirid: 7, dissname: '收藏歌单' }] } });
      }
      assert.equal(request.origin, 'https://u.y.qq.com');
      assert.equal(options.credentials, 'include');
      assert.equal(options.redirect, 'error');
      const { comm, req } = JSON.parse(options.body);
      assert.equal(comm.uin, account);
      const response = data => Response.json({ code: 0, req: { code: 0, data } });
      if (req.method === 'uniform_get_Dissinfo') {
        assert.equal(req.param.dirid, 13);
        return response({ code: 0, dirinfo: { id: ownedId, dirid: 13, desc: '简介', picurl: '封面', picurl2: '',
          tag: [{ id: 10 }], dir_show: 2 } });
      }
      assert.equal(req.module, 'music.musicasset.PlaylistBaseWrite');
      writes.push(req.method);
      if (req.method === 'EditPlaylist') {
        assert.deepEqual(req.param, { dirId: 13, mask: 95, dirNewName: '改名', dirNewDesc: '简介',
          dirNewPicUrl: '封面', dirNewPicUrl2: '', dirNewtaglist: '10', dirShow: 2 });
        title = req.param.dirNewName;
      } else if (req.method === 'AddPlaylist') {
        assert.equal(req.param.dirName, '新歌单');
        created = true;
      } else {
        assert.equal(req.method, 'DelPlaylist');
        assert.equal(req.param.dirId, 13);
        deleted = true;
      }
      return response({ retCode: 0, result: { tid: req.method === 'AddPlaylist' ? createdId : ownedId } });
    } }, onChange() {}, onDirectory: result => directories.push(result),
    lookupPlaylist: async id => ({ id: 'qqmusic-' + id, name: '旧名称', tracks, partial: false }),
    onPlaylist: ({ result }) => playlistUpdates.push(result),
  });
  t.after(() => service.dispose());

  const initial = await service.collections();
  assert.deepEqual(initial.items.map(item => [item.id, item.canManage, item.dirId]), [
    [ownedId, true, undefined], [collectedId, false, undefined],
  ]);
  await assert.rejects(service.managePlaylist({ account, operation: 'delete', id: collectedId }), /自建歌单/);
  assert.deepEqual(await service.managePlaylist({ account, operation: 'create', name: '新歌单' }), { refreshed: true, createdId });
  await service.playlist(account, ownedId);
  assert.deepEqual(await service.managePlaylist({ account, operation: 'rename', id: ownedId, name: '改名' }), { refreshed: true });
  assert.equal(directories.at(-1).items.find(item => item.id === ownedId).name, '改名');
  tracks = [added, song];
  await service.refresh();
  assert.deepEqual(playlistUpdates.at(-1), { id: 'qqmusic-' + ownedId, name: '改名', tracks, partial: false });
  tracks = [added];
  await service.refresh();
  assert.deepEqual(playlistUpdates.at(-1).tracks, tracks);
  assert.deepEqual(await service.managePlaylist({ account, operation: 'delete', id: ownedId }), { refreshed: true });
  assert.deepEqual(directories.at(-1).items.map(item => item.id), [createdId, collectedId]);
  account = '43';
  await assert.rejects(service.managePlaylist({ account: '42', operation: 'delete', id: createdId }), /账号已变化/);
  assert.deepEqual(writes, ['AddPlaylist', 'EditPlaylist', 'DelPlaylist']);
});

test('signed-in QQ Music playback applies the account session only to the official playback endpoint', async () => {
  const privateId = '982734567890123456';
  const service = createQQMusic({ links, normalizeTrack, maxTracks: 25, accountId: async () => '42',
    fetch: async () => { throw new Error('signed-in playback should use the configured session'); },
    fetchAccount: async (address, options) => {
      const target = new URL(address);
      assert.equal(options.credentials, 'include');
      assert.equal(options.redirect, 'error');
      if (target.hostname === 'c.y.qq.com') {
        return new Response(`{"code":0,"cdlist":[{"disstid":${privateId},"songlist":[]}]}`);
      }
      assert.equal(target.origin, 'https://u.y.qq.com');
      const body = JSON.parse(target.searchParams.get('data'));
      assert.equal(body.req.param.loginflag, 1);
      assert.equal(body.req.param.uin, '42');
      return Response.json({ code: 0, req: { code: 0, data: {
        midurlinfo: [{ songmid: id, purl: 'C400audio.m4a?vkey=abc' }], sip: ['https://aqqmusic.tc.qq.com/'],
      } } });
    } });
  assert.equal((await service.lookup(links.qqMusicPlaylistUrl(`qqmusic-${privateId}`))).id, `qqmusic-${privateId}`);
  assert.deepEqual((await service.resolvePlayback(id)).sources, ['https://aqqmusic.tc.qq.com/C400audio.m4a?vkey=abc']);
});

test('QQ Music verifies the destination before removing source songs and publishes refreshed playlists', async t => {
  const source = '101', target = '102', collected = '103';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const tracks = new Map([[source, [song]], [target, []], [collected, [song]]]);
  let ignoreAdd = true;
  const writes = [], published = [];
  const service = createQQMusicAccount({
    session: { cookies, async fetch(address, options) {
      const request = new URL(address);
      if (request.host === 'c.y.qq.com') {
        if (request.pathname.endsWith('fcg_user_created_diss')) return Response.json({
          code: 0, data: { total: 2, disslist: [{ tid: source, dirid: 10 }, { tid: target, dirid: 11 }] },
        });
        return Response.json({ code: 0, data: { totaldiss: 1, cdlist: [{ dissid: collected, dirid: 12 }] } });
      }
      const { req } = JSON.parse(options.body);
      assert.equal(req.module, 'music.musicasset.PlaylistDetailWrite');
      assert.deepEqual(req.param.v_songInfo, [{ songId: 2048, songType: 0 }]);
      const id = req.param.dirId === 10 ? source : target;
      writes.push([req.method, id]);
      if (req.method === 'AddSonglist' && !ignoreAdd) tracks.set(id, [song]);
      if (req.method === 'DelSonglist') tracks.set(id, []);
      return Response.json({ code: 0, req: { code: 0, data: { retCode: 0, result: { dirId: req.param.dirId, tid: id } } } });
    } },
    lookupPlaylist: async (id, owner) => {
      assert.deepEqual(owner, { accountId: '42', dirId: id === source ? 10 : 11 });
      return { id: 'qqmusic-' + id, tracks: tracks.get(id), name: id };
    },
    lookupTrackReference: async url => ({ url, songId: 2048, songType: 0 }),
    onPlaylist: result => published.push([result.playlistId, result.result.tracks]),
    onChange() {},
  });
  t.after(() => service.dispose());
  const input = { account: '42', id: source, target, urls: [url] };
  await assert.rejects(service.changeTracks({ ...input, target: collected, operation: 'move' }), /自建歌单/);
  const first = await service.changeTracks({ ...input, operation: 'move' });
  assert.match(first.warning, /原歌单已保留/);
  assert.deepEqual(writes, [['AddSonglist', target]]);
  assert.deepEqual(tracks.get(source), [song]);
  ignoreAdd = false;
  const sourceId = 'qqmusic-' + source, targetId = 'qqmusic-' + target;
  let library = saveQQMusicPlaylist(emptyLibrary(), { id: sourceId, name: source, tracks: [song] });
  library = saveQQMusicPlaylist(library, { id: targetId, name: target, tracks: [] });
  let libraryWrites = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => assert.fail('Account edits must reuse their refreshed playlists'),
    updateLibrary: async change => { libraryWrites++; library = change(library); },
  });
  t.after(() => refresh.dispose());
  assert.deepEqual(await refresh.syncAccount(onPlaylist => service.changeTracks({ ...input, operation: 'move' }, false, onPlaylist),
    { ids: [source, target] }), {});
  assert.equal(libraryWrites, 1, 'both copies are committed in one library update');
  assert.deepEqual(library.playlists.find(item => item.id === sourceId).tracks, []);
  assert.deepEqual(library.playlists.find(item => item.id === targetId).tracks, [song]);
  assert.deepEqual(writes.slice(1), [['AddSonglist', target], ['DelSonglist', source]]);
  assert.deepEqual(new Map(published.slice(-2)), new Map([[source, []], [target, [song]]]));
  assert.deepEqual(await service.changeTracks({ ...input, operation: 'add' }), {});
  assert.deepEqual(await service.changeTracks({ ...input, operation: 'del' }), {});
  assert.deepEqual(writes.slice(-2), [['AddSonglist', source], ['DelSonglist', source]]);
});

test('QQ Music keeps the last complete account playlist when a confirmed edit is followed by an outage', async t => {
  const playlistId = '101', account = '42';
  const added = normalizeTrack({ url: links.qqMusicSongUrl('0039MnYb0qxYhV'), title: '新增歌曲' });
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: account }, { name: 'qm_keyst', value: 'test' }];
  let tracks = [song], offline = false, verifiedWrite = false;
  const published = [];
  const service = createQQMusicAccount({
    session: { cookies, async fetch(address, options) {
      const request = new URL(address);
      if (offline) throw new Error('offline');
      if (request.host === 'c.y.qq.com') {
        return request.pathname.endsWith('fcg_user_created_diss')
          ? Response.json({ code: 0, data: { total: 1, disslist: [{ tid: playlistId, dirid: 10, song_cnt: tracks.length }] } })
          : Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
      }
      const { req } = JSON.parse(options.body);
      assert.equal(req.method, 'AddSonglist');
      tracks = [...tracks, added];
      return Response.json({ code: 0, req: { code: 0, data: { retCode: 0, result: { dirId: 10, tid: playlistId } } } });
    } },
    lookupPlaylist: async id => {
      if (offline) throw new Error('offline');
      if (tracks.length === 2 && !verifiedWrite) {
        verifiedWrite = true;
        offline = true;
      }
      return { id: 'qqmusic-' + id, name: '私有歌单', tracks };
    },
    lookupTrackReference: async url => ({ url, songId: 2048, songType: 0 }),
  });
  t.after(() => service.dispose());

  assert.deepEqual((await service.playlist(account, playlistId)).tracks, [song]);
  assert.deepEqual(await service.changeTracks({ account, id: playlistId, operation: 'add', urls: [added.url] },
    false, result => published.push(result)), {});
  const fallback = await service.playlist(account, playlistId);
  assert.equal(fallback.partial, true);
  assert.deepEqual(fallback.tracks, [song]);
  assert.deepEqual(published, []);

  offline = false;
  assert.equal(await service.refresh(() => true, result => published.push(result)), true);
  assert.deepEqual((await service.playlist(account, playlistId)).tracks, [song, added]);
  assert.deepEqual(published.at(-1).tracks, [song, added]);
});

test('QQ Music edits up to 500 songs in batches and keeps the source intact after a failed destination batch', async t => {
  const source = '101', target = '102';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const songs = Array.from({ length: 500 }, (_, index) =>
    normalizeTrack({ url: links.qqMusicSongUrl(String(index + 1).padStart(14, '0')) }));
  const references = new Map(songs.map((track, index) => [track.url, { songId: index + 1, songType: 0 }]));
  const sourceIds = new Set(songs.map((_, index) => index + 1)), targetIds = new Set();
  const writes = [];
  let failSecond = true, verifiedDestination;
  const service = createQQMusicAccount({
    session: { cookies, async fetch(address, options) {
      if (new URL(address).hostname === 'c.y.qq.com') {
        const created = new URL(address).pathname.endsWith('fcg_user_created_diss');
        return Response.json({ code: 0, data: created ? { total: 2, disslist: [
          { tid: source, dirid: 10, song_cnt: sourceIds.size }, { tid: target, dirid: 11, song_cnt: targetIds.size },
        ] } : { totaldiss: 0, cdlist: [] } });
      }
      const { req } = JSON.parse(options.body);
      const { dirId, v_songInfo: batch } = req.param;
      writes.push([req.method, dirId, batch.length]);
      if (failSecond && writes.length === 2) return Response.json({ code: 0, req: { code: 0, data: { retCode: 1 } } });
      const contents = dirId === 10 ? sourceIds : targetIds;
      for (const { songId } of batch) {
        if (req.method === 'AddSonglist') contents.add(songId);
        else {
          assert.equal(verifiedDestination, true);
          contents.delete(songId);
        }
      }
      return Response.json({ code: 0, req: { code: 0, data: { retCode: 0 } } });
    } },
    lookupPlaylist: async id => {
      const contents = id === source ? sourceIds : targetIds;
      if (id === target && contents.size === songs.length) verifiedDestination = true;
      return { id: 'qqmusic-' + id, name: id, tracks: [...contents].map(songId => songs[songId - 1]), songReferences: references };
    },
    lookupTrackReference: async () => assert.fail('Use the references returned by the source playlist'),
  });
  t.after(() => service.dispose());
  const input = { account: '42', id: source, target, urls: songs.map(track => track.url) };
  await assert.rejects(service.changeTracks({ ...input, operation: 'move', urls: [...input.urls, url] }), /1–500/);
  const first = await service.changeTracks({ ...input, operation: 'move' });
  assert.match(first.warning, /原歌单已保留/);
  assert.deepEqual(writes, [['AddSonglist', 11, 100], ['AddSonglist', 11, 100]]);
  assert.equal(sourceIds.size, 500);
  assert.equal(targetIds.size, 100);

  failSecond = false;
  writes.length = 0;
  assert.deepEqual(await service.changeTracks({ ...input, operation: 'move' }), {});
  assert.deepEqual(writes, [
    ...Array.from({ length: 4 }, () => ['AddSonglist', 11, 100]),
    ...Array.from({ length: 5 }, () => ['DelSonglist', 10, 100]),
  ]);
  assert.equal(sourceIds.size, 0);
  assert.equal(targetIds.size, 500);
});

test('QQ Music cleanup rechecks availability and deletes by the fresh owner playlist reference', async t => {
  const id = '101';
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  let tracks = [song], restricted = true, hasReference = false;
  const writes = [];
  const service = createQQMusicAccount({
    session: { cookies, async fetch(address, options) {
      if (new URL(address).host === 'c.y.qq.com') {
        if (address.includes('fcg_user_created_diss')) return Response.json({
          code: 0, data: { total: 1, disslist: [{ tid: id, dirid: 10 }] },
        });
        return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
      }
      const { req } = JSON.parse(options.body);
      writes.push(req.param.v_songInfo);
      assert.equal(req.method, 'DelSonglist');
      tracks = [];
      return Response.json({ code: 0, req: { code: 0, data: { retCode: 0, result: { dirId: 10, tid: id } } } });
    } },
    lookupPlaylist: async (_, owner, includeReferences) => {
      assert.deepEqual(owner, { accountId: '42', dirId: 10 });
      const songReferences = includeReferences && hasReference ? new Map([[url, { songId: 123, songType: 2 }]]) : undefined;
      return { id: `qqmusic-${id}`, tracks, name: '歌单', partial: false, songReferences };
    },
    lookupTrackReference: async () => assert.fail('An unavailable song cannot supply a public reference'),
    checkTracks: async () => [{ url, status: restricted ? 'unknown' : 'invalid' }],
    onChange() {},
  });
  t.after(() => service.dispose());
  const input = { account: '42', id, operation: 'del', urls: [url] };
  await assert.rejects(service.changeTracks(input, true), /重新检查/);
  restricted = false;
  await assert.rejects(service.changeTracks(input, true), /无法移除/);
  assert.deepEqual(writes, []);
  hasReference = true;
  assert.deepEqual(await service.changeTracks(input, true), { count: 1 });
  assert.deepEqual(writes, [[{ songId: 123, songType: 1 }]]);
  assert.deepEqual((await service.playlist('42', id)).tracks, []);
});

test('QQ Music reorders an entire owned playlist and only publishes a verified result', async t => {
  const playlistId = '982734567890123456';
  const otherId = '982734567890123457';
  const second = normalizeTrack({ url: links.qqMusicSongUrl('000bIM8N4OJ4eR'), title: '第二首' });
  const third = normalizeTrack({ url: links.qqMusicSongUrl('000RJlLm22LrgT'), title: '第三首' });
  const original = [song, second, third];
  let tracks = original;
  const references = new Map([
    [song.url, { songId: 10, songType: 1 }],
    [second.url, { songId: 20, songType: 111 }],
    [third.url, { songId: 30, songType: 3 }],
  ]);
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const writes = [], updates = [];
  let directoryCount = 3, applyOrder = false;
  const service = createQQMusicAccount({
    session: { cookies, async fetch(address, options) {
      if (address.includes('fcg_user_created_diss')) return Response.json({
        code: 0, data: { total: 1, disslist: [{ tid: playlistId, dirid: 10, song_cnt: directoryCount }] },
      });
      if (new URL(address).hostname === 'c.y.qq.com') return Response.json({
        code: 0, data: { totaldiss: 1, cdlist: [{ tid: otherId }] },
      });
      const { req } = JSON.parse(options.body);
      assert.equal(req.module, 'music.musicasset.PlaylistDetailWrite');
      assert.equal(req.method, 'SeqSonglist');
      assert.ok(options.body.includes(`"tid":${playlistId}`));
      assert.equal(req.param.dirId, 10);
      writes.push(req.param.v_songPair);
      if (applyOrder) tracks = [third, song, second];
      return Response.json({ code: 0, req: { code: 0, data: { retCode: 0 } } });
    } },
    lookupPlaylist: async (id, owner, includeReferences) => {
      assert.equal(id, playlistId);
      assert.deepEqual(owner, { accountId: '42', dirId: 10 });
      return { id: 'qqmusic-' + playlistId, name: '歌单', tracks, partial: false,
        ...(includeReferences ? { songReferences: references } : {}) };
    },
    onPlaylist: update => updates.push(update),
  });
  t.after(() => service.dispose());
  const input = { account: '42', id: playlistId, from: third.url, target: song.url, after: false };
  await service.playlist('42', playlistId);
  await assert.rejects(service.reorderTracks({ ...input, id: otherId }), /自建歌单/);
  directoryCount = 4;
  await assert.rejects(service.reorderTracks(input), /未完整读取/);
  directoryCount = 3;
  const reference = references.get(second.url);
  references.set(second.url, { songId: 10, songType: 0 });
  await assert.rejects(service.reorderTracks(input), /重复的曲目编号/);
  references.delete(second.url);
  await assert.rejects(service.reorderTracks(input), /未返回完整的曲目编号/);
  references.set(second.url, reference);
  assert.equal(writes.length, 0);
  assert.match((await service.reorderTracks(input)).warning, /尚未确认新顺序/);
  assert.deepEqual(updates, []);
  assert.deepEqual((await service.playlist('42', playlistId)).tracks, original);
  applyOrder = true;
  assert.deepEqual(await service.reorderTracks(input), {});
  const expected = [{ songId: 30, songType: 1 }, { songId: 10, songType: 0 }, { songId: 20, songType: 111 }];
  assert.deepEqual(writes, [expected, expected]);
  assert.deepEqual(updates.map(update => update.result.tracks), [[third, song, second]]);
  assert.deepEqual((await service.playlist('42', playlistId)).tracks, [third, song, second]);
});

test('QQ Music completes truncated playlist reads and preserves saved songs if pages drift or repeat', async () => {
  const playlistId = '982734567890123456';
  const address = links.qqMusicPlaylistUrl('qqmusic-' + playlistId);
  const second = '000bIM8N4OJ4eR';
  let changed = false, legacyEmpty = false, repeat = false;
  const offsets = [];
  const service = createQQMusic({ links, normalizeTrack, maxTracks: 25, fetch: async target => {
    const request = new URL(target);
    if (request.hostname === 'c.y.qq.com') {
      if (legacyEmpty) return Response.json({ code: 0 });
      const rows = repeat ? `{"songmid":"${id}"},{"songmid":"${id}"}` : `{"songmid":"${id}"}`;
      return new Response(`{"code":0,"cdlist":[{"disstid":${playlistId},"dissname":"原始歌单","songnum":2,"songlist":[${rows}]}]}`);
    }
    assert.equal(request.origin, 'https://u.y.qq.com');
    const data = request.searchParams.get('data');
    assert.ok(data.includes(`"disstid":${playlistId}`), 'the exact numeric ID is sent');
    const { song_begin: offset } = JSON.parse(data).list.param;
    offsets.push(offset);
    return new Response(`{"code":0,"list":{"code":0,"data":{"code":0,"dirinfo":{"id":${playlistId},"title":"完整歌单"},
      "total_song_num":${offset && changed ? 3 : 2},"songlist":[{"mid":"${offset && !repeat ? second : id}"}],"hasmore":${offset ? 0 : 1}}}}`);
  } });
  const complete = await service.lookup(address);
  assert.deepEqual(offsets, [0, 1]);
  assert.equal(complete.partial, false);
  assert.deepEqual(complete.tracks.map(track => track.url), [url, links.qqMusicSongUrl(second)]);
  changed = true;
  const partial = await service.lookup(address);
  assert.equal(partial.partial, true);
  assert.deepEqual(partial.tracks.map(track => track.url), [url]);
  legacyEmpty = true;
  await assert.rejects(service.lookup(address), /无法读取 QQ 音乐歌单/);
  changed = false;
  assert.deepEqual(await service.lookup(address), complete);
  legacyEmpty = false;
  repeat = true;
  offsets.length = 0;
  const library = saveQQMusicPlaylist(emptyLibrary(), complete);
  const repeated = await service.lookup(address);
  assert.deepEqual(offsets, [0, 1], 'a repeated row in an otherwise full legacy response triggers pagination');
  assert.equal(repeated.partial, true);
  assert.deepEqual(repeated.tracks.map(track => track.url), [url]);
  assert.equal(saveQQMusicPlaylist(library, repeated, true), library);
  repeat = false;
  assert.deepEqual(await service.lookup(address), complete);
});

test('QQ Music reads every private playlist page in the signed-in owner directory', async () => {
  const playlistId = '982734567890123456';
  const dirId = 13;
  const second = '000bIM8N4OJ4eR';
  const offsets = [];
  let wrongDirectory = false;
  const qq = createQQMusic({ links, normalizeTrack, maxTracks: 25,
    fetch: async () => assert.fail('A private playlist must use the signed-in session'),
    fetchAccount: async (address, options) => {
      const request = new URL(address);
      assert.equal(request.origin, 'https://u.y.qq.com');
      assert.equal(options.credentials, 'include');
      const { comm, list } = JSON.parse(request.searchParams.get('data'));
      assert.equal(comm.uin, '42');
      const offset = list.param.song_begin;
      if (!wrongDirectory) {
        assert.equal(list.param.dirid, dirId);
        assert.equal(list.param.optype, 3);
      }
      offsets.push(offset);
      return new Response(`{"code":0,"list":{"code":0,"data":{"code":0,
        "dirinfo":{"id":${playlistId},"dirid":${wrongDirectory && offset ? 14 : dirId},"dir_show":2,"title":"私有歌单"},
        "total_song_num":2,"songlist":[{"mid":"${offset ? second : id}","id":${offset ? 200 : 100},"type":${offset ? 3 : 0}}],"hasmore":${offset ? 0 : 1}}}}`);
    },
  });
  const owner = { accountId: '42', dirId };
  const result = await qq.lookupPlaylist(playlistId, owner);
  assert.equal(result.name, '私有歌单');
  assert.deepEqual(result.tracks.map(track => track.url), [url, links.qqMusicSongUrl(second)]);
  assert.equal(result.partial, false);
  assert.deepEqual(offsets, [0, 1]);
  assert.equal(result.songReferences, undefined);
  const editable = await qq.lookupPlaylist(playlistId, owner, true);
  assert.deepEqual(editable.songReferences.get(links.qqMusicSongUrl(second)), { songId: 200, songType: 3 });
  wrongDirectory = true;
  await assert.rejects(qq.lookupPlaylist(playlistId, owner), /无法读取 QQ 音乐歌单/);
});

test('QQ Music account refresh retries by exact playlist ID when the owner directory keeps returning the old songs', async t => {
  const playlistId = '982734567890123456';
  const alternate = '000bIM8N4OJ4eR';
  const routes = [];
  let directoryCount = 1, byIdCount = 1;
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const session = { cookies, async fetch(address) {
    const request = new URL(address);
    if (request.pathname.endsWith('fcg_user_created_diss')) return Response.json({ code: 0, data: {
      total: 1, disslist: [{ tid: playlistId, dirid: 13, song_cnt: directoryCount, diss_name: '私有歌单' }],
    } });
    if (request.pathname.endsWith('fcg_get_profile_order_asset.fcg')) return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
    const data = request.searchParams.get('data');
    const { comm, list: { param } } = JSON.parse(data);
    assert.equal(comm.uin, '42');
    const byDirectory = param.dirid === 13;
    if (!byDirectory) assert.ok(data.includes('"disstid":' + playlistId));
    routes.push(byDirectory ? 'directory' : 'id');
    const count = byDirectory ? 1 : byIdCount;
    return Response.json({ code: 0, list: { code: 0, data: {
      code: 0, dirinfo: { id: playlistId, ...(byDirectory ? { dirid: 13 } : {}), title: '私有歌单' },
      total_song_num: count, songlist: [{ mid: id }, ...(count === 2 ? [{ mid: alternate }] : [])], hasmore: 0,
    } } });
  } };
  const qq = createQQMusic({ links, normalizeTrack, fetch: async () => assert.fail('Private lookup must stay signed in'),
    fetchAccount: session.fetch });
  const account = createQQMusicAccount({ session, lookupPlaylist: qq.lookupPlaylist });
  t.after(() => account.dispose());

  assert.deepEqual((await account.playlist('42', playlistId, true)).tracks.map(track => track.url), [url]);
  assert.deepEqual(routes.splice(0), ['directory']);
  directoryCount = 2;
  await account.collections(true);
  const stale = await account.playlist('42', playlistId, true);
  assert.equal(stale.partial, true);
  assert.deepEqual(stale.tracks.map(track => track.url), [url]);
  assert.deepEqual(routes.splice(0), ['directory', 'id']);

  byIdCount = 2;
  let library = saveQQMusicPlaylist(emptyLibrary(), { ...stale, partial: false });
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => assert.fail('The automatic refresh should use the complete account result'),
    updateLibrary: async change => { library = change(library); },
    refreshAccount: account.refresh,
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  const expected = [url, links.qqMusicSongUrl(alternate)];
  assert.deepEqual(library.playlists.find(list => list.id === 'qqmusic-' + playlistId).tracks.map(track => track.url), expected);
  assert.deepEqual((await account.playlist('42', playlistId)).tracks.map(track => track.url), expected);
  assert.deepEqual(routes, ['directory', 'id']);
});

test('QQ Music rejects an expired session while refreshing an account playlist', async t => {
  const ownId = '1001', collectedId = '1002';
  const expiresAt = new Map();
  let releaseReply;
  const cookies = new EventEmitter();
  let accountId = '42', changeCount = 0;
  cookies.get = async () => [{ name: 'uin', value: accountId }, { name: 'qm_keyst', value: 'test' }];
  const session = { cookies, async fetch(address) {
    const request = new URL(address);
    if (request.pathname.endsWith('fcg_user_created_diss')) return Response.json({ code: 0, data: {
      total: 1, disslist: [{ tid: ownId, dirid: 12, song_cnt: 2 }] } });
    if (request.pathname.endsWith('fcg_get_profile_order_asset.fcg')) return Response.json({ code: 0, data: {
      totaldiss: 1, cdlist: [{ dissid: collectedId, songnum: 2 }] } });
    if (request.hostname === 'c.y.qq.com') throw new Error('Account playlists require the signed-in playlist endpoint');
    const { comm, list: { param } } = JSON.parse(request.searchParams.get('data'));
    assert.equal(comm.uin, accountId);
    const listId = param.dirid ? ownId : param.disstid.toString();
    const index = param.song_begin;
    if (expiresAt.get(listId) === index) {
      if (releaseReply) await releaseReply();
      return Response.json(index ? { code: 0, list: { code: 1000 } } : { code: 1000 });
    }
    return Response.json({ code: 0, list: { code: 0, data: { code: 0, dirinfo: { id: listId, dirid: 12 },
      total_song_num: 2, songlist: [{ mid: index ? '000bIM8N4OJ4eR' : id }], hasmore: index ? 0 : 1 } } });
  } };
  const qq = createQQMusic({ links, normalizeTrack, maxTracks: 25, fetch: session.fetch, fetchAccount: session.fetch });
  const service = createQQMusicAccount({ session, lookupPlaylist: qq.lookupPlaylist, onChange: () => changeCount++ });
  t.after(() => service.dispose());

  await service.playlist('42', ownId);
  expiresAt.set(ownId, 1);
  await assert.rejects(service.playlist('42', ownId, true), /QQ 音乐登录已失效/);
  assert.equal((await service.account()).profile, null);
  assert.deepEqual(await service.collections(), { accountId: '', items: [] });
  assert.equal(changeCount, 1);

  const credential = { name: 'qm_keyst', domain: '.qq.com', path: '/', value: 'test' };
  cookies.emit('changed', null, credential, 'overwrite', true);
  cookies.emit('changed', null, credential, 'explicit', false);
  await service.playlist('42', collectedId);
  expiresAt.set(collectedId, 0);
  const requested = Promise.withResolvers(), response = Promise.withResolvers();
  releaseReply = () => { requested.resolve(); return response.promise; };
  const oldRequest = service.playlist('42', collectedId, true);
  await requested.promise;
  accountId = '43';
  cookies.emit('changed', null, { name: 'qm_keyst', domain: '.qq.com' });
  response.resolve();
  await assert.rejects(oldRequest, /QQ 音乐账号已变化/);
  assert.equal((await service.account()).profile.id, '43');
  releaseReply = undefined;
  await assert.rejects(service.playlist('43', collectedId, true), /QQ 音乐登录已失效/);
  assert.equal((await service.account()).profile, null);
});

test('QQ Music verifies an empty legacy playlist before an automatic refresh can clear saved tracks', async () => {
  const id = '7707261125', savedId = 'qqmusic-' + id;
  let confirmed = false;
  const qq = createQQMusic({ links, normalizeTrack, maxTracks: 25, fetch: async address => {
    if (new URL(address).hostname === 'c.y.qq.com') {
      return Response.json({ code: 0, cdlist: [{ disstid: id, songnum: 0, songlist: [] }] });
    }
    return Response.json({ code: 0, list: { code: confirmed ? 0 : 80120, data: { code: 0,
      dirinfo: { id, title: '歌单' }, total_song_num: 0, songlist: [], hasmore: 0 } } });
  } });
  const library = saveQQMusicPlaylist(emptyLibrary(), { id: savedId, name: '歌单', tracks: [song] });
  const refresh = async () => saveQQMusicPlaylist(library, await qq.lookupPlaylist(id), true);
  assert.deepEqual((await refresh()).playlists[1].tracks, [song]);
  confirmed = true;
  assert.deepEqual((await refresh()).playlists[1].tracks, []);
});

test('QQ Music refreshes and edits private Liked Songs without exposing playlist deletion or rename', async t => {
  const liked = '982734567890123456';
  const directoryId = links.QQ_MUSIC_LIKED_DIRECTORY_ID;
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'uin', value: '42' }, { name: 'qm_keyst', value: 'test' }];
  const reads = [];
  const first = { mid: id, name: '收藏歌曲', id: 10, type: 1 };
  const second = { mid: '000bIM8N4OJ4eR', name: '新增收藏', id: 20, type: 1 };
  let tracks = [first];
  let emptyReply = false, simulateStaleDelete = false;
  const qq = createQQMusic({ links, normalizeTrack, maxTracks: 100,
    fetch: async () => assert.fail('This playlist requires the signed-in account'),
    fetchAccount: async (address, options) => {
      assert.equal(options.credentials, 'include');
      const { comm, list } = JSON.parse(new URL(address).searchParams.get('data'));
      assert.equal(comm.uin, '42');
      assert.equal(list.param.dirid, directoryId);
      assert.equal(list.param.optype, 3);
      reads.push(list.param.song_begin);
      const songs = emptyReply ? [] : tracks;
      return Response.json({ code: 0, list: { code: 0, data: { code: 0, dirinfo: { id: liked, dirid: directoryId, title: '我喜欢' },
        total_song_num: songs.length, songlist: songs, hasmore: 0 } } });
    },
  });
  const updates = [], writes = [];
  const service = createQQMusicAccount({ session: { cookies, async fetch(address, options) {
    if (new URL(address).pathname.endsWith('fcg_user_created_diss')) {
      return Response.json({ code: 0, data: { total: 1, disslist: [{ tid: liked, dirid: directoryId, song_cnt: tracks.length, diss_name: '我喜欢' }] } });
    }
    if (options.method === 'POST') {
      const { req } = JSON.parse(options.body);
      assert.equal(req.module, 'music.musicasset.PlaylistDetailWrite');
      assert.equal(req.param.dirId, directoryId);
      assert.equal(req.param.tid, 0);
      assert.equal(req.param.bFmtUtf8, true);
      assert.deepEqual(req.param.v_songInfo, [{ songId: 10, songType: 0 }]);
      writes.push(req.method);
      if (req.method === 'AddSonglist') tracks = [...tracks, first];
      else if (simulateStaleDelete) emptyReply = true;
      else tracks = tracks.filter(track => track.mid !== first.mid);
      return Response.json({ code: 0, req: { code: 0, data: { retCode: 0 } } });
    }
    return Response.json({ code: 0, data: { totaldiss: 0, cdlist: [] } });
  } }, lookupPlaylist: qq.lookupPlaylist, lookupTrackReference: async url => ({ url, songId: 10, songType: 1 }),
  checkTracks: async () => [{ url, status: 'invalid' }],
  onPlaylist: update => updates.push(update) });
  t.after(() => service.dispose());

  assert.deepEqual((await service.collections()).items, [{ id: liked, name: '我喜欢', count: 1, canManage: false, canEditTracks: true }]);
  assert.deepEqual((await service.playlist('42', liked)).tracks.map(track => track.url), [url]);
  tracks = [...tracks, second];
  await service.refresh();
  assert.deepEqual(reads, [0, 0]);
  assert.equal(updates.at(-1).result.tracks.at(-1).title, '新增收藏');
  emptyReply = true;
  const incomplete = await service.playlist('42', liked, true);
  assert.equal(incomplete.partial, true);
  assert.equal(incomplete.tracks.length, 2);
  await assert.rejects(service.managePlaylist({ account: '42', operation: 'delete', id: liked }), /只能修改.*自建歌单/);
  const input = { account: '42', id: liked, operation: 'del', urls: [url] };
  await assert.rejects(service.changeTracks(input), /未完整读取「我喜欢」/);
  assert.deepEqual(writes, []);
  emptyReply = false;
  simulateStaleDelete = true;
  assert.ok((await service.changeTracks(input)).warning);
  assert.equal(updates.at(-1).result.tracks.length, 2);
  simulateStaleDelete = false;
  emptyReply = false;
  assert.deepEqual(await service.changeTracks(input), {});
  assert.deepEqual(updates.at(-1).result.tracks.map(track => track.title), [second.name]);
  assert.deepEqual(await service.changeTracks({ ...input, operation: 'add' }), {});
  assert.deepEqual(updates.at(-1).result.tracks.map(track => track.title), [second.name, first.name]);
  tracks = [first];
  assert.deepEqual(await service.changeTracks(input, true), { count: 1 });
  assert.deepEqual(updates.at(-1).result.tracks, []);
  assert.deepEqual(writes, ['DelSonglist', 'DelSonglist', 'AddSonglist', 'DelSonglist']);
});

test('scheduled QQ Music refresh updates followed playlists and cannot recreate an unfollowed playlist', async () => {
  const id = 'qqmusic-2180241470', second = 'qqmusic-2180241471';
  let current = saveQQMusicPlaylist(emptyLibrary(), { id, name: '关注歌单', tracks: [song] });
  current = saveQQMusicPlaylist(current, { id: second, name: '另一个歌单', tracks: [] });
  const timers = new Set(), calls = [];
  let complete;
  let started;
  const requestStarted = new Promise(resolve => { started = resolve; });
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => current,
    lookup: target => {
      calls.push(target);
      if (target === links.qqMusicPlaylistUrl(id)) return new Promise(resolve => { complete = resolve; started(); });
      return Promise.resolve({ id: second, name: '已定时刷新', tracks: [song] });
    },
    updateLibrary: async change => { current = change(current); },
    setTimer: (run, delay) => { const timer = { run, delay }; timers.add(timer); return timer; },
    clearTimer: timer => timers.delete(timer),
  });
  refresh.setMinutes(30);
  assert.equal([...timers][0].delay, 5000);
  const firstTimer = [...timers][0];
  timers.delete(firstTimer);
  firstTimer.run();
  const cycle = refresh.refreshFollowed();
  await requestStarted;
  assert.equal(refresh.refresh(id), refresh.refresh(id));
  current = { ...current, playlists: current.playlists.filter(list => list.id !== id) };
  complete({ id, name: '已解除关注', tracks: [] });
  await cycle;
  assert.deepEqual(calls, [links.qqMusicPlaylistUrl(id), links.qqMusicPlaylistUrl(second)]);
  assert.equal(current.playlists.some(list => list.id === id), false);
  assert.equal(current.playlists.find(list => list.id === second).name, '已定时刷新');
  assert.equal([...timers][0].delay, 30 * 60000);
  refresh.setMinutes(0);
  assert.equal(timers.size, 0);
  await refresh.dispose();
});

test('manually refreshing a followed playlist publishes only complete results to its bindings', async t => {
  const id = 'qqmusic-2180241470';
  let library = saveQQMusicPlaylist(emptyLibrary(), { id, name: '关注歌单', tracks: [] });
  const complete = { id, name: '关注歌单', tracks: [song] };
  const publications = [];
  let result = { ...complete, partial: true };
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => result,
    updateLibrary: async change => { library = change(library); },
    onSourceRefreshed: (sourceId, playlist) => publications.push([sourceId, playlist]),
  });
  t.after(() => refresh.dispose());
  assert.equal((await refresh.refresh(id)).partial, true);
  assert.deepEqual(publications, []);
  result = complete;
  assert.equal((await refresh.refresh(id)).partial, false);
  assert.deepEqual(publications, [['2180241470', complete]]);
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, [song]);
});

test('automatic QQ Music refresh includes unopened followed account playlists and preserves concurrent edits', async t => {
  const id = 'qqmusic-2180241470';
  const unopened = 'qqmusic-2180241471';
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新曲目' });
  let library = saveQQMusicPlaylist(emptyLibrary(), { id, name: '关注歌单', tracks: [song] });
  library = saveQQMusicPlaylist(library, { id: unopened, name: '尚未打开的私有歌单', tracks: [] });
  let publicLookups = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => { publicLookups++; throw new Error('Private playlist'); },
    updateLibrary: async change => { library = change(library); },
    refreshAccount: async (_shouldContinue, onPlaylist, followedIds) => {
      library = saveQQMusicPlaylist(library, { id, name: '其他设备同步的最新曲目', tracks: [added, song] }, true);
      onPlaylist({ id, name: '先前获取的账号歌单', tracks: [song] });
      if (followedIds?.includes(links.qqMusicPlaylistId(unopened))) {
        onPlaylist({ id: unopened, name: '尚未打开的私有歌单', tracks: [added] });
      }
      return true;
    },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.equal(publicLookups, 0);
  assert.deepEqual(library.playlists.find(list => list.id === unopened).tracks, [added]);
  assert.deepEqual(library.playlists.find(list => list.id === id), { id, name: '其他设备同步的最新曲目', tracks: [added, song] });
});

test('automatic QQ Music refresh waits for account ownership when the directory is unknown', { timeout: 5000 }, async t => {
  const privateId = 'qqmusic-2180241470', publicId = 'qqmusic-2180241471';
  const current = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '账号端替换的歌曲' });
  let library = saveQQMusicPlaylist(emptyLibrary(), { id: privateId, name: '账号歌单', tracks: [song] });
  library = saveQQMusicPlaylist(library, { id: publicId, name: '公开歌单', tracks: [] });
  const gate = Promise.withResolvers(), checking = Promise.withResolvers();
  const lookups = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    isAccountPlaylist: () => undefined,
    lookup: async url => {
      const id = 'qqmusic-' + links.qqMusicLink(url).id;
      lookups.push(id);
      return { id, name: '公开副本', tracks: [song] };
    },
    updateLibrary: async change => { library = change(library); },
    refreshAccount: async (_shouldContinue, onPlaylist, sourceIds) => {
      checking.resolve(sourceIds);
      await gate.promise;
      if (sourceIds.includes(links.qqMusicPlaylistId(privateId))) onPlaylist({ id: privateId, name: '账号歌单', tracks: [current] });
      return true;
    },
  });
  refresh.setMinutes(30);
  const cycle = refresh.refreshFollowed();
  try {
    assert.deepEqual(await checking.promise, ['2180241470', '2180241471']);
    assert.deepEqual(lookups, []);
    gate.resolve();
    await cycle;
    assert.deepEqual(lookups, [publicId]);
    assert.deepEqual(library.playlists.find(list => list.id === privateId).tracks, [current]);
    assert.deepEqual(library.playlists.find(list => list.id === publicId).tracks, [song]);
  } finally {
    gate.resolve();
    await refresh.dispose();
  }
});

test('scheduled QQ Music refresh applies public and private follows before the account check completes', { timeout: 5000 }, async t => {
  const [publicId, privateId] = ['qqmusic-2180241470', 'qqmusic-2180241471'];
  let library = [publicId, privateId].reduce((value, id) => saveQQMusicPlaylist(value, { id, name: 'Old', tracks: [] }), emptyLibrary());
  const accountReady = Promise.withResolvers();
  const accountFinished = Promise.withResolvers();
  const publicUpdated = Promise.withResolvers();
  const privateUpdated = Promise.withResolvers();
  const lookups = [];
  const completedSources = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    isAccountPlaylist: id => id === links.qqMusicPlaylistId(privateId),
    onSourceRefreshed: id => completedSources.push(id),
    loadBoundSourceIds: async () => ['2180241473', '2180241473', '2180241471'],
    lookup: async url => {
      const id = 'qqmusic-' + links.qqMusicLink(url).id;
      lookups.push(id);
      return { id, name: 'Public', tracks: [song] };
    },
    updateLibrary: async change => {
      library = change(library);
      if (library.playlists.find(list => list.id === publicId).tracks.length) publicUpdated.resolve();
      if (library.playlists.find(list => list.id === privateId).tracks.length) privateUpdated.resolve();
    },
    refreshAccount: async (_shouldContinue, onPlaylist, sourceIds, onDirectoryReady) => {
      await accountReady.promise;
      assert.deepEqual(sourceIds, ['2180241470', '2180241471', '2180241473']);
      onDirectoryReady();
      await publicUpdated.promise;
      onPlaylist({ id: 'qqmusic-2180241472', name: 'Incomplete', tracks: [], partial: true });
      onPlaylist({ id: 'qqmusic-2180241473', name: 'Account playlist without a local copy', tracks: [song] });
      onPlaylist({ id: privateId, name: 'Private', tracks: [song] });
      await accountFinished.promise;
    },
  });
  t.after(() => { accountReady.resolve(); accountFinished.resolve(); return refresh.dispose(); });
  refresh.setMinutes(30);
  const cycle = refresh.refreshFollowed();
  assert.deepEqual(lookups, []);
  accountReady.resolve();
  await publicUpdated.promise;
  await privateUpdated.promise;
  assert.deepEqual(library.playlists.find(list => list.id === privateId).tracks, [song]);
  accountFinished.resolve();
  await cycle;
  assert.deepEqual(lookups, [publicId]);
  assert.deepEqual(completedSources.sort(), ['2180241470', '2180241471', '2180241473']);
  assert.deepEqual(library.playlists.find(list => list.id === privateId).tracks, [song]);
});

test('automatic QQ Music refresh uses the new account directory when a followed public list becomes private', { timeout: 5000 }, async t => {
  const id = 'qqmusic-2180241470';
  const current = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '私有歌单的新曲目' });
  const accountResult = { id, name: '新设为私有的歌单', tracks: [current] };
  let library = saveQQMusicPlaylist(emptyLibrary(), { id, name: '原公开歌单', tracks: [song] });
  let belongsToAccount = false;
  let publicRequests = 0;
  const publications = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    isAccountPlaylist: () => belongsToAccount,
    lookup: async () => {
      publicRequests++;
      return { id, name: '旧的公开歌单快照', tracks: [song] };
    },
    updateLibrary: async change => { library = change(library); },
    onSourceRefreshed: (_id, result) => publications.push(result),
    refreshAccount: async (_shouldContinue, onPlaylist, sourceIds, onDirectoryReady) => {
      await new Promise(resolve => setImmediate(resolve));
      belongsToAccount = true;
      onDirectoryReady();
      if (sourceIds.includes(links.qqMusicPlaylistId(id))) onPlaylist(accountResult);
      return true;
    },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.equal(publicRequests, 0);
  assert.deepEqual(publications, [accountResult]);
  assert.deepEqual(library.playlists.find(list => list.id === id), accountResult);
});

test('a fresh QQ Music account result supersedes an older manually started lookup', { timeout: 5000 }, async t => {
  const id = 'qqmusic-2180241470';
  const nextSong = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新曲目' });
  const previous = { id, name: '已关注歌单', tracks: [song] };
  const current = { ...previous, tracks: [nextSong] };
  let library = saveQQMusicPlaylist(emptyLibrary(), previous);
  const lookupStarted = Promise.withResolvers();
  const oldReply = Promise.withResolvers();
  const publications = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => { lookupStarted.resolve(); return oldReply.promise; },
    updateLibrary: async change => { library = change(library); },
    onSourceRefreshed: (_id, result) => publications.push(result),
    refreshAccount: async (_shouldContinue, publish, _ids, onDirectoryReady) => {
      onDirectoryReady();
      publish(current);
      return true;
    },
  });
  t.after(() => { oldReply.resolve(previous); return refresh.dispose(); });
  refresh.setMinutes(30);
  const manual = refresh.refresh(id);
  await lookupStarted.promise;
  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(list => list.id === id), current);
  oldReply.resolve(previous);
  assert.deepEqual(await manual, { partial: false, conflict: false });
  assert.deepEqual(library.playlists.find(list => list.id === id), current);
  assert.deepEqual(publications, [current]);
});

test('manual account sync reuses complete QQ Music results and preserves concurrent changes', async t => {
  const id = 'qqmusic-2180241470', partial = 'qqmusic-2180241471';
  const changed = 'qqmusic-2180241472', removed = 'qqmusic-2180241473';
  let library = [id, partial, changed, removed].reduce((current, id) =>
    saveQQMusicPlaylist(current, { id, name: 'Followed', tracks: [song] }), emptyLibrary());
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => assert.fail('A completed account result should not require another lookup'),
    updateLibrary: async change => { library = change(library); },
  });
  t.after(() => refresh.dispose());

  const complete = await refresh.syncAccount(async (onPlaylist, followedIds) => {
    assert.deepEqual(followedIds, [id, partial, changed, removed].map(links.qqMusicPlaylistId));
    library = saveQQMusicPlaylist(library, { id: changed, name: 'Concurrent edit', tracks: [song] }, true);
    library = { ...library, playlists: library.playlists.filter(list => list.id !== removed) };
    for (const playlistId of [id, partial, changed, removed, 'qqmusic-2180241474']) {
      onPlaylist({ id: playlistId, name: 'From account', tracks: [], partial: playlistId === partial });
    }
    return false;
  });

  assert.equal(complete, false);
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, []);
  assert.deepEqual(library.playlists.find(list => list.id === partial).tracks, [song]);
  assert.equal(library.playlists.find(list => list.id === changed).name, 'Concurrent edit');
  assert.equal(library.playlists.some(list => list.id === removed || list.id === 'qqmusic-2180241474'), false);
});

test('sync all QQ Music playlists works with auto-refresh disabled and reuses account results', async t => {
  const account = 'qqmusic-2180241470', publicList = 'qqmusic-2180241471', incomplete = 'qqmusic-2180241472';
  let library = [account, publicList, incomplete].reduce((current, id) =>
    saveQQMusicPlaylist(current, { id, name: 'Followed', tracks: [song] }), emptyLibrary());
  const lookups = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    refreshAccount: async (_shouldContinue, publish, ids) => {
      assert.deepEqual(ids, [account, publicList, incomplete].map(links.qqMusicPlaylistId));
      publish({ id: account, name: 'Account list', tracks: [] });
      throw new Error('The account connection expired while reading other playlists');
    },
    lookup: async url => {
      lookups.push(url);
      const id = url === links.qqMusicPlaylistUrl(publicList) ? publicList : incomplete;
      return { id, name: 'Public list', tracks: [], partial: id === incomplete };
    },
    updateLibrary: async change => { library = change(library); },
  });
  t.after(() => refresh.dispose());

  assert.equal(await refresh.syncAll(), false);
  assert.deepEqual(lookups, [publicList, incomplete].map(links.qqMusicPlaylistUrl));
  assert.deepEqual(library.playlists.find(list => list.id === account).tracks, []);
  assert.deepEqual(library.playlists.find(list => list.id === publicList).tracks, []);
  assert.deepEqual(library.playlists.find(list => list.id === incomplete).tracks, [song]);
});

for (const failingStage of ['load', 'apply']) {
  test(`QQ Music manual sync refreshes independent playlists if binding storage fails to ${failingStage}`, async t => {
    const accountId = '2180241470', followedId = '2180241471', boundId = '2180241472';
    const account = { id: 'qqmusic-' + accountId, name: '账号歌单', tracks: [song] };
    const followed = { id: 'qqmusic-' + followedId, name: '原关注歌单', tracks: [song] };
    const updated = { ...followed, name: '已更新关注歌单' };
    let library = saveQQMusicPlaylist(emptyLibrary(), followed);
    let accountReads = 0, bindingChecks = 0, previewChecks = 0;
    const refresh = createQQMusicRefresh({
      loadLibrary: async () => library,
      updateLibrary: async change => { library = change(library); },
      loadBoundSourceIds: async () => {
        if (failingStage === 'load') throw new Error('无法读取来源绑定');
        return [boundId];
      },
      refreshAccount: async (_isCurrent, publish, ids) => {
        accountReads++;
        assert.deepEqual(ids, failingStage === 'load' ? [followedId] : [followedId, boundId]);
        publish(account);
        return true;
      },
      lookup: async url => {
        assert.equal(url, links.qqMusicPlaylistUrl(followed.id));
        return updated;
      },
      refreshPreview: async () => { previewChecks++; return true; },
    });
    t.after(() => refresh.dispose());
    assert.equal(await refresh.syncAll(async () => {
      bindingChecks++;
      if (failingStage === 'apply') throw new Error('无法写入来源绑定');
      return true;
    }), false);
    assert.equal(accountReads, 1);
    assert.equal(bindingChecks, 1);
    assert.equal(previewChecks, 1);
    assert.deepEqual(library.playlists.at(-1), updated);
  });
}

test('manual QQ Music sync reads public follows while account playlists are still loading', async () => {
  const account = 'qqmusic-2180241470';
  const publicList = 'qqmusic-2180241471';
  let library = [account, publicList].reduce((current, id) =>
    saveQQMusicPlaylist(current, { id, name: id, tracks: [song] }), emptyLibrary());
  const finishAccount = Promise.withResolvers();
  const accountRead = Promise.withResolvers();
  const lookups = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    isAccountPlaylist: id => id === links.qqMusicPlaylistId(account),
    refreshAccount: async (_shouldContinue, publish, _ids, onDirectoryReady) => {
      onDirectoryReady?.();
      accountRead.resolve();
      await finishAccount.promise;
      publish({ id: account, name: 'Account updated', tracks: [song] });
      return true;
    },
    lookup: async url => {
      lookups.push(url);
      return { id: publicList, name: 'Public updated', tracks: [song] };
    },
    updateLibrary: async change => { library = change(library); },
  });
  const run = refresh.syncAll();
  try {
    await accountRead.promise;
    await Promise.resolve();
    assert.deepEqual([...lookups], [links.qqMusicPlaylistUrl(publicList)], 'the public read starts before the account scan completes');
  } finally {
    finishAccount.resolve();
    await run;
    await refresh.dispose();
  }
  assert.equal(await run, true);
  assert.deepEqual(lookups, [links.qqMusicPlaylistUrl(publicList)]);
  assert.equal(library.playlists.find(list => list.id === account).name, 'Account updated');
  assert.equal(library.playlists.find(list => list.id === publicList).name, 'Public updated');
});

test('sync all QQ Music playlists reports a concurrent followed playlist change as incomplete', async t => {
  const id = 'qqmusic-2180241470';
  const original = { id, name: '已关注歌单', tracks: [song] };
  const edited = { ...original, name: '另一设备修改的名称' };
  let library = saveQQMusicPlaylist(emptyLibrary(), original);
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    refreshAccount: async (_shouldContinue, publish) => {
      publish({ ...original, tracks: [] });
      return true;
    },
    lookup: async () => assert.fail('A complete account response can be reused'),
    updateLibrary: async change => {
      library = saveQQMusicPlaylist(library, edited, true);
      library = change(library);
    },
  });
  t.after(() => refresh.dispose());

  assert.equal(await refresh.syncAll(), false);
  assert.deepEqual(library.playlists.find(list => list.id === id), edited);
});

test('QQ Music drops old account tracks while the library write is queued', async t => {
  const id = 'qqmusic-2180241470';
  const original = { id, name: '已关注歌单', tracks: [song] };
  const oldAccount = { ...original, name: '旧账号歌单', tracks: [] };
  const newAccount = { ...original, name: '新账号歌单', tracks: [song] };
  let library = saveQQMusicPlaylist(emptyLibrary(), original);
  let account = 1;
  let switchDuringWrite = true;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => assert.fail('The account already supplied the requested playlist'),
    guardSourceSnapshot() {
      const requestedAccount = account;
      return () => requestedAccount === account;
    },
    refreshAccount: async (_shouldContinue, publish) => {
      publish(account === 1 ? oldAccount : newAccount);
      return true;
    },
    updateLibrary: async change => {
      if (switchDuringWrite) { switchDuringWrite = false; account = 2; }
      library = change(library);
    },
  });
  t.after(() => refresh.dispose());
  assert.equal(await refresh.syncAll(), false);
  assert.deepEqual(library.playlists.find(list => list.id === id), original);
  assert.equal(await refresh.syncAll(), true);
  assert.deepEqual(library.playlists.find(list => list.id === id), newAccount);

  account = 1;
  switchDuringWrite = true;
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.deepEqual(library.playlists.find(list => list.id === id), newAccount);
});

test('QQ Music discards playlist responses from a session that ended before publication', async t => {
  const id = 'qqmusic-2180241470';
  const original = { id, name: '已关注歌单', tracks: [song] };
  const current = { ...original, name: '已更新歌单' };
  let library = saveQQMusicPlaylist(emptyLibrary(), original);
  let account = 1;
  let changeBeforePublication = true;
  const published = [];
  const lookup = async () => {
    const requestedAccount = account;
    const result = { ...(changeBeforePublication ? { ...original, name: '旧账号歌单', tracks: [] } : current),
      isCurrent: () => account === requestedAccount };
    if (changeBeforePublication) queueMicrotask(() => { account++; });
    return result;
  };
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup,
    onSourceRefreshed: (_id, result) => published.push(result.name),
    updateLibrary: async change => { library = change(library); },
  });
  t.after(() => refresh.dispose());
  const preview = createQQMusicPreviewRefresh(lookup, result => published.push(result.name));
  preview.select('2180241470');
  assert.equal((await refresh.refresh(id)).stale, true);
  assert.equal(await refresh.syncAll(), false);
  assert.equal(await preview.refresh(() => true), false);
  assert.deepEqual(library.playlists.find(list => list.id === id), original);
  assert.deepEqual(published, []);

  changeBeforePublication = false;
  assert.equal((await refresh.refresh(id)).stale, undefined);
  assert.equal(await preview.refresh(() => true), true);
  assert.deepEqual(library.playlists.find(list => list.id === id), current);
  assert.deepEqual(published, [current.name, current.name]);
});

test('QQ Music login wakes the scheduled refresh and queues a single rerun during an existing cycle', async () => {
  const playlistId = 'qqmusic-2180241470';
  let current = saveQQMusicPlaylist(emptyLibrary(), { id: playlistId, name: '关注歌单', tracks: [] });
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新曲目' });
  const gate = Promise.withResolvers();
  let timer, accountReads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => current,
    lookup: async () => ({ id: playlistId, name: '关注歌单', tracks: accountReads === 1 ? [song] : [song, added] }),
    updateLibrary: async change => { current = change(current); },
    refreshAccount: async () => { if (++accountReads === 1) await gate.promise; },
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  assert.equal(refresh.requestRefresh(), false);
  refresh.setMinutes(30);
  assert.equal(refresh.requestRefresh(), true);
  assert.equal(timer.delay, 0);
  timer.run();
  const first = refresh.refreshFollowed();
  assert.equal(refresh.requestRefresh(), true);
  assert.equal(refresh.requestRefresh(), true);
  gate.resolve();
  await first;
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(accountReads, 2);
  assert.deepEqual(current.playlists.find(list => list.id === playlistId).tracks, [song, added]);
  assert.equal(timer.delay, 30 * 60000);
  await refresh.dispose();
});

test('returning to the foreground refreshes QQ Music only once when overdue and enabled', async t => {
  const gate = Promise.withResolvers();
  let time = 0, timer, accountReads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => emptyLibrary(),
    lookup: async () => { assert.fail('no followed playlists'); },
    updateLibrary: async () => { assert.fail('no followed playlists'); },
    refreshAccount: async () => { accountReads++; await gate.promise; },
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
    now: () => time,
  });
  t.after(() => { gate.resolve(); return refresh.dispose(); });
  assert.equal(refresh.refreshIfDue(), false);
  refresh.setMinutes(30);
  time = 4999;
  assert.equal(refresh.refreshIfDue(), false);
  assert.equal(timer.delay, 5000);
  time = 5000;
  assert.equal(refresh.refreshIfDue(), true);
  assert.equal(timer.delay, 0);
  assert.equal(refresh.refreshIfDue(), false);
  timer.run();
  const cycle = refresh.refreshFollowed();
  assert.equal(refresh.refreshIfDue(), false);
  gate.resolve();
  await cycle;
  assert.equal(accountReads, 1);
  assert.equal(timer.delay, 30 * 60000);
  time += timer.delay - 1;
  assert.equal(refresh.refreshIfDue(), false);
  refresh.setMinutes(0);
  time += 60000;
  assert.equal(refresh.refreshIfDue(), false);
  assert.equal(timer, undefined);
});

test('a failed visible QQ Music preview retries before the regular refresh without a reconnect event', async t => {
  const id = '2180241470';
  const data = { id: 'qqmusic-' + id, name: '公开歌单', tracks: [song] };
  const published = [];
  const preview = createQQMusicPreviewRefresh(async () => data, playlist => published.push(playlist));
  let time = 0, timer, accountReads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => emptyLibrary(),
    lookup: async () => assert.fail('only the public preview should be read'),
    updateLibrary: async () => assert.fail('only a public preview is open'),
    refreshAccount: async () => { accountReads++; },
    refreshPreview: preview.refresh,
    now: () => time,
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.equal(accountReads, 1);

  preview.select(id);
  refresh.retryVisiblePreview();
  assert.equal(timer.delay, 60_000);
  time += timer.delay;
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(published, [data]);
  assert.equal(accountReads, 1);
  assert.equal(time + timer.delay, 30 * 60_000);

  refresh.setMinutes(0);
  refresh.retryVisiblePreview();
  assert.equal(timer, undefined);
});

test('a QQ Music playlist opened offline is retried on reconnect after a successful background refresh', async t => {
  const id = '2180241470';
  let online = true, timer, accountReads = 0;
  const data = { id: 'qqmusic-' + id, name: '歌单', tracks: [song] };
  const lookup = async () => {
    if (!online) throw new Error('网络不可用');
    return data;
  };
  const published = [];
  const preview = createQQMusicPreviewRefresh(lookup, playlist => published.push(playlist));
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => emptyLibrary(), lookup,
    updateLibrary: async () => { assert.fail('only a public preview is open'); },
    refreshAccount: async () => { accountReads++; },
    refreshPreview: preview.refresh,
    now: () => 0,
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.equal(accountReads, 1);
  assert.equal(timer.delay, 30 * 60_000);

  online = false;
  preview.select(id);
  await assert.rejects(lookup(), /网络不可用/);
  online = true;
  assert.equal(refresh.retryAfterReconnect('preview'), true);
  assert.equal(refresh.retryAfterReconnect('preview'), false);
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(published, [data]);
  assert.equal(accountReads, 1);

  // An explicit directory failure and a failed preview can be recovered in the same cycle.
  assert.equal(refresh.retryAfterReconnect('both'), true);
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(published, [data, data]);
  assert.equal(accountReads, 2);

  // Also refresh the directory with no playlist selected and no failed background cycle.
  preview.select(undefined);
  assert.equal(refresh.retryAfterReconnect('account'), true);
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(accountReads, 3);

  refresh.setMinutes(0);
  assert.equal(refresh.retryAfterReconnect('preview'), false);
  assert.equal(timer, undefined);
});

test('opening a followed QQ Music playlist refreshes only that source and publishes new tracks for its bindings', async t => {
  const sourceId = '2180241470';
  const id = 'qqmusic-' + sourceId;
  const initial = { id, name: '已关注的歌单', tracks: [song] };
  const other = { ...initial, id: 'qqmusic-2180241471' };
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新曲目' });
  const updated = { ...initial, tracks: [song, added] };
  let library = saveQQMusicPlaylist(saveQQMusicPlaylist(emptyLibrary(), initial), other);
  const reads = [], published = [];
  let response = Promise.resolve({ ...updated, partial: true });
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async url => { reads.push(links.qqMusicLink(url).id); return response; },
    onSourceRefreshed: (source, result) => published.push({ source, result }),
  });
  t.after(() => refresh.dispose());

  await refresh.refreshVisible(id);
  assert.deepEqual(reads, []);
  refresh.setMinutes(30);
  assert.equal((await refresh.refreshVisible(id)).partial, true);
  assert.deepEqual(library.playlists.find(list => list.id === id), initial);
  response = Promise.resolve(updated);
  assert.equal(refresh.retryAfterReconnect(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, [sourceId, sourceId]);
  assert.deepEqual(library.playlists.find(list => list.id === id), updated);
  assert.deepEqual(published, [{ source: sourceId, result: updated }]);

  const pending = Promise.withResolvers();
  response = pending.promise;
  const reopening = refresh.refreshVisible(id);
  const duplicate = refresh.refreshVisible(id);
  await new Promise(resolve => setImmediate(resolve));
  refresh.setMinutes(0);
  pending.resolve({ ...updated, tracks: [added] });
  await Promise.all([reopening, duplicate]);
  assert.deepEqual(reads, [sourceId, sourceId, sourceId]);
  assert.deepEqual(library.playlists.find(list => list.id === id), updated);
  assert.equal(published.length, 1);
});

test('opening a QQ Music account playlist schedules an early account check when the read fails', async t => {
  const sourceId = '2180241470';
  const initial = { id: 'qqmusic-' + sourceId, name: '账号歌单', tracks: [song] };
  const updated = { ...initial, name: '更新后的账号歌单' };
  let library = saveQQMusicPlaylist(emptyLibrary(), initial);
  let accountReads = 0, timer, time = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async () => initial,
    refreshAccount: async (_isCurrent, onPlaylist) => {
      if (++accountReads > 1) onPlaylist(updated);
    },
    now: () => time,
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.equal(timer.delay, 30 * 60_000);
  time = 1_000;
  const opening = refresh.refreshVisibleAccountPlaylist(sourceId, async () => { throw new Error('request failed'); });
  await assert.rejects(opening, /request failed/);
  assert.deepEqual(library.playlists.at(-1), initial);
  assert.equal(timer.delay, 60_000);
  time += timer.delay;
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(accountReads, 2);
  assert.deepEqual(library.playlists.at(-1), updated);
  assert.equal(timer.delay, 30 * 60_000 - time);
});

for (const duringRefresh of [false, true]) {
  test(`QQ Music retries a failed account playlist immediately after reconnect${duringRefresh ? ' during a background check' : ''}`, async t => {
    const sourceId = '2180241470';
    const initial = { id: 'qqmusic-' + sourceId, name: '上次同步的歌单', tracks: [song] };
    const updated = { ...initial, name: '恢复联网后的歌单' };
    let library = saveQQMusicPlaylist(emptyLibrary(), initial);
    const request = Promise.withResolvers();
    const opened = Promise.withResolvers();
    const background = Promise.withResolvers();
    let accountReads = 0, timer;
    const refresh = createQQMusicRefresh({
      loadLibrary: async () => library,
      updateLibrary: async change => { library = change(library); },
      lookup: async () => initial,
      refreshAccount: async (_isCurrent, onPlaylist) => {
        if (++accountReads === 1 && duringRefresh) await background.promise;
        if (accountReads > 1) onPlaylist(updated);
        return true;
      },
      now: () => 1_000,
      setTimer: (run, delay) => { timer = { run, delay }; return timer; },
      clearTimer: () => { timer = undefined; },
    });
    t.after(async () => { background.resolve(); await refresh.dispose(); });
    refresh.setMinutes(30);
    const cycle = refresh.refreshFollowed();
    if (!duringRefresh) await cycle;

    const opening = refresh.refreshVisibleAccountPlaylist(sourceId, () => {
      opened.resolve();
      return request.promise;
    });
    await opened.promise;
    refresh.retryAfterReconnect();
    request.reject(new Error('request failed after reconnect'));
    await assert.rejects(opening, /request failed after reconnect/);
    background.resolve();
    await cycle;

    assert.deepEqual(library.playlists.at(-1), initial);
    assert.equal(timer.delay, 0);
    timer.run();
    await refresh.refreshFollowed();
    assert.equal(accountReads, 2);
    assert.deepEqual(library.playlists.at(-1), updated);
    assert.equal(timer.delay, 30 * 60_000);
  });
}

test('opening a QQ Music account playlist retries when cloud sync wins a concurrent update', async t => {
  const sourceId = '2180241470';
  const id = 'qqmusic-' + sourceId;
  const initial = { id, name: '上次同步的歌单', tracks: [song] };
  const incoming = { ...initial, name: '其他设备同步来的歌单' };
  const latest = { ...initial, name: 'QQ 音乐当前的歌单' };
  let library = saveQQMusicPlaylist(emptyLibrary(), initial);
  let timer, time = 0, accountReads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async () => library.playlists.at(-1),
    refreshAccount: async (_isCurrent, onPlaylist) => onPlaylist(++accountReads === 1 ? initial : latest),
    now: () => time,
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  assert.equal(timer.delay, 30 * 60_000);

  time = 1_000;
  await refresh.refreshVisibleAccountPlaylist(sourceId, async () => {
    library = saveQQMusicPlaylist(library, incoming, true);
    return latest;
  });
  assert.deepEqual(library.playlists.at(-1), incoming);
  assert.equal(timer.delay, 60_000);
  time += timer.delay;
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(accountReads, 2);
  assert.deepEqual(library.playlists.at(-1), latest);
});

test('opening a followed QQ Music playlist retries incomplete reads without a reconnect event', async t => {
  const sourceId = '2180241470';
  const id = 'qqmusic-' + sourceId;
  const otherId = 'qqmusic-2180241471';
  const original = { id, name: '已关注的歌单', tracks: [song] };
  const updated = { ...original, name: '恢复后的歌单' };
  let library = saveQQMusicPlaylist(saveQQMusicPlaylist(emptyLibrary(), original), { ...original, id: otherId });
  const timers = new Set();
  const reads = [], published = [];
  let time = 0, failures = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async url => {
      const key = 'qqmusic-' + links.qqMusicLink(url).id;
      reads.push(key);
      if (key === otherId) return { ...original, id: otherId };
      if (failures-- > 0) return { ...original, partial: true, tracks: [] };
      return time ? updated : original;
    },
    onSourceRefreshed: (source, result) => published.push([source, result]),
    now: () => time,
    setTimer(run, delay) {
      const timer = { run, at: time + delay };
      timers.add(timer);
      return timer;
    },
    clearTimer: timer => timers.delete(timer),
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  reads.length = 0;
  published.length = 0;
  time = 10_000;
  failures = 2;

  assert.equal((await refresh.refreshVisible(id)).partial, true);
  for (const delay of [60_000, 120_000]) {
    assert.deepEqual(library.playlists.find(list => list.id === id), original);
    assert.deepEqual(published, []);
    time += delay;
    const retry = [...timers].find(timer => timer.at === time);
    assert.ok(retry, `retry scheduled after ${delay} ms`);
    timers.delete(retry);
    retry.run();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(reads, [id, id, id]);
  assert.deepEqual(library.playlists.find(list => list.id === id), updated);
  assert.deepEqual(published, [[sourceId, updated]]);
  assert.deepEqual([...timers].map(timer => timer.at), [30 * 60_000]);
});

test('a visible followed QQ Music playlist rechecks the source after a concurrent local edit', async t => {
  const sourceId = '2180241470', id = 'qqmusic-' + sourceId;
  const initial = { id, name: '已关注的歌单', tracks: [song] };
  const latest = { ...initial, name: '平台上的新名称' };
  let library = saveQQMusicPlaylist(emptyLibrary(), initial);
  const oldRead = Promise.withResolvers(), started = Promise.withResolvers(), published = Promise.withResolvers();
  const timers = new Set();
  let time = 0, reads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async () => {
      if (++reads === 1) { started.resolve(); return oldRead.promise; }
      return latest;
    },
    onSourceRefreshed: (source, result) => published.resolve([source, result]),
    now: () => time,
    setTimer(run, delay) {
      const timer = { run, at: time + delay };
      timers.add(timer);
      return timer;
    },
    clearTimer: timer => timers.delete(timer),
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  const opening = refresh.refreshVisible(id);
  await started.promise;
  const edited = { ...song, title: '我修改的歌曲名', customTitle: true };
  library = saveQQMusicPlaylist(library, { ...initial, tracks: [edited] }, true);
  oldRead.resolve(latest);
  assert.equal((await opening).conflict, true);
  assert.deepEqual(library.playlists.at(-1), { ...initial, tracks: [edited] });
  time = 60_000;
  const retry = [...timers].find(timer => timer.at === time);
  assert.ok(retry, 'the conflict schedules a targeted retry');
  retry.run();
  assert.deepEqual(await published.promise, [sourceId, latest]);
  assert.deepEqual(library.playlists.at(-1), { ...latest, tracks: [edited] });
  assert.equal(reads, 2);
});

test('a manually refreshed followed QQ Music playlist is retried on reconnect after the request fails', async t => {
  const id = 'qqmusic-2180241470';
  const initial = { id, name: '已关注的歌单', tracks: [song] };
  const updated = { ...initial, name: '恢复后更新的歌单' };
  let library = saveQQMusicPlaylist(emptyLibrary(), initial), requests = 0;
  let response = async () => ({ ...initial, partial: true });
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async () => { requests++; return response(); },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  assert.equal((await refresh.refresh(id)).partial, true);
  assert.deepEqual(library.playlists.find(list => list.id === id), initial);
  response = async () => updated;
  assert.equal(refresh.retryAfterReconnect(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 2);
  assert.deepEqual(library.playlists.find(list => list.id === id), updated);

  const pending = Promise.withResolvers();
  response = async () => pending.promise;
  const manual = refresh.refresh(id);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(refresh.retryAfterReconnect(), false);
  const recovered = { ...updated, name: '恢复时仍在读取的歌单' };
  response = async () => recovered;
  pending.reject(new Error('此前的网络请求失败'));
  await assert.rejects(manual, /此前的网络请求失败/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 4);
  assert.deepEqual(library.playlists.find(list => list.id === id), recovered);

  refresh.setMinutes(0);
  response = async () => ({ ...updated, partial: true });
  assert.equal((await refresh.refresh(id)).partial, true);
  assert.equal(refresh.retryAfterReconnect(), false);
  assert.equal(requests, 5);
});

test('QQ Music retries incomplete followed playlists after a minute without shifting the regular refresh', async t => {
  const [partial, offline, healthy] = ['2180241470', '2180241471', '2180241472'].map(id => `qqmusic-${id}`);
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新曲目' });
  const before = { name: '上次完整歌单', tracks: [song] };
  let current = [partial, offline, healthy].reduce((library, id) => saveQQMusicPlaylist(library, { id, ...before }), emptyLibrary());
  const reads = [];
  const refreshes = [];
  let time = 0, timer, accountReads = 0, online = false;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => current,
    lookup: async target => {
      const id = 'qqmusic-' + links.qqMusicLink(target).id;
      reads.push(id);
      if (id === offline && !online) throw new Error('网络不可用');
      if (id === partial && accountReads === 1) return { id, name: '部分响应', tracks: [], partial: true };
      return { id, name: '更新后', tracks: [song, added] };
    },
    updateLibrary: async change => { current = change(current); },
    onFollowedRefresh: (id, failed) => refreshes.push([id, failed]),
    refreshAccount: async () => ++accountReads > 1,
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
    now: () => time,
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  time = 5000;
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(reads, [partial, offline, healthy]);
  assert.deepEqual(refreshes, [[partial, true], [offline, true], [healthy, false]]);
  assert.deepEqual(current.playlists.find(list => list.id === partial), { id: partial, ...before });
  assert.equal(timer.delay, 60_000);

  time += timer.delay;
  assert.equal(refresh.refreshIfDue(), true);
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(reads, [partial, offline, healthy, partial, offline]);
  assert.deepEqual(refreshes.slice(3), [[partial, false], [offline, true]]);
  assert.equal(accountReads, 2);
  assert.deepEqual(current.playlists.find(list => list.id === partial).tracks, [song, added]);
  assert.deepEqual(current.playlists.find(list => list.id === offline), { id: offline, ...before });
  assert.equal(timer.delay, 120_000);

  time += 10_000;
  online = true;
  assert.equal(refresh.retryAfterReconnect(), true);
  assert.equal(refresh.retryAfterReconnect(), false);
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(reads, [partial, offline, healthy, partial, offline, offline]);
  assert.deepEqual(refreshes.at(-1), [offline, false]);
  assert.deepEqual(current.playlists.find(list => list.id === offline).tracks, [song, added]);
  assert.equal(timer.delay, 29 * 60_000 - 10_000);
  assert.equal(refresh.retryAfterReconnect(), false);
});

test('Windows and Android QQ Music refreshes recover after a persistent outage without a reconnect event', async t => {
  const [offline, healthy] = ['qqmusic-2180241470', 'qqmusic-2180241471'];
  let library = [offline, healthy].reduce((current, id) => saveQQMusicPlaylist(current,
    { id, name: '上次完整歌单', tracks: [song] }), emptyLibrary());
  const reads = [];
  let time = 0, timer, available = false, accounts = 0, previews = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async url => {
      const id = 'qqmusic-' + links.qqMusicLink(url).id;
      reads.push(id);
      if (!available && id === offline) throw new Error('网络不可用');
      return { id, name: '更新后的歌单', tracks: [song] };
    },
    updateLibrary: async change => { library = change(library); },
    refreshAccount: async () => { accounts++; return available; },
    refreshPreview: async () => { previews++; return available; },
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
    now: () => time,
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  async function runNext(delay) {
    assert.equal(timer.delay, delay);
    time += delay;
    timer.run();
    await refresh.refreshFollowed();
  }
  await runNext(5000);
  await runNext(60_000);
  await runNext(120_000);
  assert.equal(library.playlists.find(list => list.id === offline).name, '上次完整歌单');
  available = true;
  await runNext(240_000);
  assert.deepEqual([accounts, previews], [4, 4]);
  assert.deepEqual(reads, [offline, healthy, offline, offline, offline]);
  assert.equal(library.playlists.find(list => list.id === offline).name, '更新后的歌单');
  assert.equal(timer.delay, 23 * 60_000);
});

test('QQ Music applies fresh account results to locally followed playlists when retrying after reconnect', async t => {
  const id = 'qqmusic-2180241470';
  const older = { id, name: '已关注歌单', tracks: [song] };
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '恢复联网后新增的歌曲' });
  let library = saveQQMusicPlaylist(emptyLibrary(), older);
  let timer, accountReads = 0, fallbackReads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => { fallbackReads++; return older; },
    updateLibrary: async change => { library = change(library); },
    refreshAccount: async (_shouldContinue, onPlaylist) => {
      if (++accountReads === 1) throw new Error('账号目录暂不可用');
      onPlaylist({ ...older, tracks: [song, added] });
      return true;
    },
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(fallbackReads, 1);
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, [song]);

  assert.equal(refresh.retryAfterReconnect(), true);
  assert.equal(timer.delay, 0);
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(fallbackReads, 1);
  assert.deepEqual(library.playlists.find(list => list.id === id).tracks, [song, added]);
});

test('QQ Music reconnects during a retry and rechecks only the failed playlists and visible preview', async t => {
  const [offline, healthy] = ['qqmusic-2180241470', 'qqmusic-2180241471'];
  let library = [offline, healthy].reduce((current, id) => saveQQMusicPlaylist(current,
    { id, name: '原歌单', tracks: [song] }), emptyLibrary());
  const retryStarted = Promise.withResolvers(), finishOfflineRetry = Promise.withResolvers();
  const reads = [];
  let time = 0, timer, offlineReads = 0, accountReads = 0, previewReads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async target => {
      const id = 'qqmusic-' + links.qqMusicLink(target).id;
      reads.push(id);
      if (id === offline && ++offlineReads < 3) {
        if (offlineReads === 2) {
          retryStarted.resolve();
          await finishOfflineRetry.promise;
        }
        throw new Error('网络不可用');
      }
      return { id, name: '已更新歌单', tracks: [song] };
    },
    refreshAccount: async () => { accountReads++; return true; },
    refreshPreview: async () => { previewReads++; return true; },
    updateLibrary: async change => { library = change(library); },
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
    now: () => time,
  });
  t.after(() => { finishOfflineRetry.resolve(); return refresh.dispose(); });
  refresh.setMinutes(30);
  time += timer.delay;
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(reads, [offline, healthy]);
  assert.equal(timer.delay, 60_000);

  time += timer.delay;
  timer.run();
  const retry = refresh.refreshFollowed();
  await retryStarted.promise;
  assert.equal(previewReads, 1);
  assert.equal(refresh.retryAfterReconnect('preview'), true);
  assert.equal(refresh.retryAfterReconnect('preview'), false);
  finishOfflineRetry.resolve();
  await retry;
  assert.equal(timer.delay, 0);

  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(reads, [offline, healthy, offline, offline]);
  assert.equal(accountReads, 1);
  assert.equal(previewReads, 2);
  assert.equal(library.playlists.find(list => list.id === offline).name, '已更新歌单');
  assert.equal(timer.delay, 29 * 60_000);
});

test('QQ Music retries followed playlists when the first library read fails', async t => {
  const id = 'qqmusic-2180241470';
  let library = saveQQMusicPlaylist(emptyLibrary(), { id, name: '已关注的歌单', tracks: [song] });
  let accountReads = 0, libraryReads = 0, time = 5000, timer;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => {
      if (++libraryReads === 1) throw new Error('歌单库读取失败');
      return library;
    },
    lookup: async () => ({ id, name: '更新后的歌单', tracks: [song] }),
    updateLibrary: async change => { library = change(library); },
    refreshAccount: async () => { accountReads++; },
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
    now: () => time,
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(library.playlists.find(list => list.id === id).name, '已关注的歌单');
  assert.equal(timer.delay, 60_000);

  time += timer.delay;
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(library.playlists.find(list => list.id === id).name, '更新后的歌单');
  assert.equal(accountReads, 1);
  assert.equal(timer.delay, 29 * 60_000);
});

test('newly synced QQ Music playlists retry incomplete reads without rerunning the account refresh', async t => {
  const id = 'qqmusic-2180241470';
  const before = emptyLibrary();
  let library = saveQQMusicPlaylist(before, { id, name: '同步来的歌单', tracks: [song] });
  const timers = new Set();
  const updated = Promise.withResolvers();
  let reads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => {
      return ++reads === 1 ? { id, name: '部分响应', tracks: [], partial: true }
        : { id, name: '完整歌单', tracks: [song] };
    },
    updateLibrary: async change => {
      library = change(library);
      if (reads === 2) updated.resolve();
    },
    refreshAccount: async () => assert.fail('received playlists should not refresh the account directory'),
    setTimer: (run, delay) => { const timer = { run, delay }; timers.add(timer); return timer; },
    clearTimer: timer => timers.delete(timer),
    now: () => 0,
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  const regular = [...timers][0];
  await refresh.refreshReceived(before, library);
  assert.deepEqual(library.playlists.at(-1).tracks, [song]);
  assert.equal(library.playlists.at(-1).name, '同步来的歌单');
  const retry = [...timers].find(timer => timer.delay === 60_000);
  assert.ok(retry);
  timers.delete(retry);
  retry.run();
  await updated.promise;
  assert.equal(reads, 2);
  assert.equal(library.playlists.at(-1).name, '完整歌单');
  assert.deepEqual([...timers], [regular]);
});

test('QQ Music cloud updates keep independent retry times when two followed playlists return incomplete data', async t => {
  const firstId = 'qqmusic-2180241470', secondId = 'qqmusic-2180241471';
  let library = emptyLibrary(), time = 0;
  const reads = [];
  const remainingFailures = new Map([[firstId, 2], [secondId, 1]]);
  const timers = new Set();
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async url => {
      const id = 'qqmusic-' + links.qqMusicLink(url).id;
      reads.push([id, time]);
      const remaining = remainingFailures.get(id);
      remainingFailures.set(id, remaining - 1);
      return remaining > 0 ? { id, name: '部分响应', tracks: [], partial: true }
        : { id, name: `完整歌单 ${id}`, tracks: [song] };
    },
    updateLibrary: async change => { library = change(library); },
    refreshAccount: async () => assert.fail('retry should only read the failed playlist'),
    setTimer: (run, delay) => { const timer = { run, at: time + delay }; timers.add(timer); return timer; },
    clearTimer: timer => timers.delete(timer),
    now: () => time,
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  const [normal] = timers;
  async function accept(id) {
    const before = library;
    library = saveQQMusicPlaylist(library, { id, name: '同步来的歌单', tracks: [song] });
    await refresh.refreshReceived(before, library);
  }
  async function retryAt(at) {
    time = at;
    const retry = [...timers].find(timer => timer.at === at);
    assert.ok(retry, `retry at ${at}`);
    retry.run();
    await refresh.refreshReceived(library, { ...library });
  }

  await accept(firstId);
  time = 30_000;
  await accept(secondId);
  await retryAt(60_000);
  assert.equal(library.playlists.find(list => list.id === firstId).name, '同步来的歌单');
  assert.deepEqual(library.playlists.find(list => list.id === firstId).tracks, [song]);
  assert.equal(library.playlists.find(list => list.id === secondId).name, '同步来的歌单');
  await retryAt(90_000);
  await retryAt(180_000);
  assert.deepEqual(reads, [[firstId, 0], [secondId, 30_000], [firstId, 60_000], [secondId, 90_000], [firstId, 180_000]]);
  assert.deepEqual(library.playlists.slice(-2).map(list => list.name), [`完整歌单 ${firstId}`, `完整歌单 ${secondId}`]);
  assert.deepEqual([...timers], [normal]);
});

test('returning to the foreground immediately retries an overdue QQ Music cloud update', async t => {
  const id = 'qqmusic-2180241470';
  const before = emptyLibrary();
  let library = before;
  let time = 0, reads = 0, accountReads = 0;
  const timers = new Set();
  const updated = Promise.withResolvers();
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => ++reads === 1 ? { id, name: '部分响应', tracks: [], partial: true }
      : { id, name: '完整歌单', tracks: [song] },
    updateLibrary: async change => { library = change(library); updated.resolve(); },
    refreshAccount: async () => { accountReads++; },
    setTimer: (run, delay) => { const timer = { run, delay }; timers.add(timer); return timer; },
    clearTimer: timer => timers.delete(timer),
    now: () => time,
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshFollowed();
  const [regular] = timers;
  library = saveQQMusicPlaylist(before, { id, name: '同步来的歌单', tracks: [song] });
  await refresh.refreshReceived(before, library);
  const retry = [...timers].find(timer => timer.delay === 60_000);
  assert.ok(retry);
  time = 59_999;
  assert.equal(refresh.refreshIfDue(), false);
  time = 80_000;
  assert.equal(refresh.refreshIfDue(), true);
  assert.equal(refresh.refreshIfDue(), false);
  retry.run();
  await updated.promise;
  assert.equal(reads, 2);
  assert.equal(accountReads, 1);
  assert.equal(library.playlists.at(-1).name, '完整歌单');
  assert.deepEqual([...timers], [regular]);
});

test('a queued retry cannot reread a QQ Music playlist already being checked for a newer cloud update', async t => {
  const id = 'qqmusic-2180241470';
  const before = emptyLibrary();
  const received = { id, name: '云端歌单', tracks: [song] };
  let library = saveQQMusicPlaylist(before, received);
  const lookupStarted = Promise.withResolvers(), finishLookup = Promise.withResolvers();
  const timers = new Set();
  let reads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => {
      if (++reads === 1) return { ...received, partial: true };
      if (reads === 2) {
        lookupStarted.resolve();
        await finishLookup.promise;
        return { ...received, name: '最新歌单' };
      }
      return { ...received, name: '冗余读取返回的旧歌单' };
    },
    updateLibrary: async change => { library = change(library); },
    setTimer: (run, delay) => { const timer = { run, delay }; timers.add(timer); return timer; },
    clearTimer: timer => timers.delete(timer),
    now: () => 0,
  });
  t.after(() => { finishLookup.resolve(); return refresh.dispose(); });
  refresh.setMinutes(30);
  await refresh.refreshReceived(before, library);
  const retry = [...timers].find(timer => timer.delay === 60_000);
  assert.ok(retry);

  const previous = library;
  library = saveQQMusicPlaylist(library, { ...received, name: '另一台设备收到的歌单' }, true);
  const updated = refresh.refreshReceived(previous, library);
  await lookupStarted.promise;
  timers.delete(retry);
  retry.run();
  finishLookup.resolve();
  await updated;

  assert.equal(reads, 2);
  assert.equal(library.playlists.find(list => list.id === id).name, '最新歌单');
});

test('a transient binding store failure during startup gets an early QQ Music source retry', async t => {
  const id = '2180241470';
  const boundPlaylist = { id: 'qqmusic-' + id, name: '绑定的私有歌单', tracks: [song] };
  let boundReads = 0, timer, time = 5000;
  const requested = [], published = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => emptyLibrary(),
    lookup: async () => assert.fail('private source checks use the account result'),
    updateLibrary: async () => assert.fail('the private playlist has a binding without a followed copy'),
    loadBoundSourceIds: async () => {
      if (++boundReads === 1) throw new Error('暂时无法读取绑定记录');
      return [id];
    },
    refreshAccount: async (_continue, publish, ids) => {
      requested.push(ids);
      if (ids.includes(id)) publish(boundPlaylist);
      return true;
    },
    onSourceRefreshed: (sourceId, result) => published.push([sourceId, result]),
    now: () => time,
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  timer.run();
  await refresh.refreshFollowed();
  assert.equal(timer.delay, 60_000);
  assert.deepEqual(requested, [[]]);
  time += timer.delay;
  timer.run();
  await refresh.refreshFollowed();
  assert.deepEqual(requested, [[], [id]]);
  assert.deepEqual(published, [[id, boundPlaylist]]);
  assert.equal(timer.delay, 29 * 60_000);
});

test('a completed QQ Music response matching the superseded copy cannot roll back a recent peer update', async t => {
  const id = 'qqmusic-2180241470';
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '另一台设备收到的歌曲' });
  const before = saveQQMusicPlaylist(emptyLibrary(), { id, name: '已关注歌单', tracks: [song] });
  const peer = saveQQMusicPlaylist(before, { id, name: '已关注歌单', tracks: [song, added] }, true);
  let library = peer;
  let response = before.playlists.at(-1);
  let time = 10_000;
  const timers = new Set();
  const published = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => response,
    updateLibrary: async change => { library = change(library); },
    onSourceRefreshed: (_, result) => published.push(result),
    now: () => time,
    setTimer: (run, delay) => { const timer = { run, delay }; timers.add(timer); return timer; },
    clearTimer: timer => timers.delete(timer),
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshReceived(before, peer);
  assert.equal(library, peer);
  assert.deepEqual(published, []);
  for (const minutes of [1, 2, 4]) {
    const retry = [...timers].find(timer => timer.delay === minutes * 60_000);
    assert.ok(retry);
    time += retry.delay;
    timers.delete(retry);
    retry.run();
    await refresh.refreshReceived(library, { ...library });
    assert.equal(library, peer);
    assert.deepEqual(published, []);
  }

  // A later platform removal can restore the earlier contents after the retry window.
  time += 60_000;
  await refresh.refresh(id);
  assert.deepEqual(published, [response]);
  assert.deepEqual(library.playlists.at(-1).tracks, [song]);
});

test('a QQ Music response rejected by a concurrent edit is not sent to bound playlists', async t => {
  for (const fromAccount of [false, true]) {
    await t.test(fromAccount ? 'account refresh' : 'followed playlist refresh', async t => {
      const id = 'qqmusic-2180241470';
      const original = { id, name: '已关注歌单', tracks: [song] };
      const response = { ...original, name: '较早的刷新结果' };
      let library = saveQQMusicPlaylist(emptyLibrary(), original);
      const started = Promise.withResolvers();
      const release = Promise.withResolvers();
      const publications = [];
      const refresh = createQQMusicRefresh({
        loadLibrary: async () => library,
        updateLibrary: async change => { library = change(library); },
        lookup: async () => {
          started.resolve();
          await release.promise;
          return response;
        },
        refreshAccount: fromAccount ? async (_shouldContinue, publish) => {
          started.resolve();
          await release.promise;
          publish(response);
          return true;
        } : undefined,
        onSourceRefreshed: (_id, result) => publications.push(result),
        setTimer: () => 1, clearTimer() {},
      });
      t.after(() => refresh.dispose());
      refresh.setMinutes(30);
      const running = refresh.refreshFollowed();
      await started.promise;
      library = saveQQMusicPlaylist(library, { ...original, name: '另一台设备保存的歌单' }, true);
      release.resolve();
      await running;
      assert.equal(library.playlists.at(-1).name, '另一台设备保存的歌单');
      assert.deepEqual(publications, []);
    });
  }
});

test('consecutive peer edits reject both stale QQ Music snapshots and still allow a verified revert', async t => {
  const id = 'qqmusic-2180241470';
  const moved = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz') });
  const last = normalizeTrack({ url: links.qqMusicSongUrl('0039MnYb0qxYhV') });
  const first = { id, name: '已关注歌单', tracks: [song, moved, last] };
  const reordered = { ...first, tracks: [last, moved, song] };
  const removed = { ...first, tracks: [last, song] };
  const initial = saveQQMusicPlaylist(emptyLibrary(), first);
  const peerReordered = saveQQMusicPlaylist(initial, reordered);
  const peerRemoved = saveQQMusicPlaylist(peerReordered, removed);
  let library = peerReordered;
  let platform = first;
  const received = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => { received.push(platform); return platform; },
    updateLibrary: async change => { library = change(library); },
    setTimer: () => 1, clearTimer() {},
  });
  t.after(() => refresh.dispose());

  await refresh.refreshReceived(initial, peerReordered);
  assert.deepEqual(received, [], 'receiving edits with periodic refresh disabled does not start a platform read');
  refresh.setMinutes(30);
  library = peerRemoved;
  await refresh.refreshReceived(peerReordered, peerRemoved);
  assert.deepEqual(received, [first]);
  assert.equal(library, peerRemoved);

  refresh.setMinutes(0);
  platform = reordered;
  assert.deepEqual(await refresh.refresh(id), { partial: false, conflict: true });
  assert.equal(library, peerRemoved);

  await refresh.syncAccount(async publish => { publish(first); }, { verifiedEdit: true });
  assert.deepEqual(library.playlists.at(-1), first);
  platform = first;
  assert.deepEqual(await refresh.refresh(id), { partial: false, conflict: false });
  platform = removed;
  assert.deepEqual(await refresh.refresh(id), { partial: false, conflict: true });
  assert.deepEqual(library.playlists.at(-1), first);
});

test('an existing followed playlist immediately rechecks a peer update received during its previous lookup', async t => {
  const id = 'qqmusic-2180241470';
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增曲目' });
  const newer = normalizeTrack({ url: links.qqMusicSongUrl('0039MnYb0qxYhV'), title: '后续新增曲目' });
  const before = saveQQMusicPlaylist(emptyLibrary(), { id, name: '已关注歌单', tracks: [song] });
  let library = before;
  const oldLookup = Promise.withResolvers();
  const firstStarted = Promise.withResolvers();
  let reads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    lookup: async () => {
      if (++reads === 1) { firstStarted.resolve(); return oldLookup.promise; }
      return { id, name: '当前平台歌单', tracks: [newer, added] };
    },
    updateLibrary: async change => { library = change(library); },
    refreshAccount: async () => assert.fail('peer changes do not require an account-wide refresh'),
    setTimer: () => 1, clearTimer() {},
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);

  const initial = emptySyncDocument('a'.repeat(36));
  const deviceA = captureLibraryEdits(initial, null, before, 1);
  function receive(peerBefore, changes, time) {
    const prior = library;
    const peer = captureLibraryEdits({ ...deviceA, device: 'b'.repeat(36) }, peerBefore, changes, time);
    library = materializeLibrary(mergeSyncDocuments(deviceA, [wireSyncDocument(peer)]), prior);
    return refresh.refreshReceived(prior, library);
  }
  const edit = { ...song, title: '手机改过的歌名', customTitle: true };
  const metadataOnly = saveQQMusicPlaylist(before, { id, name: '已关注歌单', tracks: [edit] });
  await receive(before, metadataOnly, 2);
  assert.equal(reads, 0);
  assert.equal(library.playlists.at(-1).tracks[0].title, edit.title);

  const firstUpdate = saveQQMusicPlaylist(before, { id, name: '平台改名', tracks: [song, added] });
  const first = receive(before, firstUpdate, 3);
  await firstStarted.promise;
  const secondUpdate = saveQQMusicPlaylist(before, { id, name: '当前平台歌单', tracks: [added, newer, song] });
  const second = receive(before, secondUpdate, 4);
  oldLookup.resolve({ id, name: '旧响应', tracks: [song] });

  await Promise.all([first, second]);
  assert.equal(reads, 2);
  assert.equal(library.playlists.at(-1).name, '当前平台歌单');
  assert.deepEqual(library.playlists.at(-1).tracks.map(track => track.url), [newer.url, added.url]);
});

test('manual QQ Music refreshes preserve a newer peer copy even after an intervening fresh response', async t => {
  const id = 'qqmusic-2180241470';
  const sourceId = links.qqMusicPlaylistId(id);
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增曲目' });
  const old = { id, name: '已关注歌单', tracks: [song] };
  const current = { ...old, tracks: [song, added] };
  const before = saveQQMusicPlaylist(emptyLibrary(), old);
  let library = saveQQMusicPlaylist(before, current, true);
  let platform = current;
  const published = [];
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async () => platform,
    refreshAccount: async (_continue, publish) => { publish(platform); return true; },
    loadBoundSourceIds: async () => [sourceId],
    onSourceRefreshed: (_id, result) => published.push(result),
    now: () => 10_000,
    setTimer: () => 1, clearTimer() {},
  });
  t.after(() => refresh.dispose());
  refresh.setMinutes(30);
  await refresh.refreshReceived(before, library);

  platform = old;
  assert.deepEqual(await refresh.refresh(id), { partial: false, conflict: true });
  assert.equal(await refresh.syncAll(async collections => {
    assert.equal(collections.get(sourceId).isCurrent(), false);
    return true;
  }), false);
  await refresh.syncAccount(async publish => { publish(old); }, { ids: [sourceId] });
  assert.deepEqual(library.playlists.at(-1), current);
  assert.deepEqual(published, [current]);

  await refresh.syncAccount(async publish => { publish(old); }, { ids: [sourceId], verifiedEdit: true });
  assert.deepEqual(library.playlists.at(-1), old);
  platform = current;
  assert.deepEqual(await refresh.refresh(id), { partial: false, conflict: true });
  assert.deepEqual(library.playlists.at(-1), old, 'a stale cache cannot restore a track after a verified removal');
  assert.deepEqual(published, [current]);
});

test('opening a QQ Music account playlist updates its followed copy and bound local playlist from the same response', async t => {
  const sourceId = '2180241470';
  const id = 'qqmusic-' + sourceId;
  const added = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '新增曲目' });
  const previous = { id, name: '原歌单名称', tracks: [song] };
  const current = { id, name: '最新歌单名称', tracks: [added, song] };
  let library = saveQQMusicPlaylist(emptyLibrary(), previous);
  const start = Date.now();
  let binding = { id: 'binding', provider: 'qqmusic', sourceId, playlistId: 'favorites', name: previous.name, seen: [song.url] };
  let reads = 0, publications = 0, accountRevision = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => library,
    updateLibrary: async change => { library = change(library); },
    lookup: async () => assert.fail('An opened account playlist must use the signed-in read'),
    guardSourceSnapshot() { const revision = accountRevision; return () => revision === accountRevision; },
    onSourceRefreshed(id, result) {
      publications++;
      ({ library, binding } = applyBindingCollection(library, binding, { ...result, id }, binding, start));
    },
    setTimer: () => 1, clearTimer() {},
  });
  t.after(() => refresh.dispose());
  const read = async () => { reads++; return current; };
  assert.equal(await refresh.refreshVisibleAccountPlaylist(sourceId, read), undefined);
  assert.equal(reads, 0);

  refresh.setMinutes(30);
  const incomplete = { ...current, tracks: [], partial: true };
  assert.equal(await refresh.refreshVisibleAccountPlaylist(sourceId, async () => incomplete), incomplete);
  assert.equal(publications, 0);
  assert.deepEqual(library.playlists.at(-1), previous);

  await refresh.refreshVisibleAccountPlaylist(sourceId, async () => { accountRevision++; return current; });
  assert.equal(publications, 0);
  assert.deepEqual(library.playlists.at(-1), previous);

  assert.equal(await refresh.refreshVisibleAccountPlaylist(sourceId, read), current);
  assert.equal(reads, 1);
  assert.equal(publications, 1);
  assert.deepEqual(library.playlists.at(-1), current);
  assert.deepEqual(library.playlists[0].tracks.map(track => track.url), [added.url]);
  assert.equal(binding.name, current.name);
});

test('followed QQ Music playlists sync as named playlists and refresh without discarding absent partial results', () => {
  const source = 'qqmusic-2180241470';
  const link = links.qqMusicPlaylistUrl(source);
  assert.equal(bindingSourceId('qqmusic', '分享歌单 ' + link), '2180241470');
  assert.equal(bindingSourceId('qqmusic', url), '');
  const second = normalizeTrack({ url: links.qqMusicSongUrl('003dPfPq4VgCmz'), title: '第二首曲目' });
  const third = normalizeTrack({ url: links.qqMusicSongUrl('0039MnYb0qxYhV'), title: '第三首曲目' });
  const result = { id: source, name: 'QQ 音乐收藏', tracks: [song, second, third] };
  const initial = emptyLibrary();
  const saved = saveQQMusicPlaylist(initial, result);
  assert.equal(saveQQMusicPlaylist(initial, result, true), initial, 'a late refresh must not recreate a removed playlist');
  assert.equal(saveQQMusicPlaylist(saved, { ...result, tracks: [], partial: true }), saved);
  assert.equal(saveQQMusicPlaylist(saved, { ...result, name: '旧名称', tracks: [second], partial: true }, true), saved);
  assert.throws(() => saveQQMusicPlaylist(initial, { ...result, tracks: [second], partial: true }), /未完整读取/);
  assert.deepEqual(saveQQMusicPlaylist(saved, { ...result, tracks: [] }).playlists[1].tracks, []);
  const document = captureLibraryEdits({ format: 'kilikili-playlist-sync', version: 1, device: 'a'.repeat(36), clock: 0, records: [] },
    null, saved, 1);
  assert.deepEqual(materializeLibrary(checkedSyncDocument(wireSyncDocument(document)), initial), saved);
  const refreshed = saveQQMusicPlaylist(saved, { ...result, tracks: [third, song] }, true);
  const after = captureLibraryEdits(document, saved, refreshed, 10);
  const peerDocument = mergeSyncDocuments({ ...document, device: 'b'.repeat(36) }, [wireSyncDocument(after)]);
  const peer = materializeLibrary(peerDocument, saved);
  assert.deepEqual(peer, refreshed, 'the peer follows complete upstream order and does not move removed QQ songs to the local trash');
  assert.deepEqual(materializeLibrary(mergeSyncDocuments(after, [wireSyncDocument(document)]), refreshed),
    refreshed, 'the peer snapshot from before the refresh cannot restore the removed song');
});

test('QQ Music links have one track identity across web and share formats', () => {
  assert.equal(trackIdentity('分享钢琴曲 ' + url + '?from=share。'), url);
  assert.equal(trackIdentity('https://i.y.qq.com/n2/m/share/details/song.html?songmid=' + id), url);
  assert.equal(links.qqMusicLink('https://c6.y.qq.com/base/fcgi-bin/u?__=abc123&tracking=1').url,
    'https://c6.y.qq.com/base/fcgi-bin/u?__=abc123');
  assert.equal(song.kind, 'qqmusic');
  assert.equal(links.qqMusicLink(url.replace('y.qq.com', 'y.qq.com.example.net')), null);
});

test('mixed-version sync keeps followed QQ Music playlists whole and hides them from legacy clients', () => {
  const initial = emptyLibrary();
  const sourceId = 'qqmusic-2180241470';
  const ordinary = { ...initial, playlists: [{ ...initial.playlists[0], tracks: [song] }] };
  const followed = saveQQMusicPlaylist(ordinary, { id: sourceId, name: '已关注歌单', tracks: [song] });
  const document = captureLibraryEdits(emptySyncDocument('a'.repeat(36)), null, followed, 10);
  const wire = wireSyncDocument(document);
  const { qqmusic, ...legacy } = wire;
  const legacyView = materializeLibrary(checkedSyncDocument(legacy), initial);
  assert.deepEqual(legacyView.playlists, initial.playlists);
  assert(qqmusic.records.some(record => JSON.stringify([sourceId, 'name']) === record.key));
  assert.deepEqual(materializeLibrary(checkedSyncDocument(wire), initial), followed);
  assert.deepEqual(wireSyncDocument(wire), wire);

  // An older sync file may have kept the playlist metadata in the base section.
  const olderWire = { ...legacy, records: [...legacy.records, ...qqmusic.records.filter(record => JSON.parse(record.key).length === 2)],
    qqmusic: { records: qqmusic.records.filter(record => JSON.parse(record.key).length === 3) } };
  assert.deepEqual(materializeLibrary(checkedSyncDocument(olderWire), initial), followed);
  const emptyFollow = saveQQMusicPlaylist(followed, { id: sourceId, name: '已关注歌单', tracks: [] }, true);
  const removedSong = captureLibraryEdits(checkedSyncDocument(olderWire), followed, emptyFollow, 200);
  const olderEdit = wireSyncDocument(removedSong);
  delete olderEdit.qqmusic.qqMusicTrackLists;
  assert.deepEqual(materializeLibrary(mergeSyncDocuments(document, [olderEdit]), followed), emptyFollow);

  const deleted = wireSyncDocument(captureLibraryEdits(document, followed, ordinary, 20));
  assert(!deleted.records.some(record => JSON.parse(record.key)[0] === sourceId));
  assert.deepEqual(materializeLibrary(mergeSyncDocuments(document, [deleted]), followed), ordinary);
});

test('an unavailable QQ Music track never requests a CDN, and replacements cannot redirect outside allowed hosts', async () => {
  let restricted = true;
  const calls = [];
  const service = createQQMusic({ links, normalizeTrack, maxTracks: 25, fetch: async (address, options) => {
    calls.push(address);
    const target = new URL(address);
    if (target.hostname === 'u.y.qq.com') {
      return Response.json({ code: 0, req: { code: 0, data: {
        midurlinfo: [{ songmid: id, purl: restricted ? '' : 'C400audio.m4a?vkey=abc' }],
        sip: ['http://aqqmusic.tc.qq.com/', 'https://sjy6.stream.qqmusic.qq.com/'],
      } } });
    }
    if (target.hostname === 'aqqmusic.tc.qq.com') return new Response(null, {
      status: 302, headers: { Location: 'https://untrusted.example/track.m4a' },
    });
    assert.equal(target.hostname, 'sjy6.stream.qqmusic.qq.com');
    assert.equal(options.headers.Range, 'bytes=0-3');
    return new Response('test', { status: 206, headers: { 'Content-Type': 'audio/mp4', 'Content-Range': 'bytes 0-3/4' } });
  } });
  assert.deepEqual(await service.resolvePlayback(id), { sources: [], status: 'unknown', reason: 'unverified' });
  assert.equal(calls.length, 1);
  restricted = false;
  const media = service.open((await service.resolvePlayback(id)).sources);
  const playable = await service.handle(new Request(media, { headers: { Range: 'bytes=0-3' } }));
  assert.equal(playable.status, 206);
  assert.equal(await playable.text(), 'test');
  assert.ok(!calls.some(address => address.includes('untrusted.example')));
  service.clear();
  assert.equal((await service.handle(new Request(media))).status, 404);
});

test('QQ Music availability distinguishes playable, restricted, missing and unverifiable responses', async () => {
  const restricted = '0039MnYb0qxYhV', missing = 'zzzzzzzzzzzzzz', timedOut = 'yyyyyyyyyyyyyy';
  const exists = 'xxxxxxxxxxxxxx', absent = 'wwwwwwwwwwwwww';
  const mids = [id, restricted, missing, timedOut, exists, absent];
  const detailsChecked = [];
  let account = '', switchAccount = false, rateLimited = false;
  const service = createQQMusic({ links, normalizeTrack, maxTracks: 25, accountId: async () => account,
    fetch: async address => {
      const target = new URL(address);
      if (target.hostname === 'u.y.qq.com') {
        if (rateLimited) return new Response(null, { status: 429 });
        if (switchAccount) account = '42';
        const { req } = JSON.parse(target.searchParams.get('data'));
        assert.deepEqual(req.param.songmid, mids);
        return Response.json({ code: 0, req: { code: 0, data: {
          sip: ['https://aqqmusic.tc.qq.com/'], midurlinfo: [
            { songmid: id, purl: 'C400audio.m4a?vkey=abc', result: 0 },
            { songmid: restricted, purl: '', result: 104003 },
            ...[missing, timedOut, exists].map(mid => ({ songmid: mid, purl: '', result: 101404 })),
          ],
        } } });
      }
      const mid = target.searchParams.get('songmid');
      detailsChecked.push(mid);
      if (mid === timedOut) return new Response(null, { status: 503 });
      return Response.json({ code: 0, data: mid === exists ? [{ mid }] : [] });
    } });
  const urls = mids.map(links.qqMusicSongUrl);
  const result = await service.checkTracks(urls);
  assert.deepEqual(result.map(item => item.url), urls);
  assert.deepEqual(result.map(({ status, reason }) => [status, reason]), [
    ['valid', 'available'], ['unknown', 'qqmusic-restricted'], ['invalid', 'qqmusic-not-found'],
    ['unknown', 'unverified'], ['unknown', 'unverified'], ['unknown', 'unverified'],
  ]);
  assert.deepEqual(detailsChecked.sort(), [missing, timedOut, exists].sort());
  rateLimited = true;
  await assert.rejects(service.checkTracks(urls), /限制了请求/);
  rateLimited = false;
  switchAccount = true;
  await assert.rejects(service.checkTracks(urls), /账号已变化/);
});

test('QQ Music and Douyin share playlists with old clients and restore the mixed playback and history on new clients', () => {
  const device = 'a'.repeat(36);
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/7370000000000000000' });
  const bili = normalizeTrack({ url: 'https://www.bilibili.com/video/av170001/' });
  const tracks = [bili, douyin, song];
  const library = emptyLibrary();
  library.playlists[0].tracks = tracks;
  const document = captureLibraryEdits({ format: 'kilikili-playlist-sync', version: 1, device, clock: 0, records: [] }, null, library, 1);
  const playbackSession = { at: document.clock, by: device, state: portablePlayback({
    queue: { playlistId: 'favorites', tracks, index: 2 }, playback: { track: song, time: 37 },
  }) };
  const listening = { version: 1, id: device, revision: 1, tracks: {}, playlists: {}, history: tracks.map(track => ({ at: 1, track })) };
  const wire = wireSyncDocument({ ...document, playbackSession, listening });
  assert.ok(wire.qqmusic.records.length);
  assert.ok(wire.douyin.records.length);
  assert.deepEqual(wire.listening.history.map(entry => entry.track.url), [bili.url]);
  const { qqmusic, ...withoutQQ } = wire;
  assert.deepEqual(checkedSyncDocument(withoutQQ).listening.history.map(entry => entry.track.url), [bili.url, douyin.url]);
  const restored = checkedSyncDocument(wire);
  assert.deepEqual(restored.playbackSession, playbackSession);
  assert.deepEqual(restored.listening, listening);
  assert.deepEqual(materializeLibrary(restored, emptyLibrary()).playlists[0].tracks, tracks);
});
