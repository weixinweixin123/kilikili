import { useLayoutEffect, useMemo, useState } from 'react';
import type { VideoTrack } from '../shared/library.mjs';

export function usePlaylistTrackOrder(tracks: VideoTrack[] | undefined, enabled: boolean, entryKey: string) {
  const [seed, setSeed] = useState(0);
  useLayoutEffect(() => {
    if (enabled) setSeed(Math.random() * 0x100000000 >>> 0);
  }, [enabled, entryKey]);
  return useMemo(() => {
    if (!enabled || !tracks) return tracks;
    // Rank by track identity so a metadata refresh keeps the displayed order stable.
    return tracks.map(track => {
      let rank = seed;
      for (let index = 0; index < track.url.length; index++) {
        rank = Math.imul(rank ^ track.url.charCodeAt(index), 16777619);
      }
      rank = Math.imul(rank ^ (rank >>> 16), 0x85ebca6b);
      rank = Math.imul(rank ^ (rank >>> 13), 0xc2b2ae35);
      return { track, rank: (rank ^ (rank >>> 16)) >>> 0 };
    }).sort((a, b) => a.rank - b.rank || a.track.url.localeCompare(b.track.url)).map(item => item.track);
  }, [tracks, enabled, seed]);
}
