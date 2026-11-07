const { app, BrowserWindow, WebContentsView, session, ipcMain, dialog, nativeTheme, nativeImage, screen, shell, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { readMedia, controlMedia, requestPlayerFullscreen } = require('./media.cjs');
const { createSourceLayout } = require('./source-layout.cjs');
const { loadSourcePage } = require('./source-navigation.cjs');
const { createRecentStore } = require('./recent-store.cjs');
const { createAudioSettingsStore } = require('./audio-settings-store.cjs');
const { createAppearanceStore } = require('./appearance-store.cjs');
const { createUiSettingsStore, normalizePageScale } = require('./ui-settings-store.cjs');
const { createWebThemeController } = require('./web-theme.cjs');
const { createLibraryStore } = require('./library-store.cjs');
const { getProfilePath } = require('./profile-path.cjs');
const { exportRecording, allowMicrophone } = require('./recording.cjs');
const { createTaskbarController } = require('./taskbar.cjs');
const { createTaskbarPreview } = require('./taskbar-preview.cjs');
const { createTaskbarPopup } = require('./taskbar-popup.cjs');
const { createTaskbarHoverProbe } = require('./taskbar-hover-native.cjs');
const { createPopupOrderApi } = require('./taskbar-popup-order.cjs');
const { getTaskbarTheme } = require('./windows-theme.cjs');
const { createVideoMetadataService, createVideoAvailabilityService } = require('./video-metadata.cjs');
const { createVideoCommentsService } = require('./video-comments.cjs');
const { createAudioTransfer } = require('./audio-download.cjs');
const { createSongDownloads } = require('./song-downloads.cjs');
const { createAudioCache } = require('./audio-cache.cjs');
const { createListeningBrowser } = require('./listening-browser.cjs');
const { createWorkspaceStore, normalizeWindowState, fitWindowBounds } = require('./workspace-store.cjs');
const { createNeteaseService } = require('./netease.cjs');
const { createNeteaseAuthStore } = require('./netease-auth-store.cjs');

let mainWindow, sourceView, mediaFrame, timer;
let taskbar, taskbarPopup;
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
let localSourceIdentity = '';
let cachedSource = null;
let remoteSource = null;
let restoringVideoToken = '';
const smoke = process.argv.includes('--smoke-test');
const devUrl = process.env.VITE_DEV_SERVER_URL;
const appUrl = devUrl || pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
let tools, libraryTools, workspaceStore;
let videoMetadata;
let currentTheme;
let appMode = 'karaoke';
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
const windowStore = createWorkspaceStore(path.join(appDataPath, 'window-state.json'), normalizeWindowState);
const netease = createNeteaseService({ auth: createNeteaseAuthStore(path.join(appDataPath, 'netease-auth.json'), safeStorage) });
const instanceLock = app.requestSingleInstanceLock();
if (!instanceLock) app.quit();
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

function trusted(event) {
  return mainWindow && !mainWindow.isDestroyed() &&
    event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame &&
    (devUrl ? event.senderFrame.url.startsWith(new URL(devUrl).origin + '/') : event.senderFrame.url.split('#')[0] === appUrl);
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('不允许的页面请求');
    return fn(...args);
  });
}

function send(channel, payload) {
  if (channel === 'source:reset') { taskbar?.reset(); taskbarPopup?.reset(); }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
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
    if (remoteSource && page.origin === remotePage.origin && page.pathname === remotePage.pathname &&
        page.searchParams.get('id') === remoteSource.id) return remoteSource.url;
    if (cachedSource && page.origin === localPage.origin && page.pathname === localPage.pathname &&
        page.searchParams.get('id') === cachedSource.id) return cachedSource.url;
    if (localSourceIdentity && page.pathname === localPage.pathname &&
        page.searchParams.get('id') === localSourceIdentity.slice('kilikili-local:'.length)) return localSourceIdentity;
  } catch { /* Only registered local playback pages receive a local identity. */ }
  return videoIdentity(url);
}

