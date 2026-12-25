import { normalizeCoverPresentation } from '../shared/cover-presentation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkedSettings, captureSettingsEdits, materializeSettings, portableSettings } from '../shared/settings-sync.mjs';
import { checkedSyncDocument, emptySyncDocument, mergeSyncDocuments } from '../shared/library-sync.mjs';
import { portablePlayback } from '../shared/playback-sync.mjs';
import { normalizeInspiration } from '../shared/inspiration.mjs';
import { filterSyncDocument, normalizeSyncCategories } from '../shared/sync-categories.mjs';
import { normalizeCoverGlow } from '../shared/cover-glow.mjs';
import { defaultLyricAppearance } from '../shared/lyric-appearance.mjs';
import { defaultWallpaperTheme } from '../shared/wallpaper-theme.mjs';
import { defaultPageShortcuts } from '../shared/page-shortcuts.mjs';
const require = createRequire(import.meta.url);
const { createSettingsSyncStore } = require('../electron/settings-sync-store.cjs');
const { createUiSettingsStore } = require('../electron/ui-settings-store.cjs');
const { createAudioSettingsStore } = require('../electron/audio-settings-store.cjs');
const { createAppearanceStore } = require('../electron/appearance-store.cjs');
const { createLibraryStore } = require('../electron/library-store.cjs');
const { createLibrarySync, FOLDER } = require('../electron/library-sync.cjs');
const { createNeteaseVisibilityStore } = require('../electron/netease-visibility-store.cjs');
const { createNeteaseOrderStore } = require('../electron/netease-order-store.cjs');
const A = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const lyricImage = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==';

test('preference allowlist excludes paths, accounts, volume, microphone and playback state', () => {
  const values = portableSettings({ theme: 'dark', volumeLeveling: true, volume: .1, muted: true,
    microphone: 'secret', downloadsDirectory: 'C:\\private', token: 'secret', queue: ['private'],
    trackIndicators: { source: false, download: true, secret: 'private' } });
  assert.deepEqual(values, { theme: 'dark', 'trackIndicators.source': false, 'trackIndicators.download': true, volumeLeveling: true });
  for (const value of [{ volume: .2 }, { fontScale: 99 }, { 'popupTiming.showDelay': -1 }, { fontFamily: '\n' },
    { globalShortcuts: { enabled: true, bindings: { toggle: 'Super+Q' } } }, JSON.parse('{"__proto__":true}'), { toString: true }])
    assert.throws(() => checkedSettings(value));
});

test('field edits converge, same-field ties are deterministic and playlist-only documents remain compatible', () => {
  const base = { theme: 'light', 'popupTiming.showDelay': 60, 'popupTiming.hideDelay': 260 };
  const seed = captureSettingsEdits(emptySyncDocument(A), null, base, 100, true);
  const peer = mergeSyncDocuments(emptySyncDocument(B), [seed]);
  const a = captureSettingsEdits(seed, base, { ...base, theme: 'dark', 'popupTiming.showDelay': 200 }, 200);
  const b = captureSettingsEdits(peer, base, { ...base, theme: 'light', 'popupTiming.hideDelay': 500 }, 200);
  assert.deepEqual(materializeSettings(mergeSyncDocuments(a, [b]), base),
    { theme: 'dark', 'popupTiming.showDelay': 200, 'popupTiming.hideDelay': 500 });
  assert.deepEqual(mergeSyncDocuments(a, [b]).settings, mergeSyncDocuments(b, [a]).settings);
  const tieA = captureSettingsEdits(emptySyncDocument(A), null, { theme: 'dark' }, 100, true);
  const tieB = captureSettingsEdits(emptySyncDocument(B), null, { theme: 'light' }, 100, true);
  assert.equal(materializeSettings(mergeSyncDocuments(tieA, [tieB]), {}).theme, 'light');
  assert.deepEqual(checkedSyncDocument(emptySyncDocument(A)), emptySyncDocument(A));
  assert.deepEqual(mergeSyncDocuments(a, [emptySyncDocument(B)]).settings, a.settings);
  const invalid = structuredClone(a); invalid.settings.records[0].key = 'downloadsDirectory';
  assert.throws(() => checkedSyncDocument(invalid));
  const duplicate = structuredClone(a); duplicate.settings.records.push(duplicate.settings.records[0]);
  assert.throws(() => checkedSyncDocument(duplicate));
});

