import test from 'node:test';
import assert from 'node:assert/strict';
import { findTrackInPlaylists, normalizeTrack } from '../shared/library.mjs';

const av = 'https://www.bilibili.com/video/av170001/';
const bv = 'https://www.bilibili.com/video/BV17x411w7KC/';
const track = normalizeTrack({ url: av, title: 'Song' });
const playlist = (id, tracks) => ({ id, name: id, tracks });

test('location prefers the playing queue playlist over duplicate memberships', () => {
  const lists = [playlist('favorites', [track]), playlist('origin', [track])];
  assert.equal(findTrackInPlaylists(lists, track, 'origin').playlist, lists[1]);
  assert.equal(findTrackInPlaylists(lists, track, 'origin').track, track);
});

test('location falls back to another containing playlist for removed origins and ad-hoc queues', () => {
  const lists = [playlist('empty', []), playlist('containing', [track])];
  for (const id of ['empty', 'deleted', 'browser', 'queue']) {
    assert.equal(findTrackInPlaylists(lists, track, id).playlist.id, 'containing');
  }
  assert.equal(findTrackInPlaylists([playlist('empty', [])], track, 'empty'), null);
  assert.equal(findTrackInPlaylists(lists, null), null);
});

test('location matches verified aliases in either direction and prioritizes an exact row', () => {
  const resolved = normalizeTrack({ url: bv, aliases: [av], title: 'Resolved' });
  const lists = [playlist('origin', [resolved])];
  assert.equal(findTrackInPlaylists(lists, track, 'origin').track, resolved);
  assert.equal(findTrackInPlaylists([playlist('origin', [track])], resolved, 'origin').track, track);
  lists[0].tracks.push(track);
  assert.equal(findTrackInPlaylists(lists, track, 'origin').track, track);
});

test('location never confuses multipart songs, unverified videos or matching titles', () => {
  const partTwo = normalizeTrack({ url: `${bv}?p=2`, aliases: [`${av}?p=2`, av], title: 'Song' });
  const lists = [playlist('origin', [partTwo])];
  assert.equal(findTrackInPlaylists(lists, track, 'origin'), null);
  assert.equal(findTrackInPlaylists(lists, normalizeTrack({ url: `${av}?p=2` }), 'origin').track, partTwo);
  assert.equal(findTrackInPlaylists(lists, normalizeTrack({ url: 'https://www.bilibili.com/video/av999/' })), null);
});

test('location supports local files using their registered identity, not their title or path', () => {
  const local = normalizeTrack({ url: 'kilikili-local:abc', kind: 'local', localPath: 'C:\\Music\\song.wav', title: 'Song' });
  assert.equal(findTrackInPlaylists([playlist('origin', [local])], local, 'origin').track, local);
  assert.equal(findTrackInPlaylists([playlist('origin', [local])], { ...local, url: 'kilikili-local:other' }), null);
});
