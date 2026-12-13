import { useEffect, useRef, useState } from 'react';
import type { StartupSettings, SyncedSettings } from './types';
import { applyTheme } from './theme';
import { fontStack } from '../shared/fonts.mjs';
import { normalizeShufflePrevious } from '../shared/listening.mjs';

type Desktop = NonNullable<typeof window.shengban>;
type Key = keyof StartupSettings;
type Writers = {
  [K in Key]: (desktop: Desktop, value: StartupSettings[K], previous: StartupSettings[K]) => Promise<StartupSettings[K]>;
};

const writers: Writers = {
  theme: (desktop, value) => desktop.saveTheme(value),
  fontScale: (desktop, value) => desktop.saveFontScale(value),
  fontFamily: (desktop, value) => desktop.saveFontFamily(value),
  pageScale: (desktop, value) => desktop.savePageScale(value),
  webTheme: (desktop, value) => desktop.saveWebTheme(value),
  playlistDisplay: (desktop, value, previous) => desktop.savePlaylistDisplay(value, previous),
  trackIndicators: (desktop, value, previous) => desktop.saveTrackIndicators(value, previous),
  playlistIconButtons: (desktop, value) => desktop.savePlaylistIconButtons(value),
  neteaseFullPlaylist: (desktop, value) => desktop.saveNeteaseFullPlaylist(value),
  shufflePlaylistTracks: (desktop, value) => desktop.saveShufflePlaylistTracks(value),
  selectOnTrackLocate: (desktop, value) => desktop.saveTrackLocateSelection(value),
  reorderAnimation: (desktop, value) => desktop.saveReorderAnimation(value),
  playlistScrollbar: (desktop, value) => desktop.savePlaylistScrollbar(value),
  trackDividers: (desktop, value) => desktop.saveTrackDividers(value),
  coverGlow: (desktop, value, previous) => desktop.saveCoverGlow(value, previous),
  trackHoverStyle: (desktop, value) => desktop.saveTrackHoverStyle(value),
  recentPlaylistsFirst: (desktop, value) => desktop.saveRecentPlaylistsFirst(value),
  skipUnavailable: (desktop, value) => desktop.saveSkipUnavailable(value),
  shufflePrevious: (desktop, value) => desktop.saveShufflePrevious(value),
  wheelControls: (desktop, value) => desktop.saveWheelControls(value),
};

function applyAppearance(key: Key, settings: StartupSettings) {
  const style = document.documentElement.style;
  if (key === 'theme') applyTheme(settings.theme);
  if (key === 'fontFamily') style.setProperty('--app-font-family', fontStack(settings.fontFamily));
  if (key === 'fontScale') style.setProperty('--font-scale', String(settings.fontScale));
  if (key === 'pageScale' && !window.shengban) {
    style.zoom = String(settings.pageScale);
    style.setProperty('--page-scale', String(settings.pageScale));
  }
}

export function usePreferences(initial: StartupSettings, fail: (error: unknown) => void) {
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState<Partial<Record<Key, boolean>>>({});
  const pending = useRef(new Set<Key>());
  const playlistScrollbar = values.playlistScrollbar;
  useEffect(() => {
    if (playlistScrollbar !== 'auto') return;
    const timers = new Map<HTMLElement, number>();
    function showScrollbar(event: Event) {
      const panel = event.target;
      if (!(panel instanceof HTMLElement) || !panel.matches('.listen-sidebar-scroll, .playlist-page, .comments-list, .queue-list')) return;
      if (!timers.has(panel)) panel.classList.add('is-scrolling');
      window.clearTimeout(timers.get(panel));
      timers.set(panel, window.setTimeout(() => {
        panel.classList.remove('is-scrolling');
        timers.delete(panel);
      }, 800));
    }
    document.addEventListener('scroll', showScrollbar, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', showScrollbar, true);
      for (const [panel, timer] of timers) {
        window.clearTimeout(timer);
        panel.classList.remove('is-scrolling');
      }
    };
  }, [playlistScrollbar]);

  function acceptSynced(settings: SyncedSettings) {
    const next = { ...settings, shufflePrevious: normalizeShufflePrevious(settings.shufflePrevious) };
    applyAppearance('theme', next);
    applyAppearance('fontScale', next);
    applyAppearance('fontFamily', next);
    setValues(next);
  }

  async function change<K extends Key>(key: K, value: StartupSettings[K]) {
    const previous = values[key];
    const continuous = key === 'fontScale' || key === 'pageScale';
    if (value === previous || pending.current.has(key)) return;
    if (!continuous) {
      pending.current.add(key);
      setSaving(current => ({ ...current, [key]: true }));
    }
    const optimistic = continuous || key === 'theme' || key === 'webTheme' || key === 'fontFamily' || key === 'coverGlow' ||
      key === 'playlistDisplay' || key === 'trackDividers' || key === 'trackIndicators' || key === 'selectOnTrackLocate' || key === 'reorderAnimation';
    if (optimistic) {
      setValues(current => ({ ...current, [key]: value }));
      applyAppearance(key, { ...values, [key]: value });
    }
    try {
      if (window.shengban) {
        await writers[key](window.shengban, value, previous);
      } else {
        const name = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
        localStorage.setItem('kilikili:' + name, typeof value === 'object' ? JSON.stringify(value) : String(value));
      }
      if (!optimistic) setValues(current => ({ ...current, [key]: value }));
    } catch (error) {
      if (optimistic && !continuous) {
        setValues(current => current[key] === value ? { ...current, [key]: previous } : current);
        applyAppearance(key, values);
      }
      fail(error);
      if (key === 'fontFamily') throw error;
    } finally {
      if (!continuous) {
        pending.current.delete(key);
        setSaving(current => ({ ...current, [key]: false }));
      }
    }
  }

  return { values, saving, change, acceptSynced };
}

export type Preferences = ReturnType<typeof usePreferences>;
