import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { defaultLyricAppearance } from '../shared/lyric-appearance.mjs';
import { defaultBottomBarButtons } from '../shared/bottom-bar.mjs';

import { defaultPageShortcuts, normalizePageScale } from '../shared/page-shortcuts.mjs';
const { createUiSettingsStore, normalizeFontScale, normalizePopupTiming, normalizePlaylistDisplay, normalizeTrackIndicators } = createRequire(import.meta.url)('../electron/ui-settings-store.cjs');

test('update mode defaults to manual and persists only boolean preferences', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal((await store.snapshot()).autoUpdate, false);
  await fs.writeFile(file, JSON.stringify({ autoUpdate: 'true' }));
  assert.equal((await store.snapshot()).autoUpdate, false);
  assert.equal(await store.saveAutoUpdate(true), true);
  await assert.rejects(store.saveAutoUpdate('false'), /更新方式/);
  assert.equal((await createUiSettingsStore(file).snapshot()).autoUpdate, true);
}));

test('bottom bar preferences migrate older settings and merge independent edits', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ bottomBarButtons: { trim: true, comments: 0 } }));
  const base = { ...defaultBottomBarButtons, trim: true };
  assert.deepEqual((await store.snapshot()).bottomBarButtons, base);
  await Promise.all([store.saveBottomBarButtons({ ...base, lyricOptions: true }, base),
    store.saveBottomBarButtons({ ...base, comments: false }, base)]);
  const saved = (await createUiSettingsStore(file).snapshot()).bottomBarButtons;
  assert.deepEqual(saved, { ...base, lyricOptions: true, comments: false });
  await assert.rejects(store.saveBottomBarButtons({ ...saved, comments: 0 }), /底栏按钮/);
}));

test('lyric appearance persists the imported photo and merges independent changes', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const { lyricAppearance } = await store.snapshot();
  const image = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==';
  assert.deepEqual(lyricAppearance, defaultLyricAppearance);
  await Promise.all([store.saveLyricAppearance({ ...lyricAppearance, image, style: 'custom' }, lyricAppearance),
    store.saveLyricAppearance({ ...lyricAppearance, blur: 19 }, lyricAppearance)]);
  const saved = (await createUiSettingsStore(file).snapshot()).lyricAppearance;
  assert.deepEqual(saved, { ...lyricAppearance, image, style: 'custom', blur: 19 });
  await assert.rejects(store.saveLyricAppearance({ ...saved, image: 'data:image/png;base64,abc' }, saved));
  await assert.rejects(store.saveLyricAppearance({ ...saved, brightness: '110' }, saved));
  await store.saveLyricAppearance({ ...saved, image: '' }, saved);
  assert.deepEqual((await store.snapshot()).lyricAppearance, { ...saved, image: '' });
}));

test('platform accent survives reopening and rejects invalid preferences', () => fixture(async file => {
  const ui = createUiSettingsStore(file);
  assert.equal((await ui.snapshot()).accent, 'bilibili');
  for (const accent of ['qqmusic', 'douyin', 'netease', 'bilibili']) {
    await ui.saveAccent(accent);
    assert.equal((await createUiSettingsStore(file).snapshot()).accent, accent);
  }
  await assert.rejects(ui.saveAccent('other'));
  await ui.saveSynced({ accent: 'douyin' });
  assert.equal((await ui.snapshot()).accent, 'douyin');
  await fs.writeFile(file, JSON.stringify({ accent: '#fff' }));
  assert.equal((await ui.snapshot()).accent, 'bilibili');
}));

test('page font changes merge across simultaneous fields and a reset survives reopening', () => fixture(async file => {
  const ui = createUiSettingsStore(file);
  const { pageFonts, fontWeight } = await ui.snapshot();
  assert.equal(fontWeight, 400);
  assert.deepEqual(pageFonts.study, {});
  await Promise.all([ui.saveFontWeight(600), ui.savePageFonts({ study: { weight: 700 } }, pageFonts),
    ui.savePageFonts({ study: { scale: 1.15 }, popup: { family: 'SimSun' } }, pageFonts)]);
  const saved = await createUiSettingsStore(file).snapshot();
  assert.deepEqual(saved.pageFonts.study, { weight: 700, scale: 1.15 });
  assert.deepEqual(saved.pageFonts.popup, { family: 'SimSun' });
  assert.equal(saved.fontWeight, 600);
  await assert.rejects(ui.saveFontWeight(425));
  await assert.rejects(ui.savePageFonts({ bad: {} }));
  await assert.rejects(ui.savePageFonts({ lyrics: { weight: '600' } }));
  await ui.savePageFonts({ study: {} }, saved.pageFonts);
  const reset = await createUiSettingsStore(file).snapshot();
  assert.deepEqual(reset.pageFonts.study, {});
  assert.deepEqual(reset.pageFonts.popup, saved.pageFonts.popup);
}));

