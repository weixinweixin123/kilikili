export const QQ_MUSIC_SEARCH_PAGE_SIZE = 30;
export const QQ_MUSIC_DIRECTORY_RECHECK_MS = 15_000;

const midPattern = /^[A-Za-z0-9]{14}$/;
const shortDomains = ['c.y.qq.com', 'c6.y.qq.com'];
const domains = ['y.qq.com', 'i.y.qq.com', ...shortDomains];
/** @typedef {{type: 'song' | 'playlist', id: string} | {type: 'short', id: string, url: string}} QQMusicLink */

/** @param {unknown} input @returns {QQMusicLink | null} */
export function qqMusicLink(input) {
  if (typeof input !== 'string') return null;
  for (const value of input.match(/https:\/\/[^\s<>"，。！、；（）【】]+/g) || []) {
    try {
      const url = new URL(value.replace(/[),.;!]+$/, ''));
      if (!domains.includes(url.hostname) || url.username || url.password || url.port) continue;
      const song = url.pathname.match(/^\/(?:n\/ryqq(?:_v2)?\/songDetail|n\/yqq\/song)\/([A-Za-z0-9]+)(?:\.html)?\/?$/)?.[1]
        || (/^\/n2?\/m\/(?:share\/details\/)?song(?:\/index\.html|\.html)?\/?$/.test(url.pathname)
          || url.pathname === '/v8/playsong.html' ? url.searchParams.get('songmid') || url.searchParams.get('mid') : '');
      if (song && midPattern.test(song)) return { type: 'song', id: song };
      const list = url.pathname.match(/^\/n\/ryqq(?:_v2)?\/playlist\/([0-9]+)\/?$/)?.[1]
        || (/^\/(?:n2?\/m\/share\/details|w)\/taoge\.html$/.test(url.pathname) ? url.searchParams.get('id') || url.searchParams.get('disstid') : '');
      if (list && /^[1-9]\d{0,17}$/.test(list)) return { type: 'playlist', id: list };
      const code = url.searchParams.get('__');
      if (shortDomains.includes(url.hostname) && url.pathname === '/base/fcgi-bin/u' && code && /^[A-Za-z0-9_-]{2,40}$/.test(code)) {
        return { type: 'short', id: code, url: `${url.origin}${url.pathname}?__=${code}` };
      }
    } catch { /* Check the next link in the share message. */ }
  }
  return null;
}

/** @param {unknown} input */
export function qqMusicSongId(input) {
  const link = qqMusicLink(input);
  return link?.type === 'song' ? link.id : '';
}

export const qqMusicSongUrl = id => midPattern.test(id || '') ? `https://y.qq.com/n/ryqq/songDetail/${id}` : '';

/** @param {unknown} input */
export function readQQMusicLyrics(input) {
  if (!input || typeof input !== 'object') throw new Error('QQ 音乐歌词暂时无法读取，请稍后重试');
  const { code, retcode, lyric, trans } = /** @type {Record<string, unknown>} */ (input);
  if (code !== 0 || (retcode !== undefined && retcode !== 0)) {
    throw new Error('QQ 音乐歌词暂时无法读取，请稍后重试');
  }
  if ((lyric != null && (typeof lyric !== 'string' || lyric.length > 200000)) ||
      (trans != null && (typeof trans !== 'string' || trans.length > 200000))) {
    throw new Error('QQ 音乐歌词数据异常，请稍后重试');
  }
  return { original: typeof lyric === 'string' ? lyric : '', translation: typeof trans === 'string' ? trans : '',
    romanized: '', instrumental: false };
}

/** @param {unknown} id */
export function qqMusicPlaylistId(id) {
  return typeof id === 'string' ? /^qqmusic-([1-9]\d{0,17})$/.exec(id)?.[1] ?? '' : '';
}

/** @param {unknown} id */
export const qqMusicPlaylistUrl = id => {
  const remoteId = qqMusicPlaylistId(id);
  return remoteId ? `https://y.qq.com/n/ryqq/playlist/${remoteId}` : '';
};

/** The playlist endpoint may still return its previous snapshot after the directory changes.
 * @param {number | undefined} directoryCount @param {number} trackCount @param {number} [previousTrackCount]
 */
export function qqMusicPlaylistCountIsStale(directoryCount, trackCount, previousTrackCount) {
  return directoryCount !== undefined && directoryCount !== trackCount &&
    (previousTrackCount === undefined || previousTrackCount === trackCount);
}

/** A directory can advertise new songs before either detail API has them.
 * Also keep checking a previous, longer version after a confirmed removal.
 * @param {number | undefined} expected @param {number} count
 * @param {number | undefined} previous @param {boolean} changed
 */
export function qqMusicPlaylistNeedsUpdate(expected, count, previous, changed) {
  return expected !== undefined && (count < expected ||
    changed && qqMusicPlaylistCountIsStale(expected, count, previous));
}

/** Prefer a confirmed snapshot. For a new playlist all endpoints may still be
 * behind the directory. Keep the best single response without mixing versions.
 * @template {{ tracks: unknown[], partial?: boolean }} T
 * @param {T | null | undefined} current
 * @param {T | null | undefined} candidate
 * @param {(count: number) => boolean} [isStale]
 */
export function preferQQMusicPlaylist(current, candidate, isStale) {
  if (!current || !candidate) return current ?? candidate ?? null;
  const confirmed = value => !value.partial && !isStale?.(value.tracks.length);
  if (confirmed(current)) return current;
  if (confirmed(candidate)) return candidate;
  if (candidate.tracks.length !== current.tracks.length) {
    return candidate.tracks.length > current.tracks.length ? candidate : current;
  }
  return current.partial && !candidate.partial ? candidate : current;
}

/** @param {readonly {id: string, count?: number}[] | undefined} before
 * @param {readonly {id: string, count?: number}[]} after */
export function changedQQMusicPlaylistCounts(before, after) {
  if (!before) return [];
  const counts = new Map(before.map(({ id, count }) => [id, count]));
  return after.filter(({ id, count }) => {
    if (!counts.has(id)) return count !== undefined && count !== 0;
    return count !== undefined && count !== counts.get(id);
  }).map(({ id }) => id);
}

/** Include up to four pending playlists and give the remaining playlists a turn next time.
 * @param {Set<string>} pending @param {Set<string>} priority */
export function queuePendingQQMusicPlaylists(pending, priority) {
  const batch = [...pending].filter(id => !priority.has(id)).slice(0, 4);
  for (const id of batch) {
    priority.add(id);
    pending.delete(id);
    pending.add(id);
  }
}

/** @param {readonly {id: string}[]} directory @param {Set<string>} priority @param {number} cursor */
export function queueUnopenedQQMusicPlaylists(directory, priority, cursor) {
  if (!directory.length) return 0;
  let next = cursor % directory.length;
  let added = 0;
  for (let checked = 0; checked < directory.length && added < 4; checked++) {
    const item = directory[next];
    next = (next + 1) % directory.length;
    // The directory can omit the song count even when the playlist has songs.
    if (priority.has(item.id)) continue;
    priority.add(item.id);
    added++;
  }
  return next;
}

/** @param {unknown} value */
export function qqMusicCover(value) {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'y.gtimg.cn' && !url.username && !url.password && !url.port &&
      url.pathname.startsWith('/music/photo_new/') ? url.href : '';
  } catch { return ''; }
}

