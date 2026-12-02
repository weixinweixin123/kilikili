import { useEffect, useSyncExternalStore } from 'react';
import type { PlaybackClock } from '../shared/playback-clock';
import type { TaskbarState } from './types';

export function TaskbarPlaybackSync({ state, clock, restoredTime }: {
  state: TaskbarState; clock: PlaybackClock; restoredTime?: number;
}) {
  const time = useSyncExternalStore(clock.subscribe, clock.read);
  const bridge = window.shengban;
  useEffect(() => {
    bridge?.updateTaskbar({ ...state, time: Math.max(0, (restoredTime ?? time) - (state.lyricTimeOffset ?? 0)) });
  }, [bridge, state, restoredTime, time]);
  useEffect(() => () => {
    bridge?.updateTaskbar({ title: '', playing: false, available: false, canPrevious: false, canNext: false, locked: true });
  }, [bridge]);
  return null;
}
