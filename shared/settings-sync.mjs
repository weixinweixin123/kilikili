import { defaultVinylThickness, isVinylEffect, isVinylThickness } from './vinyl-effects.mjs';
import { defaultMusicMotionStrength, isMusicMotionStrength, isProgressMotion, defaultProgressMotion } from './progress-motion.mjs';
import { isNeteaseQuality, isQQMusicQuality } from './music-quality.mjs';
import { isDownloadFormat } from './download-format.mjs';
import { defaultCoverPresentation, isPresentation } from './cover-presentation.mjs';
import { inspirationStyles, isInspirationEffect, defaultEffect } from './inspiration.mjs';
import { isAccent } from './accent.mjs';
import { isEqualizerSettings } from './equalizer.mjs';
import { defaultPlaylistSections } from './playlist-sections.mjs';
import { fontPages, isFontWeight, isPageFont } from './fonts.mjs';
import { coverGlowPages, defaultGlowStrength, isGlowStrength } from './cover-glow.mjs';
import { defaultStudyVoices, isStudyVoiceFor } from './study-voices.mjs';
import { defaultLyricLayout, isLyricLayout } from './lyric-display.mjs';
import { defaultLyricAppearance, lyricAppearanceFields } from './lyric-appearance.mjs';
import { defaultWallpaperTheme, wallpaperThemeFields } from './wallpaper-theme.mjs';
import { defaultPageShortcuts, isPageShortcuts } from './page-shortcuts.mjs';
import { bottomBarButtonIds, defaultBottomBarButtons } from './bottom-bar.mjs';
import { defaultDesktopLyricsColor, defaultDesktopLyricsLines, defaultDesktopLyricsLocked, defaultDesktopLyricsOpacity, defaultDesktopLyricsScale,
  isDesktopLyricsColor, isDesktopLyricsLines, isDesktopLyricsOpacity, isDesktopLyricsScale } from './desktop-lyrics.mjs';

// Only these preferences may leave the device. Paths, sessions and playback state are excluded.
const bool = value => typeof value === 'boolean';
const number = (min, max, step = 1) => value => typeof value === 'number' && Number.isFinite(value) &&
  value >= min && value <= max && Math.abs(value / step - Math.round(value / step)) < 1e-7;