test('track dividers default on, persist across restarts and accept only a boolean', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal((await store.snapshot()).trackDividers, true);
  await fs.writeFile(file, JSON.stringify({ trackDividers: 'false', fontScale: 1.2 }));
  assert.equal((await store.snapshot()).trackDividers, true);
  assert.equal(await store.saveTrackDividers(false), false);
  await assert.rejects(store.saveTrackDividers(1), /分隔线/);
  const reopened = createUiSettingsStore(file);
  assert.equal((await reopened.snapshot()).trackDividers, false);
  assert.equal(await reopened.loadFontScale(), 1.2);
  await reopened.saveSynced({ trackDividers: true });
  assert.equal((await store.snapshot()).trackDividers, true);
}));

test('study voice choices persist per language and concurrent edits keep both choices', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const { studyVoices } = await store.snapshot();
  assert.deepEqual(studyVoices, { ja: 'natural', en: 'natural' });
  const english = 'system:en-US:Microsoft Zira Desktop';
  await Promise.all([store.saveStudyVoices({ ...studyVoices, ja: 'warm' }, studyVoices),
    store.saveStudyVoices({ ...studyVoices, en: english }, studyVoices)]);
  assert.deepEqual((await createUiSettingsStore(file).snapshot()).studyVoices, { ja: 'warm', en: english });
  await assert.rejects(store.saveStudyVoices({ ja: english, en: english }));
  await fs.writeFile(file, JSON.stringify({ studyVoices: { ja: 'invalid', en: english } }));
  assert.deepEqual((await store.snapshot()).studyVoices, { ja: 'natural', en: english });
}));

test('cover glow defaults on for every page, recovers invalid fields and persists individual changes', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const defaults = { playlist: true, history: true, netease: true, qqmusic: true, lyrics: true, study: true, inspiration: true, popup: true };
  assert.deepEqual((await store.snapshot()).coverGlow, defaults);
  await fs.writeFile(file, JSON.stringify({ coverGlow: { popup: false, lyrics: 'false', unexpected: 'x' } }));
  assert.deepEqual((await store.snapshot()).coverGlow, { ...defaults, popup: false });
  await assert.rejects(store.saveCoverGlow({ ...defaults, study: 0 }), /封面光晕/);
  const edited = { ...defaults, lyrics: false, inspiration: false };
  await store.saveCoverGlow(edited);
  const reopened = createUiSettingsStore(file);
  assert.deepEqual((await reopened.snapshot()).coverGlow, edited);
  await reopened.saveSynced({ coverGlow: { ...edited, study: false } });
  assert.deepEqual((await store.snapshot()).coverGlow, { ...edited, study: false });
}));

test('glow strength persists independently from the page switches and rejects invalid percentages', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal((await store.snapshot()).coverGlowStrength, 100);
  await fs.writeFile(file, JSON.stringify({ coverGlowStrength: -1, coverGlow: { lyrics: false } }));
  const { coverGlow, coverGlowStrength } = await store.snapshot();
  assert.equal(coverGlowStrength, 100);
  for (const strength of [0, 63, 200]) {
    assert.equal(await store.saveCoverGlowStrength(strength), strength);
    const reopened = await createUiSettingsStore(file).snapshot();
    assert.equal(reopened.coverGlowStrength, strength);
    assert.deepEqual(reopened.coverGlow, coverGlow);
  }
  for (const invalid of [-1, 201, 99.5, '0', null, NaN, Infinity, true]) {
    await assert.rejects(store.saveCoverGlowStrength(invalid), /光晕强度/);
  }
  assert.equal((await store.snapshot()).coverGlowStrength, 200);
  await store.saveSynced({ coverGlowStrength: 0 });
  await store.saveCoverGlow({ ...coverGlow, study: false });
  assert.equal((await store.snapshot()).coverGlowStrength, 0);
}));

