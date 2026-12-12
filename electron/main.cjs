const { app, BrowserWindow, WebContentsView, session, protocol, ipcMain, dialog, nativeTheme, nativeImage, screen, safeStorage, powerMonitor } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const qqMusicLinks = require('../shared/qqmusic.mjs');
const { readMedia, controlMedia, configureSongTrim, requestPlayerFullscreen } = require('./media.cjs');
const { normalizePlaybackRate } = require('../shared/playback-rate.mjs');
const { normalizeSongTrim, songTrimRange } = require('../shared/song-trim.mjs');
const { createSourceStateGate } = require('./source-state.cjs');
const { createSourceLayout } = require('./source-layout.cjs');
const { createLyricsPresentation } = require('./lyrics-presentation.cjs');
const { loadSourcePage } = require('./source-navigation.cjs');
const { createRecentStore } = require('./recent-store.cjs');
const { createAudioSettingsStore } = require('./audio-settings-store.cjs');
const { readAudioOutputDevices } = require('./audio-output-devices.cjs');
const { createEqualizerDeviceStore } = require('./equalizer-device-store.cjs');
const { createAppearanceStore } = require('./appearance-store.cjs');
const { createUiSettingsStore } = require('./ui-settings-store.cjs');
const { registerSettingsIpc } = require('./settings-ipc.cjs');
const { createLoginStartup } = require('./login-startup.cjs');
const { createWebThemeController } = require('./web-theme.cjs');
const { createLibraryStore } = require('./library-store.cjs');
const { createLibrarySync } = require('./library-sync.cjs');
const { createSettingsSyncStore } = require('./settings-sync-store.cjs');
const { createStudyStore } = require('./study-store.cjs');
const { createAppUpdates } = require('./app-updates.cjs');
const { createBaiduDrive } = require('./baidu-drive.cjs');
const { getProfilePath } = require('./profile-path.cjs');
const { createTaskbarPreview } = require('./taskbar-preview.cjs');
const { normalizePopupLayout } = require('./taskbar-popup.cjs');
const { getTaskbarTheme, resolvePopupTheme } = require('./windows-theme.cjs');
const { createAudioTransfer } = require('./audio-download.cjs');
const { expandedPlayerCSS } = require('./douyin-player.cjs');
const { createListeningBrowser } = require('./listening-browser.cjs');
const { createWorkspaceStore, normalizeWindowState, fitWindowBounds } = require('./workspace-store.cjs');
const { createListeningStats } = require('./listening-stats.cjs');
const { createNeteaseService } = require('./netease.cjs');
const { createSongRecognition } = require('./song-recognition.cjs');
const { createNeteaseRefresh } = require('./netease-refresh.cjs');
const { createNeteaseAuthStore } = require('./netease-auth-store.cjs');
const { createNeteaseOrderStore } = require('./netease-order-store.cjs');
const { createNeteaseVisibilityStore } = require('./netease-visibility-store.cjs');
const { createNeteaseLocalLibrary, defaultLocalMusicDirectories } = require('./netease-local-library.cjs');
const { SCHEME: ncmScheme, createNcmAudioSource } = require('./netease-ncm.cjs');
const { SCHEME: qqMusicScheme, createQQMusic } = require('./qqmusic.cjs');
const { SCHEME: bilibiliAudioScheme, createBilibiliAudioSource } = require('./bilibili-audio.cjs');
const { qqMusicIdentity } = require('./qqmusic-account.cjs');

const { registerNeteaseIpc } = require('./netease-ipc.cjs');
const { registerLyricsIpc } = require('./lyrics-ipc.cjs');
const { registerLibraryIpc } = require('./library-ipc.cjs');
const { setupTaskbar } = require('./taskbar-integration.cjs');
const { registerRecordingIpc } = require('./recording-ipc.cjs');
const { registerVideoIpc } = require('./video-ipc.cjs');
const { setupAudioStorage } = require('./audio-storage.cjs');
const { setupDouyin } = require('./douyin-integration.cjs');
const { setupQQMusic } = require('./qqmusic-integration.cjs');
const { setupPlaylistBindings } = require('./playlist-bindings-ipc.cjs');

protocol.registerSchemesAsPrivileged([ncmScheme, qqMusicScheme, bilibiliAudioScheme].map(scheme => ({ scheme,
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } })));
const ncmAudio = createNcmAudioSource();
const bilibiliAudio = createBilibiliAudioSource((url, options) => session.defaultSession.fetch(url, options));

