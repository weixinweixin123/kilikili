import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyLibrary, editLibraryTrack, inheritTrackEdits, normalizeLibrary, normalizeTrack, refreshTrackMetadata, reorderPlaylists, trashTracks, restoreTrash } from '../shared/library.mjs';
import { syncQueueTrackEdits } from '../shared/listening.mjs';

const url = 'https://www.bilibili.com/video/BV1xx411c7mD/';
const song = normalizeTrack({ url, title: '原歌名', artist: '原歌手', duration: 100, cover: 'https://i0.hdslb.com/a.jpg' });
function fixture() {
  return { ...emptyLibrary(), playlists: [
    { id: 'favorites', name: '我喜欢的', tracks: [song, normalizeTrack({ ...song, url: `${url}?p=2` })] },
    { id: 'second', name: 'Second', tracks: [{ ...song, title: 'Other title', customTitle: true }] },
    { id: 'third', name: 'Third', tracks: [song] },
  ] };
}

test('playlist drag reorders before/after without mutating contents and persists favorites position', () => {
  const original = fixture();
  const reordered = reorderPlaylists(original.playlists, 'third', 'favorites');
  assert.deepEqual(reordered.map(list => list.id), ['third', 'favorites', 'second']);
  assert.equal(reordered[0], original.playlists[2]);
  assert.deepEqual(normalizeLibrary({ ...original, playlists: reordered }).playlists.map(list => list.id), ['third', 'favorites', 'second']);
  assert.deepEqual(reorderPlaylists(reordered, 'third', 'second', true).map(list => list.id), ['favorites', 'second', 'third']);
  assert.equal(reorderPlaylists(reordered, 'missing', 'second'), reordered);
  assert.equal(reorderPlaylists(reordered, 'second', 'missing'), reordered);
  assert.equal(reorderPlaylists(reordered, 'second', 'second'), reordered);
  assert.equal(reorderPlaylists(reordered, 'favorites', 'recycle-bin'), reordered);
  assert.deepEqual(original, fixture());
});

test('manual title and artist edits synchronize all memberships and trash, preserving multipart identity', () => {
  const original = trashTracks(fixture(), 'third', [url]);
  const title = editLibraryTrack(original, `${url}?tracking=1`, { title: '  新歌名  ' });
  const edited = editLibraryTrack(title, url, { artist: ' 新歌手 ' });
  for (const track of [edited.playlists[0].tracks[0], edited.playlists[1].tracks[0], edited.trash[0].track]) {
    assert.equal(track.title, '新歌名');
    assert.equal(track.artist, '新歌手');
    assert.equal(track.customTitle, true);
    assert.equal(track.customArtist, true);
    assert.equal(track.duration, 100);
    assert.equal(track.cover, song.cover);
    assert.equal(refreshTrackMetadata(track, { ...song, title: '平台标题', artist: '平台UP' }).title, '新歌名');
  }
  assert.equal(edited.playlists[0].tracks[1].title, song.title, 'other parts remain independent');
  assert.equal(edited.trash[0].id, original.trash[0].id);
  assert.equal(edited.trash[0].index, original.trash[0].index);
  const restored = restoreTrash(normalizeLibrary(edited), edited.trash.map(entry => entry.id));
  assert.equal(restored.playlists[2].tracks[0].title, '新歌名');
  assert.equal(original.playlists[0].tracks[0].title, song.title);
  assert.equal(editLibraryTrack(original, 'invalid', { title: 'bad' }), original);
});

test('future additions inherit custom fields from live songs or trash, including deliberately blank artists', () => {
  const edited = editLibraryTrack(fixture(), url, { title: 'Global name', artist: '' });
  const added = inheritTrackEdits(edited, { ...song, title: 'stale source', artist: 'API artist' });
  assert.equal(added.title, 'Global name');
  assert.equal(added.artist, '');
  assert.equal(added.customArtist, true);
  const trashed = { ...edited, playlists: edited.playlists.map(playlist => ({ ...playlist, tracks: playlist.tracks.filter(track => track.url !== url) })),
    trash: trashTracks(edited, 'third', [url]).trash };
  assert.equal(inheritTrackEdits(trashed, song).title, 'Global name');
  assert.equal(inheritTrackEdits(edited, normalizeTrack({ ...song, url: `${url}?p=2` })).title, song.title);
});