async function controlLocal(identity, action, value) {
  if (identity !== localSourceIdentity || !sourceView || sourceView.webContents.isDestroyed()
      || !['toggle', 'play', 'restart', 'pause', 'seek', 'volume', 'loop'].includes(action)) return false;
  const current = await sourceView.webContents.executeJavaScript(`(() => {
    const audio = document.querySelector('audio');
    return audio ? { duration: audio.duration } : null;
  })()`);
  if (!current) return false;
  const number = Number(value);
  if (action === 'pause') await sourceView.webContents.executeJavaScript('document.querySelector("audio").pause()');
  if (action === 'play') return sourceView.webContents.executeJavaScript('document.querySelector("audio").play().then(() => true).catch(() => false)');
  if (action === 'toggle') return sourceView.webContents.executeJavaScript('(() => { const audio = document.querySelector("audio"); return audio.paused ? audio.play().then(() => true).catch(() => false) : (audio.pause(), true); })()');
  if (action === 'seek') await sourceView.webContents.executeJavaScript(`document.querySelector("audio").currentTime = Math.max(0, Math.min(${Number.isFinite(number) ? number : 0}, document.querySelector("audio").duration))`);
  if (action === 'volume') await sourceView.webContents.executeJavaScript(`document.querySelector("audio").volume = Math.max(0, Math.min(1, ${Number.isFinite(number) ? number : 0}))`);
  if (action === 'loop') await sourceView.webContents.executeJavaScript(`document.querySelector("audio").loop = ${Boolean(value)}`);
  if (action === 'restart') return sourceView.webContents.executeJavaScript('(() => { const audio = document.querySelector("audio"); audio.pause(); audio.currentTime = 0; return audio.play().then(() => true).catch(() => false); })()');
  return true;
}

