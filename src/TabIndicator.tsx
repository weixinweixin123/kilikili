import { useLayoutEffect, useRef } from 'react';

/** Keep one underline in the tab strip, so a second click retargets the current transition. */
export function TabIndicator({ active }: { active: string }) {
  const indicator = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const line = indicator.current!;
    const strip = line.parentElement!;
    const selected = strip.querySelector<HTMLElement>(':scope > button:is([aria-current="true"], [aria-pressed="true"])');
    line.hidden = !selected;
    if (!selected) return;
    function position() {
      if (!selected?.offsetWidth) return;
      // Both offsets are local to the strip, including when it scrolls or the app is zoomed.
      const center = selected.offsetLeft + selected.offsetWidth / 2;
      line.style.transform = `translateX(calc(${center}px - 50%))`;
    }
    position();
    const resize = new ResizeObserver(position);
    resize.observe(strip);
    resize.observe(selected);
    return () => resize.disconnect();
  }, [active]);
  return <span className="tab-indicator" ref={indicator} aria-hidden="true" />;
}
