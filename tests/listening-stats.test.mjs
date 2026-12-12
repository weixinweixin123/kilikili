import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import statsModule from '../electron/listening-stats.cjs';
import librarySyncModule from '../electron/library-sync.cjs';
import libraryStoreModule from '../electron/library-store.cjs';
import { checkedSyncDocument } from '../shared/library-sync.mjs';

test('listening statistics credit playback rather than position jumps, and persist playlist and song totals', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-stats-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'stats.json');
  let elapsed = 0;
  let day = new Date(2026, 10, 30, 12).getTime();
  const playlistPlays = [];
  const clock = { now: () => day, monotonic: () => elapsed, onPlaylistPlay: (...entry) => playlistPlays.push(entry) };
  const stats = statsModule.createListeningStats(file, clock);
  const origin = { id: 'favorites', name: 'Favorites' };
  const url = 'kilikili-netease:33';
  const sample = (time, extra, playlist = origin) => {
    elapsed += 500;
    stats.observe({ available: true, paused: false, time, rate: 2,
      requestId: 'first', url, title: 'Song', duration: 100, ...extra }, playlist);
  };
  assert.deepEqual(await stats.read(7), { tracks: [], playlists: [] });
  sample(0);
  sample(1);
  sample(1); // stall
  sample(80); // seek
  sample(81, { paused: true });
  sample(81, { paused: true });
  sample(81);
  sample(82);
  stats.interrupt();
  sample(82.5);
  sample(83.5);
  sample(99.5, { loop: true });
  sample(0.5, { loop: true });
  sample(0, { requestId: 'second', rate: 1 }, null);
  sample(0.5, { requestId: 'second', rate: 1 }, null);
  const totals = await stats.read(7);
  assert.deepEqual(totals.tracks.map(row => [row.id, row.ms, row.plays]), [[url, 3000, 3]]);
  assert.deepEqual(totals.playlists.map(row => [row.id, row.ms, row.plays]), [['favorites', 2500, 2]]);
  assert.deepEqual(playlistPlays, [['favorites', 1], ['favorites', 2]]);
  assert.deepEqual(await stats.readPlaylistPlayCounts(), [['favorites', 2]]);
  await stats.flush();
  day = new Date(2026, 11, 10, 12).getTime();
  const restored = statsModule.createListeningStats(file, clock);
  assert.deepEqual(await restored.read(7), { tracks: [], playlists: [] });
  assert.deepEqual(await restored.read(30), totals);
  assert.deepEqual(await restored.read(0), totals);
  assert.deepEqual(await restored.readPlaylistPlayCounts(), [['favorites', 2]]);
});

test('playback history persists the latest play per track in reverse chronological order', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kilikili-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'stats.json');
  await writeFile(file, JSON.stringify({ version: 1, tracks: {}, playlists: {} }));
  let elapsed = 0;
  const changes = [];
  const stats = statsModule.createListeningStats(file, { monotonic: () => elapsed, onHistory: items => changes.push(items) });
  const first = { url: 'kilikili-netease:33', kind: 'netease', title: '第一首' };
  const second = { url: 'https://www.bilibili.com/video/BV1234567890/', title: '第二首' };
  function sample(track, token, time, extra) {
    elapsed += 500;
    stats.observe({ available: true, paused: false, duration: 100, ...track, requestId: token, time, ...extra },
      null, track, { ...track, duration: 100 });
  }
  assert.deepEqual(await stats.readHistory(), []);
  sample(second, 'preview', 0, { paused: true });
  sample(second, 'preview', 30, { paused: true });
  assert.deepEqual(await stats.readHistory(), []);
  sample(first, 'one', 0);
  sample(first, 'one', .5);
  sample(second, 'two', 0);
  sample(second, 'two', .5);
  sample(second, 'two', 1);
  sample(first, 'three', 0);
  sample(first, 'three', .5);
  assert.deepEqual(changes.map(items => items.map(track => track.url)), [
    [first.url], [second.url, first.url], [first.url, second.url],
  ]);
  await stats.flush();
  const restored = statsModule.createListeningStats(file);
  assert.deepEqual(await restored.readHistory(), changes.at(-1));
});

