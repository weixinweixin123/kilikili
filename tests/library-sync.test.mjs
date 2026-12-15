import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { editLibraryTrack, emptyLibrary, inheritTrackEdits, normalizeLibrary, normalizeTrack, saveQQMusicPlaylist, MAX_PLAYLIST_TRACKS } from '../shared/library.mjs';
import { createQQMusicRefresh } from '../shared/qqmusic-refresh.mjs';
import { movePlaylistTracks, officialSongPage } from '../shared/library.mjs';
import { qqMusicPlaylistUrl, qqMusicSongUrl } from '../shared/qqmusic.mjs';
import { filterSyncDocument, normalizeSyncCategories } from '../shared/sync-categories.mjs';
import { captureLibraryEdits, checkedSyncDocument, emptySyncDocument, importLibrary, libraryBackup, materializeLibrary,
  mergeLibraryEdits, mergeSyncDocuments, portableLibrary, readLibraryBackup, retireDeletedPlaylistBindings } from '../shared/library-sync.mjs';

const require = createRequire(import.meta.url);
const { createLibraryStore } = require('../electron/library-store.cjs');
const { createLibrarySync, readJson, FOLDER } = require('../electron/library-sync.cjs');
const { createPlaylistBindings } = require('../electron/playlist-bindings.cjs');
const A = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const clone = value => structuredClone(value);
const track = id => normalizeTrack({ url: `https://www.bilibili.com/video/av${id}/`, title: `Song ${id}`, artist: 'Artist' });
function library(...ids) {
  const value = emptyLibrary();
  value.playlists[0].tracks = ids.map(track);
  return value;
}
function peers(value) {
  const first = captureLibraryEdits(emptySyncDocument(A), null, value, 100);
  return { a: first, b: mergeSyncDocuments(emptySyncDocument(B), [first]) };
}

test('custom metadata survives without a local playlist membership and merges across devices', () => {
  const original = emptyLibrary();
  const song = normalizeTrack({ url: qqMusicSongUrl('003dPfPq4VgCmz'), title: 'Provider title', artist: 'Provider artist' });
  const titled = editLibraryTrack(original, song.url, { title: 'My title' });
  const credited = editLibraryTrack(original, song.url, { artist: 'My artist' });
  const reloaded = normalizeLibrary(JSON.parse(JSON.stringify(titled)));
  assert.equal(reloaded.playlists[0].tracks.length, 0);
  assert.equal(inheritTrackEdits(reloaded, song).title, 'My title');
  const { a, b } = peers(original);
  const aNext = captureLibraryEdits(a, original, titled, 200);
  const bNext = captureLibraryEdits(b, original, credited, 201);
  const merged = materializeLibrary(mergeSyncDocuments(aNext, [bNext]), titled);
  assert.deepEqual(merged, materializeLibrary(mergeSyncDocuments(bNext, [aNext]), credited));
  const expected = { ...song, title: 'My title', artist: 'My artist', customTitle: true, customArtist: true };
  assert.deepEqual(inheritTrackEdits(merged, song), expected);
  assert.deepEqual(inheritTrackEdits(mergeLibraryEdits(original, titled, credited), song), expected);
  const backup = libraryBackup(merged);
  assert.deepEqual(inheritTrackEdits(importLibrary(original, backup), song), expected);
  const optedOut = filterSyncDocument(aNext, normalizeSyncCategories({ playlists: false }));
  assert.equal(inheritTrackEdits(materializeLibrary(optedOut, original), song), song);
  const refreshed = saveQQMusicPlaylist(merged, { id: 'qqmusic-1234', name: 'Online playlist', tracks: [song] });
  assert.deepEqual(refreshed.playlists[1].tracks[0], expected);
});