for (const [key, group, initial, saved] of [
  ['autoUpdate', 'appUpdateSettings', false, true],
  ['shufflePrevious', 'playbackSettings', 'history', 'random'],
  ['trackDividers', 'trackListSettings', true, false],
  ['coverGlow.popup', 'coverGlowSettings', true, false],
  ['bottomBarButtons.comments', 'bottomBarSettings', true, false],
  ['bottomBarButtons.lyricStudy', 'bottomBarSettings', false, true],
  ['coverGlowStrength', 'glowStrengthSettings', 100, 0],
  ['musicMotionStrength', 'musicMotionSettings', 100, 0],
  ['lyricLayout', 'lyricLayoutSettings', 'standard', 'parallel'],
  ['studyVoices.ja', 'studyVoiceSettings', 'natural', 'warm'],
  ['studyVoices.en', 'studyVoiceSettings', 'natural', 'system:en-US:Microsoft Zira'],
  ['vinylThickness', 'vinylThicknessSettings', 52, 32],
  ['vinylEffect', 'vinylEffectSettings', 'off', 'orbit'],
  ['vinylRotation', 'vinylSettings', true, false],
  ['progressMotion', 'progressMotionSettings', 'shine', 'wave'],
  ['neteaseQuality', 'musicQualitySettings', 'standard', 'hires'],
  ['qqMusicQuality', 'musicQualitySettings', 'auto', 'lossless'],
  ['downloadFormat', 'downloadFormatSettings', 'm4a', 'flac'],
  ['coverPresentation.lyrics', 'coverPresentationSettings', 'page', 'screen'],
  ['coverPresentation.video', 'coverPresentationSettings', 'stage', 'page'],
  ['inspiration.style', 'inspirationSettings', 'horizontal', 'diagonal'],
  ['accent', 'accentSettings', 'bilibili', 'douyin'],
  ['desktopLyricsScale', 'extraSettings', 1.2, 1.5],
  ['fontWeight', 'typographySettings', 400, 600],
  ['playlistSections.netease', 'playlistSectionSettings', true, false],
  ['playlistSections.qqmusic', 'playlistSectionSettings', true, false],
  ['playlistSections.first', 'playlistSectionSettings', 'netease', 'qqmusic'],
]) {
  test(`upgrading a synced device adopts an existing ${key} preference before seeding defaults`, () => {
    const baseline = { theme: 'light' };
    const current = { ...baseline, [key]: initial };
    const peer = captureSettingsEdits(emptySyncDocument(A), null, { [key]: saved }, 100, true);
    let local = captureSettingsEdits(emptySyncDocument(B), baseline, current, 200);
    assert.equal(local[group], undefined);
    local = mergeSyncDocuments(local, [peer]);
    local = captureSettingsEdits(local, baseline, current, 200, true);
    assert.equal(materializeSettings(local, current)[key], saved);
    local = captureSettingsEdits(local, { ...current, [key]: saved }, current, 300);
    assert.equal(materializeSettings(mergeSyncDocuments(peer, [local]), current)[key], initial);
  });
}

test('lyric images and adjustments sync independently and are excluded when settings sync is disabled', () => {
  const baseline = { theme: 'light' };
  const defaults = portableSettings({ lyricAppearance: defaultLyricAppearance, ...baseline });
  const image = captureSettingsEdits(emptySyncDocument(A), defaults,
    { ...defaults, 'lyricAppearance.style': 'custom', 'lyricAppearance.image': lyricImage }, 100);
  let local = captureSettingsEdits(emptySyncDocument(B), baseline, defaults, 200);
  assert.equal(local.lyricAppearanceSettings, undefined);
  local = captureSettingsEdits(local, defaults, { ...defaults, 'lyricAppearance.blur': 15, 'lyricAppearance.shade': 80 }, 200);
  const merged = checkedSyncDocument(mergeSyncDocuments(local, [image]));
  assert.deepEqual(materializeSettings(merged, defaults), { ...defaults, 'lyricAppearance.style': 'custom',
    'lyricAppearance.image': lyricImage, 'lyricAppearance.blur': 15, 'lyricAppearance.shade': 80 });
  assert.equal(filterSyncDocument(merged, normalizeSyncCategories({ settings: false })).lyricAppearanceSettings, undefined);
  assert.throws(() => checkedSettings({ 'lyricAppearance.image': 'file:///C:/photo.webp' }));
  assert.throws(() => checkedSettings({ 'lyricAppearance.blur': 37 }));
});

test('Wallpaper sync follows the appearance preferences while the connected installation stays local', () => {
  const baseline = portableSettings({ wallpaperTheme: defaultWallpaperTheme });
  const edited = portableSettings({ wallpaperTheme: { ...defaultWallpaperTheme, enabled: true, blur: 9 },
    wallpaperEngineDirectory: 'D:\\SteamLibrary', wallpaperMedia: { url: 'kilikili-wallpaper://media/example' } });
  assert.deepEqual(edited, { ...baseline, 'wallpaperTheme.enabled': true, 'wallpaperTheme.blur': 9 });
  const local = captureSettingsEdits(emptySyncDocument(A), baseline, edited, 100);
  const other = captureSettingsEdits(emptySyncDocument(B), baseline, { ...baseline, 'wallpaperTheme.shade': 84 }, 200);
  const merged = checkedSyncDocument(mergeSyncDocuments(local, [other]));
  assert.deepEqual(materializeSettings(merged, baseline), { ...edited, 'wallpaperTheme.shade': 84 });
  assert.equal(filterSyncDocument(merged, normalizeSyncCategories({ settings: false })).wallpaperThemeSettings, undefined);
});

test('page shortcut pairs sync as one setting and default bindings on upgrade preserve cloud edits', () => {
  const baseline = { theme: 'light' };
  const defaults = { ...baseline, pageShortcuts: defaultPageShortcuts };
  const saved = { zoomIn: 'Alt+Up', zoomOut: '' };
  const cloud = captureSettingsEdits(emptySyncDocument(A), null, { pageShortcuts: saved }, 100, true);
  const upgraded = captureSettingsEdits(emptySyncDocument(B), baseline, defaults, 200);
  assert.equal(upgraded.pageShortcutSettings, undefined);
  const merged = checkedSyncDocument(mergeSyncDocuments(upgraded, [cloud]));
  assert.deepEqual(materializeSettings(merged, defaults).pageShortcuts, saved);
  assert.equal(filterSyncDocument(merged, normalizeSyncCategories({ settings: false })).pageShortcutSettings, undefined);
  const reset = captureSettingsEdits(merged, { ...baseline, pageShortcuts: saved }, defaults, 300);
  assert.deepEqual(materializeSettings(mergeSyncDocuments(cloud, [reset]), {}).pageShortcuts, defaultPageShortcuts);
  assert.throws(() => checkedSettings({ pageShortcuts: { zoomIn: 'Alt+Up', zoomOut: 'Alt+Up' } }));
});

