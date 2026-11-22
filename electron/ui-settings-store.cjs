const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeGlobalShortcuts } = require('./global-shortcuts.cjs');

function normalizeFontFamily(value) {
  return typeof value === 'string' && value.trim().length <= 128 && !/[\u0000-\u001f\u007f]/.test(value)
    ? value.trim() : '';
}

function normalizeFontScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : 1;
  return Math.round(Math.max(0.8, Math.min(1.3, scale)) * 100) / 100;
}

function normalizePageScale(value) {
  const scale = typeof value === 'number' && Number.isFinite(value) ? value : 1;
  return Math.round(Math.max(0.75, Math.min(1.5, scale)) * 100) / 100;
}

function normalizePopupTiming(value) {
  const delay = (input, fallback, max) => typeof input === 'number' && Number.isFinite(input)
    ? Math.round(Math.max(0, Math.min(max, input))) : fallback;
  return { enabled: typeof value?.enabled === 'boolean' ? value.enabled : true,
    showDelay: delay(value?.showDelay, 60, 2000), hideDelay: delay(value?.hideDelay, 260, 5000) };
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
  const defaults = () => ({ fontScale: 1, fontFamily: '', pageScale: 1, webTheme: 'app', popupTiming: normalizePopupTiming(null),
    downloadsDirectory: null, playlistDisplay: normalizePlaylistDisplay(null), trackIndicators: normalizeTrackIndicators(null),
    selectOnTrackLocate: false, reorderAnimation: true, neteaseRefreshMinutes: 30, globalShortcuts: normalizeGlobalShortcuts(null) });
  async function read() {
    let contents;
    try { contents = await fs.readFile(filePath, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return defaults();
      throw error;
    }
    try {
      const value = JSON.parse(contents);
      return { fontScale: normalizeFontScale(value?.fontScale),
        fontFamily: normalizeFontFamily(value?.fontFamily),
        pageScale: normalizePageScale(value?.pageScale),
        webTheme: ['app', 'light', 'dark'].includes(value?.webTheme) ? value.webTheme : 'app',
        popupTiming: normalizePopupTiming(value?.popupTiming),
        playlistDisplay: normalizePlaylistDisplay(value?.playlistDisplay),
        trackIndicators: normalizeTrackIndicators(value?.trackIndicators),
        selectOnTrackLocate: value?.selectOnTrackLocate === true,
        reorderAnimation: value?.reorderAnimation !== false,
        neteaseRefreshMinutes: normalizeNeteaseRefreshMinutes(value?.neteaseRefreshMinutes),
        globalShortcuts: normalizeGlobalShortcuts(value?.globalShortcuts),
        downloadsDirectory: typeof value?.downloadsDirectory === 'string' && path.isAbsolute(value.downloadsDirectory)
          ? value.downloadsDirectory : null };
    } catch { return defaults(); }
  }
  function save(patch) {
    const write = pending.then(async () => {
      const settings = { ...await read(), ...patch };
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
    async snapshot() { await pending; return read(); },
    // Called only with the explicitly validated cross-device preference allowlist.
    saveSynced(patch) {
      const allowed = ['fontScale', 'fontFamily', 'pageScale', 'webTheme', 'popupTiming', 'playlistDisplay', 'trackIndicators',
        'selectOnTrackLocate', 'reorderAnimation', 'neteaseRefreshMinutes', 'globalShortcuts'];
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
    savePageScale(value) {
      return save({ pageScale: normalizePageScale(value) }).then(settings => settings.pageScale);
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
    async loadDownloadsDirectory() {
      await pending;
      return (await read()).downloadsDirectory;
    },
    saveDownloadsDirectory(value) {
      if (typeof value !== 'string' || !path.isAbsolute(value)) return Promise.reject(new Error('无效的下载文件夹'));
      return save({ downloadsDirectory: value }).then(settings => settings.downloadsDirectory);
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
    flush() { return pending; },
  };
}

module.exports = { createUiSettingsStore, normalizeFontScale, normalizePageScale, normalizePopupTiming, normalizePlaylistDisplay, normalizeTrackIndicators, normalizeNeteaseRefreshMinutes };
