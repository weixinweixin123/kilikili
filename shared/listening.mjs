import { canonicalVideoUrl, editTrackFields, libraryTrackEdits, MAX_PLAYLIST_TRACKS, nextTrackIndex, normalizeTrack, reorderTracks, trackIdentity, TRASH_PLAYLIST_ID } from './library.mjs';

const MAX_RECENT_PLAYLISTS = 200;
export const MULTI_PLAYLIST_QUEUE_ID = 'mix:playlists';
export const PLAYBACK_HISTORY_ID = 'history:playback';

/** @typedef {{id: string, name: string}} PlaylistOrigin */
/** @typedef {Record<string, PlaylistOrigin | null>} PlaylistOrigins */

/** @param {any} value @returns {PlaylistOrigin | null} */
export function normalizePlaylistOrigin(value) {
  const id = typeof value?.id === 'string' ? value.id.slice(0, 80) : '';
  const name = typeof value?.name === 'string' ? value.name.trim().slice(0, 200) : '';
  return id && name && !['queue', 'netease-search', MULTI_PLAYLIST_QUEUE_ID, TRASH_PLAYLIST_ID, PLAYBACK_HISTORY_ID].includes(id)
    ? { id, name } : null;
}

/** Preserve the chosen playlist order and keep the first copy of each song.
 * @param {readonly import('./library.mjs').Playlist[]} playlists
 * @returns {import('./library.mjs').Playlist & { origins: PlaylistOrigins }} */
export function mergePlaylistsForPlayback(playlists) {
  const tracks = [];
  const seen = new Set();
  /** @type {PlaylistOrigins} */
  const origins = {};
  for (const playlist of playlists) {
    const origin = normalizePlaylistOrigin(playlist);
    for (const track of playlist.tracks) {
      const id = trackIdentity(track);
      if (!id || seen.has(id)) continue;
      if (tracks.length === MAX_PLAYLIST_TRACKS) throw new Error(`播放队列最多容纳 ${MAX_PLAYLIST_TRACKS} 首歌曲，请减少所选歌单`);
      seen.add(id);
      tracks.push(track);
      origins[id] = origin;
    }
  }
  if (!tracks.length) throw new Error('所选歌单没有可加入队列的歌曲');
  return { id: MULTI_PLAYLIST_QUEUE_ID, name: '多歌单播放', tracks, origins };
}

/** @param {string[]} previous @param {string} id */
export function recordPlaylistPlay(previous, id) {
  return previous[0] === id ? previous : [id, ...previous.filter(item => item !== id)].slice(0, MAX_RECENT_PLAYLISTS);
}

/** @template {{id: string}} T @param {T[]} items @param {readonly string[]} recent @returns {T[]} */
export function sortRecentlyPlayedPlaylists(items, recent) {
  if (!recent.length) return items;
  const rank = new Map(recent.map((id, index) => [id, index]));
  return [...items].sort((a, b) => (rank.get(a.id) ?? recent.length) - (rank.get(b.id) ?? recent.length));
}

/** Reserve the same random song for prefetch and actual advancement.
 * @param {ListeningQueue} queue @param {'order'|'loop'|'single'|'shuffle'} mode
 * @param {{automatic?: boolean, random?: () => number}} options */
export function upcomingTrackIndex(queue, mode, { automatic = false, random = Math.random } = {}) {
  const scheduled = queue.tracks.findIndex(track => track.url === queue.nextUrl);
  if (scheduled >= 0 && !(automatic && mode === 'single')) return scheduled;
  if (mode === 'shuffle' && queue.tracks.length > 1) {
    const seen = new Set(queue.shuffleSeen);
    const candidates = [];
    for (let index = 0; index < queue.tracks.length; index++) {
      if (index !== queue.index && !seen.has(queue.tracks[index].url)) candidates.push(index);
    }
    if (candidates.length) return candidates[Math.floor(random() * candidates.length)];
  }
  return nextTrackIndex(queue.tracks, queue.index, mode, { automatic, random });
}

/** @typedef {{playlistId: string, playlistOrigin?: PlaylistOrigin | null, origins?: PlaylistOrigins, tracks: import('./library.mjs').VideoTrack[], index: number, past: number[], nextUrl?: string, shuffleSeen?: string[], neteasePageUrls?: string[]}} ListeningQueue */