test('bottom bar choices merge by action and follow the application settings sync switch', () => {
  const base = { 'bottomBarButtons.trim': false, 'bottomBarButtons.favorite': true };
  const first = captureSettingsEdits(emptySyncDocument(A), base, { ...base, 'bottomBarButtons.trim': true }, 100);
  const second = captureSettingsEdits(emptySyncDocument(B), base, { ...base, 'bottomBarButtons.favorite': false }, 100);
  const merged = checkedSyncDocument(mergeSyncDocuments(first, [second]));
  assert.deepEqual(materializeSettings(merged, base), { 'bottomBarButtons.trim': true, 'bottomBarButtons.favorite': false });
  assert.equal(filterSyncDocument(merged, normalizeSyncCategories({ settings: false })).bottomBarSettings, undefined);
});

test('study voice choices merge per language and follow the app settings sync switch', () => {
  const base = { 'studyVoices.ja': 'natural', 'studyVoices.en': 'natural' };
  const japanese = captureSettingsEdits(emptySyncDocument(A), base, { ...base, 'studyVoices.ja': 'warm' }, 10);
  const english = captureSettingsEdits(emptySyncDocument(B), base, { ...base, 'studyVoices.en': 'system:en-US:Microsoft Zira' }, 11);
  const merged = checkedSyncDocument(mergeSyncDocuments(japanese, [english]));
  assert.deepEqual(materializeSettings(merged, base), { 'studyVoices.ja': 'warm', 'studyVoices.en': 'system:en-US:Microsoft Zira' });
  assert.equal(filterSyncDocument(merged, normalizeSyncCategories({ settings: false })).studyVoiceSettings, undefined);
  assert.throws(() => checkedSettings({ 'studyVoices.ja': 'system:en-US:Microsoft Zira' }));
});

test('typography changes in separate pages merge and resetting one leaves the other intact', () => {
  const base = portableSettings({ fontWeight: 400, pageFonts: { study: {}, lyrics: {} } });
  const a = captureSettingsEdits(emptySyncDocument(A), base, { ...base, 'pageFonts.study': { weight: 700 } }, 10);
  const b = captureSettingsEdits(emptySyncDocument(B), base, { ...base, 'pageFonts.lyrics': { family: 'KaiTi' } }, 11);
  const merged = checkedSyncDocument(mergeSyncDocuments(a, [b]));
  const result = materializeSettings(merged, base);
  assert.deepEqual(result, { ...base, 'pageFonts.study': { weight: 700 }, 'pageFonts.lyrics': { family: 'KaiTi' } });
  const reset = captureSettingsEdits(merged, result, { ...result, 'pageFonts.study': {} }, 13);
  assert.deepEqual(materializeSettings(mergeSyncDocuments(a, [reset]), base), { ...base, 'pageFonts.lyrics': { family: 'KaiTi' } });
  assert.throws(() => checkedSettings({ 'pageFonts.study': { unknown: 1 } }));
  assert.throws(() => checkedSettings({ 'pageFonts.unexpected': {} }));
});

test('independent glow settings merge per page and reject unknown fields and invalid values', () => {
  const base = portableSettings({ coverGlow: normalizeCoverGlow(null), coverGlowStrength: 100 });
  const a = captureSettingsEdits(emptySyncDocument(A), base, { ...base, 'coverGlow.playlist': false }, 101);
  const b = captureSettingsEdits(emptySyncDocument(B), base, { ...base, 'coverGlow.lyrics': false, coverGlowStrength: 158 }, 102);
  const merged = checkedSyncDocument(mergeSyncDocuments(a, [b]));
  assert.deepEqual(materializeSettings(merged, base), { ...base, 'coverGlow.playlist': false, 'coverGlow.lyrics': false, coverGlowStrength: 158 });
  assert.equal(merged.coverGlowSettings.records.length, 2);
  assert.equal(merged.glowStrengthSettings.records[0].key, 'coverGlowStrength');
  for (const invalid of [201, -1, '100', 0.5]) assert.throws(() => checkedSettings({ coverGlowStrength: invalid }));
  assert.throws(() => checkedSettings({ 'coverGlow.popup': 1 }));
  assert.throws(() => checkedSettings({ 'coverGlow.other': true }));
});

for (const manuallySaved of [false, true]) {
  test(`QQ Music sync after upgrade distinguishes an inherited interval from a saved interval (${manuallySaved})`, async t => {
    const { devices: [a, b], documents } = await fixture(t, true);
    await a.ui.saveQQMusicRefreshMinutes(15);
    await a.configure();
    await a.sync.sync();
    await b.configure();
    await b.sync.dispose();
    const saved = JSON.parse(await fs.readFile(b.options.filePath, 'utf8'));
    const { qqMusicRefreshMinutes, ...legacySettings } = await b.settings.load();
    saved.settingsBaseline = legacySettings;
    await fs.writeFile(b.options.filePath, JSON.stringify(saved));
    // The explicit save represents an edit after the published cloud settings.
    const editTime = Math.max(...[...documents.values()].map(document => document.clock)) + 1;
    const upgraded = createLibrarySync({ ...b.options, now: () => editTime });
    t.after(() => upgraded.dispose());

    if (manuallySaved) await upgraded.saveSettings(() => b.ui.saveQQMusicRefreshMinutes(30));
    await upgraded.sync();
    assert.equal(await b.ui.loadQQMusicRefreshMinutes(), manuallySaved ? 30 : 15);
    await a.sync.sync();
    assert.equal(await a.ui.loadQQMusicRefreshMinutes(), manuallySaved ? 30 : 15);
  });
}