test('two desktop profiles sync existing and new listening data without counting the same device twice', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'kilikili-listening-sync-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const date = new Date(2026, 11, 2, 12);
  const online = { kind: 'netease', url: 'kilikili-netease:33', title: 'Shared song', duration: 100 };
  const later = { kind: 'netease', url: 'kilikili-netease:34', title: 'Newest song', duration: 100 };
  const local = { kind: 'local', url: 'kilikili-local:test', localPath: 'C:\\private\\recording.wav', title: 'Private track' };
  const favorites = { id: 'favorites', name: 'Favorites' };
  const day = { '2026-12-02': { ms: 1500, plays: 3 } };
  const documents = new Map();
  const cloud = {
    status: async () => ({ loggedIn: true, scope: 'a'.repeat(64) }),
    openTransport: async () => ({
      read: async () => [...documents].map(([name, document]) => ({ name, document: structuredClone(document) })),
      write: async document => documents.set(`${document.device}.json`, checkedSyncDocument(document)),
    }),
  };
  const leftFile = path.join(folder, 'left-stats.json');
  await writeFile(leftFile, JSON.stringify({ version: 1, history: [online, local],
    tracks: { [online.url]: { name: online.title, artist: '', ms: 1500, plays: 3, days: day },
      [local.url]: { name: local.title, artist: '', ms: 500, plays: 1, days: { '2026-12-02': { ms: 500, plays: 1 } } } },
    playlists: { favorites: { name: favorites.name, ms: 2000, plays: 4, days: { '2026-12-02': { ms: 2000, plays: 4 } } } },
  }));
  const open = name => {
    const file = path.join(folder, `${name}-stats.json`);
    const changes = [];
    let elapsed = 0, token = 0;
    const stats = statsModule.createListeningStats(file, { now: () => date.getTime() + elapsed,
      monotonic: () => elapsed, onPlaylistPlay: (...count) => changes.push(count) });
    const sync = librarySyncModule.createLibrarySync({ filePath: path.join(folder, `${name}-sync.json`),
      store: libraryStoreModule.createLibraryStore(path.join(folder, `${name}-library.json`)), cloud, intervalMs: 0,
      listeningSync: { snapshot: stats.syncSnapshot, apply: stats.applySync } });
    return { stats, sync, changes, play(track) {
      const state = { ...track, available: true, paused: false, requestId: String(++token) };
      stats.observe({ ...state, time: 0 }, favorites, track, track);
      elapsed += 500;
      stats.observe({ ...state, time: .5 }, favorites, track, track);
    } };
  };
  const a = open('left'), b = open('right');
  t.after(() => Promise.all([a.stats.flush(), b.stats.flush(), a.sync.dispose(), b.sync.dispose()]));
  await a.sync.configureCloud(); await a.sync.sync();
  const exported = JSON.stringify([...documents.values()]);
  assert.ok(!exported.includes('Private track') && !exported.includes('recording.wav') && !exported.includes('kilikili-local:'));
  await b.sync.configureCloud(); await b.sync.sync();
  assert.deepEqual(b.changes, [['favorites', 4]]);
  assert.deepEqual((await b.stats.readHistory()).map(track => track.url), [online.url]);
  b.play(online); b.play(later);
  await b.sync.sync(); await a.sync.sync(); await b.sync.sync();
  const oldDocument = [...documents.values()].find(doc => doc.listening?.tracks[later.url]);
  documents.set('duplicate.json', { ...oldDocument, device: 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb' });
  await a.sync.sync();
  assert.deepEqual(await a.stats.readPlaylistPlayCounts(), [['favorites', 6]]);
  assert.deepEqual(await b.stats.readPlaylistPlayCounts(), [['favorites', 6]]);
  assert.deepEqual((await a.stats.readHistory()).map(track => track.url), [later.url, online.url, local.url]);
  assert.deepEqual((await b.stats.readHistory()).map(track => track.url), [later.url, online.url]);
  assert.equal((await b.stats.read(7)).tracks.find(row => row.id === online.url).plays, 4);
  assert.deepEqual(await open('right').stats.readPlaylistPlayCounts(), [['favorites', 6]]);
  assert.equal((await b.stats.syncSnapshot()).playlists.favorites.plays, 2, 'remote contributions are never re-uploaded as local plays');
  const restored = open('right');
  await restored.stats.applySync('another-scope', []);
  assert.deepEqual(await restored.stats.readPlaylistPlayCounts(), [['favorites', 2]]);
});
