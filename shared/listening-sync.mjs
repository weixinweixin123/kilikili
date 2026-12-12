import { MAX_PLAYLIST_TRACKS, normalizeTrack, trackIdentity } from './library.mjs';
import { normalizePlaylistOrigin } from './listening.mjs';

const invalid = () => new Error('听歌记录同步数据格式不正确，本机数据已保留');
const counter = value => Number.isSafeInteger(value) && value >= 0;
const dayKey = /^\d{4}-\d{2}-\d{2}$/;
export const onlineTrack = url => typeof url === 'string' && !url.startsWith('kilikili-local:') && trackIdentity(url) === url;

function checkedRows(rows, playlist) {
  if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw invalid();
  return Object.fromEntries(Object.entries(rows).map(([id, row]) => {
    if (!(playlist ? normalizePlaylistOrigin({ id, name: row?.name })?.id === id : onlineTrack(id)) ||
        typeof row.name !== 'string' || row.name.length > 300 || !counter(row.ms) || !counter(row.plays) ||
        (!playlist && (typeof row.artist !== 'string' || row.artist.length > 100)) ||
        !row.days || typeof row.days !== 'object' || Array.isArray(row.days)) throw invalid();
    const days = Object.fromEntries(Object.entries(row.days).map(([date, value]) => {
      if (!dayKey.test(date) || !counter(value?.ms) || !counter(value?.plays)) throw invalid();
      return [date, { ms: value.ms, plays: value.plays }];
    }));
    return [id, { name: row.name, ...(playlist ? {} : { artist: row.artist }), ms: row.ms, plays: row.plays, days }];
  }));
}

/** Validate an individual profile's cumulative contribution and allowlist its fields. */
export function checkedListeningSnapshot(value) {
  if (value?.version !== 1 || typeof value.id !== 'string' || !/^[a-f0-9-]{36}$/.test(value.id) ||
      !counter(value.revision) || !Array.isArray(value.history) || value.history.length > MAX_PLAYLIST_TRACKS) throw invalid();
  const seen = new Set();
  const history = value.history.map(entry => {
    if (!onlineTrack(entry?.track?.url) || !counter(entry.at)) throw invalid();
    const track = normalizeTrack(entry.track);
    if (!track || seen.has(track.url)) throw invalid();
    seen.add(track.url);
    return { at: entry.at, track };
  });
  return { version: 1, id: value.id, revision: value.revision, tracks: checkedRows(value.tracks, false),
    playlists: checkedRows(value.playlists, true), history };
}

/** Cloud files can overlap during retries or after changing sync configuration. */
export function latestListeningSnapshots(snapshots, localId) {
  const newest = new Map();
  for (const snapshot of snapshots) {
    if (!snapshot || snapshot.id === localId) continue;
    const previous = newest.get(snapshot.id);
    if (!previous || snapshot.revision > previous.revision) newest.set(snapshot.id, snapshot);
  }
  return [...newest.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function addListeningRows(target, source) {
  for (const [id, row] of Object.entries(source)) {
    if (!Object.hasOwn(target, id)) {
      Object.defineProperty(target, id, { enumerable: true, value: { ...row, days: structuredClone(row.days) } });
      continue;
    }
    const result = target[id];
    result.ms += row.ms;
    result.plays += row.plays;
    for (const [day, value] of Object.entries(row.days)) {
      const current = result.days[day] ??= { ms: 0, plays: 0 };
      current.ms += value.ms;
      current.plays += value.plays;
    }
  }
}

export const compareListeningHistory = (a, b) => b.at - a.at || a.device.localeCompare(b.device);

export function mergeListeningHistory(entries, peers) {
  const seen = new Set(), tracks = [];
  entries.sort(compareListeningHistory);
  let local = 0, remote = 0;
  while (local < entries.length || remote < peers.length) {
    const { track } = remote === peers.length || (local < entries.length && compareListeningHistory(entries[local], peers[remote]) <= 0)
      ? entries[local++] : peers[remote++];
    const identities = [track.url, ...(track.aliases || [])];
    const duplicate = identities.some(url => seen.has(url));
    for (const url of identities) seen.add(url);
    if (!duplicate) tracks.push(track);
    if (tracks.length === MAX_PLAYLIST_TRACKS) break;
  }
  return tracks;
}
