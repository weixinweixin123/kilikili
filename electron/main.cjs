const { app, BrowserWindow, WebContentsView, session, protocol, ipcMain, dialog, nativeTheme, nativeImage, screen, shell, safeStorage, clipboard, globalShortcut, desktopCapturer } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { readMedia, controlMedia, configureSongTrim, requestPlayerFullscreen } = require('./media.cjs');
const { normalizePlaybackRate } = require('../shared/playback-rate.mjs');
const { normalizeSongTrim, songTrimRange } = require('../shared/song-trim.mjs');
const { createSourceStateGate } = require('./source-state.cjs');
const { createSourceLayout } = require('./source-layout.cjs');
const { createLyricsPresentation } = require('./lyrics-presentation.cjs');
const { loadSourcePage } = require('./source-navigation.cjs');
const { createRecentStore } = require('./recent-store.cjs');
const { createAudioSettingsStore } = require('./audio-settings-store.cjs');
const { createAppearanceStore } = require('./appearance-store.cjs');
const { createUiSettingsStore } = require('./ui-settings-store.cjs');
const { registerSettingsIpc } = require('./settings-ipc.cjs');
const { allowLocalFonts } = require('./font-access.cjs');
const { createGlobalShortcutController } = require('./global-shortcuts.cjs');
const { createWebThemeController } = require('./web-theme.cjs');
const { createLibraryStore } = require('./library-store.cjs');
const { createLibrarySync, readJson: readLibraryJson, writeJson: writeLibraryJson } = require('./library-sync.cjs');
const { createSettingsSyncStore } = require('./settings-sync-store.cjs');
const { createAppUpdates } = require('./app-updates.cjs');
const { createBaiduDrive, checkedConfig: checkedBaiduConfig } = require('./baidu-drive.cjs');
const { authorizeBaidu } = require('./baidu-oauth.cjs');
const { getProfilePath } = require('./profile-path.cjs');
const { exportRecording, allowMicrophone } = require('./recording.cjs');
const { createTaskbarController } = require('./taskbar.cjs');
const { createTaskbarPreview } = require('./taskbar-preview.cjs');
const { createTaskbarPopup, normalizePopupLayout, popupPartition } = require('./taskbar-popup.cjs');
const { createTaskbarHoverProbe } = require('./taskbar-hover-native.cjs');
const { createPopupOrderApi } = require('./taskbar-popup-order.cjs');
const { getTaskbarTheme, resolvePopupTheme } = require('./windows-theme.cjs');
const { createVideoMetadataService, createVideoAvailabilityService } = require('./video-metadata.cjs');
const { createVideoCommentsService } = require('./video-comments.cjs');
const { createAudioTransfer } = require('./audio-download.cjs');
const { createSongDownloads } = require('./song-downloads.cjs');
const { createAudioCache } = require('./audio-cache.cjs');
const { createListeningBrowser } = require('./listening-browser.cjs');
const { createWorkspaceStore, normalizeWindowState, fitWindowBounds } = require('./workspace-store.cjs');
const { createListeningStats } = require('./listening-stats.cjs');
const { createNeteaseService } = require('./netease.cjs');
const { createBilibiliCollections } = require('./bilibili-collections.cjs');
const { createPlaylistBindings } = require('./playlist-bindings.cjs');
const { createSongRecognition } = require('./song-recognition.cjs');
const { createNeteaseRefresh } = require('./netease-refresh.cjs');
const { createBilibiliAccount } = require('./bilibili-account.cjs');
const { createNeteaseAuthStore } = require('./netease-auth-store.cjs');
const { createNeteaseOrderStore } = require('./netease-order-store.cjs');
const { createNeteaseVisibilityStore } = require('./netease-visibility-store.cjs');
const { createNeteaseLocalLibrary, defaultNeteaseDirectories } = require('./netease-local-library.cjs');
const { SCHEME: ncmScheme, createNcmAudioSource } = require('./netease-ncm.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: ncmScheme,
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);
const ncmAudio = createNcmAudioSource();

let mainWindow, sourceView, mediaFrame, timer;
let taskbar, taskbarPopup, shortcuts;
const sourceStateGate = createSourceStateGate();
let armedUntil = 0;
let polling = false;
let closing = false;
let presentationRequest = 0;
let microphoneArmedUntil = 0;
let recordingDirty = false;
let savingRecording = false;
let sourceRevision = 0;
let sourceOpenSequence = 0;
let sourceRequestId = '';
let sourceRequestedUrl = '';
let sourceResolvedUrl = '';
let sourceResolvedRevision = -1;
let sourceEndedRequest = '';
let sourceGestureUntil = 0;
let preferredPlaybackRate;
let localSourceIdentity = '';
let cachedSource = null;
let remoteSource = null;
let restoringVideoToken = '';
const smoke = process.argv.includes('--smoke-test');
const devUrl = process.env.VITE_DEV_SERVER_URL;
const appUrl = devUrl || pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
let tools, libraryTools, workspaceStore, normalizeWorkspace, syncDocuments, trimSyncTools;
let videoMetadata;
let currentTheme;
let appMode = 'karaoke';
let songTrims;
let trimmedFrame;
let listeningContext;
let listeningSampleRevision = 0;
const localAudioFiles = new Map();
function localAudioId(filePath) {
  return createHash('sha256').update(path.resolve(filePath).toLowerCase()).digest('hex').slice(0, 32);
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// The source tab and its captured/processed output belong to one player.
// Chromium's separate media sessions otherwise suspend the source when output starts.
app.commandLine.appendSwitch('disable-features', 'MediaSessionService');
if (process.platform === 'win32') app.setAppUserModelId('local.shengban.karaoke');

// Normal launches share a profile, independent of packaging or installation path.
const appDataPath = getProfilePath(app.getPath('appData'), {
  smoke, devUrl, testDataPath: process.env.SHENGBAN_TEST_DATA_DIR,
});
app.setPath('userData', appDataPath);
app.setPath('sessionData', appDataPath);
const recentStore = createRecentStore(path.join(appDataPath, 'recent.json'));
const audioSettingsStore = createAudioSettingsStore(path.join(appDataPath, 'audio-settings.json'));
const appearanceStore = createAppearanceStore(path.join(appDataPath, 'appearance.json'));
const uiSettingsStore = createUiSettingsStore(path.join(appDataPath, 'ui-settings.json'));
const libraryStore = createLibraryStore(path.join(appDataPath, 'library.json'));
let applySyncedSettings = async () => {};
const syncedSettingsStore = createSettingsSyncStore({ ui: uiSettingsStore, audio: audioSettingsStore, appearance: appearanceStore,
  onApplied: settings => applySyncedSettings(settings) });
const baiduDrive = createBaiduDrive({ filePath: path.join(appDataPath, 'baidu-drive.json'), encryption: safeStorage,
  onStatus: state => send('baidu-drive:status', state) });
const neteaseVisibilityStore = createNeteaseVisibilityStore(path.join(appDataPath, 'netease-visibility.json'));
const librarySync = createLibrarySync({ filePath: path.join(appDataPath, 'library-sync.json'), store: libraryStore, cloud: baiduDrive,
  settings: syncedSettingsStore, visibility: neteaseVisibilityStore, onVisibility: value => send('netease:visibility:changed', value),
  songTrimSync: {
    read: () => songTrims?.document,
    apply: document => updateSongTrims(current => {
      const clock = Math.max(current.document.clock, document.clock);
      const records = trimSyncTools.mergeTrimRecords([current.document, document]);
      if (clock === current.document.clock && JSON.stringify(records) === JSON.stringify(current.document.songTrims ?? [])) return current;
      return { ...current, document: { ...current.document, clock, songTrims: records } };
    }),
  },
  onLibrary: snapshot => {
    for (const track of snapshot.library.playlists.flatMap(item => item.tracks)) {
      if (track.kind === 'local') localAudioFiles.set(track.url, track.localPath);
    }
    send('library:changed', snapshot);
  }, onStatus: state => send('library-sync:status', state) });
const windowStore = createWorkspaceStore(path.join(appDataPath, 'window-state.json'), normalizeWindowState);
const popupLayoutStore = createWorkspaceStore(path.join(appDataPath, 'taskbar-popup-layout.json'), normalizePopupLayout);
const songTrimStore = createWorkspaceStore(path.join(appDataPath, 'song-trims.json'), value => ({
  version: 1,
  document: value ? syncDocuments.checkedSyncDocument(value.document) : syncDocuments.emptySyncDocument(randomUUID()),
  local: Object.fromEntries(Object.entries(value?.local ?? {}).flatMap(([url, value]) => {
    const trim = normalizeSongTrim(value);
    return libraryTools.trackIdentity(url) === url && url.startsWith('kilikili-local:') && trim ? [[url, trim]] : [];
  })),
}));
let songTrimWrite = Promise.resolve();
let songTrimValues = {};
function updateSongTrims(change) {
  const write = songTrimWrite.then(async () => {
    if (closing || !songTrims) throw new Error('暂时无法保存裁剪设置');
    const next = change(songTrims);
    if (next !== songTrims) {
      songTrims = await songTrimStore.save(next);
      songTrimValues = { ...trimSyncTools.materializeSongTrims(songTrims.document), ...songTrims.local };
      send('song-trims:changed', songTrimValues);
      void readSource();
    }
    return songTrimValues;
  });
  songTrimWrite = write.catch(() => {});
  return write;
}
const listeningStats = createListeningStats(path.join(appDataPath, 'listening-stats.json'), {
  onHistory: tracks => send('playback-history:changed', tracks),
  onPlaylistPlay: (id, plays) => send('listening-stats:playlist-play', { id, plays }),
});
let indexedPlaybackHistory;
function loadIndexedPlaybackHistory() {
  indexedPlaybackHistory ??= listeningStats.readHistory().then(history => {
    for (const track of history) {
      if (track.kind === 'local' && !localAudioFiles.has(track.url)) localAudioFiles.set(track.url, track.localPath);
    }
  });
  return indexedPlaybackHistory;
}
const netease = createNeteaseService({ auth: createNeteaseAuthStore(path.join(appDataPath, 'netease-auth.json'), safeStorage) });
const songRecognition = createSongRecognition({ match: (fingerprint, duration) => netease.matchAudio(fingerprint, duration) });
const neteaseRefresh = createNeteaseRefresh({
  filePath: path.join(appDataPath, 'netease-metadata.json'), service: netease,
  loadMinutes: () => uiSettingsStore.loadNeteaseRefreshMinutes(),
  onAccount: state => send('netease:account-changed', state),
  onUpdate: update => send('netease:metadata-changed', update),
});
const neteaseOrderStore = createNeteaseOrderStore(path.join(appDataPath, 'netease-order.json'));
const neteaseLocal = createNeteaseLocalLibrary({
  filePath: path.join(appDataPath, 'netease-local.json'),
  defaults: smoke ? [] : defaultNeteaseDirectories({ music: app.getPath('music'), home: app.getPath('home') }),
  database: smoke ? undefined : path.join(app.getPath('home'), 'AppData/Local/NetEase/CloudMusic/Library/library.dat'),
});
const instanceLock = app.requestSingleInstanceLock();
if (!instanceLock) app.quit();
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

function isAppPage(contents, url) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && contents === mainWindow.webContents &&
    !contents.isDestroyed() && typeof url === 'string' && url.split('#')[0] === appUrl);
}

