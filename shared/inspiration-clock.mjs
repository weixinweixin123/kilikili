/** One animation frame for the entire wall, capped independently of monitor refresh rate.
 * @param {{request: (callback: (now: number) => void) => number, cancel: (id: number) => void,
 * hidden: () => boolean, listen: (callback: () => void) => void, unlisten: (callback: () => void) => void}} host
 */
export function createInspirationClock(host) {
  /** @type {Set<(seconds: number) => void>} */
  const ticks = new Set();
  let frame = 0, previous = 0;
  function schedule() {
    if (!frame && ticks.size && !host.hidden()) frame = host.request(animate);
  }
  /** @param {number} now */
  function animate(now) {
    frame = 0;
    if (host.hidden() || !ticks.size) { previous = 0; return; }
    if (!previous) previous = now;
    const elapsed = now - previous;
    if (elapsed >= 1000 / 60 - .5) {
      previous = now;
      for (const tick of [...ticks]) tick(Math.min(elapsed / 1000, .05));
    }
    schedule();
  }
  function visibility() {
    if (frame) host.cancel(frame);
    frame = 0;
    previous = 0;
    schedule();
  }
  return {
    /** @param {(seconds: number) => void} tick */
    subscribe(tick) {
      if (!ticks.size) host.listen(visibility);
      ticks.add(tick);
      schedule();
      return () => {
        ticks.delete(tick);
        if (!ticks.size) {
          if (frame) host.cancel(frame);
          frame = 0;
          previous = 0;
          host.unlisten(visibility);
        }
      };
    },
  };
}
