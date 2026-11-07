import { editTrackFields, libraryTrackEdits, MAX_PLAYLIST_TRACKS, nextTrackIndex, normalizeTrack, reorderTracks, trackIdentity } from './library.mjs';

/** Reserve the same random song for prefetch and actual advancement.
 * @param {ListeningQueue} queue @param {'order'|'loop'|'single'|'shuffle'} mode
 * @param {{automatic?: boolean, random?: () => number}} options */
export function upcomingTrackIndex(queue, mode, { automatic = false, random = Math.random } = {}) {
  const scheduled = queue.tracks.findIndex(track => track.url === queue.nextUrl);
  if (scheduled >= 0 && !(automatic && mode === 'single')) return scheduled;
  return nextTrackIndex(queue.tracks, queue.index, mode, { automatic, random });
}

/** @typedef {{playlistId: string, tracks: import('./library.mjs').VideoTrack[], index: number, past: number[], nextUrl?: string}} ListeningQueue */

/** @param {any} value @returns {ListeningQueue | null} */
export function normalizeQueue(value) {
  if (!Array.isArray(value?.tracks)) return null;
  const selected = normalizeTrack(value.tracks[value.index]);
  const tracks = [], seen = new Set();
  for (const input of value.tracks.slice(0, MAX_PLAYLIST_TRACKS)) {
    const track = normalizeTrack(input);
    if (!track || seen.has(track.url)) continue;
    seen.add(track.url);
    tracks.push(track);
  }
  if (!tracks.length) return null;
  const index = Math.max(0, tracks.findIndex(track => track.url === selected?.url));
  return {
    playlistId: typeof value.playlistId === 'string' ? value.playlistId.slice(0, 80) : 'queue',
    tracks, index,
    past: Array.isArray(value.past) ? value.past.slice(-500).flatMap(oldIndex => {
      const url = normalizeTrack(value.tracks[oldIndex])?.url;
      const nextIndex = tracks.findIndex(track => track.url === url);
      return nextIndex < 0 ? [] : [nextIndex];
    }) : [],
    ...(seen.has(trackIdentity(value.nextUrl)) ? { nextUrl: trackIdentity(value.nextUrl) } : {}),
  };
}

/** Preserve the selected song and playback history when queue positions change.
 * @param {ListeningQueue} queue @param {import('./library.mjs').VideoTrack[]} tracks
 * @returns {ListeningQueue | null} */
export function replaceQueueTracks(queue, tracks) {
  if (!tracks.length) return null;
  const selected = queue.tracks[queue.index]?.url;
  const found = tracks.findIndex(track => trackIdentity(track) === selected);
  return {
    ...queue, tracks, index: found < 0 ? Math.min(queue.index, tracks.length - 1) : found,
    past: queue.past.flatMap(index => {
      const next = tracks.findIndex(track => trackIdentity(track) === queue.tracks[index]?.url);
      return next < 0 ? [] : [next];
    }),
    nextUrl: tracks.some(track => trackIdentity(track) === queue.nextUrl) ? queue.nextUrl : undefined,
  };
}

/** @param {ListeningQueue} queue @param {string} from @param {string} target @param {boolean} after */
export function reorderQueue(queue, from, target, after = false) {
  return replaceQueueTracks(queue, reorderTracks(queue.tracks, from, target, after));
}

/** @param {ListeningQueue | null} queue @param {import('./library.mjs').MusicLibrary} library */
export function syncQueueTrackEdits(queue, library) {
  if (!queue) return queue;
  const edits = libraryTrackEdits(library);
  let changed = false;
  const tracks = queue.tracks.map(track => {
    const fields = edits.get(track.url);
    if (!fields || ((fields.title === undefined || track.title === fields.title && track.customTitle) &&
        (fields.artist === undefined || track.artist === fields.artist && track.customArtist))) return track;
    changed = true;
    return editTrackFields(track, fields);
  });
  return changed ? { ...queue, tracks } : queue;
}

/** @param {ListeningQueue | null} queue @param {import('./library.mjs').VideoTrack} track */
export function enqueueNext(queue, track) {
  if (!queue) return { playlistId: 'queue', tracks: [track], index: 0, past: [] };
  if (queue.tracks[queue.index]?.url === track.url) return queue;
  const tracks = queue.tracks.filter(item => item.url !== track.url);
  if (tracks.length >= MAX_PLAYLIST_TRACKS) throw new Error('播放队列已满，请先移除部分歌曲');
  const index = tracks.findIndex(item => item.url === queue.tracks[queue.index]?.url);
  tracks.splice(index + 1, 0, track);
  return { ...replaceQueueTracks(queue, tracks), nextUrl: trackIdentity(track) };
}

/** @param {any} value */
export function normalizeWorkspace(value) {
  return {
    version: 1,
    mode: value?.mode === 'listen' ? 'listen' : 'karaoke',
    listenPage: ['video', 'netease'].includes(value?.listenPage) ? value.listenPage : 'playlist',
    selectedPlaylistId: typeof value?.selectedPlaylistId === 'string' ? value.selectedPlaylistId.slice(0, 80) : 'favorites',
    playMode: ['order', 'loop', 'single', 'shuffle'].includes(value?.playMode) ? value.playMode : 'order',
    queue: normalizeQueue(value?.queue),
  };
}