test('scheduled QQ Music and Douyin replacements add new tracks and preserve prior imports across devices', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-sync-schedule-'));
  const documents = new Map();
  const cloud = {
    status: async () => ({ loggedIn: true, scope: 'a'.repeat(64) }),
    openTransport: async () => ({
      read: async () => [...documents].map(([name, document]) => ({ name, document: clone(document) })),
      write: async document => documents.set(`${document.device}.json`, clone(document)),
    }),
  };
  const previousQQ = normalizeTrack({ url: qqMusicSongUrl('003dPfPq4VgCmz') });
  const previousDouyin = normalizeTrack({ url: 'https://www.douyin.com/video/6961737553342991650' });
  const qq = normalizeTrack({ url: qqMusicSongUrl('004dPfPq4VgCmz') });
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/6961737553342991651' });
  const initial = [previousQQ.url, previousDouyin.url].sort();
  const expected = [...initial, qq.url, douyin.url].sort();
  const sourceTracks = { qqmusic: [previousQQ], douyin: [previousDouyin] };
  const [sender, receiver] = ['first', 'second'].map(id => {
    const sync = createLibrarySync({ filePath: path.join(root, id, 'sync.json'),
      store: createLibraryStore(path.join(root, id, 'library.json')), cloud });
    const scheduledChecks = [];
    const providers = Object.fromEntries(Object.keys(sourceTracks).map(provider => [provider, {
      read: async sourceId => {
        if (id === 'second') throw new Error('请先登录来源平台');
        return { id: sourceId, name: provider, tracks: sourceTracks[provider] };
      },
    }]));
    const bindings = createPlaylistBindings({ filePath: path.join(root, id, 'bindings.json'), librarySync: sync, providers,
      setTimer: (refresh, delay) => setTimeout(() => { scheduledChecks.push(refresh()); }, delay) });
    sync.attachPlaylistBindingStore(bindings);
    return { sync, bindings, scheduledChecks };
  });
  const devices = [sender, receiver];
  t.after(async () => {
    await Promise.all(devices.map(async ({ bindings, sync }) => { await bindings.dispose(); await sync.dispose(); }));
    await fs.rm(root, { recursive: true, force: true });
  });
  for (const { sync, bindings } of devices) {
    await sync.saveLibrary(emptyLibrary());
    await sync.configureCloud();
    await sync.sync();
    await bindings.start();
  }
  await sender.bindings.bind({ playlistId: 'favorites', provider: 'qqmusic', source: '2180241470' });
  await sender.bindings.bind({ playlistId: 'favorites', provider: 'douyin', source: '7345613456789012345' });
  const urls = value => value.playlists[0].tracks.map(item => item.url).sort();
  const waitForCloud = async duration => {
    t.mock.timers.tick(duration);
    await Promise.all(devices.map(({ sync }) => sync.loadLibrary()));
  };
  await waitForCloud(1000);
  await waitForCloud(29_000);
  assert.equal((await receiver.bindings.status()).bindings.length, 2);
  assert.deepEqual(urls((await receiver.sync.loadLibrary()).library), initial);
  await waitForCloud(1000);
  await Promise.all(receiver.scheduledChecks);
  assert.ok((await receiver.bindings.status()).bindings.every(binding => /请先登录/.test(binding.error)));
  sourceTracks.qqmusic = [qq];
  sourceTracks.douyin = [douyin];
  await waitForCloud(569_000);
  assert.equal(sender.scheduledChecks.length, 1);
  await sender.scheduledChecks[0];
  assert.deepEqual(urls((await sender.sync.loadLibrary()).library), expected);
  assert.deepEqual(urls((await receiver.sync.loadLibrary()).library), initial);
  for (let elapsed = 0; elapsed < 1000; elapsed += 100) {
    sender.sync.playbackChanged();
    t.mock.timers.tick(100);
  }
  await sender.sync.loadLibrary();
  const published = materializeLibrary(mergeSyncDocuments(emptySyncDocument(A), [...documents.values()]), emptyLibrary());
  assert.deepEqual(urls(published), expected);
  t.mock.timers.tick(29_000);
  assert.deepEqual(urls((await receiver.sync.loadLibrary()).library), expected);
  const receivedBindings = await receiver.bindings.snapshot();
  assert.deepEqual(receivedBindings.flatMap(binding => binding.seen).sort(), expected);
});

test('Windows resume reads overdue cloud playlist changes once before the timer fires', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { devices: [{ profile, store }] } = await fixture(t, 1);
  const qq = normalizeTrack({ url: qqMusicSongUrl('004dPfPq4VgCmz') });
  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/6961737553342991651' });
  const remote = emptyLibrary();
  remote.playlists[0].tracks = [qq, douyin];
  const document = captureLibraryEdits(emptySyncDocument(A), null, remote, 100);
  let reads = 0;
  let now = 10_000;
  const cloud = {
    status: async () => ({ loggedIn: true, scope: 'a'.repeat(64) }),
    openTransport: async () => ({
      read: async () => ++reads === 1 ? [] : [{ name: `${A}.json`, document }],
      write: async () => {},
    }),
  };
  const sync = createLibrarySync({ filePath: path.join(profile, 'baidu-sync.json'), store, cloud, now: () => now });
  try {
    await sync.configureCloud();
    await sync.sync();
    assert.equal(sync.refreshIfDue(), false);
    now += 31_000;
    assert.equal(sync.refreshIfDue(), true);
    assert.equal(sync.refreshIfDue(), false);
    const { library: received } = await sync.loadLibrary();
    assert.deepEqual(received.playlists[0].tracks.map(track => track.url).sort(), [qq.url, douyin.url].sort());
    t.mock.timers.tick(30_000);
    await sync.loadLibrary();
    assert.equal(reads, 3, 'only one timer is still active after the resume sync');
  } finally {
    await sync.dispose();
  }
});

test('sync file loading measures UTF-8 bytes and accepts a file exactly at its limit', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-sync-size-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'peer.json');
  const data = JSON.stringify({ name: '歌单' });
  await fs.writeFile(file, data);
  assert.deepEqual(await readJson(file, Buffer.byteLength(data)), { name: '歌单' });
  await assert.rejects(readJson(file, data.length), /大小上限/);
});

