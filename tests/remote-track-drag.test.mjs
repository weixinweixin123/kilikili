import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PLAYLIST_TRACKS } from '../shared/library.mjs';
import { createRemoteTrackDrag } from '../shared/remote-track-drag.mjs';

const song = id => ({ url: `kilikili-netease:${id}`, kind: 'netease', title: `Song ${id}`, artist: 'QA', duration: 30 });
const playlist = { id: 'netease-playlist-1', name: 'Remote', tracks: [song(1), song(2), song(3)] };

test('remote drag uses registered snapshot and logical identities, never payload metadata or file paths', () => {
  const drag = createRemoteTrackDrag();
  const payload = drag.start(playlist, [song(1).url, song(2).url]);
  assert.equal(drag.hasSource(playlist.id), true);
  assert.equal(drag.hasSource('another-playlist'), false);
  assert.deepEqual(payload.urls, [song(1).url, song(2).url]);
  assert.ok(payload.remoteToken);
  assert.equal('tracks' in payload, false);
  const resolved = drag.resolve({ ...payload, tracks: [{ url: 'kilikili-local:fake', kind: 'local', localPath: 'C:\\private.wav' }] });
  assert.deepEqual(resolved.map(track => track.url), payload.urls);
  assert.ok(resolved.every(track => track.kind === 'netease' && !track.localPath));
  assert.deepEqual(drag.resolve({ ...payload, urls: [song(3).url] }), []);
  assert.deepEqual(drag.resolve({ ...payload, remoteToken: 'forged' }), []);
  assert.deepEqual(drag.resolve({ ...payload, playlistId: 'other' }), []);
  for (const urls of [null, [], [4], ['kilikili-local:fake'], Array(MAX_PLAYLIST_TRACKS + 1).fill(song(1).url)]) {
    assert.deepEqual(drag.resolve({ ...payload, urls }), []);
  }
});

test('remote drag clears cancelled/stale sessions and only registers normalized NetEase songs', () => {
  const drag = createRemoteTrackDrag();
  const first = drag.start(playlist, [song(1).url]);
  const second = drag.start(playlist, [song(2).url]);
  assert.deepEqual(drag.resolve(first), []);
  assert.equal(drag.resolve(second).length, 1);
  drag.clear();
  assert.equal(drag.hasSource(playlist.id), false);
  assert.deepEqual(drag.resolve(second), []);
  assert.deepEqual(drag.resolve(null), []);
  const third = drag.start(playlist, [song(3).url]);
  assert.equal(drag.start({ ...playlist, tracks: [{ url: 'kilikili-local:fake', kind: 'local', localPath: 'C:\\private.wav' }] }, ['kilikili-local:fake']), null);
  assert.deepEqual(drag.resolve(third), []);
});

test('QQ Music drag registers QQ tracks and keeps the source identity for cross-playlist drops', () => {
  const drag = createRemoteTrackDrag();
  const qqTrack = { url: 'https://y.qq.com/n/ryqq/songDetail/004dPfPq4VgCmz', title: 'QQ song' };
  const source = { id: 'qqmusic-100', name: 'Source', tracks: [qqTrack, song(1)] };
  const payload = drag.start(source, [qqTrack.url, song(1).url], 'qqmusic');
  assert.deepEqual(payload.urls, [qqTrack.url]);
  assert.equal(drag.hasSource(source.id), true);
  assert.deepEqual(drag.resolve(payload).map(track => track.kind), ['qqmusic']);
  assert.deepEqual(drag.resolve({ ...payload, urls: [song(1).url] }), []);
  assert.deepEqual(drag.resolve({ ...payload, playlistId: 'qqmusic-200' }), []);
});