/** @param {unknown} value */
export function qqMusicPlaylistCover(value) {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const url = new URL(value, 'https://y.qq.com');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    const cover = url.hostname === 'qpic.y.qq.com' && url.pathname.startsWith('/music_cover/') ||
      url.hostname === 'y.gtimg.cn' && /^\/(?:music\/photo_new\/|mediastyle\/y\/img\/cover_)/.test(url.pathname);
    if (!cover) return '';
    url.protocol = 'https:';
    return url.href;
  } catch { return ''; }
}

export function qqMusicMetadata(item) {
  const url = qqMusicSongUrl(item?.mid ?? item?.songmid);
  if (!url) return null;
  const album = item.album?.mid ?? item.albummid;
  const cover = midPattern.test(album || '') ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${album}.jpg` : '';
  const artists = Array.isArray(item.singer) ? item.singer.slice(0, 12).map(singer => singer?.name).filter(name => typeof name === 'string') : [];
  return { url, title: item.title || item.name || item.songname, artist: artists.join(' / '), duration: item.interval, cover };
}

export function qqMusicTrackReference(row) {
  const songId = Number(row?.id ?? row?.songid), songType = Number(row?.type ?? row?.songtype ?? 0);
  return Number.isSafeInteger(songId) && songId > 0 && Number.isInteger(songType) && songType >= 0 && songType <= 255
    ? { songId, songType } : null;
}

export const QQ_MUSIC_LIKED_DIRECTORY_ID = 201;

/** @param {unknown} value */
export function isEditableQQMusicDirectory(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 200;
}

/** @param {unknown} value */
export function isReadableQQMusicDirectory(value) {
  return value === QQ_MUSIC_LIKED_DIRECTORY_ID || isEditableQQMusicDirectory(value);
}

/** @template {{id: string}} Entry
 * @param {number} size
 * @param {(offset: number) => Promise<{items: (Entry | null)[], received: number, total?: unknown}>} fetchPage
 */
export async function readQQMusicDirectoryPages(size, fetchPage) {
  const limit = 1000;
  const entries = new Map();
  let expectedTotal;
  for (let offset = 0; offset < limit; offset += size) {
    const { items, received, total } = await fetchPage(offset);
    const count = typeof total === 'string' && /^\d+$/.test(total) ? Number(total) : total;
    if (count !== undefined && (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > limit)) break;
    if (offset === 0) expectedTotal = count;
    if (count !== expectedTotal || !Array.isArray(items) || received !== items.length || received > size) break;
    for (const item of items) {
      // QQ Music includes system directories without playable playlist IDs in the page offsets.
      if (item === null) continue;
      if (!item || typeof item.id !== 'string' || !/^[1-9]\d{0,17}$/.test(item.id) || entries.has(item.id)) {
        throw new Error('QQ 音乐歌单目录未完整读取，请稍后重试');
      }
      entries.set(item.id, item);
    }
    if (count !== undefined) {
      if (offset + received === count) return [...entries.values()];
      if (offset + received > count) break;
    } else if (received < size) {
      return [...entries.values()];
    }
    if (received !== size) break;
  }
  throw new Error('QQ 音乐歌单目录未完整读取，请稍后重试');
}

export function qqMusicCollection(data, id) {
  const list = data?.cdlist?.[0];
  if (data?.code !== 0 || String(list?.disstid) !== id || !Array.isArray(list.songlist)) return null;
  const songs = list.songlist.map(qqMusicMetadata).filter(Boolean);
  const tracks = [...new Map(songs.map(track => [track.url, track])).values()];
  const total = Number(list.total_song_num ?? list.songnum);
  // The legacy endpoint can return an empty shell for a private playlist.
  const partial = !tracks.length || !Number.isSafeInteger(total) || total !== list.songlist.length ||
    tracks.length !== list.songlist.length;
  return { name: typeof list.dissname === 'string' && list.dissname.trim() || 'QQ 音乐歌单', tracks,
    partial };
}

/** @param {string} id @param {number} maxTracks @param {(offset: number) => Promise<any>} fetchPage
 * @param {boolean | 'members'} [includeReferences] Only individual edits may use references from a short response. */
export async function readQQMusicPlaylistPages(id, maxTracks, fetchPage, includeReferences = false) {
  const tracks = [];
  const seen = new Set();
  const songReferences = new Map();
  const first = await fetchPage(0);
  const total = first?.list?.data?.total_song_num;
  if (!Number.isSafeInteger(total) || total < 0 || total > maxTracks) return null;
  let page = first;
  for (let pageNumber = 1; pageNumber <= 100; pageNumber++) {
    const data = page?.list?.data;
    if (page?.code !== 0 || page.list?.code !== 0 || data?.code !== 0 ||
        String(data.dirinfo?.id) !== id || data.total_song_num !== total ||
        !Array.isArray(data.songlist) || data.songlist.length > 100 || ![0, 1].includes(data.hasmore)) return null;
    const songs = data.songlist.map(qqMusicMetadata).filter(Boolean);
    if (songs.length !== data.songlist.length) return null;
    for (const [index, song] of songs.entries()) {
      if (seen.has(song.url)) return null;
      seen.add(song.url);
      if (includeReferences) {
        const reference = qqMusicTrackReference(data.songlist[index]);
        if (reference) songReferences.set(song.url, reference);
      }
    }
    tracks.push(...songs);
    if (!data.hasmore) {
      if (tracks.length !== total && (includeReferences === true || !tracks.length || tracks.length > total)) return null;
      const title = first.list.data.dirinfo.title;
      return { name: (typeof title === 'string' && title.trim()) || 'QQ 音乐歌单', tracks, partial: tracks.length !== total,
        ...(includeReferences ? { songReferences } : {}) };
    }
    if (!songs.length || tracks.length >= total || pageNumber === 100) return null;
    page = await fetchPage(tracks.length);
  }
  return null;
}
