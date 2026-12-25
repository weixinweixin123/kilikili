const vinylSchema = import('../shared/vinyl-effects.mjs');
const progressMotionSchema = import('../shared/progress-motion.mjs');
const musicQualitySchema = import('../shared/music-quality.mjs');
const downloadFormatSchema = import('../shared/download-format.mjs');
const coverPresentationSchema = import('../shared/cover-presentation.mjs');
const inspirationSchema = import('../shared/inspiration.mjs');
const accentSchema = import('../shared/accent.mjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeGlobalShortcuts } = require('./global-shortcuts.cjs');
const { isTaskbarPlaylistId } = require('./taskbar.cjs');
const { defaultPopupTiming } = require('../shared/taskbar-hover.mjs');
const playlistSectionSchema = import('../shared/playlist-sections.mjs');
const fontSchema = import('../shared/fonts.mjs');
const coverGlowSchema = import('../shared/cover-glow.mjs');
const studyVoiceSchema = import('../shared/study-voices.mjs');
const lyricLayoutSchema = import('../shared/lyric-display.mjs');
const lyricAppearanceSchema = import('../shared/lyric-appearance.mjs');
const wallpaperThemeSchema = import('../shared/wallpaper-theme.mjs');
const pageShortcutSchema = import('../shared/page-shortcuts.mjs');
const bottomBarSchema = import('../shared/bottom-bar.mjs');
const desktopLyricsSchema = import('../shared/desktop-lyrics.mjs');

const taskbarPopupThemes = ['system', 'app', 'light', 'dark'];
const trackHoverStyles = ['highlight', 'glide', 'sweep', 'bounce', 'off'];
const playlistScrollbars = ['always', 'auto', 'hidden'];

function normalizeTaskbarHiddenPlaylists(value) {
  return Array.isArray(value) ? [...new Set(value.slice(0, 10000).filter(isTaskbarPlaylistId))] : [];
}

function normalizeFontFamily(value) {
  return typeof value === 'string' && value.trim().length <= 128 && !/[\u0000-\u001f\u007f]/.test(value)
    ? value.trim() : '';
}

function normalizeFontScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : 1;
  return Math.round(Math.max(0.8, Math.min(1.3, scale)) * 100) / 100;
}

function normalizePopupTiming(value) {
  const delay = (input, fallback, max) => typeof input === 'number' && Number.isFinite(input)
    ? Math.round(Math.max(0, Math.min(max, input))) : fallback;
  return { enabled: typeof value?.enabled === 'boolean' ? value.enabled : true,
    showDelay: delay(value?.showDelay, defaultPopupTiming.showDelay, 2000),
    hideDelay: delay(value?.hideDelay, defaultPopupTiming.hideDelay, 5000),
    ...(typeof value?.followWindows === 'boolean' ? { followWindows: value.followWindows } : {}) };
}

function normalizePlaylistDisplay(value) {
  const mode = (input, fallback) => ['list', 'tile', 'minimal'].includes(input) ? input : fallback;
  return { local: mode(value?.local, 'list'), netease: mode(value?.netease, 'tile') };
}

function normalizeTrackIndicators(value) {
  return { source: typeof value?.source === 'boolean' ? value.source : true,
    download: typeof value?.download === 'boolean' ? value.download : true };
}

function normalizeNeteaseRefreshMinutes(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value === 0 ? 0 : Math.round(Math.max(1, Math.min(1440, value))) : 30;
}