test('popup theme defaults to the system and accepts synced changes', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.2 }));
  assert.equal(await store.loadTaskbarPopupTheme(), 'system');
  await Promise.all([store.saveTaskbarPopupTheme('dark'), store.saveSynced({ fontScale: 1.1, taskbarPopupTheme: 'light' })]);
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadTaskbarPopupTheme(), 'light');
  await assert.rejects(store.saveTaskbarPopupTheme('auto'), /无效/);
  assert.equal(await reopened.loadTaskbarPopupTheme(), 'light');
  await store.saveTaskbarPopupTheme('app');
  assert.equal(await reopened.loadTaskbarPopupTheme(), 'app');
}));

test('taskbar playlist visibility defaults to all and persists independently of synced settings', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.2 }));
  assert.deepEqual(await store.loadTaskbarHiddenPlaylists(), []);
  await store.saveTaskbarHiddenPlaylists(['favorites', 'netease:123', 'favorites']);
  await store.saveSynced({ fontScale: 1.1 });
  const reopened = createUiSettingsStore(file);
  assert.deepEqual(await reopened.loadTaskbarHiddenPlaylists(), ['favorites', 'netease:123']);
  await assert.rejects(store.saveTaskbarHiddenPlaylists(['bad:id']));
  assert.deepEqual(await reopened.loadTaskbarHiddenPlaylists(), ['favorites', 'netease:123']);
  await store.saveTaskbarHiddenPlaylists([]);
  assert.deepEqual(await reopened.loadTaskbarHiddenPlaylists(), []);
}));

test('desktop lyrics size defaults to the lyric-page scale and persists independently', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadDesktopLyricsScale(), 1.2);
  await Promise.all([store.saveDesktopLyricsScale(1.5), store.saveDesktopLyrics(false)]);
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadDesktopLyricsScale(), 1.5);
  assert.equal(await reopened.loadDesktopLyrics(), false);
  await store.saveSynced({ desktopLyricsScale: 0.8 });
  assert.equal(await reopened.loadDesktopLyricsScale(), 0.8);
  for (const value of [0.7, 1.51, 1.8, '1.2', null, NaN, Infinity, true]) {
    await assert.rejects(store.saveDesktopLyricsScale(value), /桌面歌词大小/);
  }
  assert.equal(await reopened.loadDesktopLyricsScale(), 0.8);
}));

test('reorder animation defaults on, migrates old preferences and persists off independently', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadReorderAnimation(), true);
  for (const value of [undefined, null, 'false', 0, {}]) {
    await fs.writeFile(file, JSON.stringify({ fontScale: 1.2, reorderAnimation: value }));
    assert.equal(await store.loadReorderAnimation(), true);
  }
  await Promise.all([store.saveReorderAnimation(false), store.savePageScale(1.1), store.saveTrackLocateSelection(true)]);
  const restored = createUiSettingsStore(file);
  assert.equal(await restored.loadReorderAnimation(), false);
  assert.equal(await restored.loadPageScale(), 1.1);
  assert.equal(await restored.loadTrackLocateSelection(), true);
  const before = await fs.readFile(file, 'utf8');
  for (const value of [undefined, null, 'false', 0, [], {}]) await assert.rejects(store.saveReorderAnimation(value));
  assert.equal(await fs.readFile(file, 'utf8'), before);
  await fs.rename(file, `${file}.preserved`);
  await fs.mkdir(file);
  await assert.rejects(store.saveReorderAnimation(true));
  await fs.rmdir(file);
  await fs.rename(`${file}.preserved`, file);
  assert.equal(await restored.loadReorderAnimation(), false);
  await store.saveReorderAnimation(true);
  assert.equal(await restored.loadReorderAnimation(), true);
}));

test('recent playlist ordering defaults off and accepts synced changes', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadRecentPlaylistsFirst(), false);
  await Promise.all([store.saveRecentPlaylistsFirst(true), store.saveSynced({ recentPlaylistsFirst: false, fontScale: 1.1 })]);
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadRecentPlaylistsFirst(), false);
  assert.equal(await reopened.loadFontScale(), 1.1);
  await reopened.saveRecentPlaylistsFirst(true);
  assert.equal(await store.loadRecentPlaylistsFirst(), true);
}));

test('automatic skipping defaults off and persists after saving', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadSkipUnavailable(), false);
  await store.saveSkipUnavailable(true);
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadSkipUnavailable(), true);
  await assert.rejects(reopened.saveSkipUnavailable('true'), /无效/);
}));

