import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { MAX_PLAYLIST_TRACKS } from '../shared/library.mjs';
import { enqueueNext, expandNeteaseQueue, expandQQMusicQueue, mergePlaylistsForPlayback, MULTI_PLAYLIST_QUEUE_ID, nextAfterUnavailable, normalizeQueue, normalizeWorkspace, playTrackInMixedQueue, queuePlaylistOrigin, recordPlaylistPlay, reorderQueue, replaceQueueTracks, selectQueueTrack, sortRecentlyPlayedPlaylists, upcomingTrackIndex } from '../shared/listening.mjs';
import { portablePlayback } from '../shared/playback-sync.mjs';
import { qqMusicSongUrl } from '../shared/qqmusic.mjs';
import workspaceStore from '../electron/workspace-store.cjs';
import { advanceListeningQueue } from '../shared/listening.mjs';

test('prefetched next selection honors scheduled, end of list, repeat and reserved shuffle choice', () => {
  const tracks = [1, 2, 3].map(track);
  const current = { playlistId: 'favorites', tracks, index: 0, past: [] };
  assert.equal(upcomingTrackIndex(current, 'order', { automatic: true }), 1);
  assert.equal(upcomingTrackIndex({ ...current, index: 2 }, 'order', { automatic: true }), -1);
  assert.equal(upcomingTrackIndex({ ...current, index: 2 }, 'loop', { automatic: true }), 0);
  assert.equal(upcomingTrackIndex({ ...current, nextUrl: track(3).url }, 'order'), 2);
  assert.equal(upcomingTrackIndex({ ...current, nextUrl: track(3).url }, 'single', { automatic: true }), 0);
  assert.equal(upcomingTrackIndex(current, 'shuffle', { automatic: true, random: () => .8 }),
    upcomingTrackIndex(current, 'shuffle', { random: () => .8 }));
});

const track = id => ({ url: `https://www.bilibili.com/video/av${id}/`, title: `Song ${id}`, artist: 'Artist', duration: 20, cover: '' });
const queue = () => ({ playlistId: 'favorites', tracks: [1, 2, 3, 4].map(track), index: 1, past: [0, 3], nextUrl: track(3).url });

test('shuffle previous can rewind actual playback or draw without consuming the scheduled next track', () => {
  const current = { ...queue(), shuffleSeen: [track(4).url] };
  const options = { direction: -1, shufflePrevious: 'history', playedUrl: track(2).url, random: () => 0 };
  const previous = advanceListeningQueue(current, 'shuffle', options);
  assert.equal(previous.index, 3);
  assert.deepEqual(previous.past, [0]);
  assert.equal(advanceListeningQueue(previous, 'shuffle', options).index, 0);
  assert.equal(advanceListeningQueue({ ...current, past: [] }, 'shuffle', options), null);
  const scheduledPast = { ...current, nextUrl: track(4).url };
  assert.equal(advanceListeningQueue(scheduledPast, 'shuffle', options).nextUrl, scheduledPast.nextUrl);

  const drawn = advanceListeningQueue(current, 'shuffle', { ...options, shufflePrevious: 'random' });
  assert.equal(drawn.index, 0);
  assert.deepEqual(drawn.past, [0, 3, 1]);
  assert.equal(drawn.nextUrl, current.nextUrl);
  assert.equal(advanceListeningQueue(drawn, 'shuffle', { ...options, direction: 1 }).index, 2);
  assert.equal(advanceListeningQueue({ ...current, index: 0, tracks: [track(1)], past: [] }, 'shuffle',
    { ...options, shufflePrevious: 'random' }), null);
});

test('an unplayed selection is skipped when moving back through the queue history', () => {
  const current = { ...queue(), index: 0, past: [], nextUrl: undefined };
  const options = { direction: 1, shufflePrevious: 'history', playedUrl: track(1).url, random: () => 0 };
  const pending = advanceListeningQueue(current, 'shuffle', options);
  const next = advanceListeningQueue(pending, 'shuffle', options);
  assert.equal(next.index, 2);
  assert.deepEqual(next.past, [0]);
  assert.equal(advanceListeningQueue(next, 'shuffle', { ...options, direction: -1 }).index, 0);
});