/** @param {ListeningQueue} queue @param {number} [index] */
export function queuePlaylistOrigin(queue, index = queue.index) {
  const url = queue.tracks[index]?.url;
  if (queue.origins && Object.hasOwn(queue.origins, url)) return queue.origins[url];
  return queue.playlistOrigin ?? null;
}

/** @param {ListeningQueue} queue @param {number} index @param {boolean} shuffle @param {boolean} [draw] */
export function selectQueueTrack(queue, index, shuffle, draw = false) {
  if (!shuffle) return { ...queue, index };
  const current = queue.tracks[queue.index].url;
  const selected = queue.tracks[index].url;
  const seen = new Set(queue.shuffleSeen);
  seen.add(current);
  // A random draw from an exhausted round starts the next round.
  if (draw && seen.size >= queue.tracks.length) seen.clear();
  seen.add(selected);
  return { ...queue, index, shuffleSeen: [...seen] };
}

/** @param {ListeningQueue} queue @param {'order'|'loop'|'single'|'shuffle'} mode
 * @param {ReadonlySet<string>} failed @param {() => number} [random] */
export function nextAfterUnavailable(queue, mode, failed, random = Math.random) {
  if (mode === 'shuffle') {
    const remaining = [], unheard = [], seen = new Set(queue.shuffleSeen);
    for (let index = 0; index < queue.tracks.length; index++) {
      const { url } = queue.tracks[index];
      if (failed.has(url)) continue;
      if (url === queue.nextUrl) return index;
      remaining.push(index);
      if (!seen.has(url)) unheard.push(index);
    }
    const candidates = unheard.length ? unheard : remaining;
    return candidates[Math.floor(random() * candidates.length)] ?? -1;
  }
  const scheduled = queue.tracks.findIndex(track => track.url === queue.nextUrl && !failed.has(track.url));
  if (scheduled >= 0) return scheduled;
  const end = mode === 'order' ? queue.tracks.length : queue.index + queue.tracks.length;
  for (let offset = queue.index + 1; offset < end; offset++) {
    const index = offset % queue.tracks.length;
    if (!failed.has(queue.tracks[index].url)) return index;
  }
  return -1;
}

/** @param {ListeningQueue} queue @param {import('./library.mjs').VideoTrack[]} tracks */
export function expandNeteaseQueue(queue, tracks) {
  const known = new Set([...queue.tracks.map(track => track.url), ...(queue.neteasePageUrls ?? [])]);
  const additional = tracks.filter(track => {
    if (known.has(track.url)) return false;
    known.add(track.url);
    return true;
  });
  return { ...queue, tracks: [...queue.tracks, ...additional].slice(0, MAX_PLAYLIST_TRACKS), neteasePageUrls: undefined };
}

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
  const playlistId = typeof value.playlistId === 'string' ? value.playlistId.slice(0, 80) : 'queue';
  const playlistOrigin = normalizePlaylistOrigin(value.playlistOrigin);
  const origins = value.origins && Object.fromEntries(tracks
    .filter(track => Object.hasOwn(value.origins, track.url))
    .map(track => [track.url, normalizePlaylistOrigin(value.origins[track.url])]));
  const shuffleSeen = Array.isArray(value.shuffleSeen) ? [...new Set(/** @type {unknown[]} */ (value.shuffleSeen)
    .slice(0, MAX_PLAYLIST_TRACKS).map(trackIdentity).filter(url => seen.has(url)))] : [];
  const neteasePageUrls = /^netease:[0-9]+$/.test(playlistId) && Array.isArray(value.neteasePageUrls)
    ? [...new Set(/** @type {unknown[]} */ (value.neteasePageUrls).slice(0, 50).map(trackIdentity).filter(url => url.startsWith('kilikili-netease:')))] : [];
  return {
    playlistId,
    ...(playlistOrigin ? { playlistOrigin } : {}),
    ...(origins && Object.keys(origins).length ? { origins } : {}),
    tracks, index,
    past: Array.isArray(value.past) ? value.past.slice(-500).flatMap(oldIndex => {
      const url = normalizeTrack(value.tracks[oldIndex])?.url;
      const nextIndex = tracks.findIndex(track => track.url === url);
      return nextIndex < 0 ? [] : [nextIndex];
    }) : [],
    ...(seen.has(trackIdentity(value.nextUrl)) ? { nextUrl: trackIdentity(value.nextUrl) } : {}),
    ...(shuffleSeen.length ? { shuffleSeen } : {}),
    ...(neteasePageUrls.length ? { neteasePageUrls } : {}),
  };
}

