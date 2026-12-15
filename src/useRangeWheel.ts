import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useEventCallback } from './useEventCallback';

export const volumeWheelStep = 0.05;
export const seekWheelStep = 5;
export const WheelControls = createContext(true);

function isAdjustmentWheel(event: WheelEvent) {
  return event.cancelable && !event.defaultPrevented && !event.buttons &&
    !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey &&
    Math.abs(event.deltaY) > Math.abs(event.deltaX);
}

function bindWheel<T extends HTMLElement>(target: T, step: (direction: number, target: T) => void) {
  let pixels = 0;
  let last = 0;
  const onWheel = (event: WheelEvent) => {
    if (!isAdjustmentWheel(event) || target.matches(':disabled, [aria-disabled="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    // Accumulate fine trackpad deltas, but never turn a large mouse notch into multiple steps.
    if (event.timeStamp - last > 160 || pixels * event.deltaY < 0) pixels = 0;
    last = event.timeStamp;
    pixels += event.deltaY;
    if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && Math.abs(pixels) < 32) return;
    pixels = 0;
    flushSync(() => step(-Math.sign(event.deltaY), target));
  };
  target.addEventListener('wheel', onWheel, { passive: false });
  return () => target.removeEventListener('wheel', onWheel);
}

// React 19 callback refs also cover controls mounted later in popovers and dialogs.
export function useWheelTarget<T extends HTMLElement>(onStep: (direction: number, target: T) => void, active = true) {
  const enabled = useContext(WheelControls) && active;
  const step = useEventCallback(onStep);
  return useCallback((node: T | null) => {
    if (enabled && node) return bindWheel(node, step);
  }, [enabled, step]);
}

export function usePageWheel(page: number, hasMore: boolean, disabled: boolean, onChange: (page: number) => void) {
  const enabled = useContext(WheelControls);
  const handle = useEventCallback((direction: number) => {
    if (!disabled && (direction > 0 ? hasMore : page > 1)) onChange(page + direction);
  });
  return useCallback((node: HTMLElement | null) => {
    if (!enabled || !node) return;
    let lastTime = 0;
    let lastDirection = 0;
    const onWheel = (event: WheelEvent) => {
      if (!isAdjustmentWheel(event) || node.querySelector('select:where(:open)')) return;
      event.preventDefault();
      const direction = Math.sign(event.deltaY);
      // Treat a continuous trackpad swipe as one page turn.
      const repeat = direction === lastDirection && event.timeStamp - lastTime < 150;
      lastTime = event.timeStamp;
      lastDirection = direction;
      if (!repeat) handle(direction);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [enabled, handle]);
}

export function useRangeWheel<T extends HTMLElement & { disabled: boolean } = HTMLInputElement>(enabled: boolean, onStep: (direction: number) => void) {
  const input = useRef<T>(null);
  const step = useEventCallback(onStep);
  useEffect(() => {
    const range = input.current;
    if (enabled && range) return bindWheel(range, step);
  }, [enabled, step]);
  return input;
}

export function stepVolume(volume: number, direction: number) {
  return Math.max(0, Math.min(100, Math.round((volume + direction * volumeWheelStep) * 100))) / 100;
}