function createUiSettingsStore(filePath) {
  let pending = Promise.resolve();
  const defaults = async () => ({ neteaseQuality: (await musicQualitySchema).neteaseQuality(), qqMusicQuality: (await musicQualitySchema).qqMusicQuality(), downloadFormat: 'm4a', coverPresentation: (await coverPresentationSchema).normalizeCoverPresentation(null),
    inspiration: (await inspirationSchema).normalizeInspiration(null), accent: 'bilibili', fontScale: 1, fontFamily: '', pageScale: 1, webTheme: 'app', popupTiming: normalizePopupTiming(null),
    fontWeight: 400, pageFonts: (await fontSchema).normalizePageFonts(null),
    playlistSections: { ...(await playlistSectionSchema).defaultPlaylistSections },
    downloadsDirectory: null, taskbarPopupTheme: 'system', taskbarHiddenPlaylists: [], taskbarLyrics: false, desktopLyrics: false,
    desktopLyricsScale: (await desktopLyricsSchema).defaultDesktopLyricsScale,
    desktopLyricsLocked: (await desktopLyricsSchema).defaultDesktopLyricsLocked,
    desktopLyricsLines: (await desktopLyricsSchema).defaultDesktopLyricsLines,
    desktopLyricsColor: (await desktopLyricsSchema).defaultDesktopLyricsColor,
    desktopLyricsOpacity: (await desktopLyricsSchema).defaultDesktopLyricsOpacity,
    playlistDisplay: normalizePlaylistDisplay(null), trackIndicators: normalizeTrackIndicators(null),
    playlistIconButtons: false, neteaseFullPlaylist: false, shufflePlaylistTracks: false, selectOnTrackLocate: false, reorderAnimation: true,
    musicMotionStrength: (await progressMotionSchema).defaultMusicMotionStrength,
    lyricLayout: (await lyricLayoutSchema).defaultLyricLayout,
    lyricAppearance: { ...(await lyricAppearanceSchema).defaultLyricAppearance },
    wallpaperTheme: { ...(await wallpaperThemeSchema).defaultWallpaperTheme }, wallpaperEngineDirectory: null,
    studyVoices: { ...(await studyVoiceSchema).defaultStudyVoices },
    vinylRotation: true, vinylThickness: (await vinylSchema).defaultVinylThickness, vinylEffect: 'off', progressMotion: (await progressMotionSchema).defaultProgressMotion,
    trackHoverStyle: 'highlight', trackDividers: true, playlistScrollbar: 'always', recentPlaylistsFirst: false, skipUnavailable: false, shufflePrevious: 'history',
    coverGlow: (await coverGlowSchema).normalizeCoverGlow(null),
    coverGlowStrength: (await coverGlowSchema).defaultGlowStrength,
    wheelControls: true, neteaseRefreshMinutes: 30, qqMusicRefreshMinutes: 30, qqMusicRefreshExplicit: false,
    globalShortcuts: normalizeGlobalShortcuts(null), pageShortcuts: { ...(await pageShortcutSchema).defaultPageShortcuts },
    bottomBarButtons: (await bottomBarSchema).normalizeBottomBarButtons(null), autoUpdate: false });
  async function read() {
    let contents;
    try { contents = await fs.readFile(filePath, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return defaults();
      throw error;
    }
    try {
      const value = JSON.parse(contents);
      return { neteaseQuality: (await musicQualitySchema).neteaseQuality(value?.neteaseQuality), qqMusicQuality: (await musicQualitySchema).qqMusicQuality(value?.qqMusicQuality),
        downloadFormat: (await downloadFormatSchema).normalizeDownloadFormat(value?.downloadFormat), coverPresentation: (await coverPresentationSchema).normalizeCoverPresentation(value?.coverPresentation),
        inspiration: (await inspirationSchema).normalizeInspiration(value?.inspiration),
        accent: (await accentSchema).normalizeAccent(value?.accent), fontScale: normalizeFontScale(value?.fontScale),
        fontFamily: normalizeFontFamily(value?.fontFamily),
        fontWeight: (await fontSchema).normalizeFontWeight(value?.fontWeight),
        pageFonts: (await fontSchema).normalizePageFonts(value?.pageFonts),
        pageScale: (await pageShortcutSchema).normalizePageScale(value?.pageScale),
        pageShortcuts: (await pageShortcutSchema).normalizePageShortcuts(value?.pageShortcuts),
        bottomBarButtons: (await bottomBarSchema).normalizeBottomBarButtons(value?.bottomBarButtons),
        autoUpdate: value?.autoUpdate === true,
        webTheme: ['app', 'light', 'dark'].includes(value?.webTheme) ? value.webTheme : 'app',
        popupTiming: normalizePopupTiming(value?.popupTiming),
        taskbarPopupTheme: taskbarPopupThemes.includes(value?.taskbarPopupTheme) ? value.taskbarPopupTheme : 'system',
        taskbarHiddenPlaylists: normalizeTaskbarHiddenPlaylists(value?.taskbarHiddenPlaylists),
        taskbarLyrics: value?.taskbarLyrics === true,
        desktopLyrics: value?.desktopLyrics === true,
        desktopLyricsScale: (await desktopLyricsSchema).normalizeDesktopLyricsScale(value?.desktopLyricsScale),
        desktopLyricsLocked: value?.desktopLyricsLocked !== false,
        desktopLyricsLines: (await desktopLyricsSchema).normalizeDesktopLyricsLines(value?.desktopLyricsLines),
        desktopLyricsColor: (await desktopLyricsSchema).normalizeDesktopLyricsColor(value?.desktopLyricsColor),
        desktopLyricsOpacity: (await desktopLyricsSchema).normalizeDesktopLyricsOpacity(value?.desktopLyricsOpacity),
        playlistDisplay: normalizePlaylistDisplay(value?.playlistDisplay),
        playlistSections: (await playlistSectionSchema).normalizePlaylistSections(value?.playlistSections),
        playlistIconButtons: value?.playlistIconButtons === true,
        neteaseFullPlaylist: value?.neteaseFullPlaylist === true,
        shufflePlaylistTracks: value?.shufflePlaylistTracks === true,
        trackIndicators: normalizeTrackIndicators(value?.trackIndicators),
        selectOnTrackLocate: value?.selectOnTrackLocate === true,
        reorderAnimation: value?.reorderAnimation !== false,
        trackDividers: value?.trackDividers !== false,
        coverGlow: (await coverGlowSchema).normalizeCoverGlow(value?.coverGlow),
        coverGlowStrength: (await coverGlowSchema).normalizeGlowStrength(value?.coverGlowStrength),
        trackHoverStyle: trackHoverStyles.includes(value?.trackHoverStyle) ? value.trackHoverStyle : 'highlight',
        musicMotionStrength: (await progressMotionSchema).normalizeMusicMotionStrength(value?.musicMotionStrength),
        lyricLayout: (await lyricLayoutSchema).normalizeLyricLayout(value?.lyricLayout),
        lyricAppearance: (await lyricAppearanceSchema).normalizeLyricAppearance(value?.lyricAppearance),
        wallpaperTheme: (await wallpaperThemeSchema).normalizeWallpaperTheme(value?.wallpaperTheme),
        wallpaperEngineDirectory: typeof value?.wallpaperEngineDirectory === 'string' && path.isAbsolute(value.wallpaperEngineDirectory)
          ? value.wallpaperEngineDirectory : null,
        studyVoices: (await studyVoiceSchema).normalizeStudyVoices(value?.studyVoices),
        vinylThickness: (await vinylSchema).normalizeVinylThickness(value?.vinylThickness),
        vinylEffect: (await vinylSchema).normalizeVinylEffect(value?.vinylEffect),
        vinylRotation: value?.vinylRotation !== false,
        progressMotion: (await progressMotionSchema).normalizeProgressMotion(value?.progressMotion),
        playlistScrollbar: playlistScrollbars.includes(value?.playlistScrollbar) ? value.playlistScrollbar : 'always',
        recentPlaylistsFirst: value?.recentPlaylistsFirst === true,
        skipUnavailable: value?.skipUnavailable === true,
        shufflePrevious: value?.shufflePrevious === 'random' ? 'random' : 'history',
        wheelControls: value?.wheelControls !== false,
        neteaseRefreshMinutes: normalizeNeteaseRefreshMinutes(value?.neteaseRefreshMinutes),
        qqMusicRefreshMinutes: normalizeNeteaseRefreshMinutes(value?.qqMusicRefreshMinutes ?? value?.neteaseRefreshMinutes),
        qqMusicRefreshExplicit: value?.qqMusicRefreshExplicit === true,
        globalShortcuts: normalizeGlobalShortcuts(value?.globalShortcuts),
        downloadsDirectory: typeof value?.downloadsDirectory === 'string' && path.isAbsolute(value.downloadsDirectory)
          ? value.downloadsDirectory : null };
    } catch { return defaults(); }
  }
  function save(patch) {
    const write = pending.then(async () => {
      const current = await read();
      const settings = { ...current, ...(typeof patch === 'function' ? patch(current) : patch) };
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporaryPath, JSON.stringify(settings), 'utf8');
        await fs.rename(temporaryPath, filePath);
      } catch (error) {
        await fs.rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
      }
      return settings;
    });
    pending = write.catch(() => {});
    return write;
  }
  return {
    defaults,
    async snapshot() { await pending; return read(); },
    // Called only with the explicitly validated cross-device preference allowlist.
    saveSynced(patch) {
      const allowed = ['neteaseQuality', 'qqMusicQuality', 'downloadFormat', 'coverPresentation', 'inspiration', 'accent', 'fontScale', 'fontFamily', 'fontWeight', 'pageFonts', 'pageScale', 'webTheme', 'popupTiming', 'playlistDisplay', 'trackIndicators',
        'selectOnTrackLocate', 'reorderAnimation', 'neteaseRefreshMinutes', 'qqMusicRefreshMinutes', 'globalShortcuts', 'pageShortcuts', 'bottomBarButtons', 'autoUpdate', 'playlistIconButtons',
        'neteaseFullPlaylist', 'shufflePlaylistTracks', 'trackHoverStyle', 'recentPlaylistsFirst', 'skipUnavailable', 'wheelControls', 'lyricLayout', 'lyricAppearance', 'wallpaperTheme',
        'taskbarPopupTheme', 'taskbarHiddenPlaylists', 'taskbarLyrics', 'desktopLyrics', 'desktopLyricsScale', 'desktopLyricsLocked', 'desktopLyricsLines', 'desktopLyricsColor', 'desktopLyricsOpacity', 'shufflePrevious', 'vinylRotation', 'musicMotionStrength', 'vinylThickness', 'vinylEffect', 'progressMotion', 'playlistScrollbar', 'trackDividers', 'coverGlow', 'coverGlowStrength', 'playlistSections', 'studyVoices'];
      return save(Object.fromEntries(allowed.filter(key => Object.hasOwn(patch, key)).map(key => [key, patch[key]])));
    },
    async loadGlobalShortcuts() {
      await pending;
      return (await read()).globalShortcuts;
    },
    saveGlobalShortcuts(value) {
      try {
        return save({ globalShortcuts: normalizeGlobalShortcuts(value, true) }).then(settings => settings.globalShortcuts);
      } catch (error) { return Promise.reject(error); }
    },
    async saveFontWeight(value) {
      if (!(await fontSchema).isFontWeight(value)) throw new Error('无效的字体粗细');
      return save({ fontWeight: value }).then(settings => settings.fontWeight);
    },
    async savePageFonts(value, base) {
      const { fontPages, isPageFont, normalizePageFonts } = await fontSchema;
      if (!value || Array.isArray(value) || typeof value !== 'object' ||
          Object.keys(value).some(key => !fontPages.includes(key) || !isPageFont(value[key]))) {
        throw new Error('无效的页面字体设置');
      }
      const next = normalizePageFonts(value), previous = normalizePageFonts(base);
      return save(({ pageFonts }) => {
        for (const page of fontPages) {
          if (!Object.hasOwn(value, page)) continue;
          for (const key of ['family', 'scale', 'weight']) {
            if (base && previous[page][key] === next[page][key]) continue;
            if (next[page][key] === undefined) delete pageFonts[page][key];
            else pageFonts[page][key] = next[page][key];
          }
        }
        return { pageFonts };
      }).then(settings => settings.pageFonts);
    },
    async loadFontFamily() {
      await pending;
      return (await read()).fontFamily;
    },
    saveFontFamily(value) {
      if (typeof value !== 'string' || value.trim().length > 128 || /[\u0000-\u001f\u007f]/.test(value)) {
        return Promise.reject(new Error('无效的字体名称'));
      }
      return save({ fontFamily: normalizeFontFamily(value) }).then(settings => settings.fontFamily);
    },
    async loadFontScale() {
      await pending;
      return (await read()).fontScale;
    },
    saveFontScale(value) {
      return save({ fontScale: normalizeFontScale(value) }).then(settings => settings.fontScale);
    },
    async loadPageScale() {
      await pending;
      return (await read()).pageScale;
    },
    async savePageScale(value) {
      const pageScale = (await pageShortcutSchema).normalizePageScale(value);
      return (await save({ pageScale })).pageScale;
    },
    async savePageShortcuts(value) {
      const { isPageShortcuts, normalizePageShortcuts } = await pageShortcutSchema;
      if (!isPageShortcuts(value)) throw new Error('无效的页面快捷键');
      return (await save({ pageShortcuts: normalizePageShortcuts(value) })).pageShortcuts;
    },
    async saveAutoUpdate(value) {
      if (typeof value !== 'boolean') throw new Error('无效的更新方式');
      return (await save({ autoUpdate: value })).autoUpdate;
    },
    async loadWebTheme() {
      await pending;
      return (await read()).webTheme;
    },
    saveWebTheme(value) {
      if (!['app', 'light', 'dark'].includes(value)) return Promise.reject(new Error('无效的网页外观'));
      return save({ webTheme: value }).then(settings => settings.webTheme);
    },
    async loadPopupTiming() {
      await pending;
      return (await read()).popupTiming;
    },
    savePopupTiming(value) {
      return save({ popupTiming: normalizePopupTiming(value) }).then(settings => settings.popupTiming);
    },
    async loadTaskbarPopupTheme() {
      await pending;
      return (await read()).taskbarPopupTheme;
    },
    saveTaskbarPopupTheme(value) {
      if (!taskbarPopupThemes.includes(value)) return Promise.reject(new Error('无效的悬浮窗主题'));
      return save({ taskbarPopupTheme: value }).then(settings => settings.taskbarPopupTheme);
    },
    async loadTaskbarHiddenPlaylists() {
      await pending;
      return (await read()).taskbarHiddenPlaylists;
    },
    saveTaskbarHiddenPlaylists(value) {
      if (!Array.isArray(value) || value.length > 10000 || !value.every(isTaskbarPlaylistId)) {
        return Promise.reject(new Error('无效的悬浮窗歌单设置'));
      }
      return save({ taskbarHiddenPlaylists: normalizeTaskbarHiddenPlaylists(value) }).then(settings => settings.taskbarHiddenPlaylists);
    },
    async loadTaskbarLyrics() {
      await pending;
      return (await read()).taskbarLyrics;
    },
    saveTaskbarLyrics(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的任务栏歌词设置'));
      return save({ taskbarLyrics: value }).then(settings => settings.taskbarLyrics);
    },
    async loadDesktopLyrics() {
      await pending;
      return (await read()).desktopLyrics;
    },
    saveDesktopLyrics(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的桌面歌词设置'));
      return save({ desktopLyrics: value }).then(settings => settings.desktopLyrics);
    },
    async loadDesktopLyricsScale() {
      await pending;
      return (await read()).desktopLyricsScale;
    },
    async saveDesktopLyricsScale(value) {
      const { isDesktopLyricsScale, normalizeDesktopLyricsScale } = await desktopLyricsSchema;
      if (!isDesktopLyricsScale(value)) throw new Error('无效的桌面歌词大小');
      return (await save({ desktopLyricsScale: normalizeDesktopLyricsScale(value) })).desktopLyricsScale;
    },
    saveDesktopLyricsLocked(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的桌面歌词锁定设置'));
      return save({ desktopLyricsLocked: value }).then(settings => settings.desktopLyricsLocked);
    },
    async saveDesktopLyricsLines(value) {
      const { isDesktopLyricsLines, normalizeDesktopLyricsLines } = await desktopLyricsSchema;
      if (!isDesktopLyricsLines(value)) throw new Error('无效的桌面歌词行数设置');
      return (await save({ desktopLyricsLines: normalizeDesktopLyricsLines(value) })).desktopLyricsLines;
    },
    async saveDesktopLyricsColor(value) {
      const { isDesktopLyricsColor, normalizeDesktopLyricsColor } = await desktopLyricsSchema;
      if (!isDesktopLyricsColor(value)) throw new Error('无效的桌面歌词颜色');
      return (await save({ desktopLyricsColor: normalizeDesktopLyricsColor(value) })).desktopLyricsColor;
    },
    async saveDesktopLyricsOpacity(value) {
      const { isDesktopLyricsOpacity, normalizeDesktopLyricsOpacity } = await desktopLyricsSchema;
      if (!isDesktopLyricsOpacity(value)) throw new Error('无效的桌面歌词透明度');
      return (await save({ desktopLyricsOpacity: normalizeDesktopLyricsOpacity(value) })).desktopLyricsOpacity;
    },
    async loadDownloadsDirectory() {
      await pending;
      return (await read()).downloadsDirectory;
    },
    saveDownloadsDirectory(value) {
      if (typeof value !== 'string' || !path.isAbsolute(value)) return Promise.reject(new Error('无效的下载文件夹'));
      return save({ downloadsDirectory: value }).then(settings => settings.downloadsDirectory);
    },
    savePlaylistSections(value) {
      if (typeof value?.netease !== 'boolean' || typeof value?.qqmusic !== 'boolean' ||
          !['netease', 'qqmusic'].includes(value?.first)) return Promise.reject(new Error('无效的在线歌单区域设置'));
      const { netease, qqmusic, first } = value;
      return save({ playlistSections: { netease, qqmusic, first } }).then(settings => settings.playlistSections);
    },
    async loadPlaylistDisplay() {
      await pending;
      return (await read()).playlistDisplay;
    },
    savePlaylistDisplay(value) {
      if (!value || !['list', 'tile', 'minimal'].includes(value.local) || !['list', 'tile', 'minimal'].includes(value.netease)) {
        return Promise.reject(new Error('无效的歌单展示方式'));
      }
      return save({ playlistDisplay: normalizePlaylistDisplay(value) }).then(settings => settings.playlistDisplay);
    },
    async loadPlaylistIconButtons() {
      await pending;
      return (await read()).playlistIconButtons;
    },
    savePlaylistIconButtons(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的歌单操作按钮设置'));
      return save({ playlistIconButtons: value }).then(settings => settings.playlistIconButtons);
    },
    async loadNeteaseFullPlaylist() {
      await pending;
      return (await read()).neteaseFullPlaylist;
    },
    saveNeteaseFullPlaylist(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的网易云歌曲列表设置'));
      return save({ neteaseFullPlaylist: value }).then(settings => settings.neteaseFullPlaylist);
    },
    async loadShufflePlaylistTracks() {
      await pending;
      return (await read()).shufflePlaylistTracks;
    },
    saveShufflePlaylistTracks(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的歌单歌曲顺序设置'));
      return save({ shufflePlaylistTracks: value }).then(settings => settings.shufflePlaylistTracks);
    },
    async loadTrackIndicators() {
      await pending;
      return (await read()).trackIndicators;
    },
    saveTrackIndicators(value) {
      if (typeof value?.source !== 'boolean' || typeof value?.download !== 'boolean') {
        return Promise.reject(new Error('无效的歌曲标志设置'));
      }
      return save({ trackIndicators: normalizeTrackIndicators(value) }).then(settings => settings.trackIndicators);
    },
    async loadTrackLocateSelection() {
      await pending;
      return (await read()).selectOnTrackLocate;
    },
    saveTrackLocateSelection(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的歌曲定位设置'));
      return save({ selectOnTrackLocate: value }).then(settings => settings.selectOnTrackLocate);
    },
    async loadReorderAnimation() {
      await pending;
      return (await read()).reorderAnimation;
    },
    saveReorderAnimation(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的拖动排序动效设置'));
      return save({ reorderAnimation: value }).then(settings => settings.reorderAnimation);
    },
    async saveCoverGlow(value) {
      const { coverGlowPages, normalizeCoverGlow } = await coverGlowSchema;
      if (!coverGlowPages.every(page => typeof value?.[page] === 'boolean')) {
        throw new Error('无效的封面光晕设置');
      }
      return (await save({ coverGlow: normalizeCoverGlow(value) })).coverGlow;
    },
    async saveBottomBarButtons(value, base) {
      const { bottomBarButtonIds, normalizeBottomBarButtons } = await bottomBarSchema;
      if (!bottomBarButtonIds.every(id => typeof value?.[id] === 'boolean')) {
        throw new Error('无效的底栏按钮设置');
      }
      const next = normalizeBottomBarButtons(value);
      return (await save(({ bottomBarButtons }) => ({
        bottomBarButtons: Object.fromEntries(bottomBarButtonIds.map(id =>
          [id, base?.[id] === next[id] ? bottomBarButtons[id] : next[id]])),
      }))).bottomBarButtons;
    },
    async saveNeteaseQuality(value) {
      return (await save({ neteaseQuality: (await musicQualitySchema).neteaseQuality(value) })).neteaseQuality;
    },
    async saveQQMusicQuality(value) {
      return (await save({ qqMusicQuality: (await musicQualitySchema).qqMusicQuality(value) })).qqMusicQuality;
    },
    async saveDownloadFormat(value) {
      return (await save({ downloadFormat: (await downloadFormatSchema).normalizeDownloadFormat(value) })).downloadFormat;
    },
    async saveCoverPresentation(value, base) {
      const { normalizeCoverPresentation } = await coverPresentationSchema;
      const next = normalizeCoverPresentation(value);
      return save(({ coverPresentation }) => {
        for (const key of ['lyrics', 'video']) {
          if (base?.[key] !== next[key]) coverPresentation[key] = next[key];
        }
        return { coverPresentation };
      }).then(settings => settings.coverPresentation);
    },
    async saveInspiration(value, base) {
      const { normalizeInspiration, inspirationStyles } = await inspirationSchema;
      const next = normalizeInspiration(value);
      return save(({ inspiration }) => {
        if (!base) return { inspiration: next };
        const previous = normalizeInspiration(base);
        if (previous.style !== next.style) inspiration.style = next.style;
        for (const style of inspirationStyles) {
          for (const key of Object.keys(next[style])) {
            if (previous[style][key] !== next[style][key]) inspiration[style][key] = next[style][key];
          }
        }
        return { inspiration };
      }).then(settings => settings.inspiration);
    },
    async saveAccent(value) {
      if (!(await accentSchema).isAccent(value)) throw new Error('无效的主题色');
      return (await save({ accent: value })).accent;
    },
    async saveCoverGlowStrength(value) {
      if (!(await coverGlowSchema).isGlowStrength(value)) throw new Error('无效的光晕强度');
      return (await save({ coverGlowStrength: value })).coverGlowStrength;
    },
    saveTrackDividers(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的歌曲分隔线设置'));
      return save({ trackDividers: value }).then(settings => settings.trackDividers);
    },
    async saveMusicMotionStrength(value) {
      if (!(await progressMotionSchema).isMusicMotionStrength(value)) throw new Error('无效的音乐联动强度');
      return (await save({ musicMotionStrength: value })).musicMotionStrength;
    },
    async saveLyricLayout(value) {
      if (!(await lyricLayoutSchema).isLyricLayout(value)) throw new Error('无效的歌词排版');
      return (await save({ lyricLayout: value })).lyricLayout;
    },
    async saveLyricAppearance(value, base) {
      const { lyricAppearanceFields } = await lyricAppearanceSchema;
      const fields = Object.keys(lyricAppearanceFields);
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          Object.keys(value).length !== fields.length || fields.some(field =>
            !Object.hasOwn(value, field) || !lyricAppearanceFields[field](value[field]))) {
        throw new Error('无效的歌词背景设置');
      }
      const changes = Object.fromEntries(fields.filter(field => value[field] !== base?.[field]).map(field => [field, value[field]]));
      return (await save(current => ({ lyricAppearance: { ...current.lyricAppearance, ...changes } }))).lyricAppearance;
    },
    async saveWallpaperTheme(value, base) {
      const { wallpaperThemeFields } = await wallpaperThemeSchema;
      const fields = Object.keys(wallpaperThemeFields);
      if (!value || fields.some(field => !wallpaperThemeFields[field](value[field]))) throw new Error('无效的 Wallpaper 主题设置');
      const changes = Object.fromEntries(fields.filter(field => value[field] !== base?.[field]).map(field => [field, value[field]]));
      return (await save(current => ({ wallpaperTheme: { ...current.wallpaperTheme, ...changes } }))).wallpaperTheme;
    },
    saveWallpaperEngineDirectory(wallpaperEngineDirectory) { return save({ wallpaperEngineDirectory }); },
    async saveStudyVoices(value, base) {
      const { isStudyVoiceFor } = await studyVoiceSchema;
      if (!isStudyVoiceFor(value?.ja, 'ja') || !isStudyVoiceFor(value?.en, 'en')) throw new Error('无效的点读人声');
      return (await save(({ studyVoices }) => ({ studyVoices: {
        ja: value.ja === base?.ja ? studyVoices.ja : value.ja,
        en: value.en === base?.en ? studyVoices.en : value.en,
      } }))).studyVoices;
    },
    async saveVinylThickness(value) {
      if (!(await vinylSchema).isVinylThickness(value)) throw new Error('无效的黑胶粗细');
      return (await save({ vinylThickness: value })).vinylThickness;
    },
    async saveVinylEffect(value) {
      if (!(await vinylSchema).isVinylEffect(value)) throw new Error('无效的音乐律动效果');
      return (await save({ vinylEffect: value })).vinylEffect;
    },
    async saveVinylRotation(value) {
      if (typeof value !== 'boolean') throw new Error('无效的黑胶旋转设置');
      return (await save({ vinylRotation: value })).vinylRotation;
    },
    async saveProgressMotion(value) {
      if (!(await progressMotionSchema).isProgressMotion(value)) throw new Error('无效的进度条动效');
      return (await save({ progressMotion: value })).progressMotion;
    },
    savePlaylistScrollbar(value) {
      if (!playlistScrollbars.includes(value)) return Promise.reject(new Error('无效的歌单滚动条设置'));
      return save({ playlistScrollbar: value }).then(settings => settings.playlistScrollbar);
    },
    async loadTrackHoverStyle() {
      await pending;
      return (await read()).trackHoverStyle;
    },
    saveTrackHoverStyle(value) {
      if (!trackHoverStyles.includes(value)) return Promise.reject(new Error('无效的歌曲悬停样式'));
      return save({ trackHoverStyle: value }).then(settings => settings.trackHoverStyle);
    },
    async loadRecentPlaylistsFirst() {
      await pending;
      return (await read()).recentPlaylistsFirst;
    },
    async loadSkipUnavailable() {
      await pending;
      return (await read()).skipUnavailable;
    },
    saveSkipUnavailable(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的自动跳过设置'));
      return save({ skipUnavailable: value }).then(settings => settings.skipUnavailable);
    },
    saveShufflePrevious(value) {
      if (value !== 'history' && value !== 'random') return Promise.reject(new Error('无效的随机播放上一首设置'));
      return save({ shufflePrevious: value }).then(settings => settings.shufflePrevious);
    },
    saveRecentPlaylistsFirst(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的歌单排序设置'));
      return save({ recentPlaylistsFirst: value }).then(settings => settings.recentPlaylistsFirst);
    },
    async loadWheelControls() {
      await pending;
      return (await read()).wheelControls;
    },
    saveWheelControls(value) {
      if (typeof value !== 'boolean') return Promise.reject(new Error('无效的滚轮控制设置'));
      return save({ wheelControls: value }).then(settings => settings.wheelControls);
    },
    async loadNeteaseRefreshMinutes() {
      await pending;
      return (await read()).neteaseRefreshMinutes;
    },
    saveNeteaseRefreshMinutes(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        return Promise.reject(new Error('无效的歌单刷新间隔'));
      }
      return save({ neteaseRefreshMinutes: normalizeNeteaseRefreshMinutes(value) }).then(settings => settings.neteaseRefreshMinutes);
    },
    async loadQQMusicRefreshMinutes() {
      await pending;
      return (await read()).qqMusicRefreshMinutes;
    },
    saveQQMusicRefreshMinutes(value) {
      if (!Number.isInteger(value) || value < 0 || value > 1440) return Promise.reject(new Error('无效的 QQ 音乐歌单刷新间隔'));
      return save({ qqMusicRefreshMinutes: value, qqMusicRefreshExplicit: true }).then(settings => settings.qqMusicRefreshMinutes);
    },
    flush() { return pending; },
  };
}

module.exports = { createUiSettingsStore, normalizeFontScale, normalizePopupTiming, normalizePlaylistDisplay, normalizeTrackIndicators, normalizeNeteaseRefreshMinutes };
