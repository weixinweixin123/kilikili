import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyLibrary, normalizeLibrary, normalizeTrack, trashTracks, restoreTrash, MAX_PLAYLISTS, MAX_PLAYLIST_TRACKS, MAX_TRASH_TRACKS, TRASH_PLAYLIST_ID } from '../shared/library.mjs';

const songs = [1, 2, 3, 4].map(index => normalizeTrack({
  url: `https://www.bilibili.com/video/av${index}/`, title: `Song ${index}`,
  artist: 'My artist', customTitle: true, customArtist: true,
}));
const fixture = () => ({ ...emptyLibrary(), playlists: [
  { id: 'favorites', name: '我喜欢的', tracks: [...songs] },
  { id: 'other', name: '另一个歌单', tracks: [songs[1]] },
] });
let serial = 0;
const options = { now: 100, makeId: () => `entry-${++serial}` };
const titles = library => library.playlists[0].tracks.map(track => track.title);

test('older libraries gain an empty trash without changing songs', () => {
  const previous = fixture();
  delete previous.trash;
  assert.deepEqual(normalizeLibrary(previous), { ...previous, trash: [] });
  assert.ok(!normalizeLibrary({ version: 1, playlists: [{ id: TRASH_PLAYLIST_ID, name: 'fake', tracks: songs }] })
    .playlists.some(playlist => playlist.id === TRASH_PLAYLIST_ID));
});

test('trash moves only selected source memberships and restores exact custom metadata and order', () => {
  const original = fixture();
  const moved = trashTracks(original, 'favorites', [songs[1].url, songs[2].url], options);
  assert.deepEqual(titles(moved), ['Song 1', 'Song 4']);
  assert.equal(moved.playlists[1].tracks.length, 1);
  assert.equal(moved.trash.length, 2);
  assert.equal(moved.trash[0].playlistName, '我喜欢的');
  assert.equal(moved.trash[0].index, 1);
  assert.equal(moved.trash[0].deletedAt, 100);
  assert.deepEqual(titles(original), songs.map(track => track.title), 'input stays unchanged');
  const reloaded = normalizeLibrary(JSON.parse(JSON.stringify(moved)));
  assert.deepEqual(restoreTrash(reloaded, reloaded.trash.map(entry => entry.id)), original);
  assert.equal(trashTracks(original, 'favorites', ['stale'], options), original);
  assert.throws(() => trashTracks(original, 'missing', [songs[0].url], options), /不存在/);
});

test('separate deletions and reverse individual restores retain neighbouring order', () => {
  const original = fixture();
  const first = trashTracks(original, 'favorites', [songs[1].url], options);
  const second = trashTracks(first, 'favorites', [songs[2].url], { ...options, now: 101 });
  const restoredTogether = restoreTrash(second, second.trash.map(entry => entry.id));
  assert.deepEqual(restoredTogether, original);
  const partial = restoreTrash(second, [second.trash[1].id]);
  assert.deepEqual(titles(partial), ['Song 1', 'Song 3', 'Song 4']);
  assert.deepEqual(restoreTrash(partial, [partial.trash[0].id]), original);
});

test('arbitrary individual deletion and restoration orders preserve the original sequence', () => {
  const permutations = values => !values.length ? [[]] : values.flatMap((value, index) =>
    permutations(values.filter((_, position) => position !== index)).map(rest => [value, ...rest]));
  const orders = permutations(songs.map(track => track.url));
  for (const deletion of orders) for (const restoration of orders) {
    let library = fixture();
    for (const url of deletion) library = trashTracks(library, 'favorites', [url], { ...options, now: ++serial });
    for (const url of restoration) {
      const entry = library.trash.find(entry => entry.track.url === url);
      library = restoreTrash(library, [entry.id]);
    }
    assert.deepEqual(titles(library), titles(fixture()), JSON.stringify({ deletion, restoration }));
  }
  for (const restoration of orders) {
    let library = trashTracks(fixture(), 'favorites', songs.map(track => track.url), options);
    for (const url of restoration) library = restoreTrash(library, [library.trash.find(entry => entry.track.url === url).id]);
    assert.deepEqual(titles(library), titles(fixture()), JSON.stringify(restoration));
  }
});

test('same URL from different playlists keeps independent restoration records', () => {
  let library = trashTracks(fixture(), 'favorites', [songs[1].url], options);
  library = trashTracks(library, 'other', [songs[1].url], options);
  assert.equal(library.trash.length, 2);
  assert.notEqual(library.trash[0].id, library.trash[1].id);
  const first = restoreTrash(library, [library.trash[0].id]);
  assert.equal(first.trash.length, 1);
  assert.equal(first.playlists[1].tracks.length, 0);
  assert.deepEqual(restoreTrash(first, [first.trash[0].id]), fixture());
});

test('local files retain their path and restoring an existing song avoids duplication or metadata replacement', () => {
  const local = normalizeTrack({ url: 'kilikili-local:local', kind: 'local', localPath: 'C:\\Music\\song.flac', title: '本地歌曲' });
  const original = fixture();
  original.playlists[0].tracks.push(local);
  let library = trashTracks(original, 'favorites', [local.url, songs[1].url], options);
  library.playlists[0].tracks.push({ ...songs[1], title: 'New name' });
  library = normalizeLibrary(library);
  const restored = restoreTrash(library, library.trash.map(entry => entry.id));
  assert.equal(restored.trash.length, 0);
  assert.deepEqual(restored.playlists[0].tracks.find(track => track.url === local.url), local);
  assert.equal(restored.playlists[0].tracks.filter(track => track.url === songs[1].url).length, 1);
  assert.equal(restored.playlists[0].tracks.find(track => track.url === songs[1].url).title, 'New name');
});

test('restore recreates a deleted source playlist and uses the current name when it exists', () => {
  let library = trashTracks(fixture(), 'other', [songs[1].url], options);
  const ids = library.trash.map(entry => entry.id);
  library.playlists = library.playlists.filter(item => item.id !== 'other');
  const restored = restoreTrash(library, ids);
  assert.deepEqual(restored.playlists[1], fixture().playlists[1]);
  library = trashTracks(fixture(), 'other', [songs[1].url], options);
  library.playlists[1].name = 'Renamed';
  assert.equal(restoreTrash(library, library.trash.map(entry => entry.id)).playlists[1].name, 'Renamed');
});

test('restore and trash limits fail atomically without losing any entries or playlists', () => {
  const library = trashTracks(fixture(), 'other', [songs[1].url], options);
  library.playlists[1].tracks = Array.from({ length: MAX_PLAYLIST_TRACKS }, (_, index) =>
    normalizeTrack({ url: `https://www.bilibili.com/video/av${index + 100}/` }));
  const snapshot = structuredClone(library);
  assert.throws(() => restoreTrash(library, library.trash.map(entry => entry.id)), /空间不足/);
  assert.deepEqual(library, snapshot);
  library.playlists = Array.from({ length: MAX_PLAYLISTS }, (_, index) => ({ id: `full-${index}`, name: 'Full', tracks: [] }));
  assert.throws(() => restoreTrash(library, library.trash.map(entry => entry.id)), /数量/);
  const fullTrash = fixture();
  fullTrash.trash = Array.from({ length: MAX_TRASH_TRACKS }, (_, index) => ({ ...snapshot.trash[0], id: `full-${index}` }));
  assert.throws(() => trashTracks(fullTrash, 'favorites', [songs[0].url], options), /回收站已满/);
  assert.equal(fullTrash.playlists[0].tracks.length, songs.length);
  assert.equal(fullTrash.trash.length, MAX_TRASH_TRACKS);
});