let mainWindow, sourceView, mediaFrame, timer;
let taskbar, taskbarPopup, shortcuts;
const sourceStateGate = createSourceStateGate();
let polling = false;
let closing = false;
let presentationRequest = 0;
let sourceRevision = 0;
let sourceOpenSequence = 0;
let resolvingListeningSequence = -1;
let bilibiliResolution;
let douyinOpeningSequence = -1;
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
let videoHandoffSequence = -1;
let holdHandoffPlayback = false;
const videoHandoffActive = () => videoHandoffSequence === sourceOpenSequence;
const smoke = process.argv.includes('--smoke-test');
const devUrl = process.env.VITE_DEV_SERVER_URL;
const appUrl = devUrl || pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
const remoteAudioPage = pathToFileURL(path.join(__dirname, 'remote-audio.html')).href;
let tools, douyin, qqMusic, libraryTools, workspaceStore, normalizeWorkspace, syncDocuments, trimSyncTools, workspace;
const playbackSyncTools = import('../shared/playback-sync.mjs');
let workspaceRendererReady = false;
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
function indexLocalAudio(library) {
  for (const playlist of library?.playlists ?? []) {
    for (const track of playlist.tracks) {
      if (track.kind === 'local') localAudioFiles.set(track.url, track.localPath);
    }
  }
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
const equalizerDeviceStore = createEqualizerDeviceStore(path.join(appDataPath, 'equalizer-devices.json'), readAudioOutputDevices);
const appearanceStore = createAppearanceStore(path.join(appDataPath, 'appearance.json'));
const uiSettingsStore = createUiSettingsStore(path.join(appDataPath, 'ui-settings.json'));
const libraryStore = createLibraryStore(path.join(appDataPath, 'library.json'));
let qqMusicRefresh;
let applySyncedSettings = async () => {};
const syncedSettingsStore = createSettingsSyncStore({ ui: uiSettingsStore, audio: audioSettingsStore, appearance: appearanceStore,
  onApplied: settings => applySyncedSettings(settings) });
const baiduDrive = createBaiduDrive({ filePath: path.join(appDataPath, 'baidu-drive.json'), encryption: safeStorage,
  onStatus: state => send('baidu-drive:status', state) });
const neteaseVisibilityStore = createNeteaseVisibilityStore(path.join(appDataPath, 'netease-visibility.json'));
const neteaseOrderStore = createNeteaseOrderStore(path.join(appDataPath, 'netease-order.json'));
const qqMusicPreferences = {
  qqMusicVisibility: createNeteaseVisibilityStore(path.join(appDataPath, 'qqmusic-visibility.json'), 'qqmusic'),
  qqMusicOrder: createNeteaseVisibilityStore(path.join(appDataPath, 'qqmusic-order.json'), 'qqmusic'),
};
const studyStore = createStudyStore(path.join(appDataPath, 'lyric-study.json'), songs => send('lyrics:study-changed', songs));
const librarySync = createLibrarySync({ filePath: path.join(appDataPath, 'library-sync.json'), store: libraryStore, cloud: baiduDrive, studyStore,
  settings: syncedSettingsStore, visibility: neteaseVisibilityStore, onVisibility: value => send('netease:visibility:changed', value),
  order: neteaseOrderStore, onOrder: value => send('netease:order:changed', value),
  qqMusicPreferences, onQQMusicPreference: value => send('qqmusic:preference-changed', value),
  playback: {
    async snapshot() {
      if (!workspace) return;
      const { portablePlayback } = await playbackSyncTools;
      const current = workspace;
      const selected = current.queue?.tracks[current.queue.index];
      const sampled = lastPlayback?.mode === 'listen' && (!selected || lastPlayback.track.url === selected.url);
      const position = sampled ? lastPlayback : current.mode === 'listen' ? current.playback : null;
      if ((position?.track ?? selected)?.kind === 'local') return;
      return portablePlayback({ ...current, playback: position });
    },
    updatedAt: () => Math.max(workspace?.playbackUpdatedAt || 0, lastPlayback?.mode === 'listen' ? lastPlayback.at : 0),
    async apply(remote, expected) {
      const { samePlayback } = await playbackSyncTools;
      const before = workspace;
      if (closing || !workspaceRendererReady || !before || lastPlayback || sourceRequestId || await this.snapshot().then(value => !samePlayback(value, expected)) ||
          workspace !== before || lastPlayback || sourceRequestId) return;
      const hasTrack = Boolean(remote.playback || remote.queue);
      const next = workspace = normalizeWorkspace({ ...before, ...remote, mode: hasTrack ? 'listen' : before.mode,
        playback: hasTrack || before.mode === 'listen' ? remote.playback : before.playback });
      try { await workspaceStore.save(next); }
      catch (error) { if (workspace === next) workspace = before; throw error; }
      if (workspace === next && !sourceRequestId) send('workspace:synced', remote);
      return remote;
    },
  },
  listeningSync: {
    snapshot: () => listeningStats.syncSnapshot(),
    apply: (scope, peers) => listeningStats.applySync(scope, peers),
  },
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
    indexLocalAudio(snapshot.library);
    send('library:changed', snapshot);
  }, onSyncedLibrary(before, after) {
    void qqMusicRefresh?.refreshReceived(before, after);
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
const neteaseLocal = createNeteaseLocalLibrary({
  filePath: path.join(appDataPath, 'netease-local.json'),
  defaults: smoke ? [] : defaultLocalMusicDirectories({ music: app.getPath('music'), home: app.getPath('home') }),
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
  if (channel === 'source:reset') { sourceStateGate.reset(); taskbar?.reset(payload?.loading === true); taskbarPopup?.resetSource(payload?.loading === true); }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (channel === 'source:state' && !sourceStateGate.changed(payload)) return;
    mainWindow.webContents.send(channel, payload);
  }
}

function allowedSource(url) {
  if (remoteSource && playbackIdentity(url) === remoteSource.url) return true;
  if (playbackIdentity(url) === localSourceIdentity && localSourceIdentity) return true;
  if (cachedSource && playbackIdentity(url) === cachedSource.url) return true;
  if (tools.isBilibiliUrl(url) || douyin.isDouyinUrl(url) || douyin.douyinPlayerVideo(url)) return true;
  if (!smoke || !devUrl) return false;
  try { return new URL(url).origin === new URL(devUrl).origin && ['/test-source.html', '/test-browse.html'].includes(new URL(url).pathname); }
  catch { return false; }
}

function videoIdentity(url) {
  if (smoke && devUrl) {
    try {
      const page = new URL(url);
      if (page.origin === new URL(devUrl).origin && page.pathname === '/test-source.html') return libraryTools.canonicalWebVideoUrl(page.searchParams.get('video'));
    } catch { return ''; }
  }
  return libraryTools.canonicalWebVideoUrl(url) || douyin.douyinPlayerVideo(url);
}

function playbackIdentity(url) {
  try {
    const page = new URL(url);
    const localPage = new URL(pathToFileURL(path.join(__dirname, 'local-audio.html')).href);
    const remotePage = new URL(remoteAudioPage);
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
  if (polling || videoHandoffActive() || resolvingListeningSequence === sourceOpenSequence ||
      !sourceView || sourceView.webContents.isDestroyed() || closing) return;
  polling = true;
  const revision = sourceRevision;
  const requestId = sourceRequestId;
  const sampleRevision = listeningSampleRevision;
  try {
    const pageUrl = sourceView.webContents.getURL();
    const fixture = smoke && devUrl && new URL(pageUrl).pathname === '/test-source.html';
    const localPage = (localSourceIdentity || cachedSource) && playbackIdentity(pageUrl) === (cachedSource?.url || localSourceIdentity);
    const remotePage = remoteSource && playbackIdentity(pageUrl) === remoteSource.url;
    if (!videoIdentity(pageUrl) && !fixture && !localPage && !remotePage) {
      mediaFrame = undefined;
      listeningStats.interrupt();
      send('source:state', { loaded: true, available: false, pageTitle: sourceView.webContents.getTitle(), url: pageUrl, requestId, navigation: revision });
      return;
    }
    let found = null;
    for (const frame of sourceView.webContents.mainFrame.framesInSubtree) {
      if (revision !== sourceRevision) return;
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
    const publicUrl = remotePage ? remoteSource.url : localPage ? cachedSource?.url || localSourceIdentity : fixture ? libraryTools.canonicalWebVideoUrl(new URL(pageUrl).searchParams.get('video')) : douyin.douyinPlayerVideo(pageUrl) || pageUrl;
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
        localFile: remoteSource.localFile === true, ...(remoteSource.videoStream ? { audioOnly: true } : {}) } : {}),
      ...(appMode === 'listen' && requestId && sourceEndedRequest === requestId ? { ended: true, paused: true } : {}),
      url: publicUrl || pageUrl,
      requestId, navigation: revision,
      requestedUrl: sourceResolvedRevision === revision ? sourceRequestedUrl : '',
      resolvedUrl: sourceResolvedRevision === revision ? sourceResolvedUrl : '',
    };
    const track = found ? libraryTools.normalizeTrack({ ...snapshot,
        ...(remotePage ? { kind: remoteSource.kind } : {}),
        ...(localPage && localSourceIdentity ? { kind: 'local', localPath: localAudioFiles.get(publicUrl) } : {}),
      }) : null;
    if (track) {
      const paused = snapshot.paused === true;
      if (appMode === 'listen' && paused && (lastPlayback?.paused === false || lastPlayback?.track.url !== track.url ||
          Math.abs(snapshot.time - lastPlayback.time) > 0.5)) librarySync.playbackChanged();
      const changed = lastPlayback?.track.url !== track.url || Math.abs(snapshot.time - lastPlayback.time) > 0.05;
      lastPlayback = { mode: appMode, track, time: snapshot.time, paused, at: changed ? Date.now() : lastPlayback.at };
    }
    if (!closing && appMode === 'listen' && sampleRevision === listeningSampleRevision) {
      const context = listeningContext?.requestId === requestId ? listeningContext : undefined;
      listeningStats.observe(snapshot, context?.origin, context?.track, track);
    }
    if (revision === sourceRevision && requestId === sourceRequestId) send('source:state', snapshot);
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
    show: !(smoke && process.argv.includes('--hidden')),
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
  ({ taskbar, taskbarPopup, shortcuts } = await setupTaskbar({
    send, mainWindow, sourceStateGate, appUrl, qqMusic, uiSettingsStore, popupLayoutStore, netease, trusted,
    startupUi, popupLayout, taskbarTheme, preview, popupTheme,
    getAudioFrame: () => {
      const contents = sourceView?.webContents;
      if (mediaFrame && contents && !contents.isDestroyed() && playbackIdentity(contents.getURL())) return contents.mainFrame;
    },
  }));
  mainWindow.on('closed', () => {
    session.defaultSession.unregisterPreloadScript(themePreloadId);
    ipcMain.removeListener('web-theme:initial', initialWebTheme);
  });
  mainWindow.on('page-title-updated', event => event.preventDefault());
  ipcMain.on('source:subscribe', event => {
    if (trusted(event)) {
      sourceStateGate.reset();
      send('taskbar:playlist-widget', taskbarPopup.isPlaylistWidgetOpen());
    }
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
    leavesPage: douyin.leavesDouyinPage,
    onLeave: url => { if (!closing && douyin.isDouyinUrl(url)) refreshDouyinAccount(true); },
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
  let douyinExpansion;
  function clearDouyinExpansion() {
    const expanded = douyinExpansion;
    douyinExpansion = undefined;
    if (expanded && !expanded.contents.isDestroyed()) {
      void expanded.contents.removeInsertedCSS(expanded.key).catch(() => {});
    }
  }
  sourceLayout = createSourceLayout(mainWindow, displayedView, mode => {
    if (mode === 'page') clearDouyinExpansion();
    send('source:presentation', mode);
  });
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
        hold: resolvingListeningSequence === sourceOpenSequence || videoHandoffActive() && holdHandoffPlayback });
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
    if (videoHandoffActive() || resolvingListeningSequence === sourceOpenSequence ||
        !trustedSource(event) || !ownsListeningPlayback() || state?.requestId !== sourceRequestId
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
    if (douyinExpansion) {
      restoringStage = false;
      return sourceLayout.mode;
    }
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
    let lastPage = wc.getURL();
    const updatePage = url => {
      if (!closing && appMode === 'karaoke' && douyin.leavesDouyinPage(lastPage, url)) refreshDouyinAccount(true);
      lastPage = url;
    };
    wc.on('did-navigate', (_event, url) => updatePage(url));
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) updatePage(url); });
    wc.on('did-finish-load', sourceLayout.apply);
    wc.on('enter-html-full-screen', () => { if (!browser.active && !douyinExpansion) { sourceLayout.enter(); wc.focus(); } });
    wc.on('leave-html-full-screen', () => {
      if (restoringStage || douyinExpansion) return;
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
      if (!allowedSource(event.url || next)) event.preventDefault();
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
      if (isMainFrame && !inPlace && !_url.startsWith(remoteAudioPage)) {
        void ncmAudio.clear();
        qqMusic.clear();
      }
      if (isMainFrame) { sourceRevision++; mediaFrame = undefined; }
      if (isMainFrame && !inPlace) {
        presentationRequest++;
        restoringStage = false;
        sourceLayout.exit();
      capture.disarm();
        mediaFrame = undefined;
        if (!videoHandoffActive()) send('source:reset', { loading: true });
      }
    });
    wc.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (videoHandoffActive() || resolvingListeningSequence === sourceOpenSequence) return;
      if (douyinOpeningSequence === sourceOpenSequence && sourceRequestedUrl &&
          douyin.douyinPlayerVideo(_url) === sourceRequestedUrl) return;
      if (isMainFrame && code !== -3) {
        const platform = douyin.isDouyinUrl(_url) || douyin.douyinPlayerVideo(_url) ? '抖音' : 'B站';
        send('source:state', { error: `${platform}页面加载失败（${description}），请重试`, available: false, requestId: sourceRequestId, navigation: sourceRevision });
      }
    });
    wc.on('render-process-gone', () => {
      presentationRequest++;
      restoringStage = false;
      sourceLayout.exit();
      mediaFrame = undefined;
      if (!taskbarPopup?.isDetached()) taskbarPopup?.hide();
      send('source:reset');
      send('source:state', { error: '视频页面已退出，请重新搜索', available: false });
    });
    timer = setInterval(readSource, 350);
    return sourceView;
  };
  mainWindow.webContents.on('before-input-event', exitOnEscape);
  const ses = session.defaultSession;
  let playlistBindings;
  const douyinIntegration = await setupDouyin({
    handle, send, mainWindow, douyin, webTheme, browser, ses, getBindings: () => playlistBindings,
    isClosing: () => closing, getSourceView: () => sourceView,
  });
  const { douyinPlayer, douyinCollections, refreshDouyinAccount } = douyinIntegration;
  const qqIntegration = await setupQQMusic({
    handle, send, mainWindow, qqMusic, libraryTools, appDataPath, qqMusicPreferences, librarySync,
    neteaseLocal, isClosing: () => closing, getBindings: () => playlistBindings,
  });
  const { qqMusicAccount, readQQMusicSourcePlaylist } = qqIntegration;
  qqMusicRefresh = qqIntegration.qqMusicRefresh;
  const bindingIntegration = setupPlaylistBindings({
    handle, send, mainWindow, qqMusic, appDataPath, librarySync, netease, neteaseRefresh, ses,
    douyinCollections, qqMusicAccount, readQQMusicSourcePlaylist,
  });
  playlistBindings = bindingIntegration.playlistBindings;
  const { bilibiliAccount } = bindingIntegration;
  const { audioDownloader, audioCache, cacheEnabled } = setupAudioStorage({
    handle, send, mainWindow, smoke, devUrl, libraryTools, appDataPath, uiSettingsStore, startupUi, ses,
    douyinPlayer, isListening: () => appMode === 'listen',
  });
  let cookieFlushTimer;
  const persistCookies = () => {
    clearTimeout(cookieFlushTimer);
    cookieFlushTimer = setTimeout(() => {
      void ses.cookies.flushStore().catch(() => console.error('Failed to persist browser session.'));
    }, 1000);
  };
  ses.cookies.on('changed', persistCookies);
  const capture = registerRecordingIpc({
    handle, mainWindow, appUrl, songRecognition, isAppPage, trusted, allowedSource, readSource, ses,
    getSourceView: () => sourceView, hasMediaFrame: () => Boolean(mediaFrame),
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
  const loginStartup = createLoginStartup(app, process.platform === 'win32' && app.isPackaged && !smoke && !devUrl);
  handle('login-startup:status', loginStartup.status);
  handle('login-startup:set', loginStartup.set);
  handle('source:mode', async mode => {
    if (!['karaoke', 'listen'].includes(mode)) throw new Error('无效的应用模式');
    if (mode === 'karaoke' && (cachedSource || remoteSource?.videoStream)) await ensureOnlineVideo();
    const contents = sourceView?.webContents;
    if (appMode === 'karaoke' && mode === 'listen' && contents && !contents.isDestroyed() &&
        douyin.isDouyinUrl(contents.getURL())) refreshDouyinAccount(true);
    if (mode !== appMode) { listeningSampleRevision++; listeningStats.interrupt(); }
    appMode = mode;
    sourceGestureUntil = 0;
    playbackPolicy();
    if (mode === 'karaoke') { browser.hide(); audioCache.plan([]); }
  });
  const resolveDouyin = input => douyin.resolveDouyinVideo(input, (url, options) => ses.fetch(url, options));
  handle('source:resolve-douyin', resolveDouyin);
  const sourceUrlFor = async (query, accompaniment, provider) => {
    if (typeof query !== 'string' || ![undefined, 'bilibili', 'douyin'].includes(provider)) throw new Error('无效的视频来源');
    const link = douyin.douyinShareUrl(query);
    if (link && new URL(link).hostname === 'v.douyin.com') return resolveDouyin(link);
    if (link || provider === 'douyin' && !tools.isBilibiliUrl(query.trim()) && !libraryTools.canonicalVideoUrl(query)) {
      return douyin.douyinSourceUrl(!link && query.trim() && accompaniment && !query.includes('伴奏') && !/^https?:/i.test(query.trim())
        ? `${query.trim()} 伴奏` : query);
    }
    return tools.sourceUrl(query, accompaniment);
  };
  handle('source:browse', (query, provider) => {
    if (appMode !== 'listen') throw new Error('请先切换到听歌模式');
    return browser.openResolved(async () => {
      const url = await sourceUrlFor(query, false, provider);
      if (smoke && devUrl && !videoIdentity(url) && !url.startsWith(new URL(devUrl).origin)) {
        const fixture = new URL('/test-browse.html', devUrl);
        fixture.searchParams.set('keyword', String(query));
        return fixture.href;
      }
      return url;
    });
  });

  const openOnline = async (query, accompaniment, requestId, provider) => {
    const openingSequence = ++sourceOpenSequence;
    bilibiliResolution?.abort();
    if (!videoHandoffActive()) bilibiliAudio.clear();
    let url = await sourceUrlFor(query, accompaniment, provider);
    if (sourceOpenSequence !== openingSequence) return false;
    const canonical = libraryTools.canonicalWebVideoUrl(url);
    localSourceIdentity = '';
    cachedSource = null;
    remoteSource = null;
    if (smoke && devUrl && (query === '__test__' || canonical)) {
      const fixture = new URL('/test-source.html', devUrl);
      fixture.searchParams.set('video', canonical || 'https://www.bilibili.com/video/BV1xx411c7mD/');
      url = fixture.href;
    } else if (douyin.douyinPlayerUrl(canonical)) {
      url = douyin.douyinPlayerUrl(canonical);
    }
    sourceRequestId = typeof requestId === 'string' ? requestId.slice(0, 100) : '';
    sourceRequestedUrl = canonical;
    sourceResolvedUrl = '';
    sourceResolvedRevision = -1;
    sourceEndedRequest = '';
    sourceGestureUntil = 0;
    sourceRevision++;
    mediaFrame = undefined;
    ensureSourceView();
    if (!videoHandoffActive()) send('source:reset', { loading: true });
    const timeout = videoHandoffActive() ? 12000 : undefined;
    if (!await loadSourcePage(sourceView.webContents, url, () => sourceOpenSequence === openingSequence, timeout)) return false;
    if (sourceOpenSequence !== openingSequence) return false;
    sourceResolvedUrl = smoke && devUrl ? canonical : videoIdentity(sourceView.webContents.getURL());
    sourceResolvedRevision = sourceRevision;
    playbackPolicy();
    if (!videoHandoffActive()) void audioCache.release().catch(() => {});
    return true;
  };
  handle('source:open', openOnline);
  function beginListeningOpen(requestId) {
    const sequence = ++sourceOpenSequence;
    resolvingListeningSequence = sequence;
    bilibiliResolution?.abort();
    bilibiliAudio.clear();
    void ncmAudio.clear();
    qqMusic.clear();
    audioCache.plan([]);
    sourceRequestId = typeof requestId === 'string' ? requestId.slice(0, 100) : '';
    sourceRevision++;
    mediaFrame = undefined;
    const contents = sourceView?.webContents;
    if (contents && !contents.isDestroyed()) {
      if (contents.isLoadingMainFrame()) contents.stop();
      playbackPolicy();
      if (remoteSource && contents.getURL().startsWith(remoteAudioPage + '?')) {
        void contents.executeJavaScript('window.kilikiliAudioPlayer?.stop()').catch(() => {});
      }
      for (const frame of contents.mainFrame.framesInSubtree) {
        void frame.executeJavaScript("document.querySelectorAll('video,audio').forEach(media => media.pause())").catch(() => {});
      }
    }
    send('source:reset', { loading: true });
    return sequence;
  }

  function loadRemoteAudio(contents, url, title, timeout) {
    return contents.executeJavaScript(`window.kilikiliAudioPlayer?.load(${JSON.stringify(url)}, ${JSON.stringify(title)}, ${timeout})`);
  }

  function prepareRemoteAudio(track, openingSequence, isCurrent, timeout) {
    const previous = remoteSource && new URL(remoteAudioPage);
    previous?.searchParams.set('id', remoteSource.id);
    const contents = ensureSourceView().webContents;
    const reuse = previous?.href === contents.getURL() && !contents.isLoadingMainFrame();
    const id = reuse ? remoteSource.id : createHash('sha256').update(`${track.url}:${openingSequence}`).digest('hex');
    remoteSource = { ...track, id };
    localSourceIdentity = '';
    cachedSource = null;
    sourceRequestedUrl = track.url;
    sourceResolvedUrl = '';
    sourceResolvedRevision = -1;
    sourceEndedRequest = '';
    sourceGestureUntil = 0;
    sourceRevision++;
    mediaFrame = undefined;
    const player = new URL(remoteAudioPage);
    player.searchParams.set('id', id);
    return reuse ? Promise.resolve(true) : loadSourcePage(contents, player.href, isCurrent, timeout);
  }

  const bilibiliPlaybackTransfer = createAudioTransfer({ fetch: (url, options) => ses.fetch(url, options) });
  async function tryBilibiliAudio(track, sequence, isCurrent) {
    const controller = new AbortController();
    bilibiliResolution = controller;
    const deadline = Date.now() + 5500;
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const [audio, ready] = await Promise.all([
        bilibiliPlaybackTransfer.resolve(track.url, { controller }),
        prepareRemoteAudio(track, sequence, isCurrent, 4500),
      ]);
      if (!ready || !isCurrent() || controller.signal.aborted) return false;
      const stream = bilibiliAudio.open(audio.urls);
      remoteSource.videoStream = stream;
      const contents = sourceView.webContents;
      if (!await loadRemoteAudio(contents, stream, track.title, Math.max(1, deadline - Date.now())) || !isCurrent()) return false;
      sourceResolvedUrl = track.url;
      sourceResolvedRevision = sourceRevision;
      resolvingListeningSequence = -1;
      playbackPolicy();
      void audioCache.release().catch(() => {});
      await readSource();
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (bilibiliResolution === controller) bilibiliResolution = undefined;
    }
  }

  async function openListeningVideo(track, requestId) {
    if (!libraryTools.isDouyinTrack(track)) return openOnline(track.url, false, requestId);
    const sequence = sourceOpenSequence + 1;
    douyinOpeningSequence = sequence;
    const isCurrent = () => sourceOpenSequence === sequence && sourceRequestId === requestId && appMode === 'listen' && !closing;
    try {
      const loaded = await openOnline(track.url, false, requestId).catch(() => false);
      for (let attempt = 0; loaded && isCurrent() && attempt < 44; attempt++) {
        if (mediaFrame) return true;
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      const missing = await douyinPlayer.confirmMissing(track.url, () => isCurrent() && !mediaFrame).catch(() => false);
      if (!isCurrent()) return false;
      if (mediaFrame) return true;
      return missing ? { unavailable: true, message: '抖音显示该视频已不存在' }
        : { unavailable: false, message: '抖音播放器暂未加载此视频，请稍后重试' };
    } finally {
      if (douyinOpeningSequence === sequence) douyinOpeningSequence = -1;
    }
  }
  handle('source:open-listening', async (input, requestId, showVideo, origin) => {
    const track = libraryTools.normalizeTrack(input);
    if (appMode !== 'listen' || !track || !libraryTools.isWebVideoTrack(track)) throw new Error('请选择有效的视频');
    listeningContext = { requestId, track, origin };
    const openingSequence = beginListeningOpen(requestId);
    const isCurrent = () => openingSequence === sourceOpenSequence && appMode === 'listen' && !closing;
    const downloadedFile = !showVideo ? await audioDownloader.find(track.url).catch(() => null) : null;
    if (!isCurrent()) return false;
    const cachedFile = downloadedFile || (cacheEnabled && !showVideo ? await audioCache.acquire(track.url).catch(() => null) : null);
    if (!isCurrent()) return false;
    if (!cachedFile) {
      if (!showVideo && !smoke && libraryTools.isBilibiliTrack(track) &&
          await tryBilibiliAudio(track, openingSequence, isCurrent)) return true;
      return isCurrent() && openListeningVideo(track, requestId);
    }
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
    resolvingListeningSequence = -1;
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
        return isCurrent() && openListeningVideo(track, token);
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
      return openListeningVideo(track, token);
    }
  });
  let videoHandoff;
  const restoreHandoffMedia = (frame, snapshot) => {
    const rate = preferredPlaybackRate;
    const state = { ...snapshot, rate: rate ?? snapshot.rate, preservesPitch: rate === undefined ? snapshot.preservesPitch : true };
    holdHandoffPlayback = false;
    playbackPolicy();
    return frame.executeJavaScript(`(async () => {
      const media = [...document.querySelectorAll('video,audio')].find(m => Number.isFinite(m.duration) && m.duration > 0);
      if (!media) return false;
      const state = ${JSON.stringify(state)};
      const time = Math.min(state.time, Math.max(0, media.duration - .1));
      media.pause(); media.volume = state.volume; media.muted = state.muted;
      media.preservesPitch = state.preservesPitch;
      media.defaultPlaybackRate = state.rate;
      media.playbackRate = state.rate; media.loop = state.loop;
      media.currentTime = time;
      if (!state.paused) {
        await media.play();
        media.currentTime = time;
      }
      return true;
    })()`);
  };
  const ensureOnlineVideo = () => {
    if (resolvingListeningSequence === sourceOpenSequence) return Promise.resolve(false);
    if (videoHandoff && (videoHandoff.sequence === sourceOpenSequence || videoHandoffActive())) return videoHandoff.promise;
    const streamSource = remoteSource?.videoStream ? remoteSource : null;
    if ((!cachedSource && !streamSource) || appMode !== 'listen') return Promise.resolve(true);
    const original = streamSource || cachedSource;
    const token = sourceRequestId;
    const sequence = sourceOpenSequence;
    const contents = sourceView.webContents;
    const localPage = contents.getURL();
    const opened = sequence + 1;
    const isCurrent = () => opened === sourceOpenSequence && token === sourceRequestId && !closing && !contents.isDestroyed();
    const waitForMedia = async snapshot => {
      for (let attempt = 0; attempt < 100 && isCurrent(); attempt++) {
        for (const frame of contents.mainFrame.framesInSubtree) {
          try {
            if (!await frame.executeJavaScript(readMedia) || !isCurrent()) continue;
            if (await restoreHandoffMedia(frame, snapshot) && isCurrent()) {
              mediaFrame = frame;
              return true;
            }
          } catch { /* Retry while the player initializes. */ }
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    };
    const handoff = { sequence, promise: undefined };
    videoHandoff = handoff;
    handoff.promise = (async () => {
      const snapshot = await contents.executeJavaScript(`(() => {
        const media = document.querySelector('audio');
        if (!media) return null;
        return { time: media.currentTime, paused: media.paused, volume: media.volume, muted: media.muted,
          rate: media.playbackRate, preservesPitch: media.preservesPitch, loop: media.loop };
      })()`);
      if (!snapshot || sequence !== sourceOpenSequence || (cachedSource !== original && remoteSource !== original)) return false;
      videoHandoffSequence = opened;
      holdHandoffPlayback = true;
      const loaded = await openOnline(original.url, false, token).catch(() => false);
      if (loaded && await waitForMedia(snapshot) && isCurrent()) {
        if (streamSource) bilibiliAudio.clear();
        void audioCache.release().catch(() => {});
        return true;
      }
      if (!isCurrent()) return false;
      if (streamSource) remoteSource = streamSource;
      else cachedSource = original;
      holdHandoffPlayback = true;
      sourceResolvedUrl = '';
      sourceResolvedRevision = -1;
      let localLoaded = await loadSourcePage(contents, localPage, isCurrent, 4000).catch(() => false);
      if (localLoaded && streamSource && isCurrent()) {
        localLoaded = await loadRemoteAudio(contents, streamSource.videoStream, streamSource.title, 5000).catch(() => false);
      }
      const restored = localLoaded && await waitForMedia(snapshot);
      if (!isCurrent()) return false;
      if (!restored) throw new Error('视频和音频都未能恢复，请重新打开歌曲');
      sourceResolvedUrl = original.url;
      sourceResolvedRevision = sourceRevision;
      throw new Error(streamSource ? '视频加载失败，已恢复音轨播放' : '视频加载失败，已恢复缓存音频');
    })().finally(async () => {
      if (videoHandoff !== handoff) return;
      const refresh = isCurrent();
      videoHandoffSequence = -1;
      holdHandoffPlayback = false;
      videoHandoff = undefined;
      if (refresh) {
        playbackPolicy();
        await readSource();
      }
    });
    return handoff.promise;
  };
  handle('source:ensure-video', ensureOnlineVideo);
  registerNeteaseIpc({
    handle, send, mainWindow, libraryTools, neteaseVisibilityStore, neteaseOrderStore, librarySync, netease,
    neteaseRefresh, neteaseLocal, playlistBindings,
  });
  registerLyricsIpc({
    handle, studyStore, librarySync,
  });
  const refreshOnlineSourcesIfDue = () => {
    qqMusicRefresh.refreshIfDue();
    void playlistBindings.refreshIfDue();
    librarySync.refreshIfDue();
  };
  mainWindow.on('focus', () => {
    refreshOnlineSourcesIfDue();
    void playlistBindings.refreshBilibiliOnFocus()?.catch(() => {});
  });
  powerMonitor.on('resume', refreshOnlineSourcesIfDue);
  mainWindow.once('closed', () => powerMonitor.removeListener('resume', refreshOnlineSourcesIfDue));
  handle('online-sources:reconnected', failedQQRead => {
    qqMusicRefresh.retryAfterReconnect(['account', 'preview', 'both'].includes(failedQQRead) ? failedQQRead : undefined);
    playlistBindings.retryFailedBindings();
    librarySync.retryAfterReconnect();
  });
  const openRemoteAudio = kind => async (input, requestId, origin) => {
    const track = libraryTools.normalizeTrack(input);
    const isQQMusic = kind === 'qqmusic';
    const provider = isQQMusic ? 'QQ 音乐' : '网易云';
    if (appMode !== 'listen' || track?.kind !== kind) throw new Error(`请选择有效的${provider}歌曲`);
    listeningContext = { requestId, track, origin };
    const openingSequence = beginListeningOpen(requestId);
    let local = await neteaseLocal.find(track).catch(() => null);
    if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
    // Online resolution is deliberately deferred until all local candidates fail.
    const resolveStream = async () => {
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
      if (isQQMusic) {
        const { sources, status, reason } = await qqMusic.resolvePlayback(qqMusicLinks.qqMusicSongId(track.url));
        if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return null;
        if (sources.length) return qqMusic.open(sources);
        if (status === 'invalid') return { unavailable: true, message: '这首 QQ 音乐歌曲已无法找到' };
        if (reason === 'qqmusic-restricted') return { unavailable: true, message: '当前账号无法完整播放这首 QQ 音乐歌曲' };
        throw new Error('QQ 音乐暂未返回可用音源，请稍后重试');
      }
      return netease.stream(track.url).catch(error => {
        if (error?.code !== 'NETEASE_TRACK_UNAVAILABLE') throw error;
        return { unavailable: true, message: error.message };
      });
    };
    let stream = await resolveStream();
    if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
    if (typeof stream !== 'string') return stream || false;
    if (!await prepareRemoteAudio(track, openingSequence, () => sourceOpenSequence === openingSequence)) return false;
    if (openingSequence !== sourceOpenSequence) return false;
    const loadAudio = (url, timeout) => loadRemoteAudio(sourceView.webContents, url, track.title, timeout);
    let valid = await loadAudio(stream, local ? 4000 : 12000);
    while (!valid && local && openingSequence === sourceOpenSequence && appMode === 'listen') {
      neteaseLocal.reject(local);
      local = await neteaseLocal.find(track).catch(() => null);
      if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
      stream = await resolveStream();
      if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
      if (typeof stream !== 'string') return stream || false;
      valid = await loadAudio(stream, local ? 4000 : 12000);
    }
    if (openingSequence !== sourceOpenSequence) return false;
    if (!valid) throw new Error(`${provider}音频加载失败，请重试或选择下一首`);
    remoteSource.localFile = Boolean(local);
    sourceResolvedUrl = track.url;
    sourceResolvedRevision = sourceRevision;
    resolvingListeningSequence = -1;
    playbackPolicy();
    void audioCache.release().catch(() => {});
    await readSource();
    return true;
  };
  handle('source:open-netease', openRemoteAudio('netease'));
  handle('source:open-qqmusic', openRemoteAudio('qqmusic'));
  registerLibraryIpc({
    handle, mainWindow, localAudioFiles, localAudioId, baiduDrive, librarySync, indexLocalAudio,
  });
  handle('source:open-local', async (filePath, title, identity, requestId, origin) => {
    const resolvedPath = path.resolve(String(filePath || ''));
    const extension = path.extname(resolvedPath).slice(1).toLowerCase();
    if (!['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'].includes(extension)) throw new Error('不支持的本地音频格式');
    const openingSequence = beginListeningOpen(requestId);
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) throw new Error('本地歌曲文件不存在');
    if (typeof identity === 'string' && !localAudioFiles.has(identity)) await loadIndexedPlaybackHistory().catch(() => {});
    if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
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
    mediaFrame = undefined;
    ensureSourceView();
    const player = pathToFileURL(path.join(__dirname, 'local-audio.html'));
    player.searchParams.set('id', localSourceIdentity.slice('kilikili-local:'.length));
    player.searchParams.set('src', pathToFileURL(resolvedPath).href);
    player.searchParams.set('title', String(title || path.basename(resolvedPath)).slice(0, 300));
    resolvingListeningSequence = -1;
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

  ipcMain.on('source:layout', (event, bounds, visible, menuOverVideo, listeningVideoPage) => {
    if (!trusted(event) || !bounds) return;
    if (listeningVideoPage === false) browser.cancelPendingOpen();
    const show = visible && menuOverVideo !== true;
    browser.setPageVisible(show && bounds.width > 0 && bounds.height > 0, !visible);
    if (!visible) { presentationRequest++; restoringStage = false; sourceLayout.exit(); }
    sourceLayout.update(bounds, show);
  });
  handle('source:presentation', async (mode, revealPlayback = false) => {
    if (!['page', 'stage', 'screen'].includes(mode)) throw new Error('无效的显示模式');
    if (mode !== 'page' || revealPlayback) lyricsPresentation.change('page');
    if (remoteSource && !remoteSource.videoStream && (mode !== 'page' || revealPlayback)) throw new Error('当前歌曲没有视频画面');
    if ((cachedSource || remoteSource?.videoStream || videoHandoffActive()) && (revealPlayback || mode !== 'page')) {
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
      if (douyin.douyinPlayerVideo(wc.getURL())) {
        if (!douyinExpansion) {
          const key = await wc.insertCSS(expandedPlayerCSS);
          if (id !== presentationRequest || browser.active) {
            if (!wc.isDestroyed()) await wc.removeInsertedCSS(key).catch(() => {});
            return sourceLayout.mode;
          }
          douyinExpansion = { contents: wc, key };
        }
      } else await wc.executeJavaScript(requestPlayerFullscreen, true);
      if (id !== presentationRequest || browser.active) return sourceLayout.mode;
      sourceLayout.enter(mode);
      wc.focus();
      return sourceLayout.mode;
    } catch {
      const platform = douyin.isDouyinUrl(wc.getURL()) || douyin.douyinPlayerVideo(wc.getURL()) ? '抖音' : 'B站';
      throw new Error(`无法切换视频模式，请在${platform}播放器中点击全屏后重试`);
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
      const wc = sourceView?.webContents;
      const currentUrl = sourceRequestedUrl || wc?.getURL();
      const onDouyin = douyin.isDouyinUrl(currentUrl) || douyin.douyinPlayerVideo(currentUrl);
      const samePlatform = onDouyin ? douyin.isDouyinUrl : tools.isBilibiliUrl;
      if (browser.back(onDouyin || tools.isBilibiliUrl(currentUrl) ? samePlatform : undefined)) return;
      const history = wc?.navigationHistory;
      const entries = history?.getAllEntries() || [];
      const previous = entries.slice(0, history?.getActiveIndex() || 0).reverse()
        .find(entry => samePlatform(entry.url) && !videoIdentity(entry.url));
      void browser.open(previous?.url || (onDouyin ? 'https://www.douyin.com/' : 'https://www.bilibili.com/'));
      return;
    }
    if (sourceView?.webContents.navigationHistory.canGoBack()) sourceView.webContents.navigationHistory.goBack();
  });
  handle('source:reload', () => {
    if (appMode === 'listen' && browser.active) { browser.reload(); return; }
    sourceView?.webContents.reload();
  });
  handle('recent:load', () => recentStore.load((url) => tools.isBilibiliUrl(url) || douyin.isDouyinUrl(url)));
  handle('recent:save', (tracks) => recentStore.save(tracks, (url) => tools.isBilibiliUrl(url) || douyin.isDouyinUrl(url)));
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
    taskbarPopup?.setWheelControls(settings.wheelControls);
    taskbarPopup?.setHiddenPlaylists(settings.taskbarHiddenPlaylists);
    popupThemePreference = settings.taskbarPopupTheme;
    taskbarPopup?.setTheme(popupTheme());
    applyRefreshMinutes(settings.neteaseRefreshMinutes);
    qqMusicRefresh.setMinutes(settings.qqMusicRefreshMinutes);
    pauseOnLeaveVideo = settings.pauseOnLeaveVideo;
    const shortcutStatus = await shortcuts.reload();
    send('settings:changed', { ...settings, theme: currentTheme, shortcutStatus });
  };
  handle('settings:load', async () => ({ ...await librarySync.loadSettings(), theme: currentTheme, shortcutStatus: shortcuts.snapshot() }));
  const updates = createAppUpdates({
    supported: process.platform === 'win32' && app.isPackaged && !smoke &&
      await fs.access(path.join(process.resourcesPath, 'app-update.yml')).then(() => true, () => false),
    version: app.getVersion(),
    createUpdater: options => new (require('electron-updater').NsisUpdater)(options),
    onStatus: state => send('app-update:status', state),
  });
  handle('app-update:status', updates.status);
  handle('app-update:check', updates.check);
  handle('app-update:download', updates.download);
  handle('app-update:install', () => {
    if (capture.isDirty() || capture.isSaving()) throw new Error('请先结束并保存录音，再安装更新。');
    if (closing || mainWindow.isDestroyed()) throw new Error('应用正在关闭，请重新打开后安装。');
    const status = updates.prepareInstall();
    mainWindow.close();
    return status;
  });
  handle('audio-outputs:list', readAudioOutputDevices);
  handle('equalizer-devices:load', equalizerDeviceStore.load);
  handle('equalizer-devices:save', equalizerDeviceStore.save);
  registerSettingsIpc({
    handle, ui: uiSettingsStore, audio: audioSettingsStore, appearance: appearanceStore,
    shortcuts, popup: taskbarPopup,
    runtime: {
      appearance: () => ({ theme: currentTheme, pageScale: currentPageScale, webTheme: currentWebTheme }),
      setTheme: applyWindowTheme,
      setPageScale: applyPageScale,
      setWebTheme: applyWebTheme,
      setRefreshMinutes: applyRefreshMinutes,
      setQQMusicRefreshMinutes: qqMusicRefresh.setMinutes,
      setPauseOnLeaveVideo: value => { pauseOnLeaveVideo = value; },
      async setPopupTheme(value) {
        popupThemePreference = await uiSettingsStore.saveTaskbarPopupTheme(value);
        taskbarPopup.setTheme(popupTheme());
        return popupThemePreference;
      },
    },
  });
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
    const { portablePlayback, samePlayback } = await playbackSyncTools;
    const next = normalizeWorkspace(state);
    const changed = workspace && !samePlayback(portablePlayback(next), portablePlayback(workspace));
    workspace = { ...next, playbackUpdatedAt: changed ? Date.now() : workspace?.playbackUpdatedAt };
    const saved = await workspaceStore.save(workspace);
    if (changed || !workspaceRendererReady) librarySync.playbackChanged();
    workspaceRendererReady = true;
    return saved;
  });
  await registerVideoIpc({
    handle, libraryTools, douyin, ses, douyinPlayer,
  });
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

  mainWindow.on('close', (event) => {
    if (closing) return;
    event.preventDefault();
    if (capture.isSaving()) return;
    if (capture.isDirty() && dialog.showMessageBoxSync(mainWindow, {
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
    douyinIntegration.dispose();
    bilibiliAccount.dispose();
    ses.cookies.removeListener('changed', persistCookies);
    void (async () => {
      try {
        const savePlayback = async () => {
          if (!workspace || lastPlayback?.mode !== workspace.mode) return;
          const playback = lastPlayback;
          await workspaceStore.save({ ...workspace, playback, playbackUpdatedAt: Math.max(workspace.playbackUpdatedAt || 0, playback.at) });
        };
        const results = await Promise.allSettled([
          audioDownloader.dispose(),
          audioCache.dispose(),
          neteaseLocal.dispose(),
          ncmAudio.dispose(),
          listeningStats.flush(), equalizerDeviceStore.flush(),
          songTrimWrite.then(() => songTrimStore.flush()),
          studyStore.flush(),
          neteaseRefresh.dispose(),
          Promise.all([playlistBindings.dispose(), qqMusicRefresh.dispose()]).finally(() => qqMusicAccount.dispose())
            .then(() => librarySync.dispose()).then(() => baiduDrive.dispose()),
          recentStore.flush(), audioSettingsStore.flush(), appearanceStore.flush(), uiSettingsStore.flush(), libraryStore.flush(), savePlayback().then(() => workspaceStore.flush()), windowStore.flush(), popupLayoutStore.flush(), netease.flush(), neteaseOrderStore.flush(), neteaseVisibilityStore.flush(), ses.cookies.flushStore(),
          ...Object.values(qqMusicPreferences).map(store => store.flush()),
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
  qqMusicRefresh.setMinutes(startupUi?.qqMusicRefreshMinutes ?? 30);
  void librarySync.start();
  void playlistBindings.start().catch(() => console.error('歌单绑定配置读取失败，原文件已保留'));
}

if (instanceLock) app.whenReady().then(async () => {
  session.defaultSession.protocol.handle(ncmScheme, request => ncmAudio.handle(request));
  session.defaultSession.protocol.handle(bilibiliAudioScheme, request => bilibiliAudio.handle(request));
  tools = await import('../shared/bilibili.mjs');
  douyin = await import('../shared/douyin.mjs');
  libraryTools = await import('../shared/library.mjs');
  const qqSession = session.fromPartition('persist:qqmusic');
  qqMusic = createQQMusic({ fetch: (url, options) => fetch(url, options), links: qqMusicLinks,
    fetchAccount: (url, options) => qqSession.fetch(url, options), accountId: () => qqMusicIdentity(qqSession),
    normalizeTrack: libraryTools.normalizeTrack, maxTracks: libraryTools.MAX_PLAYLIST_TRACKS });
  session.defaultSession.protocol.handle(qqMusicScheme, request => qqMusic.handle(request));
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