function trusted(event) {
  const frame = event.senderFrame;
  return Boolean(frame && isAppPage(event.sender, frame.url) && frame === event.sender.mainFrame);
}

function handle(channel, fn, { syncSettings = false } = {}) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('不允许的页面请求');
    if (syncSettings) return librarySync.saveSettings(async () => {
      const result = await fn(...args);
      send('settings:changed', { ...await syncedSettingsStore.snapshot(), theme: currentTheme, shortcutStatus: shortcuts.snapshot() });
      return result;
    });
    return fn(...args);
  });
}

function send(channel, payload) {
  if (channel === 'source:reset') { sourceStateGate.reset(); taskbar?.reset(); taskbarPopup?.resetSource(payload?.loading === true); }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (channel === 'source:state' && !sourceStateGate.changed(payload)) return;
    mainWindow.webContents.send(channel, payload);
  }
}

function allowedSource(url) {
  if (remoteSource && playbackIdentity(url) === remoteSource.url) return true;
  if (playbackIdentity(url) === localSourceIdentity && localSourceIdentity) return true;
  if (cachedSource && playbackIdentity(url) === cachedSource.url) return true;
  if (tools.isBilibiliUrl(url)) return true;
  if (!smoke || !devUrl) return false;
  try { return new URL(url).origin === new URL(devUrl).origin && ['/test-source.html', '/test-browse.html'].includes(new URL(url).pathname); }
  catch { return false; }
}

function videoIdentity(url) {
  if (smoke && devUrl) {
    try {
      const page = new URL(url);
      if (page.origin === new URL(devUrl).origin && page.pathname === '/test-source.html') return libraryTools.canonicalVideoUrl(page.searchParams.get('video'));
    } catch { return ''; }
  }
  return libraryTools.canonicalVideoUrl(url);
}

function playbackIdentity(url) {
  try {
    const page = new URL(url);
    const localPage = new URL(pathToFileURL(path.join(__dirname, 'local-audio.html')).href);
    const remotePage = new URL(pathToFileURL(path.join(__dirname, 'remote-audio.html')).href);
    const sameFile = target => page.protocol === target.protocol && page.host === target.host && page.pathname === target.pathname;
    if (remoteSource && sameFile(remotePage) &&
        page.searchParams.get('id') === remoteSource.id) return remoteSource.url;
    if (cachedSource && sameFile(localPage) &&
        page.searchParams.get('id') === cachedSource.id) return cachedSource.url;
    if (localSourceIdentity && sameFile(localPage) &&
        page.searchParams.get('id') === localSourceIdentity.slice('kilikili-local:'.length)) return localSourceIdentity;
  } catch { /* Only registered local playback pages receive a local identity. */ }
  return videoIdentity(url);
}

async function controlLocal(identity, action, value) {
  if (identity !== localSourceIdentity || !mediaFrame) return false;
  // Local playback uses the same timeline controls as the remote players.
  if (['toggle', 'play', 'restart', 'pause', 'seek', 'loop'].includes(action)) {
    return mediaFrame.executeJavaScript(controlMedia(action, value), true);
  }
  if (identity !== localSourceIdentity || !sourceView || sourceView.webContents.isDestroyed()
      || action !== 'volume') return false;
  const number = Number(value);
  return mediaFrame.executeJavaScript(`(() => {
    const audio = document.querySelector('audio');
    if (!audio) return false;
    audio.volume = Math.max(0, Math.min(1, ${Number.isFinite(number) ? number : 0}));
    return true;
  })()`);
}

let lastPlayback;
async function readSource() {
  if (polling || !sourceView || sourceView.webContents.isDestroyed() || closing) return;
  polling = true;
  const revision = sourceRevision;
  const requestId = sourceRequestId;
  const sampleRevision = listeningSampleRevision;
  try {
    const pageUrl = sourceView.webContents.getURL();
    const fixture = smoke && devUrl && new URL(pageUrl).pathname === '/test-source.html';
    const localPage = (localSourceIdentity || cachedSource) && playbackIdentity(pageUrl) === (cachedSource?.url || localSourceIdentity);
    const remotePage = remoteSource && playbackIdentity(pageUrl) === remoteSource.url;
    if (!new URL(pageUrl).pathname.startsWith('/video/') && !fixture && !localPage && !remotePage) {
      mediaFrame = undefined;
      listeningStats.interrupt();
      send('source:state', { loaded: true, available: false, pageTitle: sourceView.webContents.getTitle(), url: pageUrl, requestId, navigation: revision });
      return;
    }
    let found = null;
    for (const frame of sourceView.webContents.mainFrame.framesInSubtree) {
      try {
        let timeout;
        const state = await Promise.race([
          frame.executeJavaScript(readMedia),
          new Promise(resolve => { timeout = setTimeout(() => resolve(null), 1200); }),
        ]).finally(() => clearTimeout(timeout));
        if (state && (!found || (!state.paused && found.state.paused) || state.duration > found.state.duration && state.paused === found.state.paused)) {
          found = { frame, state };
        }
      } catch { /* A platform frame may navigate between polls. */ }
    }
    if (revision !== sourceRevision || requestId !== sourceRequestId || pageUrl !== sourceView.webContents.getURL()) return;
    const publicUrl = remotePage ? remoteSource.url : localPage ? cachedSource?.url || localSourceIdentity : fixture ? libraryTools.canonicalVideoUrl(new URL(pageUrl).searchParams.get('video')) : pageUrl;
    const identity = libraryTools.trackIdentity(publicUrl);
    const requested = sourceResolvedRevision === revision && sourceResolvedUrl === identity ? sourceRequestedUrl : '';
    const trim = appMode === 'listen' && (songTrimValues[identity] ?? songTrimValues[requested]);
    const range = found ? songTrimRange(trim || null, found.state.duration) : null;
    if (trimmedFrame && trimmedFrame !== found?.frame) {
      await trimmedFrame.executeJavaScript(configureSongTrim(null, '')).catch(() => {});
      trimmedFrame = undefined;
    }
    const key = range ? JSON.stringify([revision, requestId, range.start, range.end]) : '';
    if (found && key !== (found.state.trimKey || '')) {
      await found.frame.executeJavaScript(configureSongTrim(range, key));
      trimmedFrame = range ? found.frame : undefined;
      found.state = await found.frame.executeJavaScript(readMedia) ?? found.state;
    }
    if (revision !== sourceRevision || requestId !== sourceRequestId || pageUrl !== sourceView.webContents.getURL()) return;
    mediaFrame = found?.frame;
    const rate = preferredPlaybackRate;
    if (found && rate !== undefined && (found.state.rate !== rate || found.state.preservesPitch === false)) {
      const applied = await found.frame.executeJavaScript(controlMedia('rate', rate)).catch(() => false);
      if (revision !== sourceRevision || requestId !== sourceRequestId || pageUrl !== sourceView.webContents.getURL()) return;
      if (applied) Object.assign(found.state, { rate, preservesPitch: true });
    }
    const snapshot = {
      loaded: true,
      available: Boolean(found),
      pageTitle: sourceView.webContents.getTitle(),
      ...(found?.state || {}),
      ...(cachedSource && localPage ? { title: cachedSource.title, artist: cachedSource.artist, cover: cachedSource.cover,
        cached: !cachedSource.downloaded, downloaded: cachedSource.downloaded } : {}),
      ...(remotePage ? { title: remoteSource.title, artist: remoteSource.artist, cover: remoteSource.cover,
        localFile: remoteSource.localFile === true } : {}),
      ...(appMode === 'listen' && requestId && sourceEndedRequest === requestId ? { ended: true, paused: true } : {}),
      url: publicUrl || pageUrl,
      requestId, navigation: revision,
      requestedUrl: sourceResolvedRevision === revision ? sourceRequestedUrl : '',
      resolvedUrl: sourceResolvedRevision === revision ? sourceResolvedUrl : '',
    };
    const track = found ? libraryTools.normalizeTrack({ ...snapshot,
        ...(remotePage ? { kind: 'netease' } : {}),
        ...(localPage && localSourceIdentity ? { kind: 'local', localPath: localAudioFiles.get(publicUrl) } : {}),
      }) : null;
    if (track) lastPlayback = { mode: appMode, track, time: snapshot.time };
    if (!closing && appMode === 'listen' && sampleRevision === listeningSampleRevision) {
      const context = listeningContext?.requestId === requestId ? listeningContext : undefined;
      listeningStats.observe(snapshot, context?.origin, context?.track, track);
    }
    send('source:state', snapshot);
  } catch {
    if (revision === sourceRevision) mediaFrame = undefined;
  } finally {
    polling = false;
  }
}