test('global shortcuts migrate defaults, persist disabled and unassigned keys, and survive unrelated concurrent saves', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const defaults = await store.loadGlobalShortcuts();
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.bindings.toggle, 'Ctrl+Alt+Space');
  await fs.writeFile(file, JSON.stringify({ fontFamily: 'SimSun', popupTiming: { enabled: false } }));
  assert.deepEqual(await store.loadGlobalShortcuts(), defaults);
  assert.deepEqual((await store.snapshot()).pageShortcuts, defaultPageShortcuts);
  const next = { enabled: false, bindings: { ...defaults.bindings, toggle: 'Ctrl+Shift+F8', mute: '' } };
  const pageShortcuts = { zoomIn: 'Ctrl+Shift+F9', zoomOut: '' };
  await Promise.all([store.saveGlobalShortcuts(next), store.savePageScale(1.2), store.saveFontScale(1.1), store.savePageShortcuts(pageShortcuts)]);
  const reopened = createUiSettingsStore(file);
  assert.deepEqual(await reopened.loadGlobalShortcuts(), next);
  assert.equal(await reopened.loadFontFamily(), 'SimSun');
  assert.equal(await reopened.loadPageScale(), 1.2);
  assert.equal((await reopened.loadPopupTiming()).enabled, false);
  await assert.rejects(store.saveGlobalShortcuts({ ...next, bindings: { ...next.bindings, next: next.bindings.previous } }), /重复/);
  assert.deepEqual(await reopened.loadGlobalShortcuts(), next);
  await assert.rejects(store.savePageShortcuts({ ...pageShortcuts, zoomOut: pageShortcuts.zoomIn }), /无效/);
  assert.deepEqual((await reopened.snapshot()).pageShortcuts, pageShortcuts);
}));

test('NetEase refresh interval defaults to 30 minutes, supports disabling, clamps and preserves other preferences', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadNeteaseRefreshMinutes(), 30);
  await Promise.all([store.saveNeteaseRefreshMinutes(45), store.savePageScale(1.2)]);
  assert.equal(await createUiSettingsStore(file).loadNeteaseRefreshMinutes(), 45);
  assert.equal(await store.loadPageScale(), 1.2);
  assert.equal(await store.saveNeteaseRefreshMinutes(0), 0);
  assert.equal(await createUiSettingsStore(file).loadNeteaseRefreshMinutes(), 0);
  assert.equal(await store.saveNeteaseRefreshMinutes(0.2), 1);
  assert.equal(await store.saveNeteaseRefreshMinutes(9999), 1440);
  for (const value of [null, '30', NaN, Infinity, -1]) await assert.rejects(store.saveNeteaseRefreshMinutes(value));
  await fs.writeFile(file, JSON.stringify({ neteaseRefreshMinutes: 'bad', pageScale: 1.1 }));
  assert.equal(await store.loadNeteaseRefreshMinutes(), 30);
  assert.equal(await store.loadPageScale(), 1.1);
}));

test('QQ Music inherits the old shared refresh interval and then saves independently', () => fixture(async file => {
  await fs.writeFile(file, JSON.stringify({ neteaseRefreshMinutes: 0 }));
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadQQMusicRefreshMinutes(), 0);
  await store.saveNeteaseRefreshMinutes(45);
  assert.equal(await createUiSettingsStore(file).loadQQMusicRefreshMinutes(), 0);
  await store.saveQQMusicRefreshMinutes(10);
  assert.equal(await createUiSettingsStore(file).loadQQMusicRefreshMinutes(), 10);
  assert.equal(await store.loadNeteaseRefreshMinutes(), 45);
  await assert.rejects(store.saveQQMusicRefreshMinutes(1441), /无效/);
}));

async function fixture(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-ui-settings-'));
  const file = path.join(directory, 'ui-settings.json');
  try { await run(file); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('font scale persists and is clamped to the supported range', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadFontScale(), 1);
  assert.equal(await store.saveFontScale(1.2), 1.2);
  assert.equal(await createUiSettingsStore(file).loadFontScale(), 1.2);
  assert.equal(normalizeFontScale(2), 1.3);
  assert.equal(normalizeFontScale(0.2), 0.8);
  assert.equal(normalizeFontScale('1.1'), 1);
}));

