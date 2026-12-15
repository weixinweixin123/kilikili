import { canonicalDouyinUrl, douyinCover } from './douyin.mjs';
import { isBilibiliUrl } from './bilibili.mjs';
import { neteaseCover, neteaseSongId } from './netease.mjs';
import { qqMusicCover, qqMusicPlaylistId, qqMusicSongId, qqMusicSongUrl } from './qqmusic.mjs';

export const MAX_PLAYLISTS = 100;
export const MAX_PLAYLIST_TRACKS = 10000;
export const MAX_TRASH_TRACKS = 5000;
export const TRASH_PLAYLIST_ID = 'recycle-bin';

/** @typedef {{url: string, title: string, artist: string, duration: number, cover: string, kind?: 'local'|'netease'|'qqmusic', localPath?: string, aliases?: string[], customTitle?: boolean, customArtist?: boolean}} VideoTrack */
/** @typedef {{id: string, name: string, tracks: VideoTrack[]}} Playlist */
/** @typedef {{id: string, track: VideoTrack, playlistId: string, playlistName: string, index: number, deletedAt: number, previousUrl: string, nextUrl: string}} TrashEntry */
/** @typedef {{pinnedUrl?: string, cover?: string}} PlaylistEdits */
/** @typedef {{version: 1, playlists: Playlist[], trash: TrashEntry[], trackEdits?: Record<string, TrackEdits>, playlistEdits?: Record<string, PlaylistEdits>}} MusicLibrary */

export const MAX_COVER_LENGTH = 96 * 1024;
export const playlistEditFields = /** @type {const} */ (['pinnedUrl', 'cover']);

export function validPlaylistEdit(id, field, value) {
  if (typeof id !== 'string' || !/^(?:local:[a-zA-Z0-9_-]{1,80}|(?:netease|qqmusic):[1-9]\d{0,17})$/.test(id) ||
      !playlistEditFields.includes(field) || typeof value !== 'string') return false;
  if (value === '') return true; // Reset a single field.
  if (field === 'pinnedUrl') return canonicalTrackUrl(value) === value && (id.startsWith('local:') || !value.startsWith('kilikili-local:'));
  const prefix = 'data:image/webp;base64,';
  if (value.length > MAX_COVER_LENGTH || !value.startsWith(prefix)) return false;
  const data = value.slice(prefix.length);
  return data.length >= 32 && data.length % 4 === 0 && /^UklGR[A-Za-z0-9+/]+={0,2}$/.test(data) &&
    atob(data.slice(0, 20)).slice(8) === 'WEBPVP8';
}

/** @param {MusicLibrary} library @param {string} id @param {PlaylistEdits} patch @returns {MusicLibrary} */
export function editPlaylist(library, id, patch) {
  const edits = { ...library.playlistEdits?.[id] };
  for (const [field, value] of Object.entries(patch)) {
    if (!validPlaylistEdit(id, field, value)) throw new Error('无效的歌单设置');
    if (value) edits[field] = value;
    else delete edits[field];
  }
  const playlistEdits = { ...library.playlistEdits };
  if (edits.cover || edits.pinnedUrl) playlistEdits[id] = edits;
  else delete playlistEdits[id];
  const { playlistEdits: previous, ...rest } = library;
  return Object.keys(playlistEdits).length ? { ...rest, playlistEdits } : rest;
}

/** @param {VideoTrack[]} tracks @param {string} [url] */
export function pinnedTracksFirst(tracks, url) {
  const index = url ? tracks.findIndex(track => track.url === url) : -1;
  return index > 0 ? [tracks[index], ...tracks.slice(0, index), ...tracks.slice(index + 1)] : tracks;
}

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

export const canonicalWebVideoUrl = input => canonicalVideoUrl(input) || canonicalDouyinUrl(input);

