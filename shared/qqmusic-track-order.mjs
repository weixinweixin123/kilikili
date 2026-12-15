import { qqMusicPlaylistId, qqMusicSongId } from './qqmusic.mjs';

// QQ Music's remote sort replaces the full list. While rows are missing, keep
// the listener's order separately and never submit a shortened list.
export function qqTrackOrderKey(account, playlist) {
  const id = qqMusicPlaylistId(playlist);
  return id && typeof account === 'string' && /^[1-9]\d{0,17}$/.test(account)
    ? `kilikili:qq-track-order:${account}:${id}` : '';
}

/** @param {Storage} store @param {string} key @returns {string[]} */
export function readQQTrackOrder(store, key) {
  if (!key) return [];
  try {
    const order = JSON.parse(store.getItem(key) ?? '[]');
    return Array.isArray(order) && order.length <= 10000 && new Set(order).size === order.length &&
      order.every(id => typeof id === 'string' && /^[a-zA-Z0-9]{14}$/.test(id)) ? order : [];
  } catch { return []; }
}

/** @template {{ url: string }} T
 * @param {T[]} tracks @param {string[]} order @returns {T[]}
 */
export function applyQQTrackOrder(tracks, order) {
  if (!order.length) return tracks;
  const available = new Map(tracks.map(track => [qqMusicSongId(track.url), track]));
  const arranged = order.flatMap(id => {
    const track = available.get(id);
    if (!track) return [];
    available.delete(id);
    return [track];
  });
  // Keep newly added or newly returned tracks in their platform slots.
  let next = 0;
  return tracks.map(track => available.has(qqMusicSongId(track.url)) ? track : arranged[next++] ?? track);
}