test('backups allowlist online playlist data and never contain local paths, trash or credentials', () => {
  const input = library(1);
  input.playlists[0].tracks.push({ kind: 'local', url: 'kilikili-local:private', localPath: 'C:\\private\\voice.wav', title: 'Local' });
  input.cookie = 'SECRET'; input.playlists[0].tracks[0].accessToken = 'SECRET';
  const backup = libraryBackup(input);
  assert.ok(!JSON.stringify(backup).includes('private') && !JSON.stringify(backup).includes('SECRET'));
  assert.equal(backup.library.playlists[0].tracks.length, 1);
  assert.deepEqual(readLibraryBackup(backup), portableLibrary(input));
  assert.deepEqual(readLibraryBackup(input), portableLibrary(input), 'legacy library.json can be migrated');
  assert.throws(() => readLibraryBackup({ ...backup, version: 2 }));
  assert.throws(() => readLibraryBackup({ version: 1, playlists: [{ id: 'bad', name: 'Bad', tracks: [{ url: 'https://evil.test' }] }] }));
});

test('simultaneous additions converge in either order and a second sync is idempotent', () => {
  const base = library(1), { a, b } = peers(base);
  const left = library(1, 2), right = library(1, 3);
  const da = captureLibraryEdits(a, portableLibrary(base), left, 200);
  const db = captureLibraryEdits(b, portableLibrary(base), right, 200);
  const ma = mergeSyncDocuments(da, [db]), mb = mergeSyncDocuments(db, [da]);
  const la = materializeLibrary(ma, left), lb = materializeLibrary(mb, right);
  assert.deepEqual(la.playlists, lb.playlists);
  assert.deepEqual(new Set(la.playlists[0].tracks.map(item => item.url)), new Set([1, 2, 3].map(id => track(id).url)));
  assert.deepEqual(captureLibraryEdits(ma, portableLibrary(la), la, 300), ma);
  assert.strictEqual(materializeLibrary(ma, la), la);
});

test('reordering unchanged playlists and songs survives exchange without creating new edits on the peer', () => {
  const base = library(1, 2);
  base.playlists.push({ id: 'other', name: 'Other', tracks: [] }, { id: 'third', name: 'Third', tracks: [] });
  const { a, b } = peers(base), local = clone(base);
  local.playlists.reverse(); local.playlists.at(-1).tracks.reverse();
  const changed = captureLibraryEdits(a, portableLibrary(base), local, 200);
  const document = mergeSyncDocuments(b, [changed]);
  const merged = materializeLibrary(document, base);
  assert.deepEqual(merged.playlists.map(list => list.id), local.playlists.map(list => list.id));
  assert.deepEqual(merged.playlists.at(-1).tracks, local.playlists.at(-1).tracks);
  assert.deepEqual(captureLibraryEdits(document, portableLibrary(merged), merged, 300), document);
});

test('import preserves local custom names unless the imported file explicitly customizes them', () => {
  const current = library(1), incoming = library(1, 2);
  Object.assign(current.playlists[0].tracks[0], { title: 'My title', customTitle: true, artist: 'My artist', customArtist: true });
  const merged = importLibrary(current, libraryBackup(incoming));
  assert.equal(merged.playlists[0].tracks[0].title, 'My title');
  assert.equal(merged.playlists[0].tracks[0].artist, 'My artist');
  Object.assign(incoming.playlists[0].tracks[0], { title: 'Imported title', customTitle: true });
  assert.equal(importLibrary(current, libraryBackup(incoming)).playlists[0].tracks[0].title, 'Imported title');
});

test('independent title and artist changes merge; tombstones defeat stale peers and explicit re-add works', () => {
  const base = library(1), { a, b } = peers(base);
  const left = clone(base), right = clone(base);
  Object.assign(left.playlists[0].tracks[0], { title: 'My title', customTitle: true });
  Object.assign(right.playlists[0].tracks[0], { artist: 'My artist', customArtist: true });
  let merged = mergeSyncDocuments(captureLibraryEdits(a, portableLibrary(base), left, 200),
    [captureLibraryEdits(b, portableLibrary(base), right, 200)]);
  const both = materializeLibrary(merged, base);
  assert.equal(both.playlists[0].tracks[0].title, 'My title');
  assert.equal(both.playlists[0].tracks[0].artist, 'My artist');
  const deleted = captureLibraryEdits(merged, portableLibrary(both), library(), 300);
  merged = mergeSyncDocuments(deleted, [b]);
  const removed = materializeLibrary(merged, base);
  assert.equal(removed.playlists[0].tracks.length, 0);
  assert.equal(removed.trash.length, 1, 'remote removal remains recoverable locally');
  const restored = captureLibraryEdits(merged, portableLibrary(removed), base, 400);
  assert.equal(materializeLibrary(restored, removed).playlists[0].tracks.length, 1);
});

test('playlist deletion keeps local audio on its own device, and local paths never enter sync records', () => {
  const base = library();
  base.playlists.push({ id: 'mine', name: 'Mine', tracks: [track(1),
    normalizeTrack({ kind: 'local', url: 'kilikili-local:own', localPath: 'D:\\own.wav', title: 'Own' })] });
  const { a } = peers(base);
  assert.ok(!JSON.stringify(a).includes('own.wav'));
  const deleted = captureLibraryEdits(a, portableLibrary(base), library(), 300);
  const result = materializeLibrary(deleted, base);
  assert.deepEqual(result.playlists.find(item => item.id === 'mine').tracks.map(item => item.kind), ['local']);
  assert.equal(result.trash.length, 1);
  assert.deepEqual(captureLibraryEdits(deleted, portableLibrary(result), result, 400), deleted);
});

