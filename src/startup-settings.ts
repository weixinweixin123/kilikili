import { normalizeFontFamily } from '../shared/fonts.mjs';
import { normalizeCoverGlow } from '../shared/cover-glow.mjs';
import { normalizeShufflePrevious } from '../shared/listening.mjs';
import type { StartupSettings } from './types';

function defaults(): StartupSettings {
  return {
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    fontScale: 1, fontFamily: '', pageScale: 1, webTheme: 'app',
    playlistDisplay: { local: 'list', netease: 'tile' }, trackIndicators: { source: true, download: true },
    selectOnTrackLocate: false, reorderAnimation: true, playlistIconButtons: false, neteaseFullPlaylist: false,
    shufflePlaylistTracks: false, trackHoverStyle: 'highlight', recentPlaylistsFirst: false, skipUnavailable: false,
    wheelControls: true, shufflePrevious: 'history', playlistScrollbar: 'always', trackDividers: true, coverGlow: normalizeCoverGlow(null),
  };
}

function browserSettings(settings: StartupSettings) {
  try {
    const preference = (key: string) => localStorage.getItem('kilikili:' + key);
    const jsonPreference = (key: string) => {
      try { return JSON.parse(preference(key) || 'null'); }
      catch { return null; }
    };
    const fontScale = Number(preference('font-scale'));
    if (fontScale >= 0.8 && fontScale <= 1.3) settings.fontScale = fontScale;
    settings.fontFamily = normalizeFontFamily(preference('font-family'));
    const pageScale = Number(preference('page-scale'));
    if (pageScale >= 0.75 && pageScale <= 1.5) settings.pageScale = pageScale;
    const webTheme = preference('web-theme');
    if (webTheme === 'light' || webTheme === 'dark') settings.webTheme = webTheme;
    const display = jsonPreference('playlist-display');
    settings.playlistDisplay = {
      local: display?.local === 'minimal' ? 'minimal' : display?.local === 'tile' ? 'tile' : 'list',
      netease: display?.netease === 'minimal' ? 'minimal' : display?.netease === 'list' ? 'list' : 'tile',
    };
    settings.playlistIconButtons = preference('playlist-icon-buttons') === 'true';
    settings.neteaseFullPlaylist = preference('netease-full-playlist') === 'true';
    settings.shufflePlaylistTracks = preference('shuffle-playlist-tracks') === 'true';
    const indicators = jsonPreference('track-indicators');
    settings.trackIndicators = { source: indicators?.source !== false, download: indicators?.download !== false };
    settings.selectOnTrackLocate = preference('select-on-track-locate') === 'true';
    settings.reorderAnimation = preference('reorder-animation') !== 'false';
    settings.trackDividers = preference('track-dividers') !== 'false';
    settings.coverGlow = normalizeCoverGlow(jsonPreference('cover-glow'));
    const hover = preference('track-hover-style');
    const scrollbar = preference('playlist-scrollbar');
    if (scrollbar === 'auto' || scrollbar === 'hidden') settings.playlistScrollbar = scrollbar;
    if (hover === 'glide' || hover === 'sweep' || hover === 'bounce' || hover === 'off') settings.trackHoverStyle = hover;
    settings.wheelControls = preference('wheel-controls') !== 'false';
    settings.recentPlaylistsFirst = preference('recent-playlists-first') === 'true';
    settings.skipUnavailable = preference('skip-unavailable') === 'true';
    settings.shufflePrevious = normalizeShufflePrevious(preference('shuffle-previous'));
  } catch { /* Browser preview settings are optional. */ }
  return settings;
}

export async function loadStartupSettings() {
  const settings = defaults();
  const bridge = window.shengban;
  if (!bridge) return { settings: browserSettings(settings), notice: '' };
  try { return { settings: await bridge.loadStartupSettings(), notice: '' }; }
  catch { return { settings, notice: '界面设置加载失败，暂时使用默认设置' }; }
}