test('mixed playback follows selection and song order, deduplicates across lists and restores as one queue', () => {
  const cloudSong = { ...track(1), url: 'kilikili-netease:1', kind: 'netease' };
  const local = { id: 'local', name: 'Local', tracks: [track(2), cloudSong, track(3)] };
  const cloud = { id: 'netease:8', name: 'Cloud', tracks: [cloudSong, { ...cloudSong, url: 'kilikili-netease:2' }] };
  const mixed = mergePlaylistsForPlayback([cloud, local]);
  assert.equal(mixed.id, MULTI_PLAYLIST_QUEUE_ID);
  const restored = normalizeQueue({ playlistId: mixed.id, tracks: mixed.tracks, origins: mixed.origins, index: 1 });
  assert.deepEqual(restored.tracks.map(item => item.url),
    ['kilikili-netease:1', 'kilikili-netease:2', track(2).url, track(3).url]);
  assert.equal(upcomingTrackIndex(restored, 'order', { automatic: true }), 2);
  assert.deepEqual(queuePlaylistOrigin(restored, 0), { id: cloud.id, name: cloud.name });
  assert.deepEqual(queuePlaylistOrigin(restored, 2), { id: local.id, name: local.name });
  assert.deepEqual(queuePlaylistOrigin(replaceQueueTracks(restored, [track(2)])), { id: local.id, name: local.name });
  assert.deepEqual(local.tracks, [track(2), cloudSong, track(3)]);
});

test('mixed playback counts unique songs against the queue limit and rejects an empty mix', () => {
  const full = { id: 'full', name: 'Full', tracks: Array.from({ length: MAX_PLAYLIST_TRACKS }, (_, i) => track(i + 1)) };
  const another = { id: 'another', name: 'Another', tracks: [track(1)] };
  assert.equal(mergePlaylistsForPlayback([full, another]).tracks.length, MAX_PLAYLIST_TRACKS);
  assert.throws(() => mergePlaylistsForPlayback([full, { ...another, tracks: [track(MAX_PLAYLIST_TRACKS + 1)] }]), /10000/);
  assert.throws(() => mergePlaylistsForPlayback([{ ...another, tracks: [] }]), /没有可加入队列/);
});

test('picking a song already in the mix preserves the queue and consumes a matching next song', () => {
  const original = { ...queue(), playlistId: MULTI_PLAYLIST_QUEUE_ID };
  const selected = playTrackInMixedQueue(original, { ...track(30), aliases: [track(3).url] }, true);
  assert.equal(selected.tracks, original.tracks);
  assert.equal(selected.index, 2);
  assert.equal(selected.playlistId, MULTI_PLAYLIST_QUEUE_ID);
  assert.deepEqual(selected.past, [0, 3, 1]);
  assert.deepEqual(selected.shuffleSeen, [track(2).url, track(3).url]);
  assert.equal(selected.nextUrl, undefined);
});

test('picking an outside song inserts only that song and keeps the mixed queue order and scheduled next song', () => {
  const original = { ...queue(), playlistId: MULTI_PLAYLIST_QUEUE_ID, nextUrl: track(4).url };
  const outside = { ...track(5), url: 'kilikili-netease:5', kind: 'netease' };
  const selected = playTrackInMixedQueue(original, outside, false);
  assert.deepEqual(selected.tracks, [track(1), track(2), outside, track(3), track(4)]);
  assert.equal(selected.tracks[selected.index], outside);
  assert.deepEqual(selected.past, [0, 4, 1]);
  assert.equal(selected.tracks[upcomingTrackIndex(selected, 'order')].url, original.nextUrl);
  assert.equal(upcomingTrackIndex({ ...selected, nextUrl: undefined }, 'order'), 3);
  assert.equal(normalizeQueue(selected).playlistId, MULTI_PLAYLIST_QUEUE_ID);
  assert.equal(original.tracks.length, 4);
});