test('a merged playlist deletion retires newer bindings while a missing playlist or removed track does not', () => {
  const base = library();
  base.playlists.push({ id: 'deleted', name: 'Deleted', tracks: [] }, { id: 'kept', name: 'Kept', tracks: [track(1)] });
  const { a, b } = peers(base);
  const after = clone(base);
  after.playlists = after.playlists.filter(list => list.id !== 'deleted');
  after.playlists.find(list => list.id === 'kept').tracks = [];
  const removed = captureLibraryEdits(a, portableLibrary(base), after, 200);
  const remote = { ...b, clock: 300, playlistBindings: ['deleted', 'kept', 'pending'].map((playlistId, index) => ({
    id: `0000000${index}-0000-4000-8000-000000000000`, playlistId, provider: 'qqmusic', sourceId: '2180241470',
    by: B, at: 300, name: 'QQ 音乐', seen: [],
  })) };
  const retired = retireDeletedPlaylistBindings(mergeSyncDocuments(removed, [remote]));
  const selected = Object.fromEntries(checkedSyncDocument(retired).playlistBindings.map(record => [record.playlistId, record]));
  assert.deepEqual([selected.deleted.removed, selected.deleted.at, selected.deleted.by], [true, 301, A]);
  assert.equal(selected.kept.removed, undefined);
  assert.equal(selected.pending.removed, undefined);
  assert.strictEqual(retireDeletedPlaylistBindings(retired), retired);
  assert.deepEqual(mergeSyncDocuments(remote, [retired]).playlistBindings, retired.playlistBindings);
});

test('capacity and malformed sync records fail rather than silently dropping songs', () => {
  const base = library(...Array.from({ length: MAX_PLAYLIST_TRACKS }, (_, i) => i + 1));
  const { a } = peers(base);
  const incoming = captureLibraryEdits(emptySyncDocument(B), null, library(MAX_PLAYLIST_TRACKS + 1), 200);
  assert.throws(() => materializeLibrary(mergeSyncDocuments(a, [incoming]), base), /容量/);
  const bad = clone(a); bad.records[0].value = 'not a valid field value';
  assert.throws(() => checkedSyncDocument(bad));
  assert.throws(() => checkedSyncDocument({ ...a, version: 2 }));
  const privateRecord = { key: JSON.stringify(['favorites', 'kilikili-local:secret', 'present']), at: 1, by: A, value: true };
  assert.throws(() => checkedSyncDocument({ ...emptySyncDocument(A), clock: 1, records: [privateRecord] }));
  assert.throws(() => checkedSyncDocument({ ...emptySyncDocument(A), clock: 1,
    records: [{ ...privateRecord, key: JSON.stringify(['favorites', '', 'present']) }] }));
});

test('three-way renderer saves retain remote additions while applying local removals and edits', () => {
  const base = library(1, 2), local = library(2), remote = library(1, 2, 3);
  local.playlists[0].tracks[0].title = 'Local edit';
  const merged = mergeLibraryEdits(base, local, remote);
  assert.deepEqual(merged.playlists[0].tracks.map(item => item.url), [track(2).url, track(3).url]);
  assert.equal(merged.playlists[0].tracks[0].title, 'Local edit');
  assert.deepEqual(importLibrary(library(1), libraryBackup(library(2))).playlists[0].tracks.map(item => item.url), [track(2).url, track(1).url]);
});

async function fixture(t, count = 2, onSyncedLibrary) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-sync-'));
  const cloud = path.join(directory, 'BaiduSync');
  await fs.mkdir(cloud);
  const devices = [];
  for (let i = 0; i < count; i++) {
    const profile = path.join(directory, `device-${i}`);
    const store = createLibraryStore(path.join(profile, 'library.json'));
    const events = [];
    const sync = createLibrarySync({ filePath: path.join(profile, 'library-sync.json'), store, intervalMs: 0,
      onLibrary: event => events.push(event),
      onSyncedLibrary: (before, after) => onSyncedLibrary?.(i, before, after) });
    devices.push({ profile, store, sync, events });
  }
  t.after(async () => { await Promise.all(devices.map(device => device.sync.dispose())); await fs.rm(directory, { recursive: true, force: true }); });
  return { directory, cloud, devices };
}

