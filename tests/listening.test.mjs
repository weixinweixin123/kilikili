import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PLAYLIST_TRACKS } from '../shared/library.mjs';
import { enqueueNext, normalizeQueue, normalizeWorkspace, reorderQueue, replaceQueueTracks, upcomingTrackIndex } from '../shared/listening.mjs';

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

test('workspace restoration contains preferences and dormant queue, never playback time or autoplay', () => {
  const state = normalizeWorkspace({ mode: 'listen', listenPage: 'video', selectedPlaylistId: 'mine', playMode: 'shuffle',
    queue: queue(), playing: true, autoplay: true, time: 88, window: { x: 99 } });
  assert.equal(state.mode, 'listen');
  assert.equal(state.playMode, 'shuffle');
  assert.equal(state.queue.index, 1);
  assert.equal('playing' in state, false);
  assert.equal('time' in state, false);
  assert.equal('window' in state, false);
  assert.deepEqual(normalizeWorkspace(null), { version: 1, mode: 'karaoke', listenPage: 'playlist', selectedPlaylistId: 'favorites', playMode: 'order', queue: null });
});
