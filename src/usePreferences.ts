import { normalizeInspirationStyle } from '../shared/inspiration.mjs';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { StartupSettings, SyncedSettings } from './types';
import { defaultPreferences } from './startup-settings';
import { applyTheme } from './theme';
import { applyFonts } from './page-fonts';
import { normalizeShufflePrevious } from '../shared/listening.mjs';
import { defaultPageShortcuts, pageShortcutAction, shortcutFromKey, stepPageScale, type PageShortcutAction } from '../shared/page-shortcuts.mjs';

type Desktop = NonNullable<typeof window.shengban>;
type Key = keyof StartupSettings;
type Writers = {
  [K in Key]: (desktop: Desktop, value: StartupSettings[K], previous: StartupSettings[K]) => Promise<StartupSettings[K]>;
};

const writers: Writers = {
  coverPresentation: (desktop, value, previous) => desktop.saveCoverPresentation(value, previous),
  lyricLayout: (desktop, value) => desktop.saveLyricLayout(value),
  lyricAppearance: (desktop, value, previous) => desktop.saveLyricAppearance(value, previous),
  wallpaperTheme: (desktop, value, previous) => desktop.saveWallpaperTheme(value, previous),
  inspiration: (desktop, value, previous) => desktop.saveInspiration(value, previous),
  neteaseQuality: (desktop, value) => desktop.saveNeteaseQuality(value),
  qqMusicQuality: (desktop, value) => desktop.saveQQMusicQuality(value),
  downloadFormat: (desktop, value) => desktop.saveDownloadFormat(value),
  accent: (desktop, value) => desktop.saveAccent(value),
  theme: (desktop, value) => desktop.saveTheme(value),
  fontScale: (desktop, value) => desktop.saveFontScale(value),
  fontFamily: (desktop, value) => desktop.saveFontFamily(value),
  fontWeight: (desktop, value) => desktop.saveFontWeight(value),
  pageFonts: (desktop, value, previous) => desktop.savePageFonts(value, previous),
  pageScale: (desktop, value) => desktop.savePageScale(value),
  pageShortcuts: (desktop, value) => desktop.savePageShortcuts(value),
  bottomBarButtons: (desktop, value, previous) => desktop.saveBottomBarButtons(value, previous),
  webTheme: (desktop, value) => desktop.saveWebTheme(value),
  playlistDisplay: (desktop, value, previous) => desktop.savePlaylistDisplay(value, previous),
  playlistSections: (desktop, value, previous) => desktop.savePlaylistSections(value, previous),
  trackIndicators: (desktop, value, previous) => desktop.saveTrackIndicators(value, previous),
  playlistIconButtons: (desktop, value) => desktop.savePlaylistIconButtons(value),
  neteaseFullPlaylist: (desktop, value) => desktop.saveNeteaseFullPlaylist(value),
  shufflePlaylistTracks: (desktop, value) => desktop.saveShufflePlaylistTracks(value),
  selectOnTrackLocate: (desktop, value) => desktop.saveTrackLocateSelection(value),
  reorderAnimation: (desktop, value) => desktop.saveReorderAnimation(value),
  musicMotionStrength: (desktop, value) => desktop.saveMusicMotionStrength(value),
  studyVoices: (desktop, value, previous) => desktop.saveStudyVoices(value, previous),
  vinylThickness: (desktop, value) => desktop.saveVinylThickness(value),
  vinylEffect: (desktop, value) => desktop.saveVinylEffect(value),
  vinylRotation: (desktop, value) => desktop.saveVinylRotation(value),
  progressMotion: (desktop, value) => desktop.saveProgressMotion(value),
  playlistScrollbar: (desktop, value) => desktop.savePlaylistScrollbar(value),
  trackDividers: (desktop, value) => desktop.saveTrackDividers(value),
  coverGlow: (desktop, value, previous) => desktop.saveCoverGlow(value, previous),
  coverGlowStrength: (desktop, value) => desktop.saveCoverGlowStrength(value),
  trackHoverStyle: (desktop, value) => desktop.saveTrackHoverStyle(value),
  recentPlaylistsFirst: (desktop, value) => desktop.saveRecentPlaylistsFirst(value),
  skipUnavailable: (desktop, value) => desktop.saveSkipUnavailable(value),
  shufflePrevious: (desktop, value) => desktop.saveShufflePrevious(value),
  wheelControls: (desktop, value) => desktop.saveWheelControls(value),
  taskbarLyrics: (desktop, value) => desktop.saveTaskbarLyrics(value),
  desktopLyrics: (desktop, value) => desktop.saveDesktopLyrics(value),
  desktopLyricsScale: (desktop, value) => desktop.saveDesktopLyricsScale(value),
  desktopLyricsLocked: (desktop, value) => desktop.saveDesktopLyricsLocked(value),
  desktopLyricsLines: (desktop, value) => desktop.saveDesktopLyricsLines(value),
  desktopLyricsColor: (desktop, value) => desktop.saveDesktopLyricsColor(value),
  desktopLyricsOpacity: (desktop, value) => desktop.saveDesktopLyricsOpacity(value),
};