const mode = value => ['list', 'tile', 'minimal'].includes(value);
const actions = ['toggle', 'previous', 'next', 'volumeUp', 'volumeDown', 'mute'];
function shortcuts(value) {
  if (!value || !bool(value.enabled) || !value.bindings || Object.keys(value).some(key => !['enabled', 'bindings'].includes(key)) ||
      Object.keys(value.bindings).length !== actions.length) return false;
  const bindings = actions.map(action => value.bindings[action]);
  return bindings.every(binding => typeof binding === 'string' && (binding === '' ||
    /^(?:Ctrl\+(?:Alt\+)?(?:Shift\+)?|Alt\+(?:Shift\+)?)(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete)$/.test(binding))) &&
    new Set(bindings.filter(Boolean)).size === bindings.filter(Boolean).length;
}
const legacyFields = {
  theme: value => value === null || ['light', 'dark'].includes(value),
  fontScale: number(0.8, 1.3, 0.01),
  fontFamily: value => typeof value === 'string' && value.length <= 128 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value),
  pageScale: number(0.75, 1.5, 0.01), webTheme: value => ['app', 'light', 'dark'].includes(value),
  'popupTiming.enabled': bool, 'popupTiming.showDelay': number(0, 2000), 'popupTiming.hideDelay': number(0, 5000),
  'playlistDisplay.local': mode, 'playlistDisplay.netease': mode,
  'trackIndicators.source': bool, 'trackIndicators.download': bool,
  selectOnTrackLocate: bool, reorderAnimation: bool, neteaseRefreshMinutes: number(0, 1440),
  globalShortcuts: shortcuts, volumeLeveling: bool, pauseOnLeaveVideo: bool,
};
const extraFields = {
  playlistIconButtons: bool, neteaseFullPlaylist: bool, shufflePlaylistTracks: bool,
  trackHoverStyle: value => ['highlight', 'glide', 'sweep', 'bounce', 'off'].includes(value),
  recentPlaylistsFirst: bool, skipUnavailable: bool, wheelControls: bool,
  taskbarPopupTheme: value => ['system', 'app', 'light', 'dark'].includes(value),
  taskbarHiddenPlaylists: value => Array.isArray(value) && value.length <= 10000 &&
    new Set(value).size === value.length && value.every(id => typeof id === 'string' &&
      /^(?:[a-zA-Z0-9_-]{1,80}|netease:[0-9]{1,30})$/.test(id)),
  taskbarLyrics: bool,
  desktopLyrics: bool,
  desktopLyricsScale: isDesktopLyricsScale,
  desktopLyricsLocked: bool,
  desktopLyricsLines: isDesktopLyricsLines,
  desktopLyricsColor: isDesktopLyricsColor,
  desktopLyricsOpacity: isDesktopLyricsOpacity,
};
const playbackFields = { shufflePrevious: value => value === 'history' || value === 'random' };
const onlinePlaylistFields = { qqMusicRefreshMinutes: number(0, 1440) };
const audioFields = { equalizer: isEqualizerSettings };
const appearanceFields = { playlistScrollbar: value => ['always', 'auto', 'hidden'].includes(value) };
// Older clients validate known groups strictly and ignore new optional groups.
const trackListFields = { trackDividers: bool };
const coverGlowFields = Object.fromEntries(coverGlowPages.map(page => [`coverGlow.${page}`, bool]));
const recordFields = { settings: legacyFields, extraSettings: extraFields, playbackSettings: playbackFields,
  popupHoverSettings: { 'popupTiming.followWindows': bool },
  appUpdateSettings: { autoUpdate: bool },
  pageShortcutSettings: { pageShortcuts: isPageShortcuts },
  bottomBarSettings: Object.fromEntries(bottomBarButtonIds.map(id => [`bottomBarButtons.${id}`, bool])),
  onlinePlaylistSettings: onlinePlaylistFields, audioSettings: audioFields, appearanceSettings: appearanceFields,
  trackListSettings: trackListFields, coverGlowSettings: coverGlowFields,
  vinylSettings: { vinylRotation: bool },
  musicMotionSettings: { musicMotionStrength: isMusicMotionStrength },
  lyricLayoutSettings: { lyricLayout: isLyricLayout },
  lyricAppearanceSettings: Object.fromEntries(Object.entries(lyricAppearanceFields).map(([field, validate]) => [`lyricAppearance.${field}`, validate])),
  wallpaperThemeSettings: Object.fromEntries(Object.entries(wallpaperThemeFields).map(([field, validate]) => [`wallpaperTheme.${field}`, validate])),
  studyVoiceSettings: { 'studyVoices.ja': value => isStudyVoiceFor(value, 'ja'), 'studyVoices.en': value => isStudyVoiceFor(value, 'en') },
  vinylThicknessSettings: { vinylThickness: isVinylThickness },
  vinylEffectSettings: { vinylEffect: isVinylEffect },
  progressMotionSettings: { progressMotion: isProgressMotion },
  musicQualitySettings: { neteaseQuality: isNeteaseQuality, qqMusicQuality: isQQMusicQuality },
  downloadFormatSettings: { downloadFormat: isDownloadFormat },
  coverPresentationSettings: { 'coverPresentation.lyrics': isPresentation, 'coverPresentation.video': isPresentation },
  inspirationSettings: { 'inspiration.style': value => inspirationStyles.includes(value),
    ...Object.fromEntries(inspirationStyles.map(style => ['inspiration.' + style, isInspirationEffect])) },
  accentSettings: { accent: isAccent },
  glowStrengthSettings: { coverGlowStrength: isGlowStrength },
  playlistSectionSettings: { 'playlistSections.netease': bool, 'playlistSections.qqmusic': bool,
    'playlistSections.first': value => value === 'netease' || value === 'qqmusic' },
  typographySettings: { fontWeight: isFontWeight, ...Object.fromEntries(fontPages.map(page => [`pageFonts.${page}`, isPageFont])) } };
