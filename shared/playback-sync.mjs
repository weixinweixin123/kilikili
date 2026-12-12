import { normalizeQueue, normalizeWorkspace, replaceQueueTracks } from './listening.mjs';
import { onlineTrack } from './listening-sync.mjs';

const queueId = /^(?:[a-zA-Z0-9_-]{1,80}|netease:[0-9]{1,30}|mix:playlists|history:playback)$/;

/** @param {any} input */
export function portablePlayback(input) {
  return portableWorkspace(normalizeWorkspace({ ...input, mode: 'listen' }));
}

/** @param {ReturnType<typeof normalizeWorkspace>} state */
export function portableWorkspace(state) {
  let portableQueue = state.queue;
  if (portableQueue) {
    const tracks = portableQueue.tracks.filter(track => onlineTrack(track.url));
    if (tracks.length !== portableQueue.tracks.length || !queueId.test(portableQueue.playlistId)) {
      const filtered = replaceQueueTracks(portableQueue, tracks);
      portableQueue = filtered && normalizeQueue({ ...filtered, playlistId: queueId.test(filtered.playlistId) ? filtered.playlistId : 'queue' });
    }
  }
  const playback = state.playback && onlineTrack(state.playback.track.url)
    ? { ...state.playback, time: Math.round(state.playback.time * 10) / 10 } : null;
  if (playback) {
    const index = portableQueue?.tracks.findIndex(track => track.url === playback.track.url) ?? -1;
    portableQueue = index >= 0 ? { ...portableQueue, index } : normalizeQueue({ playlistId: 'queue', tracks: [playback.track], index: 0 });
  }
  const track = portableQueue?.tracks[portableQueue.index];
  return {
    queue: portableQueue,
    playback: playback || (track ? { track, time: 0 } : null),
    playMode: state.playMode,
    rate: state.rate ?? 1,
  };
}

/** @typedef {ReturnType<typeof portablePlayback>} PortablePlayback */

export const samePlayback = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function checkedPlaybackSession(value, clock, uuid) {
  if (!value || !Number.isSafeInteger(value.at) || value.at < 0 || value.at > clock || !uuid(value.by) ||
      !value.state || typeof value.state !== 'object') throw new Error('播放状态同步记录无效');
  return { at: value.at, by: value.by, state: portablePlayback(value.state) };
}

export function latestPlaybackSession(documents) {
  let latest;
  for (const { playbackSession: record } of documents) {
    if (record && (!latest || record.at > latest.at || record.at === latest.at && record.by > latest.by)) latest = record;
  }
  return latest;
}

export function capturePlaybackSession(document, baseline, current, now, seed = false) {
  if (!current || (baseline ? samePlayback(baseline, current) :
    !seed || document.playbackSession || samePlayback(current, portablePlayback(null)))) return document;
  const previous = document.playbackSession;
  // Use when the device changed playback, including when the update is uploaded after a restart.
  if (previous && previous.by !== document.device && now < previous.at) return document;
  const at = Math.max(now, previous?.by === document.device ? previous.at + 1 : 0);
  return { ...document, clock: Math.max(at, document.clock), playbackSession: { at, by: document.device, state: current } };
}