function getDoubleClickTime() {
  if (process.platform === 'win32') {
    try {
      const user32 = require('koffi').load('user32.dll');
      return user32.func('uint32_t __stdcall GetDoubleClickTime()')();
    } catch { /* Use the default interval when the native API is unavailable. */ }
  }
  return 500;
}

async function createWindow() {
  const [savedAudio, savedWindow, savedTheme, startupUi, popupLayout] = await Promise.all([
    audioSettingsStore.load().catch(() => null),
    windowStore.load().catch(() => normalizeWindowState(null)),
    appearanceStore.load().catch(error => {
      console.error('Failed to load appearance:', error.message);
      return null;
    }),
    uiSettingsStore.snapshot().catch(error => {
      console.error('Failed to load interface settings:', error.message);
      return null;
    }),
    popupLayoutStore.load().catch(() => undefined),
  ]);
  let pauseOnLeaveVideo = savedAudio?.pauseOnLeaveVideo === true;
  const restoredBounds = fitWindowBounds(savedWindow.bounds, screen.getAllDisplays());
  const taskbarTheme = getTaskbarTheme(nativeTheme);
  currentTheme = savedTheme || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  let currentWebTheme = startupUi?.webTheme ?? 'app';
  const webTheme = createWebThemeController({ appTheme: currentTheme, preference: currentWebTheme });
  const themePreloadId = session.defaultSession.registerPreloadScript({
    type: 'frame', filePath: path.join(__dirname, 'web-theme-preload.cjs'),
  });
  const initialWebTheme = event => { event.returnValue = webTheme.initialTheme(event); };
  ipcMain.on('web-theme:initial', initialWebTheme);
  let currentPageScale = startupUi?.pageScale ?? 1;
  nativeTheme.themeSource = currentTheme;
  mainWindow = new BrowserWindow({
    width: 1480, height: 940, minWidth: 600, minHeight: 480,
    ...restoredBounds,
    title: 'kilikili', icon: path.join(__dirname, '../assets/kilikili.png'),
    frame: false, backgroundColor: currentTheme === 'dark' ? '#1c1c1f' : '#ffffff', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false,
      zoomFactor: currentPageScale,
      additionalArguments: [`--kilikili-theme=${currentTheme}`, `--kilikili-double-click-time=${getDoubleClickTime()}`],
    },
  });
  if (savedWindow.bounds) {
    let requested = { ...restoredBounds };
    // Frameless Windows bounds can include a DPI-rounded resize border.
    for (let attempt = 0; attempt < 3; attempt++) {
      mainWindow.setBounds(requested);
      const actual = mainWindow.getNormalBounds();
      const dx = restoredBounds.width - actual.width, dy = restoredBounds.height - actual.height;
      if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) break;
      requested = { ...requested, width: requested.width + dx, height: requested.height + dy };
    }
  }
  if (savedWindow.maximized) mainWindow.maximize();
  let windowSaveTimer;
  const saveWindow = () => {
    if (mainWindow.isDestroyed() || mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
    void windowStore.save({ version: 1, bounds: mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() })
      .catch(error => console.error('Failed to save window state:', error.message));
  };
  const scheduleWindowSave = () => { clearTimeout(windowSaveTimer); windowSaveTimer = setTimeout(saveWindow, 250); };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize']) mainWindow.on(event, scheduleWindowSave);
  const preview = createTaskbarPreview(mainWindow, { nativeImage,
    fallbackImage: nativeImage.createFromPath(path.join(__dirname, '../assets/kilikili.png')),
    onThumbnailRequested: () => taskbarPopup?.thumbnailRequested() });
  let popupThemePreference = startupUi?.taskbarPopupTheme ?? 'system';
  const popupTheme = (systemTheme = getTaskbarTheme(nativeTheme)) => resolvePopupTheme(popupThemePreference, currentTheme, systemTheme);
  taskbarPopup = createTaskbarPopup({
    host: mainWindow, BrowserWindow, screen, preview,
    createProbe: createTaskbarHoverProbe, createOrder: createPopupOrderApi,
    url: `${appUrl}#taskbar-popup`, preload: path.join(__dirname, 'taskbar-popup-preload.cjs'),
    theme: popupTheme(taskbarTheme), timing: startupUi?.popupTiming,
    fontFamily: startupUi?.fontFamily, wheelControls: startupUi?.wheelControls,
    hiddenPlaylists: startupUi?.taskbarHiddenPlaylists, layout: popupLayout,
    saveLayout: popupLayoutStore.save,
    dispatch: request => send('taskbar:request', request),
    onPlaylistWidget: open => send('taskbar:playlist-widget', open),
    loadLyrics: songId => netease.lyrics(`kilikili-netease:${songId}`),
    getAudioFrame: () => {
      const contents = sourceView?.webContents;
      if (mediaFrame && contents && !contents.isDestroyed() && playbackIdentity(contents.getURL())) return contents.mainFrame;
    },
  });
  session.fromPartition(popupPartition).setDisplayMediaRequestHandler((request, callback) =>
    taskbarPopup.grantSpectrum(request, callback));
  taskbarPopup.prepare();
  taskbar = createTaskbarController(mainWindow, {
    preview,
    icons: Object.fromEntries(['light', 'dark'].map(theme => [theme, Object.fromEntries(
      ['previous', 'play', 'pause', 'next'].map(name =>
        [name, nativeImage.createFromPath(path.join(__dirname, `../assets/taskbar/${theme}/${name}.png`))]),
    )])),
    dispatch: action => send('taskbar:action', action),
    dark: taskbarTheme === 'dark',
  });
  shortcuts = createGlobalShortcutController({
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
  mainWindow.on('closed', () => {
    session.defaultSession.unregisterPreloadScript(themePreloadId);
    ipcMain.removeListener('web-theme:initial', initialWebTheme);
  });
  mainWindow.on('page-title-updated', event => event.preventDefault());
  const resetTaskbar = () => { sourceStateGate.reset(); taskbar.reset(); taskbarPopup.reset(); };
  mainWindow.webContents.on('did-start-loading', resetTaskbar);
  mainWindow.webContents.on('render-process-gone', resetTaskbar);
  mainWindow.on('closed', () => { taskbar.dispose(); taskbarPopup.dispose(); });
  ipcMain.on('source:subscribe', event => {
    if (trusted(event)) {
      sourceStateGate.reset();
      send('taskbar:playlist-widget', taskbarPopup.isPlaylistWidgetOpen());
    }
  });
  ipcMain.on('taskbar:state', (event, state) => {
    if (trusted(event)) { taskbar.update(state); taskbarPopup.update(state); }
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
  ipcMain.handle('taskbar-popup:spectrum', (event, sourceKey, id) => taskbarPopup.startSpectrum(event, sourceKey, id));
  ipcMain.on('taskbar-popup:interacting', (event, value) => {
    if (taskbarPopup.isTrusted(event)) taskbarPopup.setInteracting(value);
  });
  ipcMain.on('taskbar-popup:hide', event => { if (taskbarPopup.isTrusted(event)) taskbarPopup.hide(); });
  ipcMain.on('taskbar-popup:close-app', event => { taskbarPopup.closeApp(event); });
  ipcMain.on('taskbar-popup:open-main', event => {
    if (taskbarPopup.isTrusted(event)) openMainFromPopup();
  });
  let sourceLayout;
  const browser = createListeningBrowser({
    createView: () => {
      const view = new WebContentsView({ webPreferences: { session: session.defaultSession, contextIsolation: true, sandbox: true,
        nodeIntegration: false, backgroundThrottling: true, disableHtmlFullscreenWindowResize: true, zoomFactor: currentPageScale } });
      webTheme.attach(view);
      return view;
    },
    attach: view => mainWindow.contentView.addChildView(view),
    detach: view => { if (!mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view); },
    allowed: allowedSource, videoUrl: videoIdentity,
    onSelect: url => send('source:selected', url),
    onState: state => send('browser:state', state),
    onActivate: () => {
      if (!pauseOnLeaveVideo || appMode !== 'listen' || localSourceIdentity || remoteSource ||
          !sourceView || sourceView.webContents.isDestroyed() || !playbackIdentity(sourceView.webContents.getURL())) return;
      const revision = sourceRevision;
      // Dispatch before navigation can replace the source; never pause a later song after an await.
      const frames = mediaFrame ? [mediaFrame] : sourceView.webContents.mainFrame.framesInSubtree;
      for (const frame of frames) {
        void frame.executeJavaScript(controlMedia('pause'), true).then(() => {
          if (revision === sourceRevision) void readSource();
        }).catch(error => console.error('Failed to pause when leaving video:', error.message));
      }
    },
    onChange: () => { presentationRequest++; sourceLayout?.exit(); sourceLayout?.apply(); },
  });
  const displayedView = () => {
    if (browser.active) { sourceView?.setVisible(false); return browser.view; }
    browser.view?.setVisible(false);
    return sourceView;
  };
  sourceLayout = createSourceLayout(mainWindow, displayedView, (mode) => send('source:presentation', mode));
  const lyricsPresentation = createLyricsPresentation(mainWindow, mode => send('lyrics:presentation', mode));
  const resetLyricsPresentation = () => lyricsPresentation.change('page');
  mainWindow.webContents.on('did-start-loading', resetLyricsPresentation);
  mainWindow.webContents.on('render-process-gone', resetLyricsPresentation);
  const sendWindowState = () => send('window:state', mainWindow.isMaximized());
  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);
  mainWindow.on('restore', sendWindowState);
  let restoringStage = false;
  const ownsListeningPlayback = () => appMode === 'listen' && Boolean(sourceRequestId);
  const playbackPolicy = () => {
    if (sourceView && !sourceView.webContents.isDestroyed()) {
      sourceView.webContents.send('source:playback-policy', { requestId: sourceRequestId, active: ownsListeningPlayback(),
        hold: Boolean(restoringVideoToken && restoringVideoToken === sourceRequestId) });
    }
  };
  const trustedSource = event => sourceView && !sourceView.webContents.isDestroyed()
    && event.sender === sourceView.webContents && event.senderFrame === sourceView.webContents.mainFrame
    && Boolean(playbackIdentity(event.senderFrame.url));
  ipcMain.on('source:media-ready', event => { if (trustedSource(event)) playbackPolicy(); });
  ipcMain.on('source:media-gesture', (event, state) => {
    if (trustedSource(event) && ownsListeningPlayback() && state?.requestId === sourceRequestId
        && state.url === event.senderFrame.url) sourceGestureUntil = Date.now() + 1500;
  });
  ipcMain.on('source:media-ended', (event, state) => {
    if (!trustedSource(event) || !ownsListeningPlayback() || state?.requestId !== sourceRequestId
        || state.url !== event.senderFrame.url || sourceEndedRequest === sourceRequestId) return;
    sourceEndedRequest = sourceRequestId;
    sourceGestureUntil = 0;
    send('source:ended', { requestId: sourceRequestId, url: playbackIdentity(state.url) });
    void readSource();
  });
  ipcMain.on('source:media-playing', (event, state) => {
    if (trustedSource(event) && ownsListeningPlayback() && state?.requestId === sourceRequestId
        && state.url === event.senderFrame.url && sourceEndedRequest === sourceRequestId) {
      sourceEndedRequest = '';
      void readSource();
    }
  });
  const restoreStage = async (nativeExited = false) => {
    const id = ++presentationRequest;
    restoringStage = true;
    if (nativeExited) sourceLayout.nativeLeave();
    else sourceLayout.enter('stage');
    // Chromium also exits HTML fullscreen when the native window leaves it.
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (id !== presentationRequest) return sourceLayout.mode;
    try {
      const wc = sourceView?.webContents;
      if (!wc || wc.isDestroyed()) throw new Error('Source closed');
      await wc.executeJavaScript(requestPlayerFullscreen, true);
      if (id === presentationRequest) sourceLayout.enter('stage');
    } catch {
      if (id === presentationRequest) sourceLayout.leave();
    } finally {
      if (id === presentationRequest) restoringStage = false;
    }
    return sourceLayout.mode;
  };
  mainWindow.on('resize', sourceLayout.apply);
  mainWindow.on('restore', sourceLayout.apply);
  mainWindow.on('restore', () => setTimeout(() => { if (!mainWindow.isDestroyed()) sourceLayout.apply(); }, 100));
  mainWindow.on('leave-full-screen', () => {
    lyricsPresentation.nativeLeave();
    if (sourceLayout.mode === 'screen') void restoreStage(true);
  });
  const exitOnEscape = (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || sourceLayout.mode === 'page') return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    presentationRequest++;
    restoringStage = false;
    if (sourceLayout.mode === 'screen') void restoreStage();
    else sourceLayout.exit();
  };
  const ensureSourceView = () => {
    if (sourceView) return sourceView;
    sourceView = new WebContentsView({
      webPreferences: { session: session.defaultSession, preload: path.join(__dirname, 'source-preload.cjs'),
        contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, disableHtmlFullscreenWindowResize: true, zoomFactor: currentPageScale },
    });
    webTheme.attach(sourceView);
    sourceView.setVisible(false);
    mainWindow.contentView.addChildView(sourceView);
    sourceLayout.apply();
    const wc = sourceView.webContents;
    wc.on('did-finish-load', sourceLayout.apply);
    wc.on('enter-html-full-screen', () => { if (!browser.active) { sourceLayout.enter(); wc.focus(); } });
    wc.on('leave-html-full-screen', () => {
      if (restoringStage) return;
      if (sourceLayout.mode === 'screen') void restoreStage();
      else sourceLayout.leave();
    });
    wc.on('before-input-event', exitOnEscape);
    wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban)\/\S+/gi, ''));
    wc.on('will-navigate', (event, next) => {
      const url = event.url || next;
      if (!allowedSource(url)) { event.preventDefault(); return; }
      if (appMode === 'listen') {
        event.preventDefault();
        if (!ownsListeningPlayback() || Date.now() < sourceGestureUntil) void browser.open(url);
      }
    });
    wc.on('will-redirect', (event, next) => {
      if (!allowedSource(next)) event.preventDefault();
    });
    wc.setWindowOpenHandler(({ url: next }) => {
      if (allowedSource(next)) {
        if (appMode === 'listen') {
          if (!ownsListeningPlayback() || Date.now() < sourceGestureUntil) void browser.open(next);
        }
        else void wc.loadURL(next).catch(() => {});
      }
      return { action: 'deny' };
    });
    wc.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
      if (isMainFrame && !inPlace && !_url.startsWith(pathToFileURL(path.join(__dirname, 'remote-audio.html')).href)) void ncmAudio.clear();
      if (isMainFrame) { sourceRevision++; mediaFrame = undefined; }
      if (isMainFrame && !inPlace) {
        presentationRequest++;
        restoringStage = false;
        sourceLayout.exit();
        armedUntil = 0;
        mediaFrame = undefined;
        send('source:reset', { loading: true });
      }
    });
    wc.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) send('source:state', { error: `B站页面加载失败（${description}），请重试`, available: false, requestId: sourceRequestId, navigation: sourceRevision });
    });
    wc.on('render-process-gone', () => {
      presentationRequest++;
      restoringStage = false;
      sourceLayout.exit();
      mediaFrame = undefined;
      if (!taskbarPopup?.isDetached()) taskbarPopup?.hide();
      send('source:reset');
      send('source:state', { error: 'B站页面已退出，请重新搜索', available: false });
    });
    timer = setInterval(readSource, 350);
    return sourceView;
  };
  mainWindow.webContents.on('before-input-event', exitOnEscape);
  const ses = session.defaultSession;
  const bilibiliAccount = createBilibiliAccount({ session: ses, BrowserWindow, parent: mainWindow,
    onChange: () => send('bilibili-account:changed') });
  const playlistBindings = createPlaylistBindings({ filePath: path.join(appDataPath, 'playlist-bindings.json'), librarySync,
    onChange: state => send('playlist-bindings:changed', state),
    providers: {
      netease: {
        list: async () => {
          const { loadNeteaseDirectory } = await import('../shared/netease-directory.mjs');
          return loadNeteaseDirectory(page => neteaseRefresh.playlists(page));
        },
        read: id => netease.playlist(id, 1, true),
      },
      bilibili: createBilibiliCollections({ fetch: (url, options) => ses.fetch(url, options), account: () => bilibiliAccount.account() }),
    } });
  handle('playlist-bindings:status', () => playlistBindings.status());
  handle('playlist-bindings:list', provider => playlistBindings.list(provider));
  handle('playlist-bindings:bind', input => playlistBindings.bind(input));
  handle('playlist-bindings:remove', id => playlistBindings.remove(id));
  handle('playlist-bindings:sync', id => playlistBindings.sync(id));
  handle('bilibili-account:status', () => bilibiliAccount.account());
  handle('bilibili-account:login', () => bilibiliAccount.login());
  handle('bilibili-account:logout', async () => {
    const answer = await dialog.showMessageBox(mainWindow, { type: 'question', title: '退出 B站账号',
      message: '确定退出本应用中的 B站账号？', buttons: ['取消', '退出登录'], defaultId: 0, cancelId: 0, noLink: true });
    return answer.response === 1 ? bilibiliAccount.logout() : null;
  });
  const audioDownloader = createSongDownloads({
    directory: startupUi?.downloadsDirectory ||
      path.join(smoke || devUrl ? appDataPath : app.getPath('music'), 'kilikili'),
    saveDirectory: value => uiSettingsStore.saveDownloadsDirectory(value),
    canonicalVideoUrl: libraryTools.canonicalVideoUrl,
    transfer: createAudioTransfer({ fetch: (url, options) => ses.fetch(url, options) }),
    onProgress: state => send('audio-download:progress', state),
    onChange: () => {
      send('audio-download:changed');
      void audioDownloader.list().then(urls => audioCache.exclude(urls)).catch(() => {});
    },
  });
  const audioCache = createAudioCache({
    directory: path.join(appDataPath, 'audio-cache'),
    canonicalVideoUrl: libraryTools.canonicalVideoUrl,
    transfer: createAudioTransfer({ fetch: (url, options) => ses.fetch(url, options) }),
    shouldSkip: url => audioDownloader.find(url).then(Boolean).catch(() => false),
  });
  const cacheEnabled = !smoke || process.argv.includes('--test-audio-cache');
  let cookieFlushTimer;
  const persistCookies = () => {
    clearTimeout(cookieFlushTimer);
    cookieFlushTimer = setTimeout(() => {
      void ses.cookies.flushStore().catch(() => console.error('Failed to persist browser session.'));
    }, 1000);
  };
  ses.cookies.on('changed', persistCookies);
  const canGrant = (contents, permission, details) =>
    (permission === 'display-capture' && details?.isMainFrame === true && isAppPage(contents, details.requestingUrl)) ||
    (contents === sourceView?.webContents && permission === 'fullscreen' && allowedSource(contents.getURL()));
  const microphoneArmed = () => Date.now() < microphoneArmedUntil || songRecognition.microphoneAllowed();
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(canGrant(contents, permission, details) || (permission === 'local-fonts' &&
      allowLocalFonts(contents, mainWindow.webContents, details, appUrl)) || (permission === 'media' &&
      isAppPage(contents, details?.requestingUrl) && allowMicrophone(contents, mainWindow.webContents, details, microphoneArmed())));
  });
  ses.setPermissionCheckHandler((contents, permission, _origin, details) => canGrant(contents, permission, details) ||
    (permission === 'local-fonts' && allowLocalFonts(contents, mainWindow.webContents, details, appUrl)) ||
    (permission === 'media' && isAppPage(contents, details?.requestingUrl) &&
      allowMicrophone(contents, mainWindow.webContents, details, microphoneArmed(), true)));
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const fromApp = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      const contents = mainWindow.webContents;
      return request.frame === contents.mainFrame && isAppPage(contents, request.frame.url);
    };
    if (!fromApp() || !request.audioRequested) { callback(null); return; }
    const recognitionId = songRecognition.takeSystemCapture();
    if (recognitionId) {
      void desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then(sources => {
        if (!fromApp() || !songRecognition.current(recognitionId) || !sources[0]) { callback(null); return; }
        // Windows loopback is used only for explicitly requested recognition.
        callback({ video: sources[0], audio: 'loopback' });
      }).catch(() => callback(null));
      return;
    }
    if (!sourceView || sourceView.webContents.isDestroyed() ||
        Date.now() > armedUntil || !mediaFrame) {
      callback(null);
      return;
    }
    armedUntil = 0;
    try {
      // Capture only the Bilibili WebContents; never use system loopback.
      callback({ video: request.frame, audio: sourceView.webContents.mainFrame, enableLocalEcho: false });
    } catch {
      callback(null);
    }
  });

  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('will-redirect', event => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  handle('window:minimize', () => mainWindow.minimize());
  handle('window:toggle-maximize', () => {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  handle('window:close', () => mainWindow.close());
  handle('window:is-maximized', () => mainWindow.isMaximized());
  handle('source:mode', async mode => {
    if (!['karaoke', 'listen'].includes(mode)) throw new Error('无效的应用模式');
    if (mode === 'karaoke' && cachedSource) await ensureOnlineVideo();
    if (mode !== appMode) { listeningSampleRevision++; listeningStats.interrupt(); }
    appMode = mode;
    sourceGestureUntil = 0;
    playbackPolicy();
    if (mode === 'karaoke') { browser.hide(); audioCache.plan([]); }
  });
  handle('source:browse', async query => {
    if (appMode !== 'listen') throw new Error('请先切换到听歌模式');
    let url = tools.sourceUrl(query, false);
    if (smoke && devUrl && !videoIdentity(url) && !url.startsWith(new URL(devUrl).origin)) {
      const fixture = new URL('/test-browse.html', devUrl);
      fixture.searchParams.set('keyword', String(query));
      url = fixture.href;
    }
    return browser.open(url);
  });

  const openOnline = async (query, accompaniment, requestId) => {
    localSourceIdentity = '';
    cachedSource = null;
    remoteSource = null;
    const canonical = libraryTools.canonicalVideoUrl(query);
    let url = tools.sourceUrl(query, accompaniment);
    if (smoke && devUrl && (query === '__test__' || canonical)) {
      const fixture = new URL('/test-source.html', devUrl);
      fixture.searchParams.set('video', canonical || 'https://www.bilibili.com/video/BV1xx411c7mD/');
      url = fixture.href;
    }
    sourceRequestId = typeof requestId === 'string' ? requestId.slice(0, 100) : '';
    sourceRequestedUrl = canonical;
    sourceResolvedUrl = '';
    sourceResolvedRevision = -1;
    sourceEndedRequest = '';
    sourceGestureUntil = 0;
    sourceRevision++;
    const openingSequence = ++sourceOpenSequence;
    mediaFrame = undefined;
    ensureSourceView();
    send('source:reset', { loading: true });
    if (!await loadSourcePage(sourceView.webContents, url, () => sourceOpenSequence === openingSequence)) return false;
    sourceResolvedUrl = smoke && devUrl ? canonical : libraryTools.canonicalVideoUrl(sourceView.webContents.getURL());
    sourceResolvedRevision = sourceRevision;
    playbackPolicy();
    void audioCache.release().catch(() => {});
    return true;
  };
  handle('source:open', openOnline);
  handle('source:open-listening', async (input, requestId, showVideo, origin) => {
    const track = libraryTools.normalizeTrack(input);
    if (appMode !== 'listen' || !track || !libraryTools.isBilibiliTrack(track)) throw new Error('请选择有效的 B站歌曲');
    listeningContext = { requestId, track, origin };
    const openingSequence = ++sourceOpenSequence;
    const downloadedFile = !showVideo ? await audioDownloader.find(track.url).catch(() => null) : null;
    const cachedFile = downloadedFile || (cacheEnabled && !showVideo ? await audioCache.acquire(track.url).catch(() => null) : null);
    if (openingSequence !== sourceOpenSequence) return false;
    if (!cachedFile) return openOnline(track.url, false, requestId);
    const token = typeof requestId === 'string' ? requestId.slice(0, 100) : '';
    const id = createHash('sha256').update(track.url).digest('hex');
    sourceRequestId = token;
    sourceRequestedUrl = track.url;
    sourceResolvedUrl = '';
    sourceResolvedRevision = -1;
    sourceEndedRequest = '';
    sourceGestureUntil = 0;
    localSourceIdentity = '';
    remoteSource = null;
    cachedSource = { ...track, id, downloaded: Boolean(downloadedFile) };
    sourceRevision++;
    mediaFrame = undefined;
    ensureSourceView();
    const player = pathToFileURL(path.join(__dirname, 'local-audio.html'));
    player.searchParams.set('id', id);
    player.searchParams.set('src', pathToFileURL(cachedFile).href);
    player.searchParams.set('title', track.title);
    send('source:reset', { loading: true });
    try {
      if (!await loadSourcePage(sourceView.webContents, player.href, () => sourceOpenSequence === openingSequence)) return false;
      const valid = await sourceView.webContents.executeJavaScript(`new Promise(resolve => {
        const audio = document.querySelector('audio');
        if (audio.readyState >= 1) return resolve(true);
        if (audio.error) return resolve(false);
        const timer = setTimeout(() => resolve(false), 4000);
        audio.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve(true); }, { once: true });
        audio.addEventListener('error', () => { clearTimeout(timer); resolve(false); }, { once: true });
      })`);
      if (openingSequence !== sourceOpenSequence) return false;
      if (!valid) {
        if (downloadedFile) await audioDownloader.invalidate(track.url).catch(() => {});
        else await audioCache.invalidate(track.url).catch(() => {});
        return openOnline(track.url, false, token);
      }
      sourceResolvedUrl = track.url;
      sourceResolvedRevision = sourceRevision;
      if (downloadedFile) void audioCache.release().catch(() => {});
      else void audioCache.sweep().catch(() => {});
      playbackPolicy();
      await readSource();
      return true;
    } catch (error) {
      if (openingSequence !== sourceOpenSequence) return false;
      return openOnline(track.url, false, token);
    }
  });
  let videoHandoff;
  const ensureOnlineVideo = () => {
    if (videoHandoff) return videoHandoff;
    if (!cachedSource || appMode !== 'listen') return Promise.resolve(true);
    const original = cachedSource;
    const token = sourceRequestId;
    const sequence = sourceOpenSequence;
    videoHandoff = (async () => {
      const snapshot = await sourceView.webContents.executeJavaScript(`(() => {
        const media = document.querySelector('audio');
        return { time: media.currentTime, paused: media.paused, volume: media.volume, muted: media.muted,
          rate: media.playbackRate, preservesPitch: media.preservesPitch, loop: media.loop };
      })()`);
      if (sequence !== sourceOpenSequence || cachedSource !== original) return false;
      await sourceView.webContents.executeJavaScript('document.querySelector("audio").pause()');
      if (sequence !== sourceOpenSequence) return false;
      restoringVideoToken = token;
      if (!await openOnline(original.url, false, token)) return false;
      const opened = sourceOpenSequence;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (opened !== sourceOpenSequence || token !== sourceRequestId) return false;
        for (const frame of sourceView.webContents.mainFrame.framesInSubtree) {
          try {
            if (!await frame.executeJavaScript(readMedia)) continue;
            if (opened !== sourceOpenSequence || token !== sourceRequestId) return false;
            const rate = preferredPlaybackRate;
            const state = { ...snapshot, rate: rate ?? snapshot.rate, preservesPitch: rate === undefined ? snapshot.preservesPitch : true };
            restoringVideoToken = '';
            playbackPolicy();
            const restored = await frame.executeJavaScript(`(async () => {
              const media = [...document.querySelectorAll('video,audio')].find(m => Number.isFinite(m.duration) && m.duration > 0);
              if (!media) return false;
              const state = ${JSON.stringify(state)};
              media.pause(); media.volume = state.volume; media.muted = state.muted;
              media.preservesPitch = state.preservesPitch;
              media.defaultPlaybackRate = state.rate;
              media.playbackRate = state.rate; media.loop = state.loop;
              media.currentTime = Math.min(state.time, Math.max(0, media.duration - .1));
              if (!state.paused) {
                await media.play();
                media.currentTime = Math.min(state.time, Math.max(0, media.duration - .1));
              }
              return true;
            })()`);
            if (restored && opened === sourceOpenSequence && token === sourceRequestId) {
              mediaFrame = frame;
              await readSource();
              return true;
            }
          } catch { /* Retry while the remote player initializes. */ }
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('视频加载较慢，请稍后重试');
    })().finally(() => {
      restoringVideoToken = '';
      playbackPolicy();
      videoHandoff = undefined;
    });
    return videoHandoff;
  };
  handle('source:ensure-video', ensureOnlineVideo);
  let neteaseAccountId;
  const publishNeteaseAccount = state => {
    neteaseAccountId = state.profile?.id || null;
    send('netease:account-changed', state);
  };
  handle('netease:account', async force => {
    void neteaseLocal.warm();
    const state = await neteaseRefresh.account(force === true);
    const nextId = state.profile?.id || null;
    if (neteaseAccountId !== undefined && neteaseAccountId !== nextId) publishNeteaseAccount(state);
    else neteaseAccountId = nextId;
    return state;
  });
  handle('netease:login-start', () => netease.startLogin());
  handle('netease:login-check', async () => {
    const state = await netease.checkLogin();
    if (state.status === 'authorized') {
      await neteaseRefresh.acceptAccount({ profile: state.profile });
      publishNeteaseAccount({ profile: state.profile });
    }
    return state;
  });
  handle('netease:login-cancel', () => netease.cancelLogin());
  handle('netease:logout', async () => {
    await neteaseRefresh.invalidateAccount();
    const state = await netease.logout();
    publishNeteaseAccount(state);
    return state;
  });
  handle('netease:logout-confirm', async () => {
    const answer = await dialog.showMessageBox(mainWindow, { type: 'question', title: '退出网易云音乐账号',
      message: '确定退出本应用中的网易云音乐账号？', buttons: ['取消', '退出登录'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return null;
    await neteaseRefresh.invalidateAccount();
    const state = await netease.logout();
    publishNeteaseAccount(state);
    return state;
  });
  handle('netease:playlists', (page, force) => neteaseRefresh.playlists(page, force === true));
  handle('netease:order:load', accountId => neteaseOrderStore.load(accountId));
  handle('netease:order:save', (accountId, order) => neteaseOrderStore.save(accountId, order));
  handle('netease:visibility:load', accountId => neteaseVisibilityStore.load(accountId));
  handle('netease:visibility:save', (accountId, selected) => librarySync.saveNeteaseVisibility(accountId, selected));
  handle('netease:search', (query, page) => netease.search(query, page));
  handle('netease:playlist', (input, page, all, force) => neteaseRefresh.playlist(input, page, all === true, force === true));
  handle('netease:cleanup-playlist', input => netease.cleanupPlaylist(input));
  handle('netease:check-tracks', async tracks => {
    if (!Array.isArray(tracks) || !tracks.length || tracks.length > 200) throw new Error('请选择 1–200 首网易云歌曲');
    const results = await netease.checkTracks(tracks.map(track => track?.url));
    return Promise.all(results.map(async (result, index) => {
      if (result.status !== 'invalid') return result;
      const track = result.track ?? libraryTools.normalizeTrack(tracks[index]);
      const local = track && await neteaseLocal.find(track).catch(() => null);
      return local ? { ...result, status: 'valid', reason: 'available' } : result;
    }));
  });
  handle('netease:playlist-tracks', input => neteaseRefresh.changeTracks(input));
  handle('netease:playlist-manage', input => neteaseRefresh.managePlaylist(input));
  handle('netease:playlist-move-tracks', input => neteaseRefresh.moveTracks(input));
  handle('netease:playlist-reorder-tracks', input => neteaseRefresh.reorderTracks(input));
  handle('netease:lyrics', (url, refresh) => netease.lyrics(url, refresh));
  handle('lyrics:copy', text => {
    if (typeof text !== 'string' || !text.trim() || text.length > 600000 || text.includes('\0')) throw new Error('歌词内容无效或过长');
    clipboard.writeText(text);
  });
  handle('netease:comments', input => netease.comments(input));
  handle('netease:local:status', () => neteaseLocal.warm());
  handle('netease:local:enabled', enabled => neteaseLocal.setEnabled(enabled));
  handle('netease:local:scan', () => neteaseLocal.scan());
  handle('netease:local:add-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择网易云本地音乐文件夹', properties: ['openDirectory'] });
    return result.canceled ? neteaseLocal.status() : neteaseLocal.addDirectory(result.filePaths[0]);
  });
  handle('netease:local:remove-directory', directory => neteaseLocal.removeDirectory(directory));
  handle('netease:local:open-directory', async directory => {
    const status = await neteaseLocal.status();
    if (typeof directory !== 'string' || !status.directories.includes(directory)) throw new Error('音乐文件夹不在索引中');
    const error = await shell.openPath(directory);
    if (error) throw new Error('无法打开音乐文件夹');
  });
  handle('source:open-netease', async (input, requestId, origin) => {
    const track = libraryTools.normalizeTrack(input);
    if (appMode !== 'listen' || track?.kind !== 'netease') throw new Error('请选择有效的网易云歌曲');
    listeningContext = { requestId, track, origin };
    const openingSequence = ++sourceOpenSequence;
    // Stop the previous track immediately; a slow URL lookup must not overlap playback.
    const previous = sourceView?.webContents;
    if (previous && !previous.isDestroyed()) {
      await Promise.all(previous.mainFrame.framesInSubtree.map(frame =>
        frame.executeJavaScript(controlMedia('pause')).catch(() => {})));
    }
    if (openingSequence !== sourceOpenSequence) return false;
    void ncmAudio.clear();
    let local = await neteaseLocal.find(track).catch(() => null);
    if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
    // Online resolution is deliberately deferred until all local candidates fail.
    const localStream = async () => {
      while (local) {
        try {
          return path.extname(local).toLowerCase() === '.ncm'
            ? await ncmAudio.open(local, () => openingSequence === sourceOpenSequence && appMode === 'listen')
            : pathToFileURL(local).href;
        } catch {
          neteaseLocal.reject(local);
          local = await neteaseLocal.find(track).catch(() => null);
          if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return null;
        }
      }
      return netease.stream(track.url).catch(error => {
        if (error?.code !== 'NETEASE_TRACK_UNAVAILABLE') throw error;
        return { unavailable: true, message: error.message };
      });
    };
    let stream = await localStream();
    if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
    if (typeof stream !== 'string') return stream || false;
    const id = createHash('sha256').update(`${track.url}:${openingSequence}`).digest('hex');
    remoteSource = { ...track, id };
    localSourceIdentity = '';
    cachedSource = null;
    sourceRequestId = typeof requestId === 'string' ? requestId.slice(0, 100) : '';
    sourceRequestedUrl = track.url;
    sourceResolvedUrl = '';
    sourceResolvedRevision = -1;
    sourceEndedRequest = '';
    sourceGestureUntil = 0;
    sourceRevision++;
    mediaFrame = undefined;
    ensureSourceView();
    const player = pathToFileURL(path.join(__dirname, 'remote-audio.html'));
    player.searchParams.set('id', id);
    send('source:reset', { loading: true });
    if (!await loadSourcePage(sourceView.webContents, player.href, () => sourceOpenSequence === openingSequence)) return false;
    if (openingSequence !== sourceOpenSequence) return false;
    const loadAudio = async (url, timeout) => sourceView.webContents.executeJavaScript(`new Promise(resolve => {
      const audio = document.querySelector('audio');
      document.title = ${JSON.stringify(track.title)};
      let finished = false;
      const finish = valid => {
        if (finished) return;
        finished = true; clearTimeout(timer);
        audio.removeEventListener('canplay', ready); audio.removeEventListener('durationchange', ready);
        audio.removeEventListener('error', failed); resolve(valid);
      };
      const timer = setTimeout(() => finish(false), ${timeout});
      const ready = () => {
        if (audio.readyState >= 3 && Number.isFinite(audio.duration) && audio.duration > 0) finish(true);
      };
      const failed = () => finish(false);
      audio.addEventListener('canplay', ready);
      audio.addEventListener('durationchange', ready);
      audio.addEventListener('error', failed);
      if (${JSON.stringify(url)}.startsWith('kilikili-ncm:')) audio.crossOrigin = 'anonymous';
      else audio.removeAttribute('crossorigin');
      audio.src = ${JSON.stringify(url)};
      audio.load();
    })`);
    let valid = await loadAudio(stream, local ? 4000 : 12000);
    while (!valid && local && openingSequence === sourceOpenSequence && appMode === 'listen') {
      neteaseLocal.reject(local);
      local = await neteaseLocal.find(track).catch(() => null);
      if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
      stream = await localStream();
      if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
      if (typeof stream !== 'string') return stream || false;
      valid = await loadAudio(stream, local ? 4000 : 12000);
    }
    if (openingSequence !== sourceOpenSequence) return false;
    if (!valid) throw new Error('网易云音频加载失败，请重试或选择下一首');
    remoteSource.localFile = Boolean(local);
    sourceResolvedUrl = track.url;
    sourceResolvedRevision = sourceRevision;
    playbackPolicy();
    void audioCache.release().catch(() => {});
    await readSource();
    return true;
  });
  handle('library:load', async () => {
    const { library } = await librarySync.loadLibrary();
    for (const track of library?.playlists.flatMap(item => item.tracks) || []) {
      if (track.kind === 'local') localAudioFiles.set(track.url, track.localPath);
    }
    return library;
  });
  handle('library:state:load', async () => {
    const snapshot = await librarySync.loadLibrary();
    for (const track of snapshot.library?.playlists.flatMap(item => item.tracks) || []) {
      if (track.kind === 'local') localAudioFiles.set(track.url, track.localPath);
    }
    return snapshot;
  });
  handle('library:state:save', (library, base) => librarySync.saveLibrary(library, base));
  handle('library-sync:status', () => librarySync.status());
  handle('baidu-drive:status', () => baiduDrive.status());
  handle('baidu-drive:configure', async input => {
    const config = checkedBaiduConfig(input), current = await baiduDrive.status();
    if ((config.clientId !== current.clientId || config.appName !== current.appName) &&
        (await librarySync.status()).backend === 'baidu') await librarySync.setEnabled(false);
    return baiduDrive.configure(config);
  });
  handle('baidu-drive:login', async () => {
    await baiduDrive.login(clientId => authorizeBaidu({ BrowserWindow, session, parent: mainWindow, clientId }));
    await librarySync.configureCloud();
    return baiduDrive.status();
  });
  handle('baidu-drive:enable', () => librarySync.configureCloud());
  handle('baidu-drive:logout', async () => {
    if ((await librarySync.status()).backend === 'baidu') await librarySync.setEnabled(false);
    const result = await baiduDrive.logout();
    await session.fromPartition('persist:kilikili-baidu-oauth').clearStorageData();
    return result;
  });
  handle('library-sync:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '选择网盘自动同步的本机文件夹',
      buttonLabel: '启用并合并歌单', defaultPath: (await librarySync.status()).directory || undefined,
      properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? null : librarySync.configure(result.filePaths[0]);
  });
  handle('library-sync:enabled', enabled => librarySync.setEnabled(enabled));
  handle('library-sync:settings-enabled', enabled => librarySync.setSettingsEnabled(enabled));
  handle('library-sync:run', () => librarySync.sync());
  handle('library-sync:open', async () => {
    const directory = (await librarySync.status()).directory;
    if (!directory) throw new Error('请先选择同步文件夹');
    const error = await shell.openPath(directory);
    if (error) throw new Error('无法打开同步文件夹');
  });
  handle('library:export', async () => {
    const data = await librarySync.exportLibrary();
    const result = await dialog.showSaveDialog(mainWindow, { title: '导出歌单到百度网盘或本机',
      defaultPath: 'kilikili歌单.json', filters: [{ name: 'kilikili 歌单', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return false;
    if (path.extname(result.filePath).toLowerCase() !== '.json') throw new Error('请使用 .json 扩展名保存歌单');
    await writeLibraryJson(result.filePath, data);
    return true;
  });
  handle('library:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { title: '导入从百度网盘下载的歌单文件',
      properties: ['openFile'], filters: [{ name: 'kilikili 歌单', extensions: ['json'] }] });
    if (result.canceled) return false;
    await librarySync.importLibrary(await readLibraryJson(result.filePaths[0]));
    return true;
  });
  handle('library:import-audio', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地歌曲',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '音频文件', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'] }],
    });
    if (result.canceled) return [];
    return result.filePaths.map(filePath => {
      const id = localAudioId(filePath);
      const track = { url: `kilikili-local:${id}`, kind: 'local', localPath: filePath,
        title: path.basename(filePath, path.extname(filePath)).slice(0, 300), artist: '', duration: 0, cover: '' };
      localAudioFiles.set(track.url, filePath);
      return track;
    });
  });
  handle('source:open-local', async (filePath, title, identity, requestId, origin) => {
    const resolvedPath = path.resolve(String(filePath || ''));
    const extension = path.extname(resolvedPath).slice(1).toLowerCase();
    if (!['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'].includes(extension)) throw new Error('不支持的本地音频格式');
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) throw new Error('本地歌曲文件不存在');
    if (typeof identity === 'string' && !localAudioFiles.has(identity)) await loadIndexedPlaybackHistory().catch(() => {});
    const authorizedPath = typeof identity === 'string' && localAudioFiles.get(identity);
    if (!authorizedPath || path.resolve(authorizedPath).toLowerCase() !== resolvedPath.toLowerCase()
        || identity !== `kilikili-local:${localAudioId(resolvedPath)}`) throw new Error('本地歌曲未导入或文件路径已更改，请重新导入');
    listeningContext = { requestId, track: { title }, origin };
    sourceRequestId = typeof requestId === 'string' ? requestId.slice(0, 100) : '';
    cachedSource = null;
    remoteSource = null;
    localSourceIdentity = identity;
    sourceRequestedUrl = localSourceIdentity;
    sourceResolvedUrl = '';
    sourceResolvedRevision = -1;
    sourceEndedRequest = '';
    sourceGestureUntil = 0;
    sourceRevision++;
    const openingSequence = ++sourceOpenSequence;
    mediaFrame = undefined;
    ensureSourceView();
    const player = pathToFileURL(path.join(__dirname, 'local-audio.html'));
    player.searchParams.set('id', localSourceIdentity.slice('kilikili-local:'.length));
    player.searchParams.set('src', pathToFileURL(resolvedPath).href);
    player.searchParams.set('title', String(title || path.basename(resolvedPath)).slice(0, 300));
    send('source:reset', { loading: true });
    if (!await loadSourcePage(sourceView.webContents, player.href, () => sourceOpenSequence === openingSequence)) return false;
    sourceResolvedUrl = localSourceIdentity;
    sourceResolvedRevision = sourceRevision;
    playbackPolicy();
    void audioCache.release().catch(() => {});
    return true;
  });
  handle('source:control-local', async (identity, action, value) => {
    return controlLocal(identity, action, value);
  });

  ipcMain.on('source:layout', (event, bounds, visible, menuOverVideo) => {
    if (!trusted(event) || !bounds) return;
    const show = visible && menuOverVideo !== true;
    browser.setPageVisible(show && bounds.width > 0 && bounds.height > 0);
    if (!visible) { presentationRequest++; restoringStage = false; sourceLayout.exit(); }
    sourceLayout.update(bounds, show);
  });
  handle('source:presentation', async (mode, revealPlayback = false) => {
    if (!['page', 'stage', 'screen'].includes(mode)) throw new Error('无效的显示模式');
    if (mode !== 'page' || revealPlayback) lyricsPresentation.change('page');
    if (remoteSource && (mode !== 'page' || revealPlayback)) throw new Error('网易云歌曲没有 B站视频画面');
    if ((cachedSource || videoHandoff) && (revealPlayback || mode !== 'page')) {
      if (!await ensureOnlineVideo()) return sourceLayout.mode;
    }
    if (browser.active && mode !== 'page' && revealPlayback !== true) return sourceLayout.mode;
    if (mode === 'stage' && sourceLayout.mode === 'screen') return restoreStage();
    if (browser.active && (revealPlayback === true || mode !== 'page')) browser.hide();
    const id = ++presentationRequest;
    restoringStage = false;
    if (mode === 'page') { sourceLayout.exit(); return sourceLayout.mode; }
    if (!sourceView || sourceView.webContents.isDestroyed() || !mediaFrame) throw new Error('请先选择一个视频');
    const wc = sourceView.webContents;
    try {
      await wc.executeJavaScript(requestPlayerFullscreen, true);
      if (id !== presentationRequest || browser.active) return sourceLayout.mode;
      sourceLayout.enter(mode);
      wc.focus();
      return sourceLayout.mode;
    } catch {
      throw new Error('无法切换视频模式，请在 B站播放器中点击全屏后重试');
    }
  });
  handle('lyrics:presentation', mode => {
    if (!['page', 'stage', 'screen'].includes(mode)) throw new Error('无效的歌词显示模式');
    if (mode !== 'page') {
      presentationRequest++;
      restoringStage = false;
      sourceLayout.exit();
    }
    return lyricsPresentation.change(mode);
  });
  handle('source:back', () => {
    if (appMode === 'listen') {
      if (browser.back()) return;
      const entries = sourceView?.webContents.navigationHistory.getAllEntries() || [];
      const previous = entries.slice(0, sourceView?.webContents.navigationHistory.getActiveIndex() || 0).reverse().find(entry => allowedSource(entry.url) && !videoIdentity(entry.url));
      void browser.open(previous?.url || 'https://www.bilibili.com/');
      return;
    }
    if (sourceView?.webContents.navigationHistory.canGoBack()) sourceView.webContents.navigationHistory.goBack();
  });
  handle('source:reload', () => {
    if (appMode === 'listen' && browser.active) { browser.reload(); return; }
    sourceView?.webContents.reload();
  });
  handle('recent:load', () => recentStore.load((url) => tools.isBilibiliUrl(url)));
  handle('recent:save', (tracks) => recentStore.save(tracks, (url) => tools.isBilibiliUrl(url)));
  async function applyWindowTheme(preference) {
    nativeTheme.themeSource = preference || 'system';
    const theme = preference || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
    currentTheme = theme;
    mainWindow.setBackgroundColor(theme === 'dark' ? '#1c1c1f' : '#ffffff');
    taskbarPopup.setTheme(popupTheme());
    await webTheme.setAppTheme(theme);
  }
  async function applyWebTheme(preference) {
    currentWebTheme = preference;
    await webTheme.setPreference(preference);
  }
  function applyPageScale(scale) {
    currentPageScale = scale;
    for (const wc of [mainWindow.webContents, sourceView?.webContents, browser.view?.webContents]) {
      if (wc && !wc.isDestroyed()) wc.setZoomFactor(currentPageScale);
    }
    sourceLayout.apply();
  }
  let appliedRefreshMinutes = startupUi?.neteaseRefreshMinutes ?? 30;
  function applyRefreshMinutes(minutes) {
    if (appliedRefreshMinutes === minutes) return;
    neteaseRefresh.setMinutes(minutes);
    appliedRefreshMinutes = minutes;
  }
  applySyncedSettings = async settings => {
    await applyWindowTheme(settings.theme);
    await applyWebTheme(settings.webTheme);
    applyPageScale(settings.pageScale);
    taskbarPopup?.setFontFamily(settings.fontFamily);
    taskbarPopup?.setTiming(settings.popupTiming);
    applyRefreshMinutes(settings.neteaseRefreshMinutes);
    pauseOnLeaveVideo = settings.pauseOnLeaveVideo;
    const shortcutStatus = await shortcuts.reload();
    send('settings:changed', { ...settings, theme: currentTheme, shortcutStatus });
  };
  handle('settings:load', async () => ({ ...await librarySync.loadSettings(), theme: currentTheme, shortcutStatus: shortcuts.snapshot() }));
  const updates = createAppUpdates({
    filePath: path.join(appDataPath, 'app-update-credentials.json'),
    encryption: safeStorage,
    supported: process.platform === 'win32' && app.isPackaged && !smoke &&
      await fs.access(path.join(process.resourcesPath, 'app-update.yml')).then(() => true, () => false),
    version: app.getVersion(),
    createUpdater: options => new (require('electron-updater').NsisUpdater)(options),
    onStatus: state => send('app-update:status', state),
  });
  handle('app-update:status', updates.status);
  handle('app-update:configure', updates.configure);
  handle('app-update:clear', updates.clear);
  handle('app-update:check', updates.check);
  handle('app-update:download', updates.download);
  handle('app-update:install', () => {
    if (recordingDirty || savingRecording) throw new Error('请先结束并保存录音，再安装更新。');
    if (closing || mainWindow.isDestroyed()) throw new Error('应用正在关闭，请重新打开后安装。');
    const status = updates.prepareInstall();
    mainWindow.close();
    return status;
  });
  registerSettingsIpc({
    handle, ui: uiSettingsStore, audio: audioSettingsStore, appearance: appearanceStore,
    shortcuts, popup: taskbarPopup,
    runtime: {
      appearance: () => ({ theme: currentTheme, pageScale: currentPageScale, webTheme: currentWebTheme }),
      setTheme: applyWindowTheme,
      setPageScale: applyPageScale,
      setWebTheme: applyWebTheme,
      setRefreshMinutes: applyRefreshMinutes,
      setPauseOnLeaveVideo: value => { pauseOnLeaveVideo = value; },
      async setPopupTheme(value) {
        popupThemePreference = await uiSettingsStore.saveTaskbarPopupTheme(value);
        taskbarPopup.setTheme(popupTheme());
        return popupThemePreference;
      },
    },
  });
  handle('library:save', async (library) => {
    const saved = (await librarySync.saveLibrary(library)).library;
    for (const track of saved.playlists.flatMap(item => item.tracks)) {
      if (track.kind === 'local') localAudioFiles.set(track.url, track.localPath);
    }
    return saved;
  });
  let workspace;
  handle('workspace:load', async () => (workspace = await workspaceStore.load()));
  handle('song-trims:load', () => {
    if (!songTrims) throw new Error('裁剪设置读取失败');
    return songTrimValues;
  });
  handle('song-trims:save', input => {
    const url = libraryTools.trackIdentity(input?.url);
    const alias = libraryTools.trackIdentity(input?.alias);
    const trim = normalizeSongTrim(input?.trim);
    if (!url || (input?.trim !== null && !songTrimRange(trim, input?.duration))) {
      throw new Error('裁剪后至少保留 1 秒');
    }
    return updateSongTrims(current => {
      if (url.startsWith('kilikili-local:')) {
        const local = { ...current.local };
        if (trim) local[url] = trim;
        else delete local[url];
        return { ...current, local };
      }
      const edits = [{ url, trim }];
      if (alias && alias !== url && songTrimValues[alias] &&
          libraryTools.canonicalVideoUrl(alias) && libraryTools.canonicalVideoUrl(url)) edits.push({ url: alias, trim: null });
      return { ...current, document: trimSyncTools.captureTrimEdits(current.document, edits) };
    }).then(values => { librarySync.songTrimsChanged(); return values; });
  });
  handle('listening-stats:read', days => listeningStats.read(days));
  handle('listening-stats:playlist-play-counts', () => listeningStats.readPlaylistPlayCounts());
  handle('playback-history:load', async () => {
    await loadIndexedPlaybackHistory();
    return listeningStats.readHistory();
  });
  handle('workspace:save', async (state) => {
    if (closing) return workspace;
    workspace = normalizeWorkspace(state);
    return workspaceStore.save(workspace);
  });
  videoMetadata = createVideoMetadataService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('library:metadata', url => videoMetadata.get(url));
  const videoAvailability = createVideoAvailabilityService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('library:check-video', url => videoAvailability.check(url));
  const videoComments = createVideoCommentsService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('video:comments', input => videoComments.get(input));
  handle('source:control', async (action, value, requestId) => {
    if (!['toggle', 'play', 'restart', 'pause', 'seek', 'volume', 'loop', 'rate'].includes(action)) return false;
    if (typeof requestId === 'string' && sourceRequestId !== requestId) return false;
    if (action === 'rate') {
      const rate = normalizePlaybackRate(value);
      if (rate === undefined) return false;
      preferredPlaybackRate = rate;
      // The current selection also applies to media that finishes loading after this command.
      const revision = sourceRevision;
      if (mediaFrame) {
        const applied = await mediaFrame.executeJavaScript(controlMedia(action, rate)).catch(() => false);
        if (applied && revision === sourceRevision) void readSource();
      }
      return true;
    }
    if (['restart', 'play', 'toggle'].includes(action)) sourceEndedRequest = '';
    if (!localSourceIdentity && !mediaFrame) return false;
    const jumps = action === 'seek' || action === 'restart';
    if (jumps) { listeningSampleRevision++; listeningStats.interrupt(); }
    const result = await (localSourceIdentity ? controlLocal(localSourceIdentity, action, value)
      : mediaFrame.executeJavaScript(controlMedia(action, value), true)).finally(() => {
        if (jumps) { listeningSampleRevision++; listeningStats.interrupt(); }
      });
    if (result && ['seek', 'pause', 'restart', 'play', 'toggle'].includes(action)) void readSource();
    return result;
  });
  handle('capture:arm', async () => {
    await readSource();
    if (!mediaFrame) throw new Error('请先在 B站画面里选择并播放一个伴奏视频');
    armedUntil = Date.now() + 5000;
    return true;
  });
  handle('capture:disarm', () => { armedUntil = 0; });
  handle('microphone:arm', () => { microphoneArmedUntil = Date.now() + 60000; });
  handle('microphone:disarm', () => { microphoneArmedUntil = 0; });
  handle('recognition:begin', mode => {
    if (recordingDirty) throw new Error('请先结束当前录音');
    return songRecognition.begin(mode);
  });
  handle('recognition:cancel', id => songRecognition.cancel(id));
  handle('recognition:match', (id, samples) => songRecognition.recognize(id, samples));
  mainWindow.webContents.on('did-start-loading', () => songRecognition.dispose());
  mainWindow.webContents.on('render-process-gone', () => songRecognition.dispose());
  mainWindow.on('closed', () => songRecognition.dispose());
  ipcMain.on('recording:guard', (event, dirty) => {
    if (trusted(event)) recordingDirty = dirty === true;
  });
  handle('recording:save', async (bytes, title) => {
    if (savingRecording) throw new Error('正在保存录音，请稍候');
    savingRecording = true;
    try {
      return await exportRecording({
        bytes, title,
        choosePath: (filename) => dialog.showSaveDialog(mainWindow, {
          title: '保存录音', defaultPath: path.join(app.getPath('music'), filename),
          filters: [{ name: 'WAV 音频', extensions: ['wav'] }],
          properties: ['showOverwriteConfirmation'],
        }),
        writeFile: fs.writeFile,
      });
    } finally { savingRecording = false; }
  });
  handle('audio-download:start', input => audioDownloader.download(input));
  handle('audio-download:list', () => audioDownloader.list());
  handle('audio-download:directory', () => audioDownloader.directory);
  handle('audio-download:choose-directory', async () => {
    const choice = await dialog.showOpenDialog(mainWindow, {
      title: '选择歌曲下载文件夹', defaultPath: audioDownloader.directory,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return audioDownloader.setDirectory(choice.filePaths[0]);
  });
  handle('audio-download:open-folder', async () => {
    await fs.mkdir(audioDownloader.directory, { recursive: true });
    const error = await shell.openPath(audioDownloader.directory);
    if (error) throw new Error('无法打开下载文件夹');
  });
  handle('audio-cache:plan', urls => {
    if (cacheEnabled && appMode === 'listen') audioCache.plan(urls);
  });
  handle('audio-cache:stats', () => audioCache.stats());
  handle('audio-cache:limit', value => audioCache.setLimitMb(value));
  handle('audio-cache:clear', () => audioCache.clear());
  handle('audio-download:cancel', id => {
    if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)) audioDownloader.cancel(id);
  });
  mainWindow.webContents.on('did-start-loading', () => audioDownloader.cancel());
  mainWindow.webContents.on('render-process-gone', () => audioDownloader.cancel());
  mainWindow.on('closed', () => audioDownloader.cancel());

  mainWindow.on('close', (event) => {
    if (closing) return;
    event.preventDefault();
    if (savingRecording) return;
    if (recordingDirty && dialog.showMessageBoxSync(mainWindow, {
      type: 'warning', title: '录音尚未保存',
      message: '当前录音尚未保存，关闭将丢失这段录音。',
      buttons: ['返回保存', '放弃并关闭'], defaultId: 0, cancelId: 0, noLink: true,
    }) !== 1) return;
    closing = true;
    shortcuts.dispose();
    clearTimeout(windowSaveTimer);
    saveWindow();
    void taskbarPopup.flushLayout();
    clearInterval(timer);
    clearTimeout(cookieFlushTimer);
    bilibiliAccount.dispose();
    ses.cookies.removeListener('changed', persistCookies);
    void (async () => {
      try {
        const savePlayback = async () => {
          if (!workspace || lastPlayback?.mode !== workspace.mode) return;
          const playback = lastPlayback;
          await workspaceStore.save({ ...workspace, playback });
        };
        const results = await Promise.allSettled([
          audioDownloader.dispose(),
          audioCache.dispose(),
          neteaseLocal.dispose(),
          ncmAudio.dispose(),
          listeningStats.flush(),
          songTrimWrite.then(() => songTrimStore.flush()),
          neteaseRefresh.dispose(),
          playlistBindings.dispose().then(() => librarySync.dispose()).then(() => baiduDrive.dispose()),
          recentStore.flush(), audioSettingsStore.flush(), appearanceStore.flush(), uiSettingsStore.flush(), libraryStore.flush(), savePlayback().then(() => workspaceStore.flush()), windowStore.flush(), popupLayoutStore.flush(), netease.flush(), neteaseOrderStore.flush(), neteaseVisibilityStore.flush(), ses.cookies.flushStore(),
        ]);
        if (results.some(result => result.status === 'rejected')) console.error('Some application data could not be flushed.');
        ses.flushStorageData();
      } catch (error) {
        console.error('Failed to flush application data:', error.message);
      } finally {
        browser.close();
        if (sourceView && !sourceView.webContents.isDestroyed()) sourceView.webContents.close();
        updates.installAfterShutdown();
        if (!mainWindow.isDestroyed()) mainWindow.destroy();
      }
    })();
  });
  await mainWindow.loadURL(appUrl);
  void updates.check();
  neteaseRefresh.start();
  void librarySync.start();
  void playlistBindings.start().catch(() => console.error('歌单绑定配置读取失败，原文件已保留'));
}

if (instanceLock) app.whenReady().then(async () => {
  session.defaultSession.protocol.handle(ncmScheme, request => ncmAudio.handle(request));
  tools = await import('../shared/bilibili.mjs');
  libraryTools = await import('../shared/library.mjs');
  syncDocuments = await import('../shared/library-sync.mjs');
  trimSyncTools = await import('../shared/song-trim-sync.mjs');
  songTrims = await songTrimStore.load().catch(error => {
    console.error('Failed to load song trims:', error.message);
    return null;
  });
  if (songTrims) songTrimValues = { ...trimSyncTools.materializeSongTrims(songTrims.document), ...songTrims.local };
  ({ normalizeWorkspace } = await import('../shared/listening.mjs'));
  workspaceStore = createWorkspaceStore(path.join(appDataPath, 'workspace.json'), normalizeWorkspace);
  await createWindow();
}).catch((error) => { console.error(error); app.quit(); });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => shortcuts?.dispose());