function applyAppearance(key: Key, settings: StartupSettings) {
  const style = document.documentElement.style;
  if (key === 'theme') applyTheme(settings.theme, settings.accent);
  if (key === 'pageScale' && !window.shengban) {
    style.zoom = String(settings.pageScale);
    style.setProperty('--page-scale', String(settings.pageScale));
  }
}

const keys = Object.keys(writers) as Key[];
const storageKey = (key: Key) => 'kilikili:' + key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
const equal = (a: unknown, b: unknown) => a === b ||
  (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

export function usePreferences(initial: StartupSettings, fail: (error: unknown) => void) {
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState<Partial<Record<Key, boolean>>>({});
  const latest = useRef(initial);
  const pending = useRef(new Map<Key, Promise<void>>());
  const playlistScrollbar = values.playlistScrollbar;
  useEffect(() => {
    try {
      const legacy = localStorage.getItem('kilikili:inspiration-style');
      if (!legacy) return;
      if (initial.inspiration.style === 'horizontal') {
        void change('inspiration', { ...initial.inspiration, style: normalizeInspirationStyle(legacy) });
      }
      localStorage.removeItem('kilikili:inspiration-style');
    } catch { /* Storage may be disabled in browser preview. */ }
  }, []);
  const { fontFamily, fontScale, fontWeight, pageFonts } = values;
  useLayoutEffect(() => applyFonts({ fontFamily, fontScale, fontWeight, pageFonts }),
    [fontFamily, fontScale, fontWeight, pageFonts]);
  useEffect(() => {
    const adjust = (action: PageShortcutAction) => void change('pageScale', stepPageScale(latest.current.pageScale, action));
    if (window.shengban) return window.shengban.onPageShortcutAction(adjust);
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.getModifierState('AltGraph')) return;
      const accelerator = shortcutFromKey(event, true);
      const action = pageShortcutAction(latest.current.pageShortcuts, accelerator);
      if (action || pageShortcutAction(defaultPageShortcuts, accelerator)) event.preventDefault();
      if (action) adjust(action);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (playlistScrollbar !== 'auto') return;
    const timers = new Map<HTMLElement, number>();
    function showScrollbar(event: Event) {
      const panel = event.target;
      if (!(panel instanceof HTMLElement) || !panel.matches('.listen-sidebar-scroll, .playlist-page, .comments-list, .queue-list, .listening-stats')) return;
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

  function update(patch: Partial<StartupSettings>) {
    const next = { ...latest.current, ...patch };
    if (next.theme !== latest.current.theme || next.accent !== latest.current.accent) applyAppearance('theme', next);
    if (next.pageScale !== latest.current.pageScale) applyAppearance('pageScale', next);
    latest.current = next;
    setValues(next);
  }

  function acceptSynced(settings: SyncedSettings) {
    const patch: Partial<StartupSettings> = {};
    for (const key of keys) {
      const value = key === 'shufflePrevious' ? normalizeShufflePrevious(settings.shufflePrevious) : settings[key];
      if (!pending.current.has(key) && value !== undefined && !equal(latest.current[key], value)) {
        Object.assign(patch, { [key]: value });
      }
    }
    if (Object.keys(patch).length) update(patch);
  }

  // One writer per preference. New input replaces the queued value, while an
  // older save or its settings:changed echo cannot undo the user's latest edit.
  async function save<K extends Key>(key: K, previous: StartupSettings[K]) {
    try {
      while (!equal(latest.current[key], previous)) {
        const value = latest.current[key];
        try {
          if (window.shengban) {
            const saved = await writers[key](window.shengban, value, previous);
            if (latest.current[key] === value && !equal(saved, value)) update({ [key]: saved });
            previous = saved;
          } else {
            localStorage.setItem(storageKey(key), typeof value === 'object' ? JSON.stringify(value) : String(value));
            previous = value;
          }
        } catch (error) {
          if (latest.current[key] !== value) continue;
          update({ [key]: previous });
          fail(error);
          if (key === 'fontFamily') throw error;
          break;
        }
      }
    } finally {
      pending.current.delete(key);
      if (key === 'fontFamily') setSaving({});
    }
  }

  function change<K extends Key>(key: K, value: StartupSettings[K]): Promise<void> {
    const previous = latest.current[key];
    const running = pending.current.get(key);
    if (equal(value, previous)) return running ?? Promise.resolve();
    update({ [key]: value });
    if (running) return running;
    if (key === 'fontFamily') setSaving({ fontFamily: true });
    const task = Promise.resolve().then(() => save(key, previous));
    pending.current.set(key, task);
    return task;
  }

  async function reset() {
    await Promise.all(pending.current.values());
    if (window.shengban) return window.shengban.resetSettings();
    for (const key of keys) localStorage.removeItem(storageKey(key));
    update({ ...defaultPreferences(), theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' });
  }

  async function changeQuality(key: 'neteaseQuality' | 'qqMusicQuality', value: StartupSettings[typeof key]) {
    await change(key, value);
    return latest.current[key] === value;
  }

  function changeLyricAppearance(patch: Partial<StartupSettings['lyricAppearance']>) {
    return change('lyricAppearance', { ...latest.current.lyricAppearance, ...patch });
  }

  return { values, saving, change, changeQuality, changeLyricAppearance, acceptSynced, reset };
}
export type Preferences = ReturnType<typeof usePreferences>;