const fields = Object.assign({}, ...Object.values(recordFields));
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const settingKeys = Object.freeze(Object.keys(fields));
export function checkedSettings(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).some(key => !Object.hasOwn(fields, key) || !fields[key](values[key])))
    throw new Error('设置同步数据格式不正确，已保留本机设置');
  return Object.fromEntries(settingKeys.filter(key => Object.hasOwn(values, key)).map(key => [key, structuredClone(values[key])]));
}
export function portableSettings(snapshot) {
  return checkedSettings(Object.fromEntries(settingKeys.map(key => {
    const value = key.split('.').reduce((object, part) => object?.[part], snapshot);
    return [key, value];
  }).filter(([, value]) => value !== undefined)));
}
export function expandSettings(values) {
  const result = {};
  for (const [key, value] of Object.entries(checkedSettings(values))) {
    const [group, field] = key.split('.');
    if (field) (result[group] ||= {})[field] = value;
    else result[group] = value;
  }
  return result;
}
export function checkedSettingsRecords(value, clock, uuid, group = 'settings') {
  const allowed = recordFields[group];
  if (value?.version !== 1 || !Array.isArray(value.records) || value.records.length > Object.keys(allowed).length) throw new Error('不支持的设置同步格式');
  const seen = new Set();
  return { version: 1, records: value.records.map(record => {
    if (!record || !Object.hasOwn(allowed, record.key) || seen.has(record.key) || !Number.isSafeInteger(record.at) ||
        record.at < 0 || record.at > clock || !uuid(record.by)) throw new Error('设置同步记录格式不正确');
    seen.add(record.key);
    const values = checkedSettings({ [record.key]: record.value });
    return { key: record.key, at: record.at, by: record.by, value: values[record.key] };
  }) };
}
export function captureSettingsEdits(document, baseline, current, now = Date.now(), seed = false, { qqMusicRefreshExplicit = false } = {}) {
  current = checkedSettings(current);
  const records = new Map(settingsRecords(document).map(record => [record.key, record]));
  let clock = document.clock;
  for (const [key, value] of Object.entries(current)) {
    // First connection adopts existing cloud preferences; seed only absent fields.
    const inheritsRefresh = key === 'qqMusicRefreshMinutes' && !qqMusicRefreshExplicit && value === current.neteaseRefreshMinutes;
    const flatEqualizer = key === 'equalizer' && !value.enabled && value.gains.every(gain => gain === 0);
    const implicitDefault = !Object.hasOwn(baseline ?? {}, key) &&
      (key === 'autoUpdate' && value === false || key === 'shufflePrevious' && value === 'history' ||
        (key === 'trackDividers' || Object.hasOwn(coverGlowFields, key)) && value === true ||
        key === 'musicMotionStrength' && value === defaultMusicMotionStrength ||
        key === 'lyricLayout' && value === defaultLyricLayout ||
        key === 'pageShortcuts' && value.zoomIn === defaultPageShortcuts.zoomIn && value.zoomOut === defaultPageShortcuts.zoomOut ||
        key.startsWith('bottomBarButtons.') && value === defaultBottomBarButtons[key.split('.')[1]] ||
        key.startsWith('lyricAppearance.') && value === defaultLyricAppearance[key.split('.')[1]] ||
        key.startsWith('wallpaperTheme.') && value === defaultWallpaperTheme[key.split('.')[1]] ||
        key.startsWith('studyVoices.') && value === defaultStudyVoices[key.split('.')[1]] ||
        key === 'vinylThickness' && value === defaultVinylThickness ||
        key === 'vinylRotation' && value === true || key === 'vinylEffect' && value === 'off' ||
        key === 'progressMotion' && value === defaultProgressMotion ||
        key === 'neteaseQuality' && value === 'standard' || key === 'qqMusicQuality' && value === 'auto' ||
        key === 'downloadFormat' && value === 'm4a' ||
        key.startsWith('coverPresentation.') && value === defaultCoverPresentation[key.split('.')[1]] ||
        key.startsWith('inspiration.') && (key === 'inspiration.style' ? value === 'horizontal' : equal(value, defaultEffect)) ||
        key === 'accent' && value === 'bilibili' || key === 'coverGlowStrength' && value === defaultGlowStrength || key === 'fontWeight' && value === 400 ||
        key === 'taskbarLyrics' && value === false ||
        key === 'desktopLyrics' && value === false ||
        key === 'desktopLyricsScale' && value === defaultDesktopLyricsScale ||
        key === 'desktopLyricsLocked' && value === defaultDesktopLyricsLocked ||
        key === 'desktopLyricsLines' && value === defaultDesktopLyricsLines ||
        key === 'desktopLyricsColor' && value === defaultDesktopLyricsColor ||
        key === 'desktopLyricsOpacity' && value === defaultDesktopLyricsOpacity ||
        key.startsWith('playlistSections.') && defaultPlaylistSections[key.split('.')[1]] === value ||
        key.startsWith('pageFonts.') && !Object.keys(value).length || inheritsRefresh || flatEqualizer);
    if (baseline === null || implicitDefault) {
      if (!seed || records.has(key)) continue;
    } else if (equal(baseline[key], value)) continue;
    clock = Math.max(now, clock + 1);
    records.set(key, { key, at: clock, by: document.device, value });
  }
  return { ...document, clock, ...splitSettingsRecords(records) };
}
export function mergeSettingsRecords(documents) {
  const records = new Map();
  for (const document of documents) for (const record of settingsRecords(document)) {
    const old = records.get(record.key);
    if (!old || record.at > old.at || record.at === old.at && record.by > old.by) records.set(record.key, record);
    else if (record.at === old.at && record.by === old.by && !equal(record.value, old.value)) throw new Error('设置同步记录冲突');
  }
  return splitSettingsRecords(records);
}

function settingsRecords(document) {
  return Object.keys(recordFields).flatMap(group => document[group]?.records || []);
}

function splitSettingsRecords(records) {
  const sorted = [...records.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'));
  const byGroup = Object.entries(recordFields).map(([group, allowed]) =>
    [group, sorted.filter(record => Object.hasOwn(allowed, record.key))]);
  return {
    ...Object.fromEntries(byGroup.filter(([group, entries]) => group === 'settings' || entries.length)
      .map(([group, entries]) => [group, { version: 1, records: entries }])),
  };
}
export function materializeSettings(document, current) {
  return checkedSettings({ ...current, ...Object.fromEntries(settingsRecords(document).map(record => [record.key, record.value])) });
}