export function canonicalTrackUrl(input) {
  const video = canonicalWebVideoUrl(input);
  if (video) return video;
  const netease = neteaseSongId(input);
  if (netease) return `kilikili-netease:${netease}`;
  const qqMusic = qqMusicSongUrl(qqMusicSongId(input));
  if (qqMusic) return qqMusic;
  if (typeof input !== 'string') return '';
  const match = input.trim().match(/^kilikili-local:([a-zA-Z0-9_-]{1,80})$/);
  return match ? `kilikili-local:${match[1]}` : '';
}

export function trackIdentity(input) {
  return canonicalTrackUrl(typeof input === 'string' ? input : input?.url);
}

export const isDouyinTrack = track => Boolean(canonicalDouyinUrl(typeof track === 'string' ? track : track?.url));
export const isQQMusicTrack = track => Boolean(qqMusicSongId(typeof track === 'string' ? track : track?.url));
export const hasTrackLyrics = track => track?.kind === 'netease' || track?.kind === 'qqmusic';
/** @param {string} url */
export function officialSongPage(url) {
  const id = neteaseSongId(url);
  if (id) return `https://music.163.com/song?id=${id}`;
  return qqMusicSongUrl(qqMusicSongId(url));
}
export const isWebVideoTrack = track => Boolean(canonicalWebVideoUrl(typeof track === 'string' ? track : track?.url));
export const isBilibiliTrack = track => Boolean(canonicalVideoUrl(typeof track === 'string' ? track : track?.url));
export const isQqMusicTrack = track => Boolean(qqMusicSongId(typeof track === 'string' ? track : track?.url));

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
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith('.hdslb.com') || url.hostname.endsWith('.biliimg.com')) ? url.href.slice(0, 2000) : '';
  } catch { return ''; }
}

/** @param {any} value @returns {VideoTrack | null} */
export function normalizeTrack(value) {
  const url = canonicalTrackUrl(value?.url);
  if (!url) return null;
  const local = url.startsWith('kilikili-local:');
  const netease = url.startsWith('kilikili-netease:');
  const douyin = isDouyinTrack(url);
  const qqMusic = qqMusicSongId(url);
  if (local && (value?.kind !== 'local' || typeof value.localPath !== 'string' || !value.localPath.trim() || value.localPath.length > 4096)) return null;
  if (netease && value?.kind !== 'netease') return null;
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 300) : '';
  const page = input => new URL(input).searchParams.get('p') || '1';
  const aliases = !local && !netease && !douyin && !qqMusic && Array.isArray(value.aliases) ? [...new Set(value.aliases.slice(0, 2)
    .map(canonicalVideoUrl).filter(alias => alias && alias !== url && page(alias) === page(url)))] : [];
  return {
    url, title: title || (netease ? `网易云歌曲 ${neteaseSongId(url)}` : qqMusic ? `QQ 音乐歌曲 ${qqMusic}` : douyin ? `抖音视频 ${url.split('/').at(-1)}` : new URL(url).pathname.split('/')[2]),
    artist: typeof value.artist === 'string' ? value.artist.trim().slice(0, 100) : '',
    duration: Number.isFinite(value.duration) && value.duration > 0 ? Math.min(value.duration, 86400) : 0,
    cover: netease ? neteaseCover(value.cover) : qqMusic ? qqMusicCover(value.cover) : douyin ? douyinCover(value.cover) : videoCover(value.cover),
    ...(aliases.length ? { aliases } : {}),
    ...(local ? { kind: 'local', localPath: value.localPath.trim() } : {}),
    ...(netease ? { kind: 'netease' } : {}),
    ...(qqMusic ? { kind: 'qqmusic' } : {}),
    ...(value.customTitle === true ? { customTitle: true } : {}),
    ...(value.customArtist === true ? { customArtist: true } : {}),
  };
}

/** @param {Playlist[]} playlists @param {VideoTrack} track @param {string} preferredPlaylistId */
export function findTrackInPlaylists(playlists, track, preferredPlaylistId = '') {
  const normalized = normalizeTrack(track);
  if (!normalized) return null;
  const identities = new Set([normalized.url, ...(normalized.aliases || [])]);
  const preferred = playlists.find(playlist => playlist.id === preferredPlaylistId);
  const candidates = preferred ? [preferred, ...playlists.filter(playlist => playlist !== preferred)] : playlists;
  for (const playlist of candidates) {
    const match = playlist.tracks.find(item => trackIdentity(item) === normalized.url) || playlist.tracks.find(item => {
      const value = normalizeTrack(item);
      return value && [value.url, ...(value.aliases || [])].some(url => identities.has(url));
    });
    if (match) return { playlist, track: match };
  }
  return null;
}

