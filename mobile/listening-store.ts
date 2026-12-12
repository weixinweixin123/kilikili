import { MAX_PLAYLIST_TRACKS, type VideoTrack } from '../shared/library.mjs';
import type { PlaylistOrigin } from '../shared/listening.mjs';
import { addListeningRows, compareListeningHistory, mergeListeningHistory, onlineTrack } from '../shared/listening-sync.mjs';
import { readData, updateData } from './library-store';

type Row = { name: string; artist?: string; ms: number; plays: number; days: Record<string, { ms: number; plays: number }> };
export type ListeningSnapshot = {
  version: 1; id: string; revision: number; tracks: Record<string, Row>; playlists: Record<string, Row>;
  history: { at: number; track: VideoTrack }[];
};

const key = 'listening';
export const readListening = () => readData<ListeningSnapshot>(key);
export function recordListening(track: VideoTrack, origin: PlaylistOrigin | null, ms: number, play: boolean, at: number) {
  if (!onlineTrack(track.url) || ms <= 0) return Promise.resolve(undefined);
  const date = new Date(at);
  const day = new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const counts = { ms, plays: Number(play) };
  return updateData<ListeningSnapshot>(key, previous => {
    const value: ListeningSnapshot = previous ?? { version: 1, id: crypto.randomUUID(), revision: 0, tracks: {}, playlists: {}, history: [] };
    addListeningRows(value.tracks, { [track.url]: { name: track.title, artist: track.artist, ...counts, days: { [day]: counts } } });
    if (origin) addListeningRows(value.playlists, { [origin.id]: { name: origin.name, ...counts, days: { [day]: counts } } });
    value.history = [{ track, at }, ...value.history.filter(entry => entry.track.url !== track.url)].slice(0, MAX_PLAYLIST_TRACKS);
    value.revision++;
    return value;
  });
}

export function listeningView(local: ListeningSnapshot | undefined, peers: ListeningSnapshot[]) {
  const tracks: Record<string, Row> = {}, playlists: Record<string, Row> = {};
  const sources = local ? [local, ...peers.filter(peer => peer.id !== local.id)] : peers;
  for (const source of sources) {
    addListeningRows(tracks, source.tracks);
    addListeningRows(playlists, source.playlists);
  }
  const history = sources.flatMap(source => source.history.map(entry => ({ ...entry, device: source.id })));
  history.sort(compareListeningHistory);
  return { tracks, playlists, history: mergeListeningHistory(history, []) as VideoTrack[] };
}
