import { useEffect, useRef, useState } from 'react';
import type { WallpaperTheme } from '../shared/wallpaper-theme.mjs';
import type { WallpaperState } from './types';
import { useEventCallback } from './useEventCallback';

type WallpaperAdjustments = Pick<WallpaperTheme, 'blur' | 'shade'>;
type WallpaperRead = 'poll' | 'refresh' | 'locate';

export function useWallpaperEngine(value: WallpaperTheme, onChange: (value: WallpaperTheme) => void) {
  const [state, setState] = useState<WallpaperState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const manualRequest = useRef(false);
  const pending = useRef<Partial<WallpaperAdjustments> | null>(null);
  const [draft, setDraft] = useState<Partial<WallpaperAdjustments> | null>(null);

  const read = useEventCallback(async (action: WallpaperRead = 'refresh') => {
    if (manualRequest.current) return;
    const bridge = window.shengban;
    if (!bridge?.currentWallpaper) { setState({ status: 'unsupported' }); return; }
    const id = ++request.current;
    if (action !== 'poll') {
      manualRequest.current = true;
      setBusy(true);
      setError('');
    }
    try {
      const next = await (action === 'locate' ? bridge.locateWallpaperEngine() : bridge.currentWallpaper(action === 'refresh'));
      if (id === request.current && next) setState(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    } catch (failure) {
      if (id === request.current && action === 'locate') {
        const message = failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '无法绑定 Wallpaper Engine';
        setError(message);
      } else if (id === request.current) setState({ status: 'unavailable' });
    } finally {
      if (id === request.current && action !== 'poll') {
        manualRequest.current = false;
        setBusy(false);
      }
    }
  });
  useEffect(() => {
    if (!value.enabled) {
      setState(null);
      setError('');
      setBusy(false);
      return;
    }
    void read('poll');
    const refreshVisible = () => { if (!document.hidden) void read('poll'); };
    const timer = window.setInterval(refreshVisible, 10_000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      request.current++;
      manualRequest.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [read, value.enabled]);

  const commit = useEventCallback((enabled: boolean = value.enabled) => {
    if (!pending.current && enabled === value.enabled) return;
    onChange({ ...value, ...pending.current, enabled });
    pending.current = null;
    setDraft(null);
  });
  useEffect(() => {
    if (!draft) return;
    const timer = window.setTimeout(commit, 240);
    return () => window.clearTimeout(timer);
  }, [commit, draft]);

  return {
    appearance: { ...value, ...draft }, state, busy, error, read,
    media: value.enabled && state?.status === 'ready' ? state.media : null,
    setEnabled: (enabled: boolean) => commit(enabled),
    commit: () => commit(),
    adjust(field: keyof WallpaperAdjustments, strength: number) {
      pending.current = { ...pending.current, [field]: strength };
      setDraft(pending.current);
    },
  };
}

export type WallpaperEngineTheme = ReturnType<typeof useWallpaperEngine>;
