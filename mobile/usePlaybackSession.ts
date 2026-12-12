import { useRef, useState } from 'react';
import { createPlaybackClock } from '../shared/playback-clock';
import { portablePlayback, samePlayback, type PortablePlayback } from '../shared/playback-sync.mjs';

import { readPreference } from './preferences';

const playbackKey = 'kilikili:playback:v1';

export function usePlaybackSession(setNotice: (notice: string) => void) {
  const [savedPlayback, setSavedPlayback] = useState(() => portablePlayback(readPreference(playbackKey)));
  const savedPlaybackRef = useRef(savedPlayback);
  const playbackUpdatedAt = useRef<number>(readPreference(playbackKey)?.updatedAt || 0);
  const [track, setTrack] = useState(savedPlayback.playback?.track);
  const [clock] = useState(createPlaybackClock);
  const [duration, setDuration] = useState(0);
  const playbackStarted = useRef(false);
  function savePlayback(value: PortablePlayback, local = true) {
    if (local && !samePlayback(value, savedPlaybackRef.current)) playbackUpdatedAt.current = Date.now();
    savedPlaybackRef.current = value;
    setSavedPlayback(value);
    try { localStorage.setItem(playbackKey, JSON.stringify({ ...value, updatedAt: playbackUpdatedAt.current })); }
    catch { setNotice('无法保存播放状态，请检查可用空间。'); }
  }

  function applyPlayback(next: PortablePlayback, expected: PortablePlayback) {
    if (playbackStarted.current || !samePlayback(expected, savedPlaybackRef.current)) return false;
    savePlayback(next, false);
    setTrack(next.playback?.track);
    setDuration(next.playback?.track.duration || 0);
    clock.update(next.playback?.time || 0);
    return true;
  }

  return {
    savedPlayback, savedPlaybackRef, savePlayback, playbackStarted, track, setTrack, duration, setDuration, clock,
    syncPlayback: {
      playback: () => savedPlaybackRef.current,
      playbackUpdatedAt: () => playbackUpdatedAt.current,
      applyPlayback,
    },
  };
}