test('font family migrates defaults, persists independently, resets and rejects invalid names', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadFontFamily(), '');
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.2, webTheme: 'dark' }));
  assert.equal(await store.loadFontFamily(), '');
  await Promise.all([store.saveFontFamily('  宋体  '), store.savePageScale(1.4), store.saveFontScale(1.1)]);
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadFontFamily(), '宋体');
  assert.equal(await reopened.loadFontScale(), 1.1);
  assert.equal(await reopened.loadPageScale(), 1.4);
  assert.equal(await reopened.loadWebTheme(), 'dark');
  for (const value of [null, 1, {}, 'a'.repeat(129), 'bad\nfont', 'bad\u0000font']) {
    await assert.rejects(store.saveFontFamily(value));
    assert.equal(await reopened.loadFontFamily(), '宋体');
  }
  assert.equal(await store.saveFontFamily(''), '');
  assert.equal(await reopened.loadFontFamily(), '');
  await fs.writeFile(file, JSON.stringify({ fontFamily: ['SimSun'], fontScale: 1.2 }));
  assert.equal(await reopened.loadFontFamily(), '');
  assert.equal(await reopened.loadFontScale(), 1.2);
  await fs.writeFile(file, '{bad');
  assert.equal(await reopened.loadFontFamily(), '');
}));

test('rapid font changes flush in order and corrupt data falls back to default', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const saves = Array.from({ length: 12 }, (_, index) => store.saveFontScale(0.85 + index * 0.025));
  await store.flush();
  await Promise.all(saves);
  assert.equal(await createUiSettingsStore(file).loadFontScale(), 1.13);
  await fs.writeFile(file, '{invalid', 'utf8');
  assert.equal(await store.loadFontScale(), 1);
}));

test('web appearance defaults to follow app and saves independently from font scale', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadWebTheme(), 'app');
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.25 }), 'utf8');
  assert.equal(await store.loadWebTheme(), 'app', 'old font-only files remain compatible');
  await Promise.all([store.saveWebTheme('dark'), store.saveFontScale(1.1), store.saveWebTheme('light')]);
  await store.flush();
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadWebTheme(), 'light');
  assert.equal(await reopened.loadFontScale(), 1.1);
  await assert.rejects(store.saveWebTheme('invalid'));
  assert.equal(await reopened.loadWebTheme(), 'light');
  await store.saveWebTheme('app');
  assert.equal(await reopened.loadWebTheme(), 'app');
}));

test('page scale persists independently, normalizes invalid values and migrates old settings', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadPageScale(), 1);
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.25, webTheme: 'dark' }), 'utf8');
  assert.equal(await store.loadPageScale(), 1);
  await Promise.all([store.savePageScale(0.8), store.saveFontScale(1.1), store.saveWebTheme('light'), store.savePageScale(1.45)]);
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadPageScale(), 1.45);
  assert.equal(await reopened.loadFontScale(), 1.1);
  assert.equal(await reopened.loadWebTheme(), 'light');
  for (const input of [undefined, null, '1.2', NaN, Infinity]) assert.equal(normalizePageScale(input), 1);
  assert.equal(normalizePageScale(0.1), 0.75);
  assert.equal(normalizePageScale(9), 1.5);
  await fs.writeFile(file, '{invalid', 'utf8');
  assert.equal(await reopened.loadPageScale(), 1);
}));

test('popup timing and download directory persist independently of all existing preferences', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.deepEqual(await store.loadPopupTiming(), { enabled: true, showDelay: 60, hideDelay: 260 });
  assert.equal(await store.loadDownloadsDirectory(), null);
  const folder = path.join(path.dirname(file), 'songs');
  await Promise.all([
    store.savePopupTiming({ showDelay: 300, hideDelay: 1000 }), store.saveDownloadsDirectory(folder),
    store.saveFontScale(1.2), store.savePageScale(1.4), store.saveWebTheme('dark'),
  ]);
  const reopened = createUiSettingsStore(file);
  assert.deepEqual(await reopened.loadPopupTiming(), { enabled: true, showDelay: 300, hideDelay: 1000 });
  assert.equal(await reopened.loadDownloadsDirectory(), folder);
  assert.equal(await reopened.loadFontScale(), 1.2);
  assert.equal(await reopened.loadPageScale(), 1.4);
  assert.equal(await reopened.loadWebTheme(), 'dark');
  await assert.rejects(store.saveDownloadsDirectory('../relative'));
  assert.deepEqual(normalizePopupTiming({ showDelay: -50, hideDelay: 9000 }), { enabled: true, showDelay: 0, hideDelay: 5000 });
  assert.deepEqual(normalizePopupTiming({ showDelay: '100', hideDelay: NaN }), { enabled: true, showDelay: 60, hideDelay: 260 });
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.1 }));
  assert.deepEqual(await reopened.loadPopupTiming(), { enabled: true, showDelay: 60, hideDelay: 260 });
  assert.equal(await reopened.loadDownloadsDirectory(), null);
}));