test('shuffle covers every song per round even with the same random input and survives restoration', () => {
  let current = { ...queue(), index: 0, past: [], nextUrl: undefined };
  const next = () => upcomingTrackIndex(current, 'shuffle', { random: () => 0 });
  const drawn = [current.index];
  for (let count = 1; count < current.tracks.length; count++) {
    const index = next();
    drawn.push(index);
    current = normalizeQueue(selectQueueTrack(current, index, true, true));
  }
  assert.deepEqual(drawn, [0, 1, 2, 3]);
  const rollover = next();
  assert.notEqual(rollover, current.index);
  current = selectQueueTrack(current, rollover, true, true);
  assert.deepEqual(current.shuffleSeen, [track(1).url]);
  assert.equal(next(), 1);
});

test('manual repeats and queued-next songs respect shuffle history across queue edits', () => {
  const original = { ...queue(), shuffleSeen: [track(1).url, track(2).url] };
  assert.equal(upcomingTrackIndex(original, 'shuffle', { random: () => .99 }), 2);
  const chosen = selectQueueTrack(original, 2, true);
  const replayed = selectQueueTrack({ ...chosen, nextUrl: undefined }, 0, true);
  const moved = reorderQueue(replayed, track(4).url, track(1).url, false);
  assert.equal(moved.tracks[upcomingTrackIndex(moved, 'shuffle')].url, track(4).url);
  const removed = replaceQueueTracks(moved, moved.tracks.filter(item => item.url !== track(2).url));
  assert.deepEqual(removed.shuffleSeen, [track(1).url, track(3).url]);
  assert.equal(removed.tracks[upcomingTrackIndex(removed, 'shuffle')].url, track(4).url);
});

test('unavailable playback skips failed tracks and stops when no candidate remains', () => {
  const current = { ...queue(), nextUrl: track(3).url, shuffleSeen: [track(1).url] };
  const failed = new Set([track(2).url, track(3).url]);
  assert.equal(nextAfterUnavailable(current, 'order', failed), 3);
  assert.equal(nextAfterUnavailable(current, 'shuffle', failed, () => 0), 3);
  failed.add(track(4).url);
  assert.equal(nextAfterUnavailable(current, 'order', failed), -1);
  assert.equal(nextAfterUnavailable(current, 'loop', failed), 0);
  assert.equal(nextAfterUnavailable(current, 'single', failed), 0);
  failed.add(track(1).url);
  for (const mode of ['order', 'loop', 'single', 'shuffle']) assert.equal(nextAfterUnavailable(current, mode, failed), -1);
});

test('shuffle adds other NetEase pages while retaining playback position and manually removed songs', () => {
  const cloud = id => ({ ...track(id), url: `kilikili-netease:${id}`, kind: 'netease' });
  const [a, b, c, d] = [1, 2, 3, 4].map(cloud);
  const original = normalizeQueue({ playlistId: 'netease:8', tracks: [b], index: 0, past: [],
    neteasePageUrls: [a.url, b.url], shuffleSeen: [b.url] });
  const expanded = expandNeteaseQueue(original, [a, b, c, d, d]);
  assert.deepEqual(expanded.tracks.map(item => item.url), [b.url, c.url, d.url]);
  assert.equal(expanded.neteasePageUrls, undefined);
  assert.equal(expanded.tracks[expanded.index].url, b.url);
  assert.equal(expanded.tracks[upcomingTrackIndex(expanded, 'shuffle', { random: () => .99 })].url, d.url);
});