async function fixture(t, cloudMode = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-settings-'));
  const folder = path.join(root, 'cloud'); await fs.mkdir(folder);
  const documents = new Map(), devices = [];
  const cloud = {
    status: async () => ({ loggedIn: true, scope: 'a'.repeat(64) }),
    openTransport: async () => ({ read: async () => [...documents].map(([name, document]) => ({ name, document: structuredClone(document) })),
      write: async document => documents.set(`${document.device}.json`, structuredClone(document)) }),
  };
  for (let i = 0; i < 2; i++) {
    const profile = path.join(root, String(i));
    const ui = createUiSettingsStore(path.join(profile, 'ui-settings.json'));
    const audio = createAudioSettingsStore(path.join(profile, 'audio-settings.json'));
    const appearance = createAppearanceStore(path.join(profile, 'appearance.json'));
    const library = createLibraryStore(path.join(profile, 'library.json'));
    const visibility = createNeteaseVisibilityStore(path.join(profile, 'netease-visibility.json'));
    const order = createNeteaseOrderStore(path.join(profile, 'netease-order.json'));
    const qqMusicPreferences = {
      qqMusicVisibility: createNeteaseVisibilityStore(path.join(profile, 'qqmusic-visibility.json'), 'qqmusic'),
      qqMusicOrder: createNeteaseVisibilityStore(path.join(profile, 'qqmusic-order.json'), 'qqmusic'),
    };
    const player = { value: portablePlayback(null), active: false, at: 0 };
    const events = [];
    const visibilityEvents = [];
    const settings = createSettingsSyncStore({ ui, audio, appearance, onApplied: async values => events.push(values) });
    const options = { filePath: path.join(profile, 'sync.json'), store: library, settings, visibility, order, qqMusicPreferences,
      playback: { snapshot: () => player.value, updatedAt: () => player.at, apply: value => {
        if (player.active) return;
        return player.value = value;
      } },
      onVisibility: value => visibilityEvents.push(value), intervalMs: 0, cloud: cloudMode ? cloud : undefined };
    const sync = createLibrarySync(options);
    devices.push({ profile, ui, audio, appearance, settings, library, events, visibility, order, player, visibilityEvents, qqMusicPreferences, options, sync,
      configure: () => cloudMode ? sync.configureCloud() : sync.configure(folder) });
  }
  t.after(async () => { await Promise.all(devices.map(device => device.sync.dispose())); await fs.rm(root, { recursive: true, force: true }); });
  return { root, folder, devices, documents };
}

test('reset applies first-run preferences once, syncs them and preserves local data and audio safety', async t => {
  const { devices: [a, b] } = await fixture(t, true);
  await a.configure();
  const defaults = await a.settings.snapshot();
  defaults.popupTiming = { ...defaults.popupTiming, followWindows: true };
  await a.ui.saveDownloadsDirectory(a.profile);
  await a.sync.saveSettings(async () => {
    await a.ui.saveTrackDividers(false);
    await a.ui.saveAutoUpdate(true);
    await a.ui.saveLyricLayout('compact');
    await a.ui.saveTaskbarPopupTheme('dark');
    await a.ui.savePlaylistSections({ netease: false, qqmusic: true, first: 'qqmusic' });
    await a.ui.savePageScale(1.25);
    await a.ui.saveWheelControls(false);
    await a.ui.savePopupTiming({ ...defaults.popupTiming, showDelay: 300, followWindows: false });
    await a.ui.saveFontWeight(600);
    await a.appearance.save('dark');
    await a.audio.save({ volume: .23, muted: true, volumeLeveling: true, pauseOnLeaveVideo: true,
      equalizer: { ...defaults.equalizer, enabled: true } });
  });
  await a.sync.sync();
  await b.configure();
  await b.sync.sync();
  assert.equal((await b.settings.snapshot()).trackDividers, false);
  assert.equal((await b.settings.snapshot()).autoUpdate, true);
  assert.equal((await b.settings.snapshot()).lyricLayout, 'compact');
  assert.equal((await b.ui.loadPopupTiming()).followWindows, false);
  assert.deepEqual((await b.settings.snapshot()).playlistSections, { netease: false, qqmusic: true, first: 'qqmusic' });
  const before = a.events.length;
  await a.sync.saveSettings(() => a.settings.reset());
  assert.equal(a.events.length, before + 1);
  assert.deepEqual(await a.settings.snapshot(), defaults);
  assert.equal(await a.ui.loadDownloadsDirectory(), a.profile);
  assert.equal((await a.audio.load()).muted, true);
  assert.equal((await a.audio.load()).volume, .23);
  await a.sync.sync();
  await b.sync.sync();
  assert.deepEqual(await b.settings.snapshot(), defaults);
});

