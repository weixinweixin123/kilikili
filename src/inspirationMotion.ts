import { useEffect, useRef } from 'react';
import { createInspirationClock } from '../shared/inspiration-clock.mjs';

type Tick = (seconds: number) => void;
const clock = createInspirationClock({
  request: callback => requestAnimationFrame(callback),
  cancel: id => cancelAnimationFrame(id),
  hidden: () => document.hidden,
  listen: callback => document.addEventListener('visibilitychange', callback),
  unlisten: callback => document.removeEventListener('visibilitychange', callback),
});

export function useInspirationMotion(active: boolean, tick: Tick) {
  const latest = useRef(tick);
  latest.current = tick;
  useEffect(() => {
    if (!active) return;
    return clock.subscribe(elapsed => latest.current(elapsed));
  }, [active]);
}
