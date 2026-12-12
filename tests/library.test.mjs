import test from 'node:test';
import assert from 'node:assert/strict';
import { insertUniqueTracks, canonicalVideoUrl, resolvedVideoUrl, videoCover, normalizeLibrary, normalizeTrack, refreshTrackMetadata, reorderTracks, emptyLibrary, MAX_PLAYLISTS, MAX_PLAYLIST_TRACKS, nextTrackIndex } from '../shared/library.mjs';

const url = 'https://www.bilibili.com/video/BV1xx411c7mD/';
const track = normalizeTrack({ title: '歌', url });

test('canonical video identity drops tracking and preserves multipart pages', () => {
  assert.equal(canonicalVideoUrl('BV1xx411c7mD'), url);
  assert.equal(canonicalVideoUrl(`${url}?spm_id_from=333&p=1#share`), url);
  assert.equal(canonicalVideoUrl('https://m.bilibili.com/video/BV1xx411c7mD?p=2'), `${url}?p=2`);
  assert.equal(canonicalVideoUrl('https://bilibili.com/video/av12345'), 'https://www.bilibili.com/video/av12345/');
  for (const value of [null, 'file:///C:/secret', 'http://www.bilibili.com/video/BV1xx411c7mD', 'https://b23.tv/123', 'https://www.bilibili.com/video/garbage', 'https://evil.test/video/BV1xx411c7mD', 'https://search.bilibili.com/video/BV1xx411c7mD', 'https://user@www.bilibili.com/video/BV1xx411c7mD']) {
    assert.equal(canonicalVideoUrl(value), '', String(value));
  }
});

test('queue accepts completed official redirects but rejects unrelated navigation', () => {
  const legacy = 'https://www.bilibili.com/video/av12345/';
  assert.equal(resolvedVideoUrl({ url: `${url}?from=share` }, url), url);
  assert.equal(resolvedVideoUrl({ url, requestedUrl: legacy, resolvedUrl: url }, legacy), url);
  assert.equal(resolvedVideoUrl({ url }, legacy), '');
  assert.equal(resolvedVideoUrl({ url, requestedUrl: legacy, resolvedUrl: `${url}?p=2` }, legacy), '');
  assert.equal(resolvedVideoUrl({ url: 'https://evil.test/', requestedUrl: legacy, resolvedUrl: 'https://evil.test/' }, legacy), '');
  assert.equal(resolvedVideoUrl({ url, requestedUrl: legacy, resolvedUrl: url }, `${legacy}?p=2`), '');
});

test('library normalizes metadata, covers, duplicate videos and fixed favorites', () => {
  assert.deepEqual(normalizeLibrary(null), emptyLibrary());
  const normalized = normalizeLibrary({ version: 1, playlists: [
    { id: '../unsafe', name: 'bad', tracks: [] },
    { id: 'favorites', name: 'renamed', tracks: [
      { ...track, title: ' 歌 ', artist: ' UP ', cover: '//i0.hdslb.com/test.jpg', duration: 200 },
      { ...track, url: `${url}?from=share` },
      { ...track, url: `${url}?p=2` },
      { ...track, url: 'https://evil.test/' },
    ] },
    { id: 'favorites', name: 'duplicate', tracks: [] },
  ] });
  assert.equal(normalized.playlists.length, 1);
  assert.equal(normalized.playlists[0].name, '我喜欢的');
  assert.equal(normalized.playlists[0].tracks.length, 2);
  assert.equal(normalized.playlists[0].tracks[0].artist, 'UP');
  assert.equal(normalized.playlists[0].tracks[0].cover, 'https://i0.hdslb.com/test.jpg');
  assert.equal(videoCover('http://i0.hdslb.com/a'), 'https://i0.hdslb.com/a');
  for (const cover of ['https://hdslb.com.evil.test/a', 'https://user@i0.hdslb.com/a', 'javascript:foo']) assert.equal(videoCover(cover), '');
  assert.equal(normalizeTrack({ url, duration: Infinity }).duration, 0);
});

test('custom song names survive metadata refresh normalization', () => {
  const renamed = normalizeTrack({ ...track, title: '自己的歌名', customTitle: true });
  const metadata = normalizeTrack({ url, title: 'B站自动标题', artist: 'UP', duration: 240 });
  const refreshed = refreshTrackMetadata(renamed, metadata);
  assert.equal(refreshed.title, '自己的歌名');
  assert.equal(refreshed.customTitle, true);
  assert.equal(refreshed.duration, 240);
  assert.equal(refreshed.artist, 'UP');
  assert.equal(refreshTrackMetadata(track, metadata).title, 'B站自动标题');
  const persisted = normalizeLibrary({ version: 1, playlists: [{ id: 'favorites', name: 'x', tracks: [refreshed] }] });
  assert.equal(persisted.playlists[0].tracks[0].title, '自己的歌名');
  assert.equal(persisted.playlists[0].tracks[0].customTitle, true);
});