test('saving settings does not load the music library even with playlist sync enabled', async t => {
  const { devices: [a] } = await fixture(t, true);
  await a.configure();
  const load = a.library.load;
  let reads = 0;
  a.library.load = async () => { reads++; return load(); };
  await a.sync.saveSettings(() => a.ui.saveWheelControls(false));
  assert.equal(reads, 0);
  assert.equal((await a.settings.snapshot()).wheelControls, false);
});

test('additional preferences, NetEase order and paused playback converge across devices and respect opt-outs', async t => {
  const { devices: [a, b], documents } = await fixture(t, true);
  await a.configure();
  assert.deepEqual((await a.sync.status()).categories, normalizeSyncCategories(null));
  assert.deepEqual(normalizeSyncCategories(null, false), { ...normalizeSyncCategories(null), settings: false, netease: false });
  await a.sync.saveNeteaseOrder('42', ['3', '1']);
  await a.sync.saveSettings(() => a.ui.saveTrackHoverStyle('bounce'));
  await a.sync.saveSettings(() => a.ui.saveVinylRotation(false));
  await a.sync.saveSettings(() => a.ui.saveVinylEffect('bars'));
  await a.sync.saveSettings(() => a.ui.saveVinylThickness(32));
  await a.sync.saveSettings(() => a.ui.saveMusicMotionStrength(175));
  await a.sync.saveSettings(() => a.ui.saveLyricLayout('depth'));
  await assert.rejects(a.ui.saveLyricLayout('unknown'));
  await assert.rejects(a.ui.saveMusicMotionStrength(251));
  await assert.rejects(a.ui.saveVinylThickness(81));
  await assert.rejects(a.ui.saveVinylEffect('unknown'));
  await a.sync.saveSettings(() => a.ui.saveProgressMotion('aurora'));
  await a.sync.saveSettings(() => a.ui.savePlaylistScrollbar('hidden'));
  await a.sync.saveSettings(() => a.ui.saveTrackDividers(false));
  await a.sync.saveSettings(() => a.ui.saveCoverGlow(normalizeCoverGlow({ popup: false, netease: false })));
  await a.sync.saveSettings(() => a.ui.saveCoverGlowStrength(175));
  await a.sync.saveSettings(() => a.ui.saveWheelControls(false));
  const song = { url: 'kilikili-netease:123', kind: 'netease', title: 'Online', duration: 200 };
  const local = { url: 'kilikili-local:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', kind: 'local', localPath: 'C:\\private.wav' };
  a.player.value = portablePlayback({
    queue: { playlistId: 'favorites', tracks: [local, song], index: 1, past: [0, 1] },
    playback: { track: song, time: 42 }, playMode: 'shuffle', rate: 1.25,
  });
  assert.deepEqual(a.player.value.queue.past, [0]);
  await a.sync.sync(); await b.configure(); await b.sync.sync();
  assert.deepEqual(b.player.value, a.player.value);
  assert.deepEqual(await b.order.load('42'), ['3', '1']);
  assert.equal(await b.ui.loadTrackHoverStyle(), 'bounce');
  assert.equal((await b.ui.snapshot()).vinylRotation, false);
  assert.equal((await b.ui.snapshot()).musicMotionStrength, 175);
  assert.equal((await b.ui.snapshot()).lyricLayout, 'depth');
  assert.equal(b.events.at(-1).lyricLayout, 'depth');
  assert.equal((await b.ui.snapshot()).vinylThickness, 32);
  assert.equal((await b.ui.snapshot()).vinylEffect, 'bars');
  assert.equal((await b.ui.snapshot()).progressMotion, 'aurora');
  assert.equal((await b.ui.snapshot()).playlistScrollbar, 'hidden');
  assert.equal((await b.ui.snapshot()).trackDividers, false);
  assert.deepEqual((await b.ui.snapshot()).coverGlow, normalizeCoverGlow({ popup: false, netease: false }));
  assert.equal((await b.ui.snapshot()).coverGlowStrength, 175);
  assert.equal(b.events.at(-1).coverGlowStrength, 175);
  assert.equal(await b.ui.loadWheelControls(), false);
  for (const document of documents.values()) {
    assert.ok(!JSON.stringify(document).includes('private.wav'));
    assert.ok(!document.settings.records.some(record => record.key === 'wheelControls'));
    assert.equal(document.playbackSession.by, documents.values().next().value.device);
  }
  const before = structuredClone([...documents.values()]);
  await b.sync.sync();
  assert.deepEqual([...documents.values()], before, 'applied remote playback is not reauthored');

  await b.sync.setCategory('netease', false);
  await b.sync.setCategory('settings', false);
  await b.sync.setCategory('playback', false);
  await b.sync.saveNeteaseOrder('42', ['9']);
  await b.sync.saveSettings(() => b.ui.saveWheelControls(true));
  await b.sync.saveSettings(() => b.ui.saveTrackDividers(true));
  await b.sync.saveSettings(() => b.ui.saveCoverGlow(normalizeCoverGlow(null)));
  await b.sync.saveSettings(() => b.ui.saveCoverGlowStrength(0));
  await b.sync.saveSettings(() => b.ui.saveLyricLayout('spotlight'));
  await a.sync.saveSettings(() => a.ui.saveLyricLayout('parallel'));
  await a.sync.saveSettings(() => a.ui.saveCoverGlowStrength(200));
  a.player.value = portablePlayback({ ...a.player.value, playback: { track: song, time: 64 } });
  await a.sync.saveNeteaseOrder('42', ['1', '3']);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal(b.player.value.playback.time, 42);
  assert.deepEqual(await b.order.load('42'), ['9']);
  assert.deepEqual(await a.order.load('42'), ['1', '3']);
  assert.equal(await a.ui.loadWheelControls(), false);
  assert.equal((await a.ui.snapshot()).trackDividers, false);
  assert.equal((await b.ui.snapshot()).trackDividers, true);
  assert.equal((await a.ui.snapshot()).coverGlow.popup, false);
  assert.equal((await b.ui.snapshot()).coverGlow.popup, true);
  assert.equal((await a.ui.snapshot()).coverGlowStrength, 200);
  assert.equal((await b.ui.snapshot()).coverGlowStrength, 0);
  assert.equal((await a.ui.snapshot()).lyricLayout, 'parallel');
  assert.equal((await b.ui.snapshot()).lyricLayout, 'spotlight');
  b.player.active = true;
  await b.sync.setCategory('playback', true); await b.sync.sync();
  assert.equal(b.player.value.playback.time, 42, 'incoming playback does not interrupt the local player');
  b.player.active = false; await b.sync.sync();
  assert.equal(b.player.value.playback.time, 64);
});