test('queue metadata synchronization preserves playback identity, index, history and scheduled next', () => {
  const library = editLibraryTrack(fixture(), url, { title: 'Global name', artist: 'Global artist' });
  const queue = { playlistId: 'favorites', tracks: [song, { ...song, url: `${url}?p=2` }], index: 0, past: [1], nextUrl: `${url}?p=2` };
  const next = syncQueueTrackEdits(queue, library);
  assert.equal(next.tracks[0].title, 'Global name');
  assert.equal(next.tracks[0].artist, 'Global artist');
  assert.equal(next.tracks[1], queue.tracks[1]);
  assert.equal(next.index, queue.index);
  assert.equal(next.past, queue.past);
  assert.equal(next.nextUrl, queue.nextUrl);
  assert.equal(next.tracks[0].url, url);
  assert.equal(syncQueueTrackEdits(next, library), next, 'no repeated updates when synchronized');
  assert.equal(syncQueueTrackEdits(null, library), null);
  assert.equal(queue.tracks[0].title, song.title);
});

test('queue combines independent display edits saved under the video URL and its alias', () => {
  const alias = 'https://www.bilibili.com/video/av123/';
  const track = { ...song, aliases: [alias] };
  const library = editLibraryTrack(editLibraryTrack(emptyLibrary(), url, { title: 'My title' }), alias, { artist: '' });
  const queue = { playlistId: 'remote', tracks: [track], index: 0, past: [] };
  const edited = syncQueueTrackEdits(queue, library);
  assert.deepEqual(edited.tracks[0], { ...track, title: 'My title', artist: '', customTitle: true, customArtist: true });
  assert.equal(syncQueueTrackEdits(edited, library), edited);
});

test('verified BV and av aliases synchronize across playlists, trash, future imports and offline edits', () => {
  const alias = 'https://www.bilibili.com/video/av170001/';
  const original = fixture();
  original.playlists[1].tracks = [normalizeTrack({ ...song, url: alias })];
  original.playlists[2].tracks = [normalizeTrack({ ...song, url: `${alias}?p=2` })];
  let edited = editLibraryTrack(original, url, { title: 'Unified' }, [alias]);
  assert.equal(edited.playlists[1].tracks[0].title, 'Unified');
  assert.equal(edited.playlists[2].tracks[0].title, song.title);
  edited = normalizeLibrary(edited);
  edited = editLibraryTrack(edited, alias, { artist: 'Offline artist' });
  assert.equal(edited.playlists[0].tracks[0].artist, 'Offline artist');
  assert.equal(edited.playlists[1].tracks[0].artist, 'Offline artist');
  assert.equal(inheritTrackEdits(edited, normalizeTrack({ ...song, url: alias })).title, 'Unified');
  assert.equal(syncQueueTrackEdits({ playlistId: 'q', tracks: [{ ...song, url: alias }], index: 0, past: [] }, edited).tracks[0].artist, 'Offline artist');
  assert.deepEqual(normalizeTrack({ ...song, aliases: ['https://evil.test/', `${alias}?p=2`, alias] }).aliases, undefined);
  assert.deepEqual(normalizeTrack({ ...song, aliases: [alias, `${alias}?p=2`] }).aliases, [alias]);
  const refreshed = refreshTrackMetadata(edited.playlists[0].tracks[0], song);
  assert.deepEqual(refreshed.aliases, [alias]);
  const redirected = normalizeTrack(refreshTrackMetadata({ ...song, url: alias, aliases: [url] }, song));
  assert.deepEqual(redirected.aliases, [alias], 'playing an av-to-BV redirect must retain the original link identity');
});
