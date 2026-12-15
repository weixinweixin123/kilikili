import test from 'node:test';
import assert from 'node:assert/strict';
import { editPlaylist, emptyLibrary, normalizeLibrary, normalizeTrack, pinnedTracksFirst } from '../shared/library.mjs';
import { captureLibraryEdits, checkedSyncDocument, emptySyncDocument, importLibrary, libraryBackup,
  materializeLibrary, mergeLibraryEdits, mergeSyncDocuments, portableLibrary, wireSyncDocument } from '../shared/library-sync.mjs';
import { filterSyncDocument, normalizeSyncCategories } from '../shared/sync-categories.mjs';

const key = 'local:favorites';
const cover = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==';
const songs = Array.from({ length: 52 }, (_, i) => normalizeTrack({ url: 'https://www.bilibili.com/video/av' + (i + 1) + '/' }));
const url = songs[51].url;
const base = emptyLibrary();
base.playlists[0].tracks = songs;
const device = n => emptySyncDocument('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa' + n);

test('pin across pages or shuffled views, replace and unpin without changing stored order', () => {
  const first = editPlaylist(base, key, { pinnedUrl: url });
  for (const order of [songs, [...songs.slice(20), ...songs.slice(0, 20)]]) {
    const view = pinnedTracksFirst(order, first.playlistEdits[key].pinnedUrl);
    assert.equal(view.slice(0, 50)[0].url, url);
    assert.deepEqual(view.slice(1), order.filter(track => track.url !== url));
  }
  const replacement = editPlaylist(first, key, { pinnedUrl: songs[4].url });
  assert.equal(normalizeLibrary(replacement).playlistEdits[key].pinnedUrl, songs[4].url);
  assert.deepEqual(editPlaylist(replacement, key, { pinnedUrl: '' }), base);
  assert.equal(songs[51].url, url);
  const removed = structuredClone(first);
  removed.playlists[0].tracks.pop();
  assert.equal(normalizeLibrary(removed).playlistEdits, undefined);
});

test('cover and pin merge independently and their resets win over old snapshots', () => {
  const a = captureLibraryEdits(device(1), null, base, 1);
  const b = mergeSyncDocuments(device(2), [a]);
  const pinned = editPlaylist(base, key, { pinnedUrl: url });
  const art = editPlaylist(base, key, { cover });
  const left = captureLibraryEdits(a, base, pinned, 500);
  const right = captureLibraryEdits(b, base, art, 510);
  const doc = mergeSyncDocuments(left, [wireSyncDocument(right)]);
  const merged = materializeLibrary(doc, pinned);
  assert.deepEqual(merged.playlistEdits[key], { pinnedUrl: url, cover });
  assert.deepEqual(merged, mergeLibraryEdits(base, pinned, art));
  assert.deepEqual(importLibrary(emptyLibrary(), libraryBackup(merged)), merged);
  const reset = captureLibraryEdits(doc, merged, base, 800);
  assert.deepEqual(materializeLibrary(mergeSyncDocuments(doc, [wireSyncDocument(reset)]), merged), base);
  assert.equal(filterSyncDocument(doc, normalizeSyncCategories({ playlists: false })).playlistEdits, undefined);
});

test('online edits survive without local copies and stay separate from local imports', () => {
  const net = editPlaylist(base, 'netease:123', { pinnedUrl: 'kilikili-netease:12' });
  const both = editPlaylist(net, 'qqmusic:123', { cover });
  const doc = captureLibraryEdits(device(1), null, both);
  assert.deepEqual(materializeLibrary(checkedSyncDocument(doc), base).playlistEdits, both.playlistEdits);
  assert.throws(() => editPlaylist(base, 'local:favorites', { cover: 'file:///photo.png' }));
  assert.throws(() => checkedSyncDocument({ ...doc, playlistEdits: [{ ...doc.playlistEdits[0], value: 'kilikili-local:12' }] }));
});

test('device-only songs stay local, while their playlist covers sync', () => {
  const local = structuredClone(base);
  local.playlists[0].tracks.push(normalizeTrack({ url: 'kilikili-local:private', kind: 'local', localPath: 'D:/song.mp3' }));
  const edited = editPlaylist(local, key, { cover, pinnedUrl: 'kilikili-local:private' });
  assert.deepEqual(portableLibrary(edited).playlistEdits[key], { cover });
  const doc = captureLibraryEdits(device(2), null, editPlaylist(base, key, { pinnedUrl: url }));
  assert.equal(materializeLibrary(doc, edited).playlistEdits[key].pinnedUrl, 'kilikili-local:private');
});