test('Baidu sync migrates existing NetEase display selections by account and applies changes live', async t => {
  const { devices: [a, b], documents } = await fixture(t, true);
  await a.configure(); await a.sync.sync();
  await b.configure(); await b.sync.sync();
  // Simulate preferences already stored by the previous app version on both devices.
  await a.visibility.save('42', ['1', '99']);
  await b.visibility.save('42', ['1', '2', '99']);
  await b.visibility.save('43', ['3']);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await b.visibility.load('42'), ['1', '99']);
  assert.deepEqual(b.visibilityEvents.at(-1), { id: '42', selected: ['1', '99'] });
  assert.deepEqual(await a.visibility.load('43'), ['3']);
  assert.equal(await a.visibility.load('44'), null);

  await b.sync.setEnabled(false);
  await b.sync.saveNeteaseVisibility('42', []);
  await b.sync.setEnabled(true); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await a.visibility.load('42'), []);
  assert.deepEqual(a.visibilityEvents.at(-1), { id: '42', selected: [] });
  assert.deepEqual(await a.visibility.load('43'), ['3']);

  await b.sync.setSettingsEnabled(false);
  await b.sync.saveNeteaseVisibility('42', ['2']);
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await b.visibility.load('42'), ['2']);
  assert.deepEqual(await a.visibility.load('42'), []);
  await b.sync.setSettingsEnabled(true); await b.sync.sync();
  assert.deepEqual(await b.visibility.load('42'), []);

  const backup = await a.sync.exportLibrary();
  assert.deepEqual(backup.settings.neteaseVisibility.find(account => account.id === '42').selected, []);
  const invalid = structuredClone(backup);
  invalid.settings.neteaseVisibility[0].selected = ['bad-id'];
  await assert.rejects(b.sync.importLibrary(invalid), /显示同步数据无效/);
  const document = structuredClone(documents.values().next().value);
  document.neteaseVisibility[0].id = 'invalid';
  assert.throws(() => checkedSyncDocument(document), /显示同步数据无效/);
});

test('QQ Music visibility and order sync by account with exact IDs and respect opt-outs', async t => {
  const { devices: [a, b] } = await fixture(t);
  const account = '912345678901234567';
  const order = ['912345678901234568', '912345678901234569'];
  await a.configure();
  await a.sync.saveQQMusicPreference('qqMusicVisibility', account, []);
  await a.sync.saveQQMusicPreference('qqMusicOrder', account, order);
  await a.sync.sync();
  await b.configure();
  await b.sync.sync();
  assert.deepEqual(await b.qqMusicPreferences.qqMusicVisibility.load(account), []);
  assert.deepEqual(await b.qqMusicPreferences.qqMusicOrder.load(account), order);
  assert.equal(await b.qqMusicPreferences.qqMusicVisibility.load('42'), null);

  await b.sync.setCategory('netease', false);
  await b.sync.saveQQMusicPreference('qqMusicOrder', account, [...order].reverse());
  await a.sync.saveQQMusicPreference('qqMusicVisibility', account, [order[0]]);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await b.qqMusicPreferences.qqMusicVisibility.load(account), []);
  assert.deepEqual(await a.qqMusicPreferences.qqMusicOrder.load(account), order);
});

test('QQ Music playlist creation and deletion update a custom sidebar and sync to a peer', async t => {
  const { devices: [a, b] } = await fixture(t, true);
  const account = '912345678901234567';
  const existing = '912345678901234568';
  const created = '912345678901234569';
  await a.configure();
  await a.sync.updateQQMusicVisibility(account, created, true);
  assert.equal(await a.qqMusicPreferences.qqMusicVisibility.load(account), null);

  // Even an explicitly empty sidebar is a custom selection.
  await a.sync.saveQQMusicPreference('qqMusicVisibility', account, []);
  await a.sync.updateQQMusicVisibility(account, created, true);
  await a.sync.sync();
  await b.configure();
  await b.sync.sync();
  assert.deepEqual(await b.qqMusicPreferences.qqMusicVisibility.load(account), [created]);

  await a.sync.saveQQMusicPreference('qqMusicVisibility', account, [existing, created]);
  await a.sync.updateQQMusicVisibility(account, created, false);
  await a.sync.sync();
  await b.sync.sync();
  assert.deepEqual(await b.qqMusicPreferences.qqMusicVisibility.load(account), [existing]);
});

