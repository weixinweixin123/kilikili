const { app, BrowserWindow, session, ipcMain, nativeTheme, systemPreferences, nativeImage, screen, globalShortcut } = require('electron');
const path = require('node:path');
const { createGlobalShortcutController } = require('./global-shortcuts.cjs');
const { createTaskbarController } = require('./taskbar.cjs');
const { createDesktopLyricsController } = require('./desktop-lyrics.cjs');
const { createTaskbarPopup, popupPartition } = require('./taskbar-popup.cjs');
const { createTaskbarHoverProbe } = require('./taskbar-hover-native.cjs');
const { createPopupOrderApi } = require('./taskbar-popup-order.cjs');
const { getTaskbarTheme } = require('./windows-theme.cjs');

async function setupTaskbar({
  send, mainWindow, sourceStateGate, appUrl, qqMusic, uiSettingsStore, popupLayoutStore, desktopLyricsLayoutStore, netease, trusted,
  startupUi, popupLayout, desktopLyricsLayout, taskbarTheme, preview, popupTheme, getAudioFrame,
}) {
  const loadLyrics = songId => songId.startsWith('qqmusic:') ? qqMusic.lyrics('https://y.qq.com/n/ryqq/songDetail/' + songId.slice(8))
    : netease.lyrics(`kilikili-netease:${songId}`);
  const taskbarPopup = createTaskbarPopup({
    host: mainWindow, BrowserWindow, screen, preview,
    motionEnabled: () => {
      const settings = systemPreferences.getAnimationSettings();
      return settings.shouldRenderRichAnimation && !settings.prefersReducedMotion;
    },
    createProbe: createTaskbarHoverProbe, createOrder: createPopupOrderApi,
    url: `${appUrl}#taskbar-popup`, preload: path.join(__dirname, 'taskbar-popup-preload.cjs'),
    theme: popupTheme(taskbarTheme), timing: startupUi?.popupTiming,
    fontFamily: startupUi?.fontFamily, wheelControls: startupUi?.wheelControls,
    fontWeight: startupUi?.fontWeight, fontScale: startupUi?.fontScale, popupFont: startupUi?.pageFonts?.popup,
    accent: startupUi?.accent, coverGlow: startupUi?.coverGlow?.popup, coverGlowStrength: startupUi?.coverGlowStrength,
    hiddenPlaylists: startupUi?.taskbarHiddenPlaylists, layout: popupLayout,
    saveLayout: popupLayoutStore.save,
    dispatch: request => send('taskbar:request', request),
    onPlaylistWidget: open => send('taskbar:playlist-widget', open),
    loadLyrics,
    getAudioFrame,
  });
  session.fromPartition(popupPartition).setDisplayMediaRequestHandler((request, callback) =>
    taskbarPopup.grantSpectrum(request, callback));
  taskbarPopup.prepare();
  const desktopLyrics = createDesktopLyricsController({
    BrowserWindow, screen, host: mainWindow, appUrl,
    preload: path.join(__dirname, 'desktop-lyrics-preload.cjs'),
    enabled: startupUi?.desktopLyrics === true, scale: startupUi?.desktopLyricsScale, layout: desktopLyricsLayout,
    saveLayout: desktopLyricsLayoutStore?.save, settings: startupUi, platform: process.platform, loadLyrics,
  });
  const taskbar = createTaskbarController(mainWindow, {
    preview,
    icons: Object.fromEntries(['light', 'dark'].map(theme => [theme, Object.fromEntries(
      ['previous', 'play', 'pause', 'next'].map(name =>
        [name, nativeImage.createFromPath(path.join(__dirname, `../assets/taskbar/${theme}/${name}.png`))]),
    )])),
    dispatch: action => send('taskbar:action', action),
    dark: taskbarTheme === 'dark',
    taskbarLyrics: startupUi?.taskbarLyrics === true,
    loadLyrics,
  });
  const shortcuts = createGlobalShortcutController({
    api: globalShortcut,
    load: () => uiSettingsStore.loadGlobalShortcuts(),
    save: value => uiSettingsStore.saveGlobalShortcuts(value),
    dispatch: action => send('global-shortcuts:action', action),
  });
  await shortcuts.initialize();
  mainWindow.on('blur', () => { void shortcuts.setRecording(false).catch(() => {}); });
  mainWindow.webContents.on('did-start-loading', () => { void shortcuts.setRecording(false).catch(() => {}); });
  mainWindow.webContents.on('render-process-gone', () => { void shortcuts.setRecording(false).catch(() => {}); });
  mainWindow.on('closed', () => shortcuts.dispose());
  const updateTaskbarTheme = () => {
    const theme = getTaskbarTheme(nativeTheme);
    taskbar?.setSystemTheme(theme);
    taskbarPopup.setTheme(popupTheme(theme));
  };
  nativeTheme.on('updated', updateTaskbarTheme);
  mainWindow.on('closed', () => nativeTheme.removeListener('updated', updateTaskbarTheme));
  const resetTaskbar = () => { sourceStateGate.reset(); taskbar.reset(); taskbarPopup.reset(); desktopLyrics.reset(); };
  mainWindow.webContents.on('did-start-loading', resetTaskbar);
  mainWindow.webContents.on('render-process-gone', resetTaskbar);
  mainWindow.on('closed', () => { taskbar.dispose(); taskbarPopup.dispose(); desktopLyrics.dispose(); });
  ipcMain.on('taskbar:state', (event, state) => {
    if (trusted(event)) { taskbar.update(state); taskbarPopup.update(state); desktopLyrics.update(state); }
  });
  ipcMain.on('taskbar:time', (event, sourceKey, time) => {
    if (trusted(event)) { taskbar.updateTime(sourceKey, time); taskbarPopup.updateTime(sourceKey, time); desktopLyrics.updateTime(sourceKey, time); }
  });
  ipcMain.on('taskbar:acknowledge', (event, id, success) => {
    if (trusted(event) && typeof id === 'string') taskbarPopup.acknowledge(id, success);
  });
  ipcMain.handle('taskbar-popup:snapshot', event => {
    if (!taskbarPopup.isTrusted(event)) throw new Error('不允许的页面请求');
    return taskbarPopup.snapshot();
  });
  const openMainFromPopup = () => {
    if (mainWindow.isDestroyed()) return;
    if (!taskbarPopup.isDetached()) taskbarPopup.hide();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
  };
  ipcMain.handle('taskbar-popup:request', async (event, input) => {
    if (!taskbarPopup.isTrusted(event)) return false;
    const success = await taskbarPopup.request(input);
    if (success && input.action === 'collect') openMainFromPopup();
    return success;
  });
  ipcMain.handle('taskbar-popup:detach', (event, value) =>
    taskbarPopup.isTrusted(event) && taskbarPopup.setDetached(value));
  ipcMain.handle('taskbar-popup:widget', (event, value) =>
    taskbarPopup.isTrusted(event) && taskbarPopup.setWidget(value));
  ipcMain.handle('taskbar-popup:lyrics', (event, sourceKey, songId) => taskbarPopup.requestLyrics(event, sourceKey, songId));
  ipcMain.handle('desktop-lyrics:bounds', (event, bounds) => {
    if (!desktopLyrics.isTrusted(event)) return false;
    return desktopLyrics.setBounds(bounds);
  });
  ipcMain.on('taskbar-popup:levels', (event, sourceKey, levels) => {
    if (taskbarPopup.acceptsProgress(event, sourceKey, levels)) send('progress:levels', { sourceKey, levels });
  });
  ipcMain.handle('taskbar-popup:spectrum', (event, sourceKey, id) => taskbarPopup.startSpectrum(event, sourceKey, id));
  ipcMain.on('taskbar-popup:interacting', (event, value) => {
    if (taskbarPopup.isTrusted(event)) taskbarPopup.setInteracting(value);
  });
  ipcMain.on('taskbar-popup:hide', event => { if (taskbarPopup.isTrusted(event)) taskbarPopup.hide(); });
  ipcMain.on('taskbar-popup:close-app', event => { taskbarPopup.closeApp(event); });
  ipcMain.on('taskbar-popup:open-main', event => {
    if (taskbarPopup.isTrusted(event)) openMainFromPopup();
  });

  return { taskbar, taskbarPopup, desktopLyrics, shortcuts };
}

module.exports = { setupTaskbar };