/** @param {MusicLibrary} library @param {string} id @param {string} name @param {VideoTrack[]} values */
export function importNeteaseCollection(library, id, name, values) {
  if (!/^[1-9]\d{0,16}$/.test(id)) throw new Error('无效的网易云歌单 ID');
  return importOnlineCollection(library, `netease-playlist-${id}`, name, values, 'netease', '网易云');
}

/** @param {MusicLibrary} library @param {Playlist & {partial?: boolean}} collection */
export function importQQMusicCollection(library, collection) {
  const id = qqMusicPlaylistId(collection.id);
  if (!id) throw new Error('无效的 QQ 音乐歌单 ID');
  if (collection.partial) throw new Error('QQ 音乐歌单未完整读取，请刷新后再导入');
  return importOnlineCollection(library, `qqmusic-playlist-${id}`, collection.name, collection.tracks, 'qqmusic', 'QQ 音乐');
}

/** @param {MusicLibrary} library @param {string} importedId @param {string} name @param {VideoTrack[]} values
 * @param {'netease' | 'qqmusic'} kind @param {string} platform */
function importOnlineCollection(library, importedId, name, values, kind, platform) {
  const importChunkSize = 500;
  const existingTracks = library.playlists.filter(list => list.id === importedId ||
    list.id.startsWith(`${importedId}-`) && /^\d+$/.test(list.id.slice(importedId.length + 1))).flatMap(list => list.tracks);
  // Reimport adds/refreshes cloud entries without deleting local additions or older snapshots.
  const edits = libraryTrackEdits(library);
  const importedTracks = values.map(value => {
    const track = normalizeTrack(value);
    if (!track || track.kind !== kind) throw new Error(`${platform}歌单包含无效歌曲`);
    return applyTrackEdits(track, edits);
  });
  const importedByUrl = new Map(importedTracks.map(track => [track.url, track]));
  const existingByUrl = new Map(existingTracks.map(track => [track.url, track]));
  const unique = [
    ...[...importedByUrl.values()].filter(track => !existingByUrl.has(track.url)),
    ...[...existingByUrl.values()].map(track => importedByUrl.get(track.url) ?? track),
  ];
  const count = Math.max(1, Math.ceil(unique.length / importChunkSize));
  const lists = Array.from({ length: count }, (_, index) => ({
    id: `${importedId}${index ? `-${index + 1}` : ''}`,
    name: `${name.slice(0, 65)}${count > 1 ? ` (${index + 1}/${count})` : ''}`,
    tracks: unique.slice(index * importChunkSize, (index + 1) * importChunkSize),
  }));
  const existing = new Set(library.playlists.map(list => list.id));
  if (library.playlists.length + lists.filter(list => !existing.has(list.id)).length > MAX_PLAYLISTS) {
    throw new Error('歌单数量已达上限，未导入，请先整理歌单');
  }
  const replacements = new Map(lists.map(list => [list.id, list]));
  return { ...library, playlists: [...library.playlists.map(list => replacements.get(list.id) || list),
    ...lists.filter(list => !existing.has(list.id))] };
}