for (const mode of ['folder', 'baidu transport']) test(`${mode}: new devices adopt settings, offline field edits merge and no-op sync keeps document stable`, async t => {
  const { devices: [a, b] } = await fixture(t, mode !== 'folder');
  await a.ui.saveFontScale(1.2); await a.appearance.save('dark');
  await a.ui.saveShufflePrevious('random');
  await a.ui.saveQQMusicRefreshMinutes(15);
  const equalizer = { enabled: true, gains: [2, 1, 0, 0, 0, 0, 1, 3, 1, -1] };
  await a.audio.save({ volume: .9, muted: true, volumeLeveling: true, pauseOnLeaveVideo: true, equalizer });
  await b.audio.save({ volume: .2, muted: false });
  await b.ui.saveDownloadsDirectory(path.join(b.profile, 'private-downloads'));
  await a.configure(); await a.sync.sync();
  await b.configure(); await b.sync.sync();
  assert.equal(await b.ui.loadFontScale(), 1.2); assert.equal(await b.appearance.load(), 'dark');
  assert.equal((await b.ui.snapshot()).shufflePrevious, 'random');
  assert.equal(await b.ui.loadQQMusicRefreshMinutes(), 15);
  assert.equal(await b.ui.loadNeteaseRefreshMinutes(), 30);
  assert.deepEqual(await b.audio.load(), { volume: .2, muted: false, volumeLeveling: true, pauseOnLeaveVideo: true, equalizer });
  assert.equal(await b.ui.loadDownloadsDirectory(), path.join(b.profile, 'private-downloads'));
  assert.equal(b.events.at(-1).theme, 'dark', 'runtime is notified immediately');
  await a.sync.saveSettings(() => a.ui.savePopupTiming({ enabled: false, showDelay: 60, hideDelay: 260 }));
  await b.sync.saveSettings(() => b.ui.savePopupTiming({ enabled: true, showDelay: 200, hideDelay: 260 }));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await a.ui.loadPopupTiming(), { enabled: false, showDelay: 200, hideDelay: 260 });
  const popupTiming = { ...await b.ui.loadPopupTiming(), followWindows: true };
  await b.sync.saveSettings(() => b.ui.savePopupTiming(popupTiming));
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(await a.ui.loadPopupTiming(), popupTiming);
  assert.deepEqual(await a.settings.load(), await b.settings.load());
  const before = JSON.parse(await fs.readFile(a.options.filePath, 'utf8')).document;
  await a.sync.sync();
  assert.deepEqual(JSON.parse(await fs.readFile(a.options.filePath, 'utf8')).document, before);
  assert.equal(before.playbackSettings.records[0].key, 'shufflePrevious');
  assert.equal(before.onlinePlaylistSettings.records[0].key, 'qqMusicRefreshMinutes');
  assert.deepEqual(before.audioSettings.records[0].value, equalizer);
  assert.ok(!before.extraSettings.records.some(record => record.key === 'shufflePrevious'));
  assert.ok(!JSON.stringify(before).includes('private-downloads'));
  const backups = await fs.readdir(path.join(b.profile, 'library-sync-backups'));
  assert.ok(backups.length);
  assert.ok(JSON.parse(await fs.readFile(path.join(b.profile, 'library-sync-backups', backups[0]))).settings);
});

test('settings switch preserves local preferences and keeps playlist sync active; reenabling adopts cloud', async t => {
  const { devices: [a, b] } = await fixture(t);
  await a.configure(); await a.sync.sync(); await b.configure(); await b.sync.sync();
  await b.sync.setSettingsEnabled(false);
  await a.sync.saveSettings(() => a.ui.saveFontScale(1.3));
  await b.sync.saveSettings(() => b.ui.saveFontScale(.8));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal(await a.ui.loadFontScale(), 1.3); assert.equal(await b.ui.loadFontScale(), .8);
  assert.equal((await b.sync.status()).enabled, true);
  await b.sync.setSettingsEnabled(true); await b.sync.sync();
  assert.equal(await b.ui.loadFontScale(), 1.3);
  await b.sync.setEnabled(false); await b.sync.saveSettings(() => b.ui.saveFontScale(1.1));
  await b.sync.setEnabled(true); await b.sync.sync(); await a.sync.sync();
  assert.equal(await a.ui.loadFontScale(), 1.1, 'offline edits survive pausing all sync');
});

test('backup round trips settings, old playlist backups leave preferences unchanged, malformed settings modify neither', async t => {
  const { devices: [a, b] } = await fixture(t);
  await a.ui.saveFontFamily('Test font'); await a.ui.saveReorderAnimation(false);
  const backup = await a.sync.exportLibrary();
  assert.equal(backup.settings.values.fontFamily, 'Test font');
  await b.sync.importLibrary(backup); assert.equal(await b.ui.loadFontFamily(), 'Test font');
  const old = structuredClone(backup); delete old.settings;
  await b.ui.saveFontFamily('Other'); await b.sync.importLibrary(old);
  assert.equal(await b.ui.loadFontFamily(), 'Other');
  const before = await b.library.load();
  const invalid = structuredClone(backup); invalid.settings.values.downloadsDirectory = 'private';
  await assert.rejects(b.sync.importLibrary(invalid));
  assert.deepEqual(await b.library.load(), before); assert.equal(await b.ui.loadFontFamily(), 'Other');
  await b.sync.setSettingsEnabled(false); await b.sync.importLibrary(backup);
  assert.equal(await b.ui.loadFontFamily(), 'Other'); assert.equal((await b.sync.exportLibrary()).settings, undefined);
});

