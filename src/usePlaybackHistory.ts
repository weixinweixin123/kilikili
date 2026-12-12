import { useEffect, useState } from 'react';
import type { VideoTrack } from '../shared/library.mjs';

const bridge = window.shengban;

export function usePlaybackHistory(workspaceLoaded: boolean, historySelected: boolean) {
  const [playlistPlayCounts, setPlaylistPlayCounts] = useState<ReadonlyMap<string, number>>();
  useEffect(() => {
    if (!bridge?.loadPlaylistPlayCounts) return;
    let active = true;
    const off = bridge.onPlaylistPlay((id, plays) => {
      if (active) setPlaylistPlayCounts(current => new Map(current).set(id, plays));
    });
    void bridge.loadPlaylistPlayCounts().then(entries => {
      if (!active || !Array.isArray(entries)) return;
      setPlaylistPlayCounts(current => {
        const counts = new Map(entries);
        // A playback or sync event may have arrived after the main process took this snapshot.
        for (const [id, plays] of current ?? []) counts.set(id, plays);
        return counts;
      });
    }).catch(error => console.error('无法读取歌单播放次数', error));
    return () => { active = false; off(); };
  }, []);
  const [historyTracks, setHistoryTracks] = useState<VideoTrack[]>([]);
  const [historyReady, setHistoryReady] = useState(!bridge);
  const [historyError, setHistoryError] = useState('');
  const [historyRequested, setHistoryRequested] = useState(false);
  useEffect(() => {
    if (!bridge?.loadPlaybackHistory || !workspaceLoaded || historyRequested) return;
    if (historySelected) { setHistoryRequested(true); return; }
    if (window.requestIdleCallback) {
      const idle = window.requestIdleCallback(() => setHistoryRequested(true), { timeout: 1000 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(() => setHistoryRequested(true), 0);
    return () => window.clearTimeout(timer);
  }, [workspaceLoaded, historySelected, historyRequested]);
  useEffect(() => {
    if (!historyRequested || !bridge?.loadPlaybackHistory) return;
    let active = true;
    let received = false;
    const accept = (tracks: VideoTrack[]) => {
      if (!active) return;
      setHistoryTracks(Array.isArray(tracks) ? tracks : []);
      setHistoryReady(true);
      setHistoryError('');
    };
    const off = bridge.onPlaybackHistoryChanged(tracks => { received = true; accept(tracks); });
    void bridge.loadPlaybackHistory().then(tracks => {
      if (!received) accept(tracks);
    }).catch(() => {
      if (active && !received) setHistoryError('无法读取播放历史');
    });
    return () => { active = false; off(); };
  }, [historyRequested]);
  return { playlistPlayCounts, historyTracks, historyReady, historyError };
}
