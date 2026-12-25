const { isEqualizerSettings } = require('../shared/equalizer.mjs');

function mergePreference(value, base, current) {
  if (!base) return value;
  return Object.fromEntries(Object.keys(current).map(key => [key, value?.[key] === base[key] ? current[key] : value?.[key]]));
}

function registerSettingsIpc({ handle, ui, audio, appearance, shortcuts, popup, runtime }) {
  const synced = (channel, save) => handle(channel, save, { syncSettings: true });

  handle('settings:startup', async () => {
    const { fontScale, fontFamily, fontWeight, pageFonts, playlistDisplay, playlistSections, playlistIconButtons, neteaseFullPlaylist, shufflePlaylistTracks,
      trackIndicators, selectOnTrackLocate, reorderAnimation, trackHoverStyle, recentPlaylistsFirst, skipUnavailable, lyricLayout, lyricAppearance, wallpaperTheme, pageShortcuts, bottomBarButtons,
      wheelControls, shufflePrevious, studyVoices, musicMotionStrength, vinylRotation, vinylThickness, vinylEffect, progressMotion, playlistScrollbar, trackDividers, coverGlow, coverGlowStrength, accent, inspiration, coverPresentation, downloadFormat, neteaseQuality, qqMusicQuality, taskbarLyrics, desktopLyrics, desktopLyricsScale, desktopLyricsLocked, desktopLyricsLines, desktopLyricsColor, desktopLyricsOpacity } = await ui.snapshot();
    return { ...runtime.appearance(), fontScale, fontFamily, fontWeight, pageFonts, playlistDisplay, playlistSections, playlistIconButtons, neteaseFullPlaylist,
      shufflePlaylistTracks, trackIndicators, selectOnTrackLocate, reorderAnimation, trackHoverStyle, lyricLayout, lyricAppearance, wallpaperTheme, pageShortcuts, bottomBarButtons,
      recentPlaylistsFirst, skipUnavailable, wheelControls, shufflePrevious, studyVoices, musicMotionStrength, vinylRotation, vinylThickness, vinylEffect, progressMotion, playlistScrollbar, trackDividers, coverGlow, coverGlowStrength, accent, inspiration, coverPresentation, downloadFormat, neteaseQuality, qqMusicQuality,
      ...(typeof taskbarLyrics === 'boolean' ? { taskbarLyrics } : {}),
      ...(typeof desktopLyrics === 'boolean' ? { desktopLyrics } : {}),
      ...(typeof desktopLyricsScale === 'number' ? { desktopLyricsScale } : {}),
      ...(typeof desktopLyricsLocked === 'boolean' ? { desktopLyricsLocked } : {}),
      ...(typeof desktopLyricsLines === 'string' ? { desktopLyricsLines } : {}),
      ...(typeof desktopLyricsColor === 'string' ? { desktopLyricsColor } : {}),
      ...(typeof desktopLyricsOpacity === 'number' ? { desktopLyricsOpacity } : {}) };
  });

  handle('audio-settings:load', audio.load);
  synced('audio-settings:save', async settings => {
    const patch = {};
    for (const key of ['muted', 'volumeLeveling', 'pauseOnLeaveVideo']) {
      if (typeof settings?.[key] === 'boolean') patch[key] = settings[key];
    }
    if (typeof settings?.volume === 'number' && Number.isFinite(settings.volume)) patch.volume = settings.volume;
    if (isEqualizerSettings(settings?.equalizer)) patch.equalizer = settings.equalizer;
    const saved = await audio.save({ ...await audio.load(), ...patch });
    runtime.setPauseOnLeaveVideo(saved.pauseOnLeaveVideo);
    return saved;
  });
  handle('appearance:load', () => runtime.appearance().theme);
  synced('appearance:save', async theme => {
    await appearance.save(theme);
    await runtime.setTheme(theme);
    return theme;
  });
  handle('ui-settings:font-scale:load', ui.loadFontScale);
  synced('ui-settings:font-scale:save', async value => {
    const saved = await ui.saveFontScale(value);
    popup.setTypography({ fontScale: saved });
    return saved;
  });
  synced('ui-settings:font-weight:save', async value => {
    const saved = await ui.saveFontWeight(value);
    popup.setTypography({ fontWeight: saved });
    return saved;
  });
  synced('ui-settings:page-fonts:save', async (value, base) => {
    const saved = await ui.savePageFonts(value, base);
    popup.setTypography({ popupFont: saved.popup });
    return saved;
  });
  handle('ui-settings:font-family:load', ui.loadFontFamily);
  synced('ui-settings:font-family:save', async value => {
    const saved = await ui.saveFontFamily(value);
    popup.setFontFamily(saved);
    return saved;
  });
  handle('ui-settings:playlist-display:load', ui.loadPlaylistDisplay);
  synced('ui-settings:playlist-sections:save', async (value, base) =>
    ui.savePlaylistSections(mergePreference(value, base, (await ui.snapshot()).playlistSections)));
  synced('ui-settings:playlist-display:save', async (value, base) =>
    ui.savePlaylistDisplay(mergePreference(value, base, await ui.loadPlaylistDisplay())));
  handle('ui-settings:track-indicators:load', ui.loadTrackIndicators);
  synced('ui-settings:track-indicators:save', async (value, base) =>
    ui.saveTrackIndicators(mergePreference(value, base, await ui.loadTrackIndicators())));
  handle('ui-settings:track-locate-selection:load', ui.loadTrackLocateSelection);
  synced('ui-settings:track-locate-selection:save', ui.saveTrackLocateSelection);
  handle('ui-settings:reorder-animation:load', ui.loadReorderAnimation);
  synced('ui-settings:reorder-animation:save', ui.saveReorderAnimation);
  handle('ui-settings:page-scale:load', () => runtime.appearance().pageScale);
  synced('ui-settings:page-scale:save', async value => {
    const saved = await ui.savePageScale(value);
    runtime.setPageScale(saved);
    return saved;
  });
  synced('ui-settings:page-shortcuts:save', async value => {
    const saved = await ui.savePageShortcuts(value);
    runtime.setPageShortcuts(saved);
    return saved;
  });
  synced('ui-settings:bottom-bar-buttons:save', ui.saveBottomBarButtons);
  handle('ui-settings:web-theme:load', () => runtime.appearance().webTheme);
  synced('ui-settings:web-theme:save', async value => {
    const saved = await ui.saveWebTheme(value);
    await runtime.setWebTheme(saved);
    return saved;
  });
  handle('ui-settings:popup-timing:load', ui.loadPopupTiming);
  synced('ui-settings:popup-timing:save', async (value, base) => {
    const current = { followWindows: undefined, ...await ui.loadPopupTiming() };
    const saved = await ui.savePopupTiming(mergePreference(value, base, current));
    popup.setTiming(saved);
    return saved;
  });
  handle('ui-settings:netease-refresh:load', ui.loadNeteaseRefreshMinutes);
  synced('ui-settings:netease-refresh:save', async value => {
    const saved = await ui.saveNeteaseRefreshMinutes(value);
    runtime.setRefreshMinutes(saved);
    return saved;
  });
  handle('ui-settings:qqmusic-refresh:load', ui.loadQQMusicRefreshMinutes);
  synced('ui-settings:qqmusic-refresh:save', async value => {
    const saved = await ui.saveQQMusicRefreshMinutes(value);
    runtime.setQQMusicRefreshMinutes(saved);
    return saved;
  });
  handle('global-shortcuts:load', shortcuts.snapshot);
  synced('global-shortcuts:save', shortcuts.save);
  handle('global-shortcuts:recording', shortcuts.setRecording);

  handle('ui-settings:playlist-icon-buttons:load', ui.loadPlaylistIconButtons);
  synced('ui-settings:playlist-icon-buttons:save', ui.savePlaylistIconButtons);
  handle('ui-settings:netease-full-playlist:load', ui.loadNeteaseFullPlaylist);
  synced('ui-settings:netease-full-playlist:save', ui.saveNeteaseFullPlaylist);
  handle('ui-settings:shuffle-playlist-tracks:load', ui.loadShufflePlaylistTracks);
  synced('ui-settings:shuffle-playlist-tracks:save', ui.saveShufflePlaylistTracks);
  handle('ui-settings:track-hover-style:load', ui.loadTrackHoverStyle);
  synced('ui-settings:track-hover-style:save', ui.saveTrackHoverStyle);
  synced('ui-settings:music-motion-strength:save', ui.saveMusicMotionStrength);
  synced('ui-settings:lyric-layout:save', ui.saveLyricLayout);
  synced('ui-settings:lyric-appearance:save', ui.saveLyricAppearance);
  synced('ui-settings:wallpaper-theme:save', ui.saveWallpaperTheme);
  synced('ui-settings:study-voices:save', ui.saveStudyVoices);
  synced('ui-settings:vinyl-thickness:save', ui.saveVinylThickness);
  synced('ui-settings:vinyl-effect:save', ui.saveVinylEffect);
  synced('ui-settings:vinyl-rotation:save', ui.saveVinylRotation);
  synced('ui-settings:progress-motion:save', ui.saveProgressMotion);
  synced('ui-settings:playlist-scrollbar:save', ui.savePlaylistScrollbar);
  synced('ui-settings:track-dividers:save', ui.saveTrackDividers);
  synced('ui-settings:cover-glow:save', async (value, base) => {
    const saved = await ui.saveCoverGlow(mergePreference(value, base, (await ui.snapshot()).coverGlow));
    popup.setCoverGlow(saved.popup);
    return saved;
  });
  synced('ui-settings:netease-quality:save', value => ui.saveNeteaseQuality(value));
  synced('ui-settings:qqmusic-quality:save', value => ui.saveQQMusicQuality(value));
  synced('ui-settings:download-format:save', value => ui.saveDownloadFormat(value));
  synced('ui-settings:cover-presentation:save', (value, base) => ui.saveCoverPresentation(value, base));
  synced('ui-settings:inspiration:save', (value, base) => ui.saveInspiration(value, base));
  synced('ui-settings:accent:save', async value => {
    const saved = await ui.saveAccent(value);
    popup.setAccent(saved);
    return saved;
  });
  synced('ui-settings:cover-glow-strength:save', async value => {
    const saved = await ui.saveCoverGlowStrength(value);
    popup.setCoverGlowStrength(saved);
    return saved;
  });
  handle('recent-playlists-first:load', ui.loadRecentPlaylistsFirst);
  synced('recent-playlists-first:save', ui.saveRecentPlaylistsFirst);
  handle('skip-unavailable:load', ui.loadSkipUnavailable);
  synced('skip-unavailable:save', ui.saveSkipUnavailable);
  synced('shuffle-previous:save', ui.saveShufflePrevious);
  handle('ui-settings:wheel-controls:load', ui.loadWheelControls);
  synced('ui-settings:wheel-controls:save', async value => {
    const saved = await ui.saveWheelControls(value);
    popup.setWheelControls(saved);
    return saved;
  });
  handle('taskbar-popup-theme:load', ui.loadTaskbarPopupTheme);
  synced('taskbar-popup-theme:save', runtime.setPopupTheme);
  handle('taskbar-playlists:load', ui.loadTaskbarHiddenPlaylists);
  synced('taskbar-playlists:save', async ids => {
    const saved = await ui.saveTaskbarHiddenPlaylists(ids);
    popup.setHiddenPlaylists(saved);
    return saved;
  });
  handle('taskbar-lyrics:load', ui.loadTaskbarLyrics);
  synced('taskbar-lyrics:save', async value => {
    const saved = await ui.saveTaskbarLyrics(value);
    runtime.setTaskbarLyrics(saved);
    return saved;
  });
  handle('desktop-lyrics:load', ui.loadDesktopLyrics);
  synced('desktop-lyrics:save', async value => {
    const saved = await ui.saveDesktopLyrics(value);
    runtime.setDesktopLyrics(saved);
    return saved;
  });
  handle('desktop-lyrics-scale:load', ui.loadDesktopLyricsScale);
  synced('desktop-lyrics-scale:save', async value => {
    const saved = await ui.saveDesktopLyricsScale(value);
    runtime.setDesktopLyricsScale(saved);
    return saved;
  });
  synced('desktop-lyrics-locked:save', async value => {
    const saved = await ui.saveDesktopLyricsLocked(value);
    runtime.setDesktopLyricsLocked(saved);
    return saved;
  });
  synced('desktop-lyrics-lines:save', async value => {
    const saved = await ui.saveDesktopLyricsLines(value);
    runtime.setDesktopLyricsLines(saved);
    return saved;
  });
  synced('desktop-lyrics-color:save', async value => {
    const saved = await ui.saveDesktopLyricsColor(value);
    runtime.setDesktopLyricsColor(saved);
    return saved;
  });
  synced('desktop-lyrics-opacity:save', async value => {
    const saved = await ui.saveDesktopLyricsOpacity(value);
    runtime.setDesktopLyricsOpacity(saved);
    return saved;
  });
}

module.exports = { registerSettingsIpc };