async function readSource() {
  if (polling || !sourceView || sourceView.webContents.isDestroyed() || closing) return;
  polling = true;
  const revision = sourceRevision;
  const requestId = sourceRequestId;
  try {
    const pageUrl = sourceView.webContents.getURL();
    const fixture = smoke && devUrl && new URL(pageUrl).pathname === '/test-source.html';
    const localPage = (localSourceIdentity || cachedSource) && playbackIdentity(pageUrl) === (cachedSource?.url || localSourceIdentity);
    const remotePage = remoteSource && playbackIdentity(pageUrl) === remoteSource.url;
    if (!new URL(pageUrl).pathname.startsWith('/video/') && !fixture && !localPage && !remotePage) {
      mediaFrame = undefined;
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
    mediaFrame = found?.frame;
    const publicUrl = remotePage ? remoteSource.url : localPage ? cachedSource?.url || localSourceIdentity : fixture ? libraryTools.canonicalVideoUrl(new URL(pageUrl).searchParams.get('video')) : pageUrl;
    send('source:state', {
      loaded: true,
      available: Boolean(found),
      pageTitle: sourceView.webContents.getTitle(),
      ...(found?.state || {}),
      ...(cachedSource && localPage ? { title: cachedSource.title, artist: cachedSource.artist, cover: cachedSource.cover,
        cached: !cachedSource.downloaded, downloaded: cachedSource.downloaded } : {}),
      ...(remotePage ? { title: remoteSource.title, artist: remoteSource.artist, cover: remoteSource.cover } : {}),
      ...(appMode === 'listen' && requestId && sourceEndedRequest === requestId ? { ended: true, paused: true } : {}),
      url: publicUrl || pageUrl,
      requestId, navigation: revision,
      requestedUrl: sourceResolvedRevision === revision ? sourceRequestedUrl : '',
      resolvedUrl: sourceResolvedRevision === revision ? sourceResolvedUrl : '',
    });
  } catch {
    if (revision === sourceRevision) mediaFrame = undefined;
  } finally {
    polling = false;
  }
}

async function createWindow() {
  let pauseOnLeaveVideo = (await audioSettingsStore.load().catch(() => null))?.pauseOnLeaveVideo === true;
  const savedWindow = await windowStore.load().catch(() => normalizeWindowState(null));
  const restoredBounds = fitWindowBounds(savedWindow.bounds, screen.getAllDisplays());
  const taskbarTheme = getTaskbarTheme(nativeTheme);
  const savedTheme = await appearanceStore.load().catch((error) => {
    console.error('Failed to load appearance:', error.message);
    return null;
  });
  currentTheme = savedTheme || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  let currentWebTheme = await uiSettingsStore.loadWebTheme().catch(error => {
    console.error('Failed to load webpage appearance:', error.message);
    return 'app';
  });
  const webTheme = createWebThemeController({ appTheme: currentTheme, preference: currentWebTheme });
  const themePreloadId = session.defaultSession.registerPreloadScript({
    type: 'frame', filePath: path.join(__dirname, 'web-theme-preload.cjs'),
  });
  const initialWebTheme = event => { event.returnValue = webTheme.initialTheme(event); };
  ipcMain.on('web-theme:initial', initialWebTheme);
  let currentPageScale = await uiSettingsStore.loadPageScale().catch(() => 1);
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
      additionalArguments: [`--kilikili-theme=${currentTheme}`],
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
  let hoverProbe;
  if (process.platform === 'win32') {
    try { hoverProbe = createTaskbarHoverProbe(); }
    catch (error) { console.error('Taskbar hover detection unavailable:', error); }
  }
  taskbarPopup = createTaskbarPopup({
    host: mainWindow, BrowserWindow, screen, preview, probe: hoverProbe,
    order: hoverProbe ? createPopupOrderApi() : undefined,
    platform: hoverProbe ? process.platform : 'disabled',
    url: `${appUrl}#taskbar-popup`, preload: path.join(__dirname, 'taskbar-popup-preload.cjs'),
    theme: taskbarTheme, dispatch: request => send('taskbar:request', request),
  });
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
  const updateTaskbarTheme = () => {
    const theme = getTaskbarTheme(nativeTheme);
    taskbar?.setSystemTheme(theme); taskbarPopup?.setSystemTheme(theme);
  };
  nativeTheme.on('updated', updateTaskbarTheme);
  mainWindow.on('closed', () => nativeTheme.removeListener('updated', updateTaskbarTheme));
  mainWindow.on('closed', () => {
    session.defaultSession.unregisterPreloadScript(themePreloadId);
    ipcMain.removeListener('web-theme:initial', initialWebTheme);
  });
  mainWindow.on('page-title-updated', event => event.preventDefault());
  const resetTaskbar = () => { taskbar.reset(); taskbarPopup.reset(); };
  mainWindow.webContents.on('did-start-loading', resetTaskbar);
  mainWindow.webContents.on('render-process-gone', resetTaskbar);
  mainWindow.on('closed', () => { taskbar.dispose(); taskbarPopup.dispose(); });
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
  ipcMain.handle('taskbar-popup:request', (event, input) => {
    if (!taskbarPopup.isTrusted(event)) return false;
    return taskbarPopup.request(input);
  });
  ipcMain.on('taskbar-popup:interacting', (event, value) => {
    if (taskbarPopup.isTrusted(event)) taskbarPopup.setInteracting(value);
  });
  ipcMain.on('taskbar-popup:hide', event => { if (taskbarPopup.isTrusted(event)) taskbarPopup.hide(); });
  ipcMain.on('taskbar-popup:open-main', event => {
    if (!taskbarPopup.isTrusted(event) || mainWindow.isDestroyed()) return;
    taskbarPopup.hide();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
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
      if (isMainFrame) { sourceRevision++; mediaFrame = undefined; }
      if (isMainFrame && !inPlace) {
        presentationRequest++;
        restoringStage = false;
        sourceLayout.exit();
        armedUntil = 0;
        mediaFrame = undefined;
        send('source:reset');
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
      send('source:reset');
      send('source:state', { error: 'B站页面已退出，请重新搜索', available: false });
    });
    timer = setInterval(readSource, 350);
    return sourceView;
  };
  mainWindow.webContents.on('before-input-event', exitOnEscape);
  const ses = session.defaultSession;
  const audioDownloader = createSongDownloads({
    directory: path.join(smoke || devUrl ? appDataPath : app.getPath('music'), 'kilikili'),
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
  const canGrant = (contents, permission) =>
    (contents === mainWindow.webContents && permission === 'display-capture') ||
    (contents === sourceView?.webContents && permission === 'fullscreen' && allowedSource(contents.getURL()));
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(canGrant(contents, permission) || (permission === 'media' &&
      allowMicrophone(contents, mainWindow.webContents, details, Date.now() < microphoneArmedUntil)));
  });
  ses.setPermissionCheckHandler((contents, permission, _origin, details) => canGrant(contents, permission) ||
    (permission === 'media' && allowMicrophone(contents, mainWindow.webContents, details, Date.now() < microphoneArmedUntil, true)));
  ses.setDisplayMediaRequestHandler((request, callback) => {
    if (!sourceView || sourceView.webContents.isDestroyed() ||
        request.frame !== mainWindow.webContents.mainFrame || Date.now() > armedUntil || !mediaFrame) {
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
    send('source:reset');
    if (!await loadSourcePage(sourceView.webContents, url, () => sourceOpenSequence === openingSequence)) return false;
    sourceResolvedUrl = smoke && devUrl ? canonical : libraryTools.canonicalVideoUrl(sourceView.webContents.getURL());
    sourceResolvedRevision = sourceRevision;
    playbackPolicy();
    void audioCache.release().catch(() => {});
    return true;
  };
  handle('source:open', openOnline);
  handle('source:open-listening', async (input, requestId, showVideo) => {
    const track = libraryTools.normalizeTrack(input);
    if (appMode !== 'listen' || !track || !libraryTools.isBilibiliTrack(track)) throw new Error('请选择有效的 B站歌曲');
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
    send('source:reset');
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
          rate: media.playbackRate, loop: media.loop };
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
            restoringVideoToken = '';
            playbackPolicy();
            const restored = await frame.executeJavaScript(`(async () => {
              const media = [...document.querySelectorAll('video,audio')].find(m => Number.isFinite(m.duration) && m.duration > 0);
              if (!media) return false;
              const state = ${JSON.stringify(snapshot)};
              media.pause(); media.volume = state.volume; media.muted = state.muted;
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
  handle('netease:account', () => netease.account());
  handle('netease:login-start', () => netease.startLogin());
  handle('netease:login-check', () => netease.checkLogin());
  handle('netease:login-cancel', () => netease.cancelLogin());
  handle('netease:logout', () => netease.logout());
  handle('netease:playlists', page => netease.playlists(page));
  handle('netease:search', (query, page) => netease.search(query, page));
  handle('netease:playlist', (input, page, all) => netease.playlist(input, page, all === true));
  handle('source:open-netease', async (input, requestId) => {
    const track = libraryTools.normalizeTrack(input);
    if (appMode !== 'listen' || track?.kind !== 'netease') throw new Error('请选择有效的网易云歌曲');
    const openingSequence = ++sourceOpenSequence;
    // Stop the previous track immediately; a slow URL lookup must not overlap playback.
    const previous = sourceView?.webContents;
    if (previous && !previous.isDestroyed()) {
      await Promise.all(previous.mainFrame.framesInSubtree.map(frame =>
        frame.executeJavaScript(controlMedia('pause')).catch(() => {})));
    }
    if (openingSequence !== sourceOpenSequence) return false;
    const stream = await netease.stream(track.url);
    if (openingSequence !== sourceOpenSequence || appMode !== 'listen') return false;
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
    send('source:reset');
    if (!await loadSourcePage(sourceView.webContents, player.href, () => sourceOpenSequence === openingSequence)) return false;
    if (openingSequence !== sourceOpenSequence) return false;
    const valid = await sourceView.webContents.executeJavaScript(`new Promise(resolve => {
      const audio = document.querySelector('audio');
      document.title = ${JSON.stringify(track.title)};
      const timer = setTimeout(() => resolve(false), 12000);
      const ready = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) { clearTimeout(timer); resolve(true); }
      };
      audio.addEventListener('loadedmetadata', ready);
      audio.addEventListener('durationchange', ready);
      audio.addEventListener('error', () => { clearTimeout(timer); resolve(false); }, { once: true });
      audio.src = ${JSON.stringify(stream)};
      audio.load();
    })`);
    if (openingSequence !== sourceOpenSequence) return false;
    if (!valid) throw new Error('网易云音频加载失败，请重试或选择下一首');
    sourceResolvedUrl = track.url;
    sourceResolvedRevision = sourceRevision;
    playbackPolicy();
    void audioCache.release().catch(() => {});
    await readSource();
    return true;
  });
  handle('library:load', async () => {
    const library = await libraryStore.load();
    for (const track of library?.playlists.flatMap(item => item.tracks) || []) {
      if (track.kind === 'local') localAudioFiles.set(track.url, track.localPath);
    }
    return library;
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
  handle('source:open-local', async (filePath, title, identity, requestId) => {
    const resolvedPath = path.resolve(String(filePath || ''));
    const extension = path.extname(resolvedPath).slice(1).toLowerCase();
    if (!['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'].includes(extension)) throw new Error('不支持的本地音频格式');
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) throw new Error('本地歌曲文件不存在');
    const authorizedPath = typeof identity === 'string' && localAudioFiles.get(identity);
    if (!authorizedPath || path.resolve(authorizedPath).toLowerCase() !== resolvedPath.toLowerCase()
        || identity !== `kilikili-local:${localAudioId(resolvedPath)}`) throw new Error('本地歌曲未导入或文件路径已更改，请重新导入');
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
    send('source:reset');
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

  ipcMain.on('source:layout', (event, bounds, visible) => {
    if (!trusted(event) || !bounds) return;
    browser.setPageVisible(visible && bounds.width > 0 && bounds.height > 0);
    if (!visible) { presentationRequest++; restoringStage = false; sourceLayout.exit(); }
    sourceLayout.update(bounds, visible);
  });
  handle('source:presentation', async (mode, revealPlayback = false) => {
    if (!['page', 'stage', 'screen'].includes(mode)) throw new Error('无效的显示模式');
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
  handle('audio-settings:load', () => audioSettingsStore.load());
  handle('audio-settings:save', async settings => {
    const saved = await audioSettingsStore.save(settings);
    pauseOnLeaveVideo = saved.pauseOnLeaveVideo;
    return saved;
  });
  handle('appearance:load', () => currentTheme);
  handle('appearance:save', async (theme) => {
    await appearanceStore.save(theme);
    currentTheme = theme;
    nativeTheme.themeSource = theme;
    mainWindow.setBackgroundColor(theme === 'dark' ? '#1c1c1f' : '#ffffff');
    await webTheme.setAppTheme(theme);
    return theme;
  });
  handle('ui-settings:font-scale:load', () => uiSettingsStore.loadFontScale());
  handle('ui-settings:font-scale:save', value => uiSettingsStore.saveFontScale(value));
  handle('ui-settings:page-scale:load', () => currentPageScale);
  handle('ui-settings:page-scale:save', value => {
    currentPageScale = normalizePageScale(value);
    for (const wc of [mainWindow.webContents, sourceView?.webContents, browser.view?.webContents]) {
      if (wc && !wc.isDestroyed()) wc.setZoomFactor(currentPageScale);
    }
    sourceLayout.apply();
    return uiSettingsStore.savePageScale(currentPageScale);
  });
  handle('ui-settings:web-theme:load', () => currentWebTheme);
  handle('ui-settings:web-theme:save', async value => {
    await uiSettingsStore.saveWebTheme(value);
    currentWebTheme = value;
    await webTheme.setPreference(value);
    return value;
  });
  handle('library:save', async (library) => {
    const saved = await libraryStore.save(library);
    for (const track of saved.playlists.flatMap(item => item.tracks)) {
      if (track.kind === 'local') localAudioFiles.set(track.url, track.localPath);
    }
    return saved;
  });
  handle('workspace:load', () => workspaceStore.load());
  handle('workspace:save', (state) => workspaceStore.save(state));
  videoMetadata = createVideoMetadataService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('library:metadata', url => videoMetadata.get(url));
  const videoAvailability = createVideoAvailabilityService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('library:check-video', url => videoAvailability.check(url));
  const videoComments = createVideoCommentsService({ ...libraryTools, fetch: (url, options) => ses.fetch(url, options) });
  handle('video:comments', input => videoComments.get(input));
  handle('source:control', async (action, value, requestId) => {
    if (!['toggle', 'play', 'restart', 'pause', 'seek', 'volume', 'loop'].includes(action)) return false;
    if (typeof requestId === 'string' && sourceRequestId !== requestId) return false;
    if (['restart', 'play', 'toggle'].includes(action)) sourceEndedRequest = '';
    if (localSourceIdentity) return controlLocal(localSourceIdentity, action, value);
    if (!mediaFrame) return false;
    return mediaFrame.executeJavaScript(controlMedia(action, value), true);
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
  handle('audio-download:open-folder', async () => {
    await fs.mkdir(audioDownloader.directory, { recursive: true });
    const error = await shell.openPath(audioDownloader.directory);
    if (error) throw new Error('无法打开下载文件夹');
  });
  handle('audio-cache:plan', urls => {
    if (cacheEnabled && appMode === 'listen') audioCache.plan(urls);
  });
  handle('audio-cache:stats', () => audioCache.stats());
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
    clearTimeout(windowSaveTimer);
    saveWindow();
    clearInterval(timer);
    clearTimeout(cookieFlushTimer);
    ses.cookies.removeListener('changed', persistCookies);
    void (async () => {
      try {
        const results = await Promise.allSettled([
          audioDownloader.dispose(),
          audioCache.dispose(),
          recentStore.flush(), audioSettingsStore.flush(), appearanceStore.flush(), uiSettingsStore.flush(), libraryStore.flush(), workspaceStore.flush(), windowStore.flush(), netease.flush(), ses.cookies.flushStore(),
        ]);
        if (results.some(result => result.status === 'rejected')) console.error('Some application data could not be flushed.');
        ses.flushStorageData();
      } catch (error) {
        console.error('Failed to flush application data:', error.message);
      } finally {
        browser.close();
        if (sourceView && !sourceView.webContents.isDestroyed()) sourceView.webContents.close();
        if (!mainWindow.isDestroyed()) mainWindow.destroy();
      }
    })();
  });
  await mainWindow.loadURL(appUrl);
}

if (instanceLock) app.whenReady().then(async () => {
  tools = await import('../shared/bilibili.mjs');
  libraryTools = await import('../shared/library.mjs');
  const { normalizeWorkspace } = await import('../shared/listening.mjs');
  workspaceStore = createWorkspaceStore(path.join(appDataPath, 'workspace.json'), normalizeWorkspace);
  await createWindow();
}).catch((error) => { console.error(error); app.quit(); });
app.on('window-all-closed', () => app.quit());