test('popup enabled defaults on for old settings and persists off without losing delays or unrelated settings', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ popupTiming: { showDelay: 700, hideDelay: 1400 }, fontScale: 1.2 }));
  assert.deepEqual(await store.loadPopupTiming(), { enabled: true, showDelay: 700, hideDelay: 1400 });
  for (const enabled of [null, undefined, 'false', 0, 1]) {
    assert.equal(normalizePopupTiming({ enabled }).enabled, true);
  }
  const disabled = { enabled: false, showDelay: 700, hideDelay: 1400 };
  await Promise.all([store.savePopupTiming(disabled), store.saveWebTheme('dark')]);
  const reopened = createUiSettingsStore(file);
  assert.deepEqual(await reopened.loadPopupTiming(), disabled);
  assert.equal(await reopened.loadFontScale(), 1.2);
  assert.equal(await reopened.loadWebTheme(), 'dark');
  const enabled = { ...disabled, enabled: true };
  assert.deepEqual(await reopened.savePopupTiming(enabled), enabled);
  assert.deepEqual(await createUiSettingsStore(file).loadPopupTiming(), enabled);
}));

test('online sidebar sections default to both, remember hidden order and reject invalid providers', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.deepEqual((await store.snapshot()).playlistSections, { netease: true, qqmusic: true, first: 'netease' });
  const hidden = { netease: false, qqmusic: false, first: 'qqmusic' };
  await store.savePlaylistSections(hidden);
  await assert.rejects(store.savePlaylistSections({ ...hidden, first: 'other' }));
  assert.deepEqual((await createUiSettingsStore(file).snapshot()).playlistSections, hidden);
  await fs.writeFile(file, JSON.stringify({ playlistSections: { netease: false, first: 'other' } }));
  assert.deepEqual((await store.snapshot()).playlistSections, { netease: false, qqmusic: true, first: 'netease' });
}));

test('playlist display preserves existing defaults and normalizes old or malformed settings independently', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const defaults = { local: 'list', netease: 'tile' };
  assert.deepEqual(await store.loadPlaylistDisplay(), defaults);
  await fs.writeFile(file, JSON.stringify({ fontScale: 1.2, webTheme: 'dark' }));
  assert.deepEqual(await store.loadPlaylistDisplay(), defaults);
  for (const value of [null, undefined, 1, 'tile', [], { local: 'grid', netease: false }]) {
    assert.deepEqual(normalizePlaylistDisplay(value), defaults);
  }
  await fs.writeFile(file, JSON.stringify({ playlistDisplay: { local: 'tile', netease: 'invalid' } }));
  assert.deepEqual(await store.loadPlaylistDisplay(), { local: 'tile', netease: 'tile' });
  await fs.writeFile(file, JSON.stringify({ playlistDisplay: { local: 'invalid', netease: 'list' } }));
  assert.deepEqual(await store.loadPlaylistDisplay(), { local: 'list', netease: 'list' });
  await fs.writeFile(file, '{invalid');
  assert.deepEqual(await store.loadPlaylistDisplay(), defaults);
}));