test('local move commits one revision, deduplicates the destination and syncs both playlists', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  const initial = library(1, 2, 3, 4);
  initial.playlists.push({ id: 'dest', name: '目标', tracks: [track(2), track(5)] });
  await a.sync.saveLibrary(initial);
  await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();
  const before = await a.sync.loadLibrary();
  const next = await a.sync.moveTracks('favorites', 'dest', [3, 2, 1].map(i => track(i).url));
  assert.equal(next.revision, before.revision + 1);
  assert.deepEqual(next.library.playlists[0].tracks, [track(4)]);
  assert.deepEqual(next.library.playlists[1].tracks, [3, 1, 2, 5].map(track));
  assert.deepEqual(next.library.trash, []);
  await a.sync.sync(); await b.sync.sync();
  assert.deepEqual((await b.store.load()).playlists, next.library.playlists);
  await assert.rejects(a.sync.moveTracks('favorites', 'dest', [track(4).url, track(3).url]), /已变化/);
  await assert.rejects(a.sync.moveTracks('favorites', 'missing', [track(4).url]), /歌单不存在/);
  assert.deepEqual((await a.store.load()).playlists, next.library.playlists);
});

test('moving never removes songs on invalid or full destinations', () => {
  const initial = library(1);
  initial.playlists.push({ id: 'dest', name: '满', tracks: Array(MAX_PLAYLIST_TRACKS).fill(track(2)) });
  const move = id => movePlaylistTracks(initial, 'favorites', id, [track(1).url]);
  assert.throws(() => move('favorites'), /另一个/);
  assert.throws(() => move('qqmusic-12345'), /另一个/);
  assert.throws(() => move('dest'), /空间不足/);
  assert.deepEqual(initial.playlists[0].tracks, [track(1)]);
});

test('official download links are built from recognized song identities only', () => {
  assert.equal(officialSongPage('kilikili-netease:123'), 'https://music.163.com/song?id=123');
  const qq = qqMusicSongUrl('003dPfPq4VgCmz');
  assert.equal(officialSongPage(qq + '?from=share'), qq);
  for (const url of ['file:///test', 'https://other.com/song?id=3', 'kilikili-local:abc', 'kilikili-netease:1?x=1']) {
    assert.equal(officialSongPage(url), '');
  }
});

test('adding tracks during sync preserves newly received songs and rejects a deleted destination', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  const initial = library(1);
  initial.playlists.push({ id: 'destination', name: '自动同步', tracks: [track(2)] });
  await a.sync.saveLibrary(initial);
  await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();

  const douyin = normalizeTrack({ url: 'https://www.douyin.com/video/6961737553342991651', title: '抖音收藏' });
  const qq = normalizeTrack({ url: qqMusicSongUrl('004dPfPq4VgCmz'), title: 'QQ 音乐' });
  await a.sync.updateLibrary(current => ({ ...current, playlists: [current.playlists[0],
    { ...current.playlists[1], tracks: [douyin, ...current.playlists[1].tracks] }] }));
  await a.sync.sync();
  const receiving = b.sync.sync();
  const adding = b.sync.appendTracks('destination', [douyin, qq]);
  await receiving;
  const { snapshot, added, skipped } = await adding;
  assert.equal(added, 1);
  assert.equal(skipped, 1);
  assert.deepEqual(snapshot.library.playlists[1].tracks, [qq, douyin, track(2)]);
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual((await a.store.load()).playlists[1].tracks, [qq, douyin, track(2)]);

  await a.sync.updateLibrary(current => ({ ...current, playlists: [current.playlists[0]] }));
  await a.sync.sync();
  const removing = b.sync.sync();
  const appending = assert.rejects(b.sync.appendTracks('destination', [qq]), /歌单不存在/);
  await Promise.all([removing, appending]);
  assert.equal((await b.store.load()).playlists.some(list => list.id === 'destination'), false);
});

test('real files exchange two devices offline additions, deletions, reloads and stale UI saves', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  await a.sync.saveLibrary(library(1));
  await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks.length, 1);
  const baseA = await a.store.load(), baseB = await b.store.load();
  await a.sync.saveLibrary(library(1, 2), baseA);
  await b.sync.saveLibrary(library(1, 3), baseB);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal((await a.store.load()).playlists[0].tracks.length, 3);
  assert.deepEqual((await a.store.load()).playlists, (await b.store.load()).playlists);
  // A delayed renderer snapshot based on the old library may remove 1 but must keep newly received 3.
  await a.sync.saveLibrary(library(2), library(1, 2));
  assert.deepEqual(new Set((await a.store.load()).playlists[0].tracks.map(item => item.url)), new Set([track(2).url, track(3).url]));
  await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks.some(item => item.url === track(1).url), false);
  assert.ok((await b.store.load()).trash.length);
  assert.equal((await b.sync.status()).busy, false);
  assert.equal((await b.sync.status()).devices, 2);
  const reopened = createLibrarySync({ filePath: path.join(b.profile, 'library-sync.json'), store: b.store, intervalMs: 0 });
  try { await reopened.sync(); assert.equal((await b.store.load()).playlists[0].tracks.length, 2); }
  finally { await reopened.dispose(); }
  assert.ok(a.events.every((event, i) => event.revision === i + 1));
});

