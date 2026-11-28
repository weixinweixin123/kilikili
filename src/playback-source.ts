import { createPlaybackClock } from '../shared/playback-clock';
import type { SourceState } from './types';

export interface PlaybackSource extends Omit<SourceState, 'time' | 'buffered'> {
  playing: boolean;
  bufferReady: boolean;
}

export function createPlaybackSource() {
  const clock = createPlaybackClock();
  let source: PlaybackSource = { available: false, playing: false, bufferReady: false };
  const listeners = new Set<() => void>();
  function updateSource(next: PlaybackSource) {
    const keys = Object.keys(next) as (keyof PlaybackSource)[];
    if (keys.length === Object.keys(source).length &&
        keys.every(key => Object.hasOwn(source, key) && Object.is(next[key], source[key]))) return;
    source = next;
    for (const listener of listeners) listener();
  }
  function receive({ time = 0, buffered = 0, ...info }: SourceState) {
    updateSource({
      ...info,
      playing: Boolean(info.available && !info.paused),
      bufferReady: Boolean(info.cached || info.downloaded ||
        buffered >= Math.min(10, Math.max(0, (info.duration || 10) - time))),
    });
    clock.update(time);
  }
  return {
    clock, receive,
    read: () => source,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    reset: () => receive({ available: false }),
    stopPlaying: () => updateSource({ ...source, playing: false }),
  };
}