/** Preserve the selected song and playback history when queue positions change.
 * @param {ListeningQueue} queue @param {import('./library.mjs').VideoTrack[]} tracks
 * @returns {ListeningQueue | null} */
export function replaceQueueTracks(queue, tracks) {
  if (!tracks.length) return null;
  const selected = queue.tracks[queue.index]?.url;
  const positions = new Map(tracks.map((track, index) => [track.url, index]));
  const found = positions.get(selected);
  return {
    ...queue, tracks, index: found ?? Math.min(queue.index, tracks.length - 1),
    past: queue.past.flatMap(index => {
      const next = positions.get(queue.tracks[index]?.url);
      return next === undefined ? [] : [next];
    }),
    nextUrl: positions.has(queue.nextUrl) ? queue.nextUrl : undefined,
    ...(queue.origins ? { origins: Object.fromEntries(Object.entries(queue.origins).filter(([url]) => positions.has(url))) } : {}),
    ...(queue.shuffleSeen ? { shuffleSeen: queue.shuffleSeen.filter(url => positions.has(url)) } : {}),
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

/** @param {ListeningQueue | null} queue @param {import('./library.mjs').VideoTrack} track @returns {ListeningQueue} */
export function enqueueNext(queue, track) {
  if (!queue) return { playlistId: 'queue', tracks: [track], index: 0, past: [] };
  if (queue.tracks[queue.index]?.url === track.url) return queue;
  const tracks = queue.tracks.filter(item => item.url !== track.url);
  if (tracks.length >= MAX_PLAYLIST_TRACKS) throw new Error('播放队列已满，请先移除部分歌曲');
  const index = tracks.findIndex(item => item.url === queue.tracks[queue.index]?.url);
  tracks.splice(index + 1, 0, track);
  return { ...replaceQueueTracks(queue, tracks), nextUrl: trackIdentity(track) };
}

/** Play one song in a mixed queue, inserting it after the current song if needed.
 * @param {ListeningQueue} queue @param {import('./library.mjs').VideoTrack} track
 * @param {boolean} shuffle */
export function playTrackInMixedQueue(queue, track, shuffle) {
  const urls = new Set([track.url, ...(track.aliases ?? [])]);
  const existing = queue.tracks.findIndex(item => urls.has(item.url) || item.aliases?.some(url => urls.has(url)));
  const next = existing < 0 ? enqueueNext(queue, track) : queue;
  const index = existing < 0 ? queue.index + 1 : existing;
  const selected = selectQueueTrack(next, index, shuffle);
  return {
    ...selected,
    past: index === queue.index ? next.past : [...next.past, next.index].slice(-500),
    nextUrl: queue.nextUrl === selected.tracks[index].url ? undefined : queue.nextUrl,
  };
}

/** @param {any} value */
export function normalizeWorkspace(value) {
  const track = normalizeTrack(value?.playback?.track);
  const time = value?.playback?.time;
  return {
    version: 1,
    mode: value?.mode === 'listen' ? 'listen' : 'karaoke',
    listenPage: ['video', 'netease', 'stats'].includes(value?.listenPage) ? value.listenPage : 'playlist',
    selectedPlaylistId: typeof value?.selectedPlaylistId === 'string' ? value.selectedPlaylistId.slice(0, 80) : 'favorites',
    playMode: ['order', 'loop', 'single', 'shuffle'].includes(value?.playMode) ? value.playMode : 'order',
    queue: normalizeQueue(value?.queue),
    playback: track && (value?.mode === 'listen' || canonicalVideoUrl(track.url))
      ? { track, time: Number.isFinite(time) ? Math.max(0, Math.min(track.duration || 86400, time)) : 0 } : null,
    recentPlaylistIds: Array.isArray(value?.recentPlaylistIds) ? [...new Set(/** @type {unknown[]} */ (value.recentPlaylistIds)
      .slice(0, MAX_RECENT_PLAYLISTS).filter(id => typeof id === 'string' && id !== TRASH_PLAYLIST_ID &&
        /^(?:[a-zA-Z0-9_-]{1,80}|netease:[0-9]{1,30})$/.test(id)))] : [],
  };
}