test('playlist display survives reload, rejects invalid saves and preserves concurrent unrelated preferences', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const folder = path.join(path.dirname(file), 'songs');
  await Promise.all([
    store.savePlaylistDisplay({ local: 'tile', netease: 'tile' }),
    store.saveFontScale(1.2), store.savePageScale(1.4), store.saveWebTheme('dark'),
    store.saveDownloadsDirectory(folder), store.savePopupTiming({ showDelay: 300, hideDelay: 1000 }),
    store.savePlaylistDisplay({ local: 'tile', netease: 'list' }),
  ]);
  const reopened = createUiSettingsStore(file);
  assert.deepEqual(await reopened.loadPlaylistDisplay(), { local: 'tile', netease: 'list' });
  assert.equal(await reopened.loadFontScale(), 1.2);
  assert.equal(await reopened.loadPageScale(), 1.4);
  assert.equal(await reopened.loadWebTheme(), 'dark');
  assert.equal(await reopened.loadDownloadsDirectory(), folder);
  assert.deepEqual(await reopened.loadPopupTiming(), { enabled: true, showDelay: 300, hideDelay: 1000 });
  const before = await fs.readFile(file, 'utf8');
  for (const value of [null, undefined, 'tile', {}, { local: 'list' }, { netease: 'tile' },
    { local: 'grid', netease: 'list' }, { local: 'tile', netease: false }]) {
    await assert.rejects(store.savePlaylistDisplay(value));
  }
  assert.equal(await fs.readFile(file, 'utf8'), before);
  await store.savePlaylistDisplay({ local: 'list', netease: 'list' });
  assert.deepEqual(await reopened.loadPlaylistDisplay(), { local: 'list', netease: 'list' });
}));

test('cover list, cover tiles and coverless minimal settings persist independently in every combination', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  for (const local of ['list', 'tile', 'minimal']) {
    for (const netease of ['list', 'tile', 'minimal']) {
      const value = { local, netease };
      assert.deepEqual(normalizePlaylistDisplay(value), value);
      assert.deepEqual(await store.savePlaylistDisplay(value), value);
      assert.deepEqual(await createUiSettingsStore(file).loadPlaylistDisplay(), value);
    }
  }
  assert.deepEqual(normalizePlaylistDisplay({ local: 'minimal', netease: 'invalid' }), { local: 'minimal', netease: 'tile' });
  assert.deepEqual(normalizePlaylistDisplay({ local: null, netease: 'minimal' }), { local: 'list', netease: 'minimal' });
  await Promise.all([store.savePlaylistDisplay({ local: 'minimal', netease: 'list' }), store.saveFontScale(1.15),
    store.saveWebTheme('dark'), store.saveTrackIndicators({ source: false, download: true })]);
  assert.deepEqual(await store.loadPlaylistDisplay(), { local: 'minimal', netease: 'list' });
  assert.equal(await store.loadFontScale(), 1.15);
  assert.equal(await store.loadWebTheme(), 'dark');
  assert.deepEqual(await store.loadTrackIndicators(), { source: false, download: true });
}));

test('song indicators default on, migrate older files and normalize each flag independently', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  const defaults = { source: true, download: true };
  assert.deepEqual(await store.loadTrackIndicators(), defaults);
  await fs.writeFile(file, JSON.stringify({ playlistDisplay: { local: 'tile', netease: 'list' } }));
  assert.deepEqual(await store.loadTrackIndicators(), defaults);
  for (const value of [undefined, null, [], 'off', { source: 'false', download: 0 }]) {
    assert.deepEqual(normalizeTrackIndicators(value), defaults);
  }
  await fs.writeFile(file, JSON.stringify({ trackIndicators: { source: false, download: 'false' } }));
  assert.deepEqual(await store.loadTrackIndicators(), { source: false, download: true });
  await fs.writeFile(file, '{invalid');
  assert.deepEqual(await store.loadTrackIndicators(), defaults);
}));

test('independent song indicators survive concurrent saves, reload, validation failure and disk failure', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await Promise.all([
    store.saveTrackIndicators({ source: false, download: true }), store.saveFontScale(1.2),
    store.savePlaylistDisplay({ local: 'tile', netease: 'list' }), store.saveWebTheme('dark'),
    store.saveTrackIndicators({ source: false, download: false }),
  ]);
  const reopened = createUiSettingsStore(file);
  assert.deepEqual(await reopened.loadTrackIndicators(), { source: false, download: false });
  assert.equal(await reopened.loadFontScale(), 1.2);
  assert.equal(await reopened.loadWebTheme(), 'dark');
  assert.deepEqual(await reopened.loadPlaylistDisplay(), { local: 'tile', netease: 'list' });
  const before = await fs.readFile(file, 'utf8');
  for (const value of [null, false, {}, { source: true }, { source: false, download: 'true' }]) {
    await assert.rejects(store.saveTrackIndicators(value));
  }
  assert.equal(await fs.readFile(file, 'utf8'), before);
  await store.saveTrackIndicators({ source: true, download: false });
  assert.deepEqual(await reopened.loadTrackIndicators(), { source: true, download: false });
  await fs.rename(file, `${file}.preserved`);
  await fs.mkdir(file);
  await assert.rejects(store.saveTrackIndicators({ source: true, download: true }));
  await fs.rmdir(file);
  await fs.rename(`${file}.preserved`, file);
  assert.deepEqual(await reopened.loadTrackIndicators(), { source: true, download: false });
}));

