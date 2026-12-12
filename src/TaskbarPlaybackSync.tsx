import { useEffect } from 'react';
import type { PlaybackClock } from '../shared/playback-clock';
import type { TaskbarState } from './types';

export function TaskbarPlaybackSync({ state, clock, restoredTime }: {
  state: TaskbarState; clock: PlaybackClock; restoredTime?: number;
}) {
  const bridge = window.shengban;
  useEffect(() => {
    if (!bridge) return;
    const readTime = () => Math.max(0, (restoredTime ?? clock.read()) - (state.lyricTimeOffset ?? 0));
    bridge.updateTaskbar({ ...state, time: readTime() });
    if (restoredTime !== undefined || !state.sourceKey) return;
    const key = state.sourceKey;
    return clock.subscribe(() => bridge.updateTaskbarTime(key, readTime()));
  }, [bridge, state, restoredTime, clock]);
  useEffect(() => () => {
    bridge?.updateTaskbar({ title: '', playing: false, available: false, canPrevious: false, canNext: false, locked: true });
  }, [bridge]);
  return null;
}