test('restart retains baseline and edits; malformed remote settings stop before any apply or upload', async t => {
  const { devices: [a, b], folder } = await fixture(t);
  await a.configure(); await a.sync.sync(); await b.configure(); await b.sync.sync();
  await b.sync.dispose(); b.sync = createLibrarySync(b.options); await b.sync.start();
  await b.sync.saveSettings(() => b.ui.saveReorderAnimation(false));
  await b.sync.sync(); await a.sync.sync(); assert.equal(await a.ui.loadReorderAnimation(), false);
  const before = await a.settings.load();
  const files = await fs.readdir(path.join(folder, FOLDER));
  const corrupt = JSON.parse(await fs.readFile(path.join(folder, FOLDER, files[0]), 'utf8'));
  corrupt.settings.records[0].value = { secret: 'private' };
  await fs.writeFile(path.join(folder, FOLDER, 'bad.json'), JSON.stringify(corrupt));
  await assert.rejects(a.sync.sync()); assert.deepEqual(await a.settings.load(), before);
});

test('interrupted runtime apply is replayed on retry, and local saves queue after incoming changes', async t => {
  const { devices: [a, b] } = await fixture(t);
  await a.configure(); await a.sync.sync(); await b.configure(); await b.sync.sync();
  await a.sync.saveSettings(() => a.ui.saveFontScale(1.2)); await a.sync.sync();
  await b.sync.dispose();
  let fail = true;
  const settings = createSettingsSyncStore({ ui: b.ui, audio: b.audio, appearance: b.appearance,
    onApplied: async () => { if (fail) { fail = false; throw new Error('interrupted'); } } });
  b.sync = createLibrarySync({ ...b.options, settings });
  await assert.rejects(b.sync.sync(), /interrupted/);
  await b.sync.sync(); assert.equal(await b.ui.loadFontScale(), 1.2);
  const incoming = b.sync.sync();
  const local = b.sync.saveSettings(() => b.ui.saveFontScale(1.1));
  await Promise.all([incoming, local]); await b.sync.sync(); await a.sync.sync();
  assert.equal(await a.ui.loadFontScale(), 1.1);
});

test('inspiration effects merge by style and respect disabled settings sync', () => {
  const base = portableSettings({ inspiration: normalizeInspiration(null) });
  const diagonal = { ...base['inspiration.diagonal'], depth: 85, angle: 15 };
  const vortex = { ...base['inspiration.vortex'], interval: 12 };
  const a = captureSettingsEdits(emptySyncDocument(A), base, { ...base, 'inspiration.diagonal': diagonal }, 10);
  const b = captureSettingsEdits(emptySyncDocument(B), base, { ...base, 'inspiration.vortex': vortex }, 11);
  const merged = checkedSyncDocument(mergeSyncDocuments(a, [b]));
  assert.deepEqual(materializeSettings(merged, base), { ...base, 'inspiration.vortex': vortex, 'inspiration.diagonal': diagonal });
  const disabled = filterSyncDocument(merged, normalizeSyncCategories({ settings: false }), a);
  assert.deepEqual(materializeSettings(disabled, base), { ...base, 'inspiration.diagonal': diagonal });
});

test('local edits made against stale inspiration settings preserve concurrent changes', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-inspiration-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ui = createUiSettingsStore(path.join(dir, 'ui-settings.json'));
  const base = normalizeInspiration(null);
  const first = structuredClone(base), second = structuredClone(base);
  first.diagonal.speed = 170;
  first.vortex.interval = 30;
  second.diagonal.reverse = true;
  second.style = 'diagonal';
  await Promise.all([ui.saveInspiration(first, base), ui.saveInspiration(second, base)]);
  first.style = 'diagonal';
  first.diagonal.reverse = true;
  assert.deepEqual((await ui.snapshot()).inspiration, first);
});

test('cover defaults are independent across devices, storage and disabled settings sync', async t => {
  const base = normalizeCoverPresentation(null);
  assert.deepEqual(base, { lyrics: 'page', video: 'stage' });
  assert.deepEqual(normalizeCoverPresentation({ lyrics: 'bad', video: 'screen' }), { lyrics: 'page', video: 'screen' });
  const flat = portableSettings({ coverPresentation: base });
  const a = captureSettingsEdits(emptySyncDocument(A), flat, { ...flat, 'coverPresentation.lyrics': 'screen' }, 50);
  const b = captureSettingsEdits(emptySyncDocument(B), flat, { ...flat, 'coverPresentation.video': 'page' }, 50);
  const merged = checkedSyncDocument(mergeSyncDocuments(a, [b]));
  assert.deepEqual(materializeSettings(merged, flat), { 'coverPresentation.lyrics': 'screen', 'coverPresentation.video': 'page' });
  assert.deepEqual(materializeSettings(filterSyncDocument(merged, normalizeSyncCategories({ settings: false })), flat), flat);
  assert.throws(() => checkedSettings({ 'coverPresentation.video': 'auto' }));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kilikili-cover-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'ui-settings.json');
  const ui = createUiSettingsStore(file);
  await ui.saveCoverPresentation({ ...base, lyrics: 'stage' }, base);
  await ui.saveCoverPresentation({ ...base, video: 'screen' }, base);
  assert.deepEqual((await createUiSettingsStore(file).snapshot()).coverPresentation, { lyrics: 'stage', video: 'screen' });
});