test('library enforces limits without dropping the required favorites playlist', () => {
  const many = Array.from({ length: MAX_PLAYLISTS + 10 }, (_, index) => ({ id: `list-${index}`, name: `list ${index}`, tracks: [] }));
  const lists = normalizeLibrary({ version: 1, playlists: many }).playlists;
  assert.equal(lists.length, MAX_PLAYLISTS);
  assert.equal(lists[0].id, 'favorites');
  const tracks = Array.from({ length: MAX_PLAYLIST_TRACKS + 5 }, (_, index) => ({ ...track, url: `https://www.bilibili.com/video/av${index + 1}/` }));
  assert.equal(normalizeLibrary({ version: 1, playlists: [{ id: 'favorites', name: 'x', tracks }] }).playlists[0].tracks.length, MAX_PLAYLIST_TRACKS);
});

test('manual artist overrides including blank values survive refresh and persistence', () => {
  for (const artist of ['我的歌手', '']) {
    const custom = normalizeTrack({ ...track, artist, customArtist: true, duration: 99 });
    const refreshed = refreshTrackMetadata(custom, normalizeTrack({ url, artist: '自动UP主' }));
    const saved = normalizeLibrary({ version: 1, playlists: [{ id: 'favorites', name: 'x', tracks: [refreshed] }] }).playlists[0].tracks[0];
    assert.equal(saved.artist, artist);
    assert.equal(saved.customArtist, true);
    assert.equal(saved.duration, 99);
  }
});

test('imported local audio keeps its app identity and path across library normalization', () => {
  const local = normalizeTrack({
    url: 'kilikili-local:abc_123',
    kind: 'local',
    localPath: 'C:\\Users\\me\\Music\\song.wav',
    title: '本地歌曲',
  });
  assert.deepEqual(
    normalizeLibrary({ version: 1, playlists: [{ id: 'favorites', name: 'x', tracks: [local] }] }).playlists[0].tracks[0],
    local,
  );
  assert.equal(normalizeTrack({ ...local, url: 'kilikili-local:abc_123', localPath: '' }), null);
  assert.equal(normalizeTrack({ ...local, url: 'https://www.bilibili.com/video/av101/' }).kind, undefined);
});

test('drag ordering uses video identity and handles before after filtered targets and stale drops', () => {
  const tracks = [1, 2, 3, 4].map(id => normalizeTrack({ url: `https://www.bilibili.com/video/av${id}/` }));
  const order = list => list.map(item => item.url.match(/av(\d+)/)[1]).join('');
  assert.equal(order(reorderTracks(tracks, tracks[0].url, tracks[2].url, true)), '2314');
  assert.equal(order(reorderTracks(tracks, tracks[3].url, tracks[0].url)), '4123');
  assert.equal(order(reorderTracks(tracks, tracks[0].url, tracks[2].url)), '2134');
  assert.equal(reorderTracks(tracks, tracks[0].url, tracks[0].url), tracks);
  assert.equal(reorderTracks(tracks, 'missing', tracks[0].url), tracks);
  assert.equal(order(tracks), '1234');
});

test('bulk add puts new tracks first in batch order, skips duplicates and rejects overflow atomically', () => {
  const second = normalizeTrack({ url: `${url}?p=2`, artist: '歌手', customArtist: true });
  const third = normalizeTrack({ url: `${url}?p=3` });
  const result = insertUniqueTracks([track], [{ ...track, url: `${url}?from=share` }, third, second, second]);
  assert.equal(result.added, 2);
  assert.equal(result.skipped, 2);
  assert.deepEqual(result.tracks, [third, second, track]);
  assert.equal(result.tracks[1].customArtist, true);
  assert.deepEqual(insertUniqueTracks([track], [third, second], { atStart: false }).tracks, [track, third, second]);
  assert.throws(() => insertUniqueTracks([track], [{ url: 'https://evil.test/' }]), /无效/);
  const full = Array.from({ length: MAX_PLAYLIST_TRACKS }, (_, i) => normalizeTrack({ url: `https://www.bilibili.com/video/av${i + 1}/` }));
  assert.throws(() => insertUniqueTracks(full, [track]), /空间不足/);
  assert.equal(full.length, MAX_PLAYLIST_TRACKS);
  assert.equal(insertUniqueTracks(full, [full[0]]).added, 0);
});

test('queue policies stop order at end, wrap lists and do not immediately repeat shuffle', () => {
  const tracks = [track, track, track];
  assert.equal(nextTrackIndex([], 0, 'order'), -1);
  assert.equal(nextTrackIndex(tracks, 0, 'order', { automatic: true }), 1);
  assert.equal(nextTrackIndex(tracks, 2, 'order', { automatic: true }), -1);
  assert.equal(nextTrackIndex(tracks, 2, 'loop', { automatic: true }), 0);
  assert.equal(nextTrackIndex(tracks, 1, 'single', { automatic: true }), 1);
  assert.equal(nextTrackIndex(tracks, 1, 'single'), 2);
  assert.equal(nextTrackIndex(tracks, 0, 'order', { direction: -1 }), 2);
  assert.equal(nextTrackIndex(tracks, -1, 'order'), 0);
  for (let index = 0; index < 3; index++) for (const random of [0, 0.5, 0.9999]) {
    const next = nextTrackIndex(tracks, index, 'shuffle', { random: () => random });
    assert.ok(next >= 0 && next < 3);
    assert.notEqual(next, index);
  }
});
