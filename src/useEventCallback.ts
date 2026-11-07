import { useCallback, useLayoutEffect, useRef } from 'react';

// Stable UI handlers let memoized lists ignore timeline updates, without stale state.
export function useEventCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result) {
  const current = useRef(callback);
  useLayoutEffect(() => { current.current = callback; });
  return useCallback((...args: Args) => current.current(...args), []);
}
