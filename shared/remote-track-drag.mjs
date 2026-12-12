import { MAX_PLAYLIST_TRACKS, normalizeTrack } from './library.mjs';

export const playlistTracksType = 'application/x-kilikili-playlist-tracks';
export const remoteTracksType = 'application/x-kilikili-remote-tracks';

export function createRemoteTrackDrag() {
  let current = null;
  return {
    start(playlist, urls, provider = 'netease') {
      current = null;
      if (provider !== 'netease' && provider !== 'qqmusic') return null;
      const requested = new Set(urls);
      const tracks = playlist.tracks.filter(track => requested.has(track.url))
        .map(normalizeTrack).filter(track => track?.kind === provider);
      if (!tracks.length || tracks.length > MAX_PLAYLIST_TRACKS) return null;
      const token = crypto.randomUUID();
      current = { token, playlistId: playlist.id, tracks };
      return { remoteToken: token, playlistId: playlist.id, urls: tracks.map(track => track.url) };
    },
    hasSource(playlistId) { return Boolean(current && current.playlistId === playlistId); },
    resolve(payload) {
      if (!current || payload?.remoteToken !== current.token || payload.playlistId !== current.playlistId ||
        !Array.isArray(payload.urls) || !payload.urls.length || payload.urls.length > MAX_PLAYLIST_TRACKS) return [];
      const known = new Set(current.tracks.map(track => track.url));
      if (!payload.urls.every(url => known.has(url))) return [];
      const urls = new Set(payload.urls);
      return current.tracks.filter(track => urls.has(track.url));
    },
    clear() { current = null; },
  };
}

export const remoteTrackDrag = createRemoteTrackDrag();
