import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useEventCallback } from './useEventCallback';

export const volumeWheelStep = 0.05;
export const seekWheelStep = 5;

export function useRangeWheel<T extends HTMLElement & { disabled: boolean } = HTMLInputElement>(enabled: boolean, onStep: (direction: number) => void) {
  const input = useRef<T>(null);
  const step = useEventCallback(onStep);
  useEffect(() => {
    const range = input.current;
    if (!enabled || !range) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
          range.disabled || !event.cancelable) return;
      event.preventDefault();
      // Commit the displayed value before the next wheel event can read it.
      flushSync(() => step(-Math.sign(event.deltaY)));
    };
    range.addEventListener('wheel', onWheel, { passive: false });
    return () => range.removeEventListener('wheel', onWheel);
  }, [enabled, step]);
  return input;
}

export function stepVolume(volume: number, direction: number) {
  return Math.max(0, Math.min(100, Math.round((volume + direction * volumeWheelStep) * 100))) / 100;
}