test('Baidu sync retries once when network returns during a failing request', { timeout: 5000 }, async t => {
  const { devices: [{ profile, store }] } = await fixture(t, 1);
  const filePath = path.join(profile, 'baidu-sync.json');
  const remote = captureLibraryEdits(emptySyncDocument(A), null, library(1), 100);
  const requestStarted = Promise.withResolvers();
  const firstRead = Promise.withResolvers();
  const uploaded = Promise.withResolvers();
  let reads = 0;
  const cloud = {
    status: async () => ({ loggedIn: true, scope: 'a'.repeat(64) }),
    openTransport: async () => ({
      read: async () => {
        if (++reads === 1) {
          requestStarted.resolve();
          return firstRead.promise;
        }
        return [{ name: `${A}.json`, document: remote }];
      },
      write: async document => uploaded.resolve(document),
    }),
  };
  const setup = createLibrarySync({ filePath, store, cloud, intervalMs: 0 });
  await setup.configureCloud();
  await setup.saveLibrary(library(2));
  await setup.dispose();

  const sync = createLibrarySync({ filePath, store, cloud, intervalMs: 60000 });
  try {
    const failed = assert.rejects(sync.sync(), /网络不可用/);
    await requestStarted.promise;
    assert.equal(sync.retryAfterReconnect(), true);
    assert.equal(sync.retryAfterReconnect(), false);
    firstRead.reject(new Error('网络不可用'));
    await failed;
    const outgoing = await uploaded.promise;
    assert.deepEqual(new Set((await store.load()).playlists[0].tracks.map(item => item.url)),
      new Set([track(1).url, track(2).url]));
    assert.ok(materializeLibrary(outgoing, emptyLibrary()).playlists[0].tracks.some(item => item.url === track(2).url));
  } finally {
    firstRead.resolve([]);
    await sync.dispose();
  }
  assert.equal(reads, 2);
});

test('cloud sync refreshes newly received QQ Music playlists without waiting for the regular interval', async t => {
  let refreshed;
  const { cloud, devices: [a, b] } = await fixture(t, 2, (device, before, after) => {
    if (device === 1) refreshed = refresh.refreshReceived(before, after);
  });
  const [existing, added, partial, disabled] = ['2180241470', '2180241471', '2180241472', '2180241473']
    .map(id => 'qqmusic-' + id);
  const song = normalizeTrack({ url: qqMusicSongUrl('003dPfPq4VgCmz'), title: '新曲目' });
  const recoveredSong = normalizeTrack({ url: qqMusicSongUrl('0039MnYb0qxYhV'), title: '恢复联网后读到的曲目' });
  const reads = [];
  const recovered = Promise.withResolvers();
  let online = false;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => (await b.sync.loadLibrary()).library,
    updateLibrary: async change => {
      await b.sync.updateLibrary(change);
      if (online) recovered.resolve();
    },
    lookup: async url => {
      reads.push(url);
      if (url !== qqMusicPlaylistUrl(partial)) return { id: added, name: '已刷新', tracks: [song] };
      return online ? { id: partial, name: '完整歌单', tracks: [song, recoveredSong] }
        : { id: partial, name: '部分响应', tracks: [], partial: true };
    },
    setTimer: (_, delay) => ({ delay }),
    clearTimer: () => {},
  });
  t.after(() => refresh.dispose());

  const initial = saveQQMusicPlaylist(library(), { id: existing, name: '已关注', tracks: [] });
  await a.sync.saveLibrary(initial);
  await b.sync.saveLibrary(initial);
  await a.sync.configure(cloud); await b.sync.configure(cloud);
  refresh.setMinutes(30);

  let next = saveQQMusicPlaylist(initial, { id: added, name: '云端新歌单', tracks: [] });
  next = saveQQMusicPlaylist(next, { id: partial, name: '云端已有歌曲', tracks: [song] });
  next.playlists.push({ id: 'bilibili-test', name: '其他来源', tracks: [track(1)] });
  await a.sync.saveLibrary(next);
  await a.sync.sync(); await b.sync.sync();
  assert.ok(refreshed);
  await refreshed;
  assert.deepEqual(new Set(reads), new Set([qqMusicPlaylistUrl(added), qqMusicPlaylistUrl(partial)]));
  assert.equal(reads.length, 2);
  assert.equal((await b.store.load()).playlists.find(list => list.id === added).name, '已刷新');
  assert.deepEqual((await b.store.load()).playlists.find(list => list.id === partial).tracks, [song]);
  online = true;
  assert.equal(refresh.retryAfterReconnect(), true);
  assert.equal(refresh.retryAfterReconnect(), false);
  await recovered.promise;
  assert.equal(reads.length, 3);
  assert.equal(reads.at(-1), qqMusicPlaylistUrl(partial));
  assert.deepEqual((await b.store.load()).playlists.find(list => list.id === partial).tracks, [song, recoveredSong]);
  await b.sync.sync();
  await a.sync.sync();
  assert.deepEqual((await a.store.load()).playlists.find(list => list.id === added).tracks, [song]);
  assert.deepEqual((await a.store.load()).playlists.find(list => list.id === partial).tracks, [song, recoveredSong]);

  refresh.setMinutes(0);
  await a.sync.saveLibrary(saveQQMusicPlaylist(await a.store.load(), { id: disabled, name: '关闭自动刷新后收到', tracks: [] }));
  await a.sync.sync(); await b.sync.sync();
  await refreshed;
  assert.ok((await b.store.load()).playlists.some(list => list.id === disabled));
  assert.equal(reads.length, 3);
});

