import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import statsModule from '../electron/listening-stats.cjs';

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