/** @param {MusicLibrary} library @param {Playlist & {partial?: boolean}} result @param {boolean} [refreshOnly] */
export function saveQQMusicPlaylist(library, result, refreshOnly = false) {
  if (!qqMusicPlaylistId(result.id) || result.tracks.length > MAX_PLAYLIST_TRACKS) throw new Error('无效的 QQ 音乐歌单');
  const previous = library.playlists.find(list => list.id === result.id);
  if (refreshOnly && !previous) return library;
  if (result.partial) {
    if (previous) return library;
    throw new Error('QQ 音乐歌单未完整读取，请刷新后再关注');
  }
  if (!previous && library.playlists.length >= MAX_PLAYLISTS) throw new Error('歌单数量已达上限');
  const tracks = new Map();
  const edits = libraryTrackEdits(library);
  for (const track of result.tracks) {
    const normalized = normalizeTrack(track);
    if (!normalized || normalized.kind !== 'qqmusic') throw new Error('QQ 音乐歌单包含无效歌曲');
    tracks.set(normalized.url, applyTrackEdits(normalized, edits));
  }
  const playlist = { id: result.id, name: result.name.trim().slice(0, 80) || 'QQ 音乐歌单', tracks: [...tracks.values()] };
  if (previous && JSON.stringify(previous) === JSON.stringify(playlist)) return library;
  return { ...library, playlists: previous ? library.playlists.map(item => item === previous ? playlist : item) : [...library.playlists, playlist] };
}