test('QQ Music page shuffle retains the current track and pending queue edits after restore', () => {
  const [a, b, c, d] = [1, 2, 3, 4].map(id => ({
    ...track(id), url: qqMusicSongUrl(String(id).padStart(14, '0')), kind: 'qqmusic',
  }));
  const qqMusicPage = { source: 'account', accountId: '10001', urls: [a.url, b.url, c.url] };
  const input = { playlistId: 'qqmusic-8', tracks: [c, b], index: 1, past: [0], nextUrl: c.url, qqMusicPage };
  const original = portablePlayback({ queue: input }).queue;
  assert.deepEqual(original.qqMusicPage, qqMusicPage);

  const expanded = expandQQMusicQueue(original, [a, b, c, d, d]);
  assert.deepEqual(expanded.tracks.map(item => item.url), [c.url, b.url, d.url]);
  assert.equal(expanded.qqMusicPage, undefined);
  assert.equal(expanded.tracks[expanded.index].url, b.url);
  assert.deepEqual(expanded.past, [0]);
  assert.equal(expanded.nextUrl, c.url);
  assert.equal(normalizeQueue({ ...input, playlistId: 'favorites' }).qqMusicPage, undefined);
  assert.equal(normalizeQueue({ ...input, qqMusicPage: { ...qqMusicPage, accountId: '' } }).qqMusicPage, undefined);
});

test('queue edits retain selected identity and remap history without changing track metadata', () => {
  const original = queue();
  const reordered = reorderQueue(original, track(4).url, track(1).url, false);
  assert.deepEqual(reordered.tracks.map(item => item.title), ['Song 4', 'Song 1', 'Song 2', 'Song 3']);
  assert.equal(reordered.tracks[reordered.index].url, track(2).url);
  assert.deepEqual(reordered.past, [1, 0]);
  assert.equal(reordered.nextUrl, track(3).url);
  const removed = replaceQueueTracks(reordered, reordered.tracks.filter(item => item.url !== track(1).url));
  assert.equal(removed.tracks[removed.index].url, track(2).url);
  assert.deepEqual(removed.past, [0]);
  assert.deepEqual(original, queue(), 'queue edits must not mutate existing playback snapshot');
});

test('removing current chooses the next position or preceding tail, removing last empties queue', () => {
  const original = queue();
  const removed = replaceQueueTracks(original, original.tracks.filter(item => item.url !== track(2).url));
  assert.equal(removed.tracks[removed.index].url, track(3).url);
  const last = { ...original, index: 3 };
  assert.equal(replaceQueueTracks(last, last.tracks.slice(0, -1)).index, 2);
  assert.equal(replaceQueueTracks(original, []), null);
});

test('play next moves existing entries without duplication and preserves current and past', () => {
  const original = queue();
  const next = enqueueNext(original, track(1));
  assert.deepEqual(next.tracks.map(item => item.title), ['Song 2', 'Song 1', 'Song 3', 'Song 4']);
  assert.equal(next.tracks[next.index].url, track(2).url);
  assert.equal(next.nextUrl, track(1).url);
  assert.deepEqual(next.past, [1, 3]);
  assert.equal(enqueueNext(original, track(2)), original);
  assert.equal(enqueueNext(null, track(1)).tracks.length, 1);
  const full = { ...original, tracks: Array.from({ length: MAX_PLAYLIST_TRACKS }, (_, index) => track(index + 1)) };
  assert.throws(() => enqueueNext(full, track(MAX_PLAYLIST_TRACKS + 1)), /已满/);
  assert.equal(enqueueNext(full, track(MAX_PLAYLIST_TRACKS)).tracks.length, MAX_PLAYLIST_TRACKS);
});

test('restored queue normalizes URLs, preserves current after dropping invalid entries, and bounds history', () => {
  const restored = normalizeQueue({ tracks: [{ url: 'file:///bad' }, track(1), { ...track(1), url: track(1).url + '?t=5' }, track(2)],
    index: 3, past: [-1, 1, 3, 99], nextUrl: track(1).url });
  assert.equal(restored.tracks.length, 2);
  assert.equal(restored.index, 1);
  assert.deepEqual(restored.past, [0, 1]);
  assert.equal(restored.nextUrl, track(1).url);
  assert.equal(normalizeQueue({ tracks: [{ url: 'https://example.com/' }] }), null);
  assert.equal(normalizeQueue({ tracks: [track(1)], index: 900 }).index, 0);
  assert.equal(normalizeQueue(null), null);
});

