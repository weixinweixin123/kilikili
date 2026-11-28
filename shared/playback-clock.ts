export function createPlaybackClock() {
  let time = 0;
  const listeners = new Set<() => void>();
  return {
    read: () => time,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(value: number) {
      const next = Number.isFinite(value) ? Math.max(0, value) : 0;
      if (time === next) return;
      time = next;
      for (const listener of listeners) listener();
    },
  };
}

export type PlaybackClock = ReturnType<typeof createPlaybackClock>;