test('an in-flight QQ Music refresh cannot overwrite a newer playlist synced from another device', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  const id = 'qqmusic-2180241470';
  const makeSong = (mid, title) => normalizeTrack({ url: qqMusicSongUrl(mid), title });
  const removed = makeSong('004dPfPq4VgCmz', '已删除');
  const kept = makeSong('003dPfPq4VgCmz', '保留');
  const added = makeSong('0039MnYb0qxYhV', '新增');
  const oldPlaylist = { id, name: '旧名称', tracks: [removed, kept] };
  const newPlaylist = { id, name: '新名称', tracks: [added, kept] };
  await a.sync.saveLibrary(saveQQMusicPlaylist(library(), oldPlaylist));
  await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();

  const requested = Promise.withResolvers();
  const response = Promise.withResolvers();
  let timer, time = 0, requests = 0;
  const makeRefresh = (device, lookup, timers = {}) => createQQMusicRefresh({
    loadLibrary: async () => (await device.sync.loadLibrary()).library,
    updateLibrary: device.sync.updateLibrary,
    lookup, ...timers,
  });
  const slow = makeRefresh(a, async () => {
    if (++requests > 1) return newPlaylist;
    requested.resolve();
    return response.promise;
  }, {
    setTimer: (run, delay) => { timer = { run, delay }; return timer; },
    clearTimer: () => { timer = undefined; },
    now: () => time,
  });
  const fresh = makeRefresh(b, async () => newPlaylist);
  t.after(async () => { response.resolve(oldPlaylist); await Promise.all([slow.dispose(), fresh.dispose()]); });

  slow.setMinutes(30);
  time += timer.delay;
  timer.run();
  const cycle = slow.refreshFollowed();
  await requested.promise;
  const pending = slow.refresh(id);
  await fresh.refresh(id);
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual((await a.store.load()).playlists.find(list => list.id === id), newPlaylist);

  response.resolve(oldPlaylist);
  const result = await pending;
  await cycle;
  await a.sync.sync(); await b.sync.sync();
  for (const device of [a, b]) {
    const value = await device.store.load();
    assert.deepEqual(value.playlists.find(list => list.id === id), newPlaylist);
    assert.deepEqual(value.trash, []);
  }
  assert.equal(result.conflict, true);
  assert.equal(timer.delay, 60_000);
  time += timer.delay;
  timer.run();
  await slow.refreshFollowed();
  assert.equal(requests, 2);
  assert.equal(timer.delay, 29 * 60_000);
});

test('offline QQ Music refreshes sync the latest complete track order and preserve custom song titles', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const { cloud, devices: [a, b] } = await fixture(t);
  const id = 'qqmusic-2180241470';
  const makeSong = (mid, title) => normalizeTrack({ url: qqMusicSongUrl(mid), title });
  const one = makeSong('004dPfPq4VgCmz', '第一首');
  const two = makeSong('003dPfPq4VgCmz', '第二首');
  const three = makeSong('0039MnYb0qxYhV', '第三首');
  const four = makeSong('000bIM8N4OJ4eR', '第四首');
  const before = { id, name: '已关注的 QQ 音乐歌单', tracks: [one, two] };
  const first = { ...before, tracks: [three, two] };
  const latest = { ...before, tracks: [two, four, one] };
  await a.sync.saveLibrary(saveQQMusicPlaylist(library(), before));
  await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();

  await a.sync.updateLibrary(current => saveQQMusicPlaylist(current, first, true));
  await a.sync.updateLibrary(current => ({ ...current, playlists: current.playlists.map(list => list.id === id
    ? { ...list, tracks: [three, { ...two, title: '自定义歌名', customTitle: true }] } : list) }));
  t.mock.timers.tick(1000);
  await b.sync.updateLibrary(current => saveQQMusicPlaylist(current, latest, true));
  await b.sync.sync(); await a.sync.sync(); await b.sync.sync();

  for (const device of [a, b]) {
    const value = await device.store.load();
    assert.deepEqual(value.playlists.find(list => list.id === id), {
      ...latest, tracks: [{ ...two, title: '自定义歌名', customTitle: true }, four, one],
    });
    assert.deepEqual(value.trash, []);
  }
});