test('workspace restores the selected song and a bounded position without an autoplay flag', () => {
  const state = normalizeWorkspace({ mode: 'listen', listenPage: 'video', selectedPlaylistId: 'mine', playMode: 'shuffle',
    queue: queue(), playback: { track: { ...track(2), duration: 100 }, time: 88 },
    playing: true, autoplay: true, time: 88, window: { x: 99 } });
  assert.equal(state.mode, 'listen');
  assert.equal(state.playMode, 'shuffle');
  assert.equal(state.queue.index, 1);
  assert.equal(state.playback.track.url, track(2).url);
  assert.equal(state.playback.time, 88);
  assert.equal('playing' in state, false);
  assert.equal('autoplay' in state, false);
  assert.equal('time' in state, false);
  assert.equal('window' in state, false);
  assert.equal(normalizeWorkspace({ playback: { track: state.playback.track, time: 200 } }).playback.time, 100);
  assert.equal(normalizeWorkspace({ playback: { track: { url: 'https://example.com/' }, time: 88 } }).playback, null);
  assert.deepEqual(normalizeWorkspace(null), { version: 1, mode: 'karaoke', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null, playback: null, recentPlaylistIds: [] });
});

test('workspace retains the account and playlist IDs only for a valid QQ Music view', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-qq-workspace-'));
  const file = path.join(directory, 'workspace.json');
  const qqAccountPlaylist = { accountId: '42', playlistId: '100' };
  const state = { mode: 'listen', listenPage: 'qqmusic', qqAccountPlaylist };
  try {
    await workspaceStore.createWorkspaceStore(file, normalizeWorkspace).save(state);
    const loaded = await workspaceStore.createWorkspaceStore(file, normalizeWorkspace).load();
    assert.deepEqual(loaded.qqAccountPlaylist, qqAccountPlaylist);
    assert.equal(loaded.playback, null);
    assert.equal(normalizeWorkspace({ mode: 'listen', listenPage: 'qqmusic' }).qqAccountPlaylist, undefined);
    assert.equal(normalizeWorkspace({ ...state, mode: 'karaoke' }).qqAccountPlaylist, undefined);
    assert.equal(normalizeWorkspace({ ...state, listenPage: 'playlist' }).qqAccountPlaylist, undefined);
    assert.equal(normalizeWorkspace({ ...state, qqAccountPlaylist: { accountId: 42, playlistId: '100' } }).qqAccountPlaylist, undefined);
    assert.equal(normalizeWorkspace({ ...state, qqAccountPlaylist: { accountId: '42', playlistId: 'qqmusic-100' } }).qqAccountPlaylist, undefined);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('playlist playback history moves replayed lists first without changing the manual order', () => {
  const manual = ['favorites', 'morning', 'night', 'live'].map(id => ({ id }));
  const first = recordPlaylistPlay([], 'night');
  assert.equal(recordPlaylistPlay(first, 'night'), first);
  const history = recordPlaylistPlay(recordPlaylistPlay(first, 'morning'), 'night');
  assert.deepEqual(history, ['night', 'morning']);
  assert.deepEqual(sortRecentlyPlayedPlaylists(manual, [...history, 'netease:12', 'deleted']).map(item => item.id),
    ['night', 'morning', 'favorites', 'live']);
  assert.deepEqual(sortRecentlyPlayedPlaylists(manual, []).map(item => item.id), ['favorites', 'morning', 'night', 'live']);
});

test('workspace reload retains valid recent playlists in playback order', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-recent-playlists-'));
  const file = path.join(directory, 'workspace.json');
  try {
    await workspaceStore.createWorkspaceStore(file, normalizeWorkspace).save({
      recentPlaylistIds: ['netease:123', 'morning', '', false, 'morning', 'recycle-bin', 'netease:search'],
    });
    assert.deepEqual((await workspaceStore.createWorkspaceStore(file, normalizeWorkspace).load()).recentPlaylistIds,
      ['netease:123', 'morning']);
  } finally {
    await fs.unlink(file);
    await fs.rmdir(directory);
  }
});
