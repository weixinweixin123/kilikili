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
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => bridge.updateTaskbar({ ...state, time: readTime(),
      progressSpectrum: state.progressSpectrum && !reduced.matches && !document.hidden });
    update();
    const key = state.sourceKey;
    const unsubscribe = key && restoredTime === undefined ? clock.subscribe(() => bridge.updateTaskbarTime(key, readTime())) : undefined;
    reduced.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      reduced.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
      unsubscribe?.();
    };
  }, [bridge, state, restoredTime, clock]);
  useEffect(() => () => {
    bridge?.updateTaskbar({ title: '', playing: false, available: false, canPrevious: false, canNext: false, locked: true });
  }, [bridge]);
  return null;
}