test('turning off automatic QQ refresh discards a pending result and a manual refresh still syncs to a second device', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  const id = 'qqmusic-2180241470';
  const makeSong = (mid, title) => normalizeTrack({ url: qqMusicSongUrl(mid), title });
  const one = makeSong('004dPfPq4VgCmz', '第一首');
  const two = makeSong('003dPfPq4VgCmz', '第二首');
  const three = makeSong('0039MnYb0qxYhV', '第三首');
  const four = makeSong('000bIM8N4OJ4eR', '新增歌曲');
  const before = { id, name: '已关注的 QQ 音乐歌单', tracks: [one, two, three] };
  const after = { id, name: before.name, tracks: [three, four, one] };
  await a.sync.saveLibrary(saveQQMusicPlaylist(library(), before));
  await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();

  const started = Promise.withResolvers();
  const oldResponse = Promise.withResolvers();
  let reads = 0;
  const refresh = createQQMusicRefresh({
    loadLibrary: async () => (await a.sync.loadLibrary()).library,
    updateLibrary: a.sync.updateLibrary,
    lookup: async () => {
      if (++reads !== 1) return after;
      started.resolve();
      return oldResponse.promise;
    },
    setTimer: () => 1, clearTimer() {},
  });
  t.after(async () => { oldResponse.resolve(after); await refresh.dispose(); });
  refresh.setMinutes(30);
  const cycle = refresh.refreshFollowed();
  await started.promise;
  refresh.setMinutes(0);
  oldResponse.resolve(after);
  await cycle;
  await a.sync.sync(); await b.sync.sync();
  assert.deepEqual((await a.store.load()).playlists.find(list => list.id === id), before);
  assert.deepEqual((await b.store.load()).playlists.find(list => list.id === id), before);

  await refresh.refresh(id);
  await a.sync.sync(); await b.sync.sync();
  assert.equal(reads, 2);
  for (const device of [a, b]) {
    const value = await device.store.load();
    assert.deepEqual(value.playlists.find(list => list.id === id), after);
    assert.deepEqual(value.trash, []);
  }
});

test('corrupt peer files cause no library changes or shared-file overwrite, and local saving remains available', async t => {
  const { cloud, devices: [a] } = await fixture(t, 1);
  await a.sync.saveLibrary(library(1));
  await a.sync.configure(cloud); await a.sync.sync();
  const folder = path.join(cloud, FOLDER), own = (await fs.readdir(folder)).find(name => name.endsWith('.json'));
  const original = await fs.readFile(path.join(folder, own), 'utf8');
  await fs.writeFile(path.join(folder, 'peer.json'), '{partial');
  await assert.rejects(a.sync.sync());
  assert.equal(await fs.readFile(path.join(folder, own), 'utf8'), original);
  assert.equal((await a.store.load()).playlists[0].tracks.length, 1);
  await a.sync.saveLibrary(library(1, 2));
  await fs.rm(path.join(folder, 'peer.json'));
  await a.sync.sync();
  assert.equal((await a.sync.status()).error, '');
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
});

test('disabled sync keeps edits private until reenabled; imports back up before merging', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  await a.sync.saveLibrary(library(1)); await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.configure(cloud); await b.sync.sync();
  await a.sync.setEnabled(false); await a.sync.saveLibrary(library(2));
  await assert.rejects(a.sync.sync(), /启用/);
  await b.sync.sync(); assert.equal((await b.store.load()).playlists[0].tracks[0].url, track(1).url);
  await a.sync.setEnabled(true); await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.load()).playlists[0].tracks[0].url, track(2).url);
  await a.sync.importLibrary(libraryBackup(library(3)));
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
  const backups = await fs.readdir(path.join(a.profile, 'library-sync-backups'));
  assert.ok(backups.length > 0);
  assert.ok(backups.some(name => name.endsWith('.json')));
});

test('a failed library commit replays the remote journal after restart even if peer files disappear', async t => {
  const { cloud, devices: [a, b] } = await fixture(t);
  await a.sync.saveLibrary(library(1)); await a.sync.configure(cloud); await a.sync.sync();
  await b.sync.saveLibrary(library()); await b.sync.configure(cloud);
  await b.sync.dispose();
  const filePath = path.join(b.profile, 'library-sync.json');
  const interrupted = createLibrarySync({ filePath, intervalMs: 0,
    store: { load: b.store.load, flush: b.store.flush, save: async () => { throw new Error('Simulated disk failure'); } } });
  await assert.rejects(interrupted.sync(), /Simulated disk failure/);
  await interrupted.dispose();
  assert.equal((await b.store.load()).playlists[0].tracks.length, 0);
  for (const name of await fs.readdir(path.join(cloud, FOLDER))) await fs.rm(path.join(cloud, FOLDER, name));
  const reopened = createLibrarySync({ filePath, store: b.store, intervalMs: 0 });
  try {
    await reopened.sync();
    assert.equal((await b.store.load()).playlists[0].tracks[0].url, track(1).url);
  } finally { await reopened.dispose(); }
});

test('an unavailable cloud folder preserves local edits and retries once the folder returns', async t => {
  const { cloud, directory, devices: [a] } = await fixture(t, 1);
  await a.sync.saveLibrary(library(1)); await a.sync.configure(cloud); await a.sync.sync();
  const unavailable = path.join(directory, 'offline');
  await fs.rename(cloud, unavailable);
  await a.sync.saveLibrary(library(1, 2));
  await assert.rejects(a.sync.sync());
  assert.equal((await a.store.load()).playlists[0].tracks.length, 2);
  await fs.rename(unavailable, cloud); await a.sync.sync();
  assert.equal((await a.sync.status()).error, '');
  assert.equal((await a.sync.exportLibrary()).library.playlists[0].tracks.length, 2);
});