test('track location defaults to not selecting and migrates old or malformed settings', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  assert.equal(await store.loadTrackLocateSelection(), false);
  for (const value of [undefined, null, 'true', 1, false]) {
    await fs.writeFile(file, JSON.stringify({ fontScale: 1.2, selectOnTrackLocate: value }));
    assert.equal(await store.loadTrackLocateSelection(), false);
    assert.equal(await store.loadFontScale(), 1.2);
  }
  await fs.writeFile(file, '{invalid');
  assert.equal(await store.loadTrackLocateSelection(), false);
}));

test('playlist action buttons keep labels by default and persist the icon-only choice', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ playlistDisplay: { local: 'minimal', netease: 'list' } }));
  assert.equal(await store.loadPlaylistIconButtons(), false);
  await store.savePlaylistIconButtons(true);
  await assert.rejects(store.savePlaylistIconButtons('false'));
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadPlaylistIconButtons(), true);
  assert.deepEqual(await reopened.loadPlaylistDisplay(), { local: 'minimal', netease: 'list' });
  await reopened.savePlaylistIconButtons(false);
  assert.equal(await store.loadPlaylistIconButtons(), false);
}));

test('NetEase playlists default to pagination and remember the whole-playlist view independently', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await fs.writeFile(file, JSON.stringify({ playlistIconButtons: true }));
  assert.equal(await store.loadNeteaseFullPlaylist(), false);
  await store.saveNeteaseFullPlaylist(true);
  assert.equal(await store.loadShufflePlaylistTracks(), false);
  await store.saveShufflePlaylistTracks(true);
  await assert.rejects(store.saveShufflePlaylistTracks('true'));
  await assert.rejects(store.saveNeteaseFullPlaylist('false'));
  const reopened = createUiSettingsStore(file);
  assert.equal(await reopened.loadNeteaseFullPlaylist(), true);
  assert.equal(await reopened.loadPlaylistIconButtons(), true);
  await reopened.saveNeteaseFullPlaylist(false);
  assert.equal(await store.loadNeteaseFullPlaylist(), false);
  assert.equal(await reopened.loadShufflePlaylistTracks(), true);
  await reopened.saveShufflePlaylistTracks(false);
  assert.equal(await store.loadShufflePlaylistTracks(), false);
}));

test('track location selection persists independently and rejects invalid or failed writes', () => fixture(async file => {
  const store = createUiSettingsStore(file);
  await Promise.all([store.saveTrackLocateSelection(true), store.savePlaylistDisplay({ local: 'list', netease: 'minimal' }),
    store.saveFontScale(1.2), store.saveTrackIndicators({ source: false, download: true })]);
  await store.flush();
  const restored = createUiSettingsStore(file);
  assert.equal(await restored.loadTrackLocateSelection(), true);
  assert.deepEqual(await restored.loadPlaylistDisplay(), { local: 'list', netease: 'minimal' });
  assert.deepEqual(await restored.loadTrackIndicators(), { source: false, download: true });
  assert.equal(await restored.loadFontScale(), 1.2);
  const before = await fs.readFile(file, 'utf8');
  for (const value of [undefined, null, 'true', 0, {}, []]) await assert.rejects(store.saveTrackLocateSelection(value));
  assert.equal(await fs.readFile(file, 'utf8'), before);
  await fs.rename(file, `${file}.preserved`);
  await fs.mkdir(file);
  await assert.rejects(store.saveTrackLocateSelection(false));
  await fs.rmdir(file);
  await fs.rename(`${file}.preserved`, file);
  assert.equal(await restored.loadTrackLocateSelection(), true);
  await Promise.all([store.saveTrackLocateSelection(false), store.saveWebTheme('dark'), store.savePageScale(1.1)]);
  assert.equal(await restored.loadTrackLocateSelection(), false);
  assert.equal(await restored.loadWebTheme(), 'dark');
  assert.equal(await restored.loadPageScale(), 1.1);
}));
