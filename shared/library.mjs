import { isBilibiliUrl } from './bilibili.mjs';

export const MAX_PLAYLISTS = 100;
export const MAX_PLAYLIST_TRACKS = 500;

/** @typedef {{url: string, title: string, artist: string, duration: number, cover: string, kind?: 'local', localPath?: string, customTitle?: boolean, customArtist?: boolean}} VideoTrack */
/** @typedef {{id: string, name: string, tracks: VideoTrack[]}} Playlist */
/** @typedef {{version: 1, playlists: Playlist[]}} MusicLibrary */

export function canonicalVideoUrl(input) {
  if (typeof input !== 'string') return '';
  const value = input.trim();
  if (/^BV[a-zA-Z0-9]{10}$/.test(value)) return `https://www.bilibili.com/video/${value}/`;
  try {
    if (!isBilibiliUrl(value)) return '';
    const url = new URL(value);
    if (url.hostname !== 'bilibili.com' && url.hostname !== 'www.bilibili.com' && url.hostname !== 'm.bilibili.com') return '';
    const match = url.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10}|av[0-9]+)\/?$/);
    if (!match) return '';
    const page = Number(url.searchParams.get('p'));
    const suffix = Number.isSafeInteger(page) && page > 1 && page <= 10000 ? `?p=${page}` : '';
    return `https://www.bilibili.com/video/${match[1]}/${suffix}`;
  } catch { return ''; }
}

export function canonicalTrackUrl(input) {
  const video = canonicalVideoUrl(input);
  if (video) return video;
  if (typeof input !== 'string') return '';
  const match = input.trim().match(/^kilikili-local:([a-zA-Z0-9_-]{1,80})$/);
  return match ? `kilikili-local:${match[1]}` : '';
}

export function trackIdentity(input) {
  return canonicalTrackUrl(typeof input === 'string' ? input : input?.url);
}

/** @param {{url?: string, requestedUrl?: string, resolvedUrl?: string}} source */
export function resolvedVideoUrl(source, expected) {
  const actual = canonicalVideoUrl(source.url);
  const target = canonicalVideoUrl(expected);
  if (!actual || !target) return '';
  if (actual === target) return actual;
  return canonicalVideoUrl(source.requestedUrl) === target && canonicalVideoUrl(source.resolvedUrl) === actual ? actual : '';
}

export function videoCover(input) {
  if (typeof input !== 'string') return '';
  try {
    const url = new URL(input.startsWith('//') ? `https:${input}` : input);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith('.hdslb.com') || url.hostname.endsWith('.biliimg.com')) ? url.href.slice(0, 2000) : '';
  } catch { return ''; }
}

/** @param {any} value @returns {VideoTrack | null} */
export function normalizeTrack(value) {
  const url = canonicalTrackUrl(value?.url);
  if (!url) return null;
  const local = url.startsWith('kilikili-local:');
  if (local && (value?.kind !== 'local' || typeof value.localPath !== 'string' || !value.localPath.trim() || value.localPath.length > 4096)) return null;
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 300) : '';
  return {
    url, title: title || new URL(url).pathname.split('/')[2],
    artist: typeof value.artist === 'string' ? value.artist.trim().slice(0, 100) : '',
    duration: Number.isFinite(value.duration) && value.duration > 0 ? Math.min(value.duration, 86400) : 0,
    cover: videoCover(value.cover),
    ...(local ? { kind: 'local', localPath: value.localPath.trim() } : {}),
    ...(value.customTitle === true ? { customTitle: true } : {}),
    ...(value.customArtist === true ? { customArtist: true } : {}),
  };
}

/** @param {VideoTrack} track @param {VideoTrack} metadata @returns {VideoTrack} */
export function refreshTrackMetadata(track, metadata) {
  return {
    ...metadata,
    title: track.customTitle ? track.title : metadata.title,
    ...(track.customTitle ? { customTitle: true } : {}),
    artist: track.customArtist ? track.artist : metadata.artist || track.artist,
    ...(track.customArtist ? { customArtist: true } : {}),
    duration: metadata.duration || track.duration,
    cover: metadata.cover || track.cover,
  };
}

/** @param {VideoTrack[]} tracks @param {string} from @param {string} target @param {boolean} after */
export function reorderTracks(tracks, from, target, after = false) {
  if (from === target || !tracks.some(track => track.url === from) || !tracks.some(track => track.url === target)) return tracks;
  const moved = tracks.find(track => track.url === from);
  const result = tracks.filter(track => track.url !== from);
  result.splice(result.findIndex(track => track.url === target) + Number(after), 0, moved);
  return result;
}

/** @param {VideoTrack[]} tracks @param {Partial<VideoTrack>[]} values */
export function appendUniqueTracks(tracks, values) {
  const seen = new Set(tracks.map(track => track.url));
  const added = [];
  for (const value of values) {
    const track = normalizeTrack(value);
    if (!track) throw new Error('包含无效的视频链接或本地歌曲');
    if (seen.has(track.url)) continue;
    seen.add(track.url);
    added.push(track);
  }
  if (tracks.length + added.length > MAX_PLAYLIST_TRACKS) throw new Error('目标歌单空间不足，请减少选择或新建歌单');
  return { tracks: [...tracks, ...added], added: added.length, skipped: values.length - added.length };
}

/** @returns {MusicLibrary} */
export function emptyLibrary() {
  return { version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [] }] };
}

/** @param {any} value @returns {MusicLibrary} */
export function normalizeLibrary(value) {
  if (value?.version !== 1 || !Array.isArray(value.playlists)) return emptyLibrary();
  const playlists = [];
  const ids = new Set();
  for (const item of value.playlists) {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ids.has(item.id)) continue;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 80) : '';
    if (!name || !Array.isArray(item.tracks)) continue;
    const tracks = [], urls = new Set();
    for (const input of item.tracks) {
      const track = normalizeTrack(input);
      if (!track || urls.has(track.url)) continue;
      urls.add(track.url);
      tracks.push(track);
      if (tracks.length >= MAX_PLAYLIST_TRACKS) break;
    }
    ids.add(item.id);
    playlists.push({ id: item.id, name: item.id === 'favorites' ? '我喜欢的' : name, tracks });
    if (playlists.length >= MAX_PLAYLISTS) break;
  }
  if (!ids.has('favorites')) playlists.unshift(emptyLibrary().playlists[0]);
  return { version: 1, playlists: playlists.slice(0, MAX_PLAYLISTS) };
}

/** @param {VideoTrack[]} tracks @param {number} index
 * @param {'order' | 'loop' | 'single' | 'shuffle'} mode
 * @param {{direction?: number, automatic?: boolean, random?: () => number}} options */
export function nextTrackIndex(tracks, index, mode, { direction = 1, automatic = false, random = Math.random } = {}) {
  if (!tracks.length) return -1;
  if (index < 0 || index >= tracks.length) return direction < 0 ? tracks.length - 1 : 0;
  if (automatic && mode === 'single') return index;
  if (mode === 'shuffle' && tracks.length > 1) {
    const offset = Math.min(tracks.length - 2, Math.max(0, Math.floor(random() * (tracks.length - 1))));
    return offset >= index ? offset + 1 : offset;
  }
  const next = index + (direction < 0 ? -1 : 1);
  if (automatic && mode === 'order' && next >= tracks.length) return -1;
  return (next + tracks.length) % tracks.length;
}