/** @param {VideoTrack} track @param {VideoTrack} metadata @returns {VideoTrack} */
export function refreshTrackMetadata(track, metadata) {
  const aliases = [...new Set([...(metadata.aliases || []), ...(track.aliases || []),
    ...(track.url !== metadata.url ? [track.url] : [])])].filter(alias => alias !== metadata.url && canonicalVideoUrl(alias)).slice(0, 2);
  return {
    ...metadata,
    title: track.customTitle ? track.title : metadata.title,
    ...(track.customTitle ? { customTitle: true } : {}),
    artist: track.customArtist ? track.artist : metadata.artist || track.artist,
    ...(track.customArtist ? { customArtist: true } : {}),
    duration: metadata.duration || track.duration,
    cover: metadata.cover || track.cover,
    ...(aliases.length ? { aliases } : {}),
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

/** @param {Playlist[]} playlists @param {string} from @param {string} target @param {boolean} after */
export function reorderPlaylists(playlists, from, target, after = false) {
  const moved = playlists.find(playlist => playlist.id === from);
  if (!moved || from === target || !playlists.some(playlist => playlist.id === target)) return playlists;
  const result = playlists.filter(playlist => playlist.id !== from);
  result.splice(result.findIndex(playlist => playlist.id === target) + Number(after), 0, moved);
  return result;
}

/** @typedef {{title?: string, artist?: string}} TrackEdits */
export const trackEditFields = /** @type {const} */ (['title', 'artist']);
export const MAX_TRACK_EDITS = 50000;

/** @param {unknown} value @returns {Record<string, TrackEdits>} */
export function normalizeTrackEdits(value) {
  const result = {};
  let count = 0;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [url, edit] of Object.entries(value)) {
    if (!url || trackIdentity(url) !== url || !edit || typeof edit !== 'object') continue;
    const title = typeof edit.title === 'string' ? edit.title.trim().slice(0, 300) : '';
    const artist = typeof edit.artist === 'string' ? edit.artist.trim().slice(0, 100) : undefined;
    if (!title && artist === undefined) continue;
    result[url] = { ...(title ? { title } : {}), ...(artist !== undefined ? { artist } : {}) };
    if (++count >= MAX_TRACK_EDITS) break;
  }
  return result;
}
/** @param {VideoTrack} track @param {TrackEdits} edits @returns {VideoTrack} */
export function editTrackFields(track, edits) {
  return { ...track,
    ...(edits.title !== undefined ? { title: edits.title.trim().slice(0, 300), customTitle: true } : {}),
    ...(edits.artist !== undefined ? { artist: edits.artist.trim().slice(0, 100), customArtist: true } : {}),
  };
}

/** @param {MusicLibrary} library @param {string} url @param {TrackEdits} edits @param {string[]} aliases @returns {MusicLibrary} */
export function editLibraryTrack(library, url, edits, aliases = []) {
  const identity = trackIdentity(url);
  if (!identity) return library;
  const [custom] = Object.values(normalizeTrackEdits({ [identity]: edits }));
  if (!custom) return library;
  const identities = new Set([identity, ...aliases.map(canonicalVideoUrl).filter(Boolean)]);
  for (const track of [...library.playlists.flatMap(playlist => playlist.tracks), ...library.trash.map(entry => entry.track)]) {
    if (identities.has(track.url) || track.aliases?.some(alias => identities.has(alias))) {
      for (const url of [track.url, ...track.aliases || []]) identities.add(url);
    }
  }
  const edit = track => {
    if (!identities.has(track.url) && !track.aliases?.some(alias => identities.has(alias))) return track;
    const aliases = [...new Set([...identities, ...track.aliases || []])].filter(alias => alias !== track.url).slice(0, 2);
    return editTrackFields({ ...track, ...(track.kind !== 'local' && aliases.length ? { aliases } : {}) }, custom);
  };
  const trackEdits = { ...library.trackEdits };
  for (const url of identities) trackEdits[url] = { ...trackEdits[url], ...custom };
  if (Object.keys(trackEdits).length > MAX_TRACK_EDITS) throw new Error('自定义歌曲信息已达容量上限');
  return { ...library, trackEdits,
    playlists: library.playlists.map(playlist => ({ ...playlist, tracks: playlist.tracks.map(edit) })),
    trash: library.trash.map(entry => ({ ...entry, track: edit(entry.track) })),
  };
}

/** @param {MusicLibrary} library @returns {Map<string, TrackEdits>} */
export function libraryTrackEdits(library) {
  const edits = new Map();
  for (const track of [...library.playlists.flatMap(playlist => playlist.tracks), ...library.trash.map(entry => entry.track)]) {
    const current = edits.get(track.url) || track.aliases?.map(alias => edits.get(alias)).find(Boolean) || {};
    if (track.customTitle && current.title === undefined) current.title = track.title;
    if (track.customArtist && current.artist === undefined) current.artist = track.artist;
    if (current.title !== undefined || current.artist !== undefined) {
      for (const url of [track.url, ...track.aliases || []]) edits.set(url, current);
    }
  }
  for (const [url, custom] of Object.entries(library.trackEdits ?? {})) {
    edits.set(url, { ...edits.get(url), ...custom });
  }
  return edits;
}

/** @param {VideoTrack} track @param {ReadonlyMap<string, TrackEdits>} edits */
export function applyTrackEdits(track, edits) {
  let { title, artist } = edits.get(track.url) ?? {};
  for (const alias of track.aliases ?? []) {
    const custom = edits.get(alias);
    title ??= custom?.title;
    artist ??= custom?.artist;
  }
  if ((title === undefined || track.customTitle && track.title === title) &&
      (artist === undefined || track.customArtist && track.artist === artist)) return track;
  return editTrackFields(track, { title, artist });
}

/** @param {MusicLibrary} library @param {VideoTrack} track @returns {VideoTrack} */
export function inheritTrackEdits(library, track) {
  return applyTrackEdits(track, libraryTrackEdits(library));
}

/** @param {VideoTrack[]} tracks @param {Partial<VideoTrack>[]} values @param {{ atStart?: boolean }} options */
export function insertUniqueTracks(tracks, values, { atStart = true } = {}) {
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
  return { tracks: atStart ? [...added, ...tracks] : [...tracks, ...added], added: added.length, skipped: values.length - added.length };
}

/** @param {MusicLibrary} library @param {string} id @param {VideoTrack[]} values */
export function addPlaylistTracks(library, id, values) {
  const playlist = library.playlists.find(item => item.id === id);
  if (!playlist) throw new Error('歌单不存在，请重新选择');
  const edits = libraryTrackEdits(library);
  const { tracks, added, skipped } = insertUniqueTracks(playlist.tracks, values.map(value => {
    const track = normalizeTrack(value);
    if (!track) throw new Error('包含无效的视频链接或本地歌曲');
    return applyTrackEdits(track, edits);
  }));
  return {
    library: added ? { ...library, playlists: library.playlists.map(item => item === playlist ? { ...item, tracks } : item) } : library,
    added, skipped,
  };
}

/** @param {MusicLibrary} library @param {string} sourceId @param {string} targetId @param {string[]} urls */
export function movePlaylistTracks(library, sourceId, targetId, urls) {
  if (sourceId === targetId || qqMusicPlaylistId(sourceId) || qqMusicPlaylistId(targetId)) {
    throw new Error('请选择另一个本地歌单');
  }
  const source = library.playlists.find(list => list.id === sourceId);
  if (!source || !Array.isArray(urls) || !urls.length || urls.length > MAX_PLAYLIST_TRACKS) {
    throw new Error('原歌单或所选歌曲已变化，请重新选择');
  }
  const byUrl = new Map(source.tracks.map(track => [track.url, track]));
  const selected = new Set(urls);
  const tracks = [...selected].map(url => {
    const track = byUrl.get(url);
    if (!track) throw new Error('原歌单中的歌曲已变化，请重新选择');
    return track;
  });
  const result = addPlaylistTracks(library, targetId, tracks);
  const playlists = result.library.playlists.map(list => list.id === sourceId
    ? { ...list, tracks: list.tracks.filter(track => !selected.has(track.url)) } : list);
  return { ...result.library, playlists };
}

/** @returns {MusicLibrary} */
export function emptyLibrary() {
  return { version: 1, playlists: [{ id: 'favorites', name: '我喜欢的', tracks: [] }], trash: [] };
}

/** @param {any} value @returns {TrashEntry | null} */
export function normalizeTrashEntry(value) {
  const validId = input => typeof input === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(input);
  const track = normalizeTrack(value?.track);
  if (!track || !validId(value.id) || !validId(value.playlistId) || value.playlistId === TRASH_PLAYLIST_ID ||
      typeof value.playlistName !== 'string' || !value.playlistName.trim() ||
      !Number.isInteger(value.index) || value.index < 0 || value.index >= MAX_PLAYLIST_TRACKS ||
      !Number.isSafeInteger(value.deletedAt) || value.deletedAt < 0 ||
      ![value.previousUrl, value.nextUrl].every(url => url === '' || Boolean(canonicalTrackUrl(url)))) return null;
  return {
    id: value.id, track, playlistId: value.playlistId,
    playlistName: value.playlistName.trim().slice(0, 80), index: value.index, deletedAt: value.deletedAt,
    previousUrl: canonicalTrackUrl(value.previousUrl), nextUrl: canonicalTrackUrl(value.nextUrl),
  };
}

/** @param {any} value @returns {MusicLibrary} */
export function normalizeLibrary(value) {
  if (value?.version !== 1 || !Array.isArray(value.playlists)) return emptyLibrary();
  const playlists = [];
  const ids = new Set();
  for (const item of value.playlists) {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || item.id === TRASH_PLAYLIST_ID || ids.has(item.id)) continue;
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
  const trash = [], entryIds = new Set();
  for (const input of Array.isArray(value.trash) ? value.trash : []) {
    const entry = normalizeTrashEntry(input);
    if (!entry || entryIds.has(entry.id)) continue;
    entryIds.add(entry.id);
    trash.push(entry);
    if (trash.length >= MAX_TRASH_TRACKS) break;
  }
  const playlistEdits = {};
  const byId = new Map(playlists.map(list => [list.id, list]));
  for (const [id, edits] of Object.entries(value.playlistEdits ?? {})) {
    const list = id.startsWith('local:') ? byId.get(id.slice(6)) : undefined;
    if (id.startsWith('local:') && !list) continue;
    for (const field of playlistEditFields) {
      const text = edits?.[field];
      if (!text || !validPlaylistEdit(id, field, text)) continue;
      if (field === 'pinnedUrl' && list && !list.tracks.some(track => track.url === text)) continue;
      (playlistEdits[id] ??= {})[field] = text;
    }
  }
  const trackEdits = normalizeTrackEdits(value.trackEdits);
  return { version: 1, playlists: playlists.slice(0, MAX_PLAYLISTS), trash,
    ...(Object.keys(playlistEdits).length ? { playlistEdits } : {}),
    ...(Object.keys(trackEdits).length ? { trackEdits } : {}) };
}

/** @param {MusicLibrary} library @param {string} playlistId @param {string[]} urls
 * @param {{now?: number, makeId?: () => string}} options @returns {MusicLibrary} */
export function trashTracks(library, playlistId, urls, { now = Date.now(), makeId = () => crypto.randomUUID() } = {}) {
  const playlist = library.playlists.find(item => item.id === playlistId);
  if (!playlist) throw new Error('原歌单不存在，请重新选择');
  const selected = new Set(urls);
  const removed = playlist.tracks.filter(track => selected.has(track.url));
  if (!removed.length) return library;
  if (library.trash.length + removed.length > MAX_TRASH_TRACKS) throw new Error('回收站已满，请先恢复部分歌曲或清空回收站');
  // Keep deleted neighbours in the chain when songs are removed in separate operations.
  const liveUrls = new Set(playlist.tracks.map(track => track.url));
  const pending = library.trash.filter(entry => entry.playlistId === playlistId && !liveUrls.has(entry.track.url));
  const entries = playlist.tracks.flatMap((track, index) => selected.has(track.url) ? [{
    id: makeId(), track, playlistId, playlistName: playlist.name, index, deletedAt: now,
    previousUrl: pending.findLast(entry => entry.nextUrl === track.url)?.track.url || playlist.tracks[index - 1]?.url || '',
    nextUrl: pending.findLast(entry => entry.previousUrl === track.url)?.track.url || playlist.tracks[index + 1]?.url || '',
  }] : []);
  return {
    ...library, trash: [...library.trash, ...entries],
    playlists: library.playlists.map(item => item.id === playlistId
      ? { ...item, tracks: item.tracks.filter(track => !selected.has(track.url)) } : item),
  };
}

/** @param {MusicLibrary} library @param {string[]} ids @returns {MusicLibrary} */
export function restoreTrash(library, ids) {
  const selected = new Set(ids);
  const trash = library.trash.map(entry => ({ ...entry }));
  const entries = trash.filter(entry => selected.has(entry.id));
  if (!entries.length) return library;
  const playlists = library.playlists.map(playlist => ({ ...playlist, tracks: [...playlist.tracks] }));
  function findNeighbour(playlist, url, direction) {
    const visited = new Set();
    while (url && !visited.has(url)) {
      const index = playlist.tracks.findIndex(track => track.url === url);
      if (index >= 0) return index;
      visited.add(url);
      const pending = trash.findLast(entry => entry.playlistId === playlist.id && entry.track.url === url);
      url = pending?.[direction] || '';
    }
    return -1;
  }
  // Follow deleted neighbours and retain links in pending entries for later individual restores.
  for (const entry of [...entries].sort((a, b) => a.deletedAt - b.deletedAt || a.index - b.index)) {
    let playlist = playlists.find(item => item.id === entry.playlistId);
    if (!playlist) {
      if (playlists.length >= MAX_PLAYLISTS) throw new Error('歌单数量已达上限，无法恢复原歌单');
      playlist = { id: entry.playlistId, name: entry.playlistName, tracks: [] };
      playlists.push(playlist);
    }
    if (playlist.tracks.some(track => track.url === entry.track.url)) continue;
    if (playlist.tracks.length >= MAX_PLAYLIST_TRACKS) throw new Error(`“${playlist.name}”空间不足，歌曲仍保留在回收站`);
    const next = findNeighbour(playlist, entry.nextUrl, 'nextUrl');
    const previous = findNeighbour(playlist, entry.previousUrl, 'previousUrl');
    const index = next >= 0 ? next : previous >= 0 ? previous + 1 : Math.min(entry.index, playlist.tracks.length);
    playlist.tracks.splice(index, 0, entry.track);
    for (const pending of trash) {
      if (pending.playlistId !== entry.playlistId || pending.id === entry.id) continue;
      if (pending.track.url === entry.previousUrl) pending.nextUrl = entry.track.url;
      if (pending.track.url === entry.nextUrl) pending.previousUrl = entry.track.url;
    }
  }
  return { ...library, playlists, trash: trash.filter(entry => !selected.has(entry.id)) };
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
