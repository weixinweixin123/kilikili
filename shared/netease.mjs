export const NETEASE_PLAYLIST_PAGE_SIZE = 50;

export function neteaseId(value) {
  const text = String(value ?? '').trim();
  return /^[1-9]\d{0,16}$/.test(text) && Number.isSafeInteger(Number(text)) ? text : '';
}

function resourceId(input, resource) {
  if (typeof input !== 'string') return '';
  const logical = input.match(new RegExp(`^kilikili-netease${resource === 'playlist' ? '-playlist' : ''}:([0-9]+)$`));
  if (logical) return neteaseId(logical[1]);
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || !['music.163.com', 'y.music.163.com'].includes(url.hostname) ||
        url.username || url.password || url.port) return '';
    const path = url.hash.startsWith('#/') ? new URL(url.hash.slice(1), url.origin) : url;
    return path.pathname === `/${resource}` || path.pathname === `/m/${resource}`
      ? neteaseId(path.searchParams.get('id')) : '';
  } catch { return ''; }
}

export const neteaseSongId = input => resourceId(input, 'song');
export const neteasePlaylistId = input => neteaseId(input) || resourceId(input, 'playlist');

export function neteaseCover(input) {
  try {
    const url = new URL(typeof input === 'string' && input.startsWith('//') ? `https:${input}` : input);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'music.126.net' || url.hostname.endsWith('.music.126.net')) ? url.href.slice(0, 2000) : '';
  } catch { return ''; }
}

export function neteaseStreamUrl(input) {
  try {
    const url = new URL(input);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith('.music.126.net') || url.hostname.endsWith('.music.163.com')) ? url.href : '';
  } catch { return ''; }
}

/** @returns {import('./library.mjs').VideoTrack | null} */
export function neteaseTrack(song) {
  const id = neteaseId(song?.id);
  if (!id || typeof song.name !== 'string') return null;
  return {
    url: `kilikili-netease:${id}`, kind: 'netease', title: song.name.slice(0, 300),
    artist: (song.ar || song.artists || []).map(artist => artist?.name).filter(name => typeof name === 'string').join(' / ').slice(0, 100),
    duration: Math.max(0, Number(song.dt || song.duration) || 0) / 1000,
    cover: neteaseCover(song.al?.picUrl || song.album?.picUrl),
  };
}
