import { isBindingTrack, withBindingName } from './binding-sync.mjs';
import { applyTrackEdits, insertUniqueTracks, libraryTrackEdits, normalizeTrack } from './library.mjs';
import { assertBindingCollectionCurrent, BINDING_INTERVAL_MS, MAX_BOUND_TRACKS } from './playlist-bindings.mjs';

export function nextBindingRetryDelay(previousDelay = 0) {
  if (!previousDelay) return 60_000;
  return previousDelay >= 240_000 ? BINDING_INTERVAL_MS : previousDelay * 2;
}

/**
 * @template {{id: string, provider: string, sourceId: string}} T
 * @param {T[]} bindings
 * @param {ReadonlyMap<string, unknown>} pending
 * @param {ReadonlySet<string>} urgent
 * @param {(record: T) => number} retryAt
 * @param {number} now
 */
export function readyBindingChecks(bindings, pending, urgent, retryAt, now) {
  const busy = new Set(bindings.filter(record => pending.has(record.id)).map(record => record.provider));
  const sources = new Map();
  const due = bindings.filter(record => urgent.has(record.id) || retryAt(record) <= now)
    .sort((a, b) => Number(urgent.has(b.id)) - Number(urgent.has(a.id)) || retryAt(a) - retryAt(b));
  return due.filter(record => {
    if (busy.has(record.provider)) return false;
    if (!sources.has(record.provider)) sources.set(record.provider, record.sourceId);
    return sources.get(record.provider) === record.sourceId;
  });
}

export function applyBindingCollection(library, binding, result, previous = binding, checkedAt = Date.now()) {
  assertBindingCollectionCurrent(result);
  const playlist = library.playlists.find(list => list.id === binding.playlistId);
  if (!playlist) return { library, binding, added: 0 };
  if (result.id !== binding.sourceId || !Array.isArray(result.tracks) || result.tracks.length > MAX_BOUND_TRACKS) {
    throw new Error('远端歌单返回数据异常');
  }
  const tracks = result.tracks.map(normalizeTrack);
  if (tracks.some(track => !track || !isBindingTrack(binding.provider, track.url))) throw new Error('远端歌单包含无效歌曲');
  const seen = new Set(binding.seen);
  const edits = libraryTrackEdits(library);
  const incoming = tracks.filter(track => !seen.has(track.url)).map(track => applyTrackEdits(track, edits));
  for (const track of tracks) seen.add(track.url);
  if (seen.size > MAX_BOUND_TRACKS) throw new Error('此绑定累计歌曲超过 10000 首');
  const next = insertUniqueTracks(playlist.tracks, incoming);
  return {
    library: next.added ? { ...library, playlists: library.playlists.map(list => list === playlist ? { ...list, tracks: next.tracks } : list) } : library,
    binding: { ...withBindingName(binding, result.name, checkedAt, previous), seen: [...seen].sort() },
    added: next.added,
  };
}
