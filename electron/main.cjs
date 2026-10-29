const { app, BrowserWindow, WebContentsView, session, ipcMain, dialog, nativeTheme, nativeImage, screen } = require('electron');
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
const { createLibraryStore } = require('./library-store.cjs');
const { getProfilePath } = require('./profile-path.cjs');
const { exportRecording, allowMicrophone } = require('./recording.cjs');
const { createTaskbarController } = require('./taskbar.cjs');
const { createTaskbarPreview } = require('./taskbar-preview.cjs');
const { getTaskbarTheme } = require('./windows-theme.cjs');
const { createVideoMetadataService, createVideoAvailabilityService } = require('./video-metadata.cjs');
const { createAudioDownloader } = require('./audio-download.cjs');
const { createListeningBrowser } = require('./listening-browser.cjs');
const { createWorkspaceStore, normalizeWindowState, fitWindowBounds } = require('./workspace-store.cjs');

let mainWindow, sourceView, mediaFrame, timer;
let taskbar;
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
const libraryStore = createLibraryStore(path.join(appDataPath, 'library.json'));
const windowStore = createWorkspaceStore(path.join(appDataPath, 'window-state.json'), normalizeWindowState);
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
  if (channel === 'source:reset') taskbar?.reset();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function allowedSource(url) {
  if (playbackIdentity(url) === localSourceIdentity && localSourceIdentity) return true;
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
    const localPage = localSourceIdentity && pageUrl.startsWith(pathToFileURL(path.join(__dirname, 'local-audio.html')).href);
    if (!new URL(pageUrl).pathname.startsWith('/video/') && !fixture && !localPage) {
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
    const publicUrl = localPage ? localSourceIdentity : fixture ? libraryTools.canonicalVideoUrl(new URL(pageUrl).searchParams.get('video')) : pageUrl;
    send('source:state', {
      loaded: true,
      available: Boolean(found),
      pageTitle: sourceView.webContents.getTitle(),
      ...(found?.state || {}),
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
  const savedWindow = await windowStore.load().catch(() => normalizeWindowState(null));
  const restoredBounds = fitWindowBounds(savedWindow.bounds, screen.getAllDisplays());
  const taskbarTheme = getTaskbarTheme(nativeTheme);
  const savedTheme = await appearanceStore.load().catch((error) => {
    console.error('Failed to load appearance:', error.message);
    return null;
  });
  currentTheme = savedTheme || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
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
  taskbar = createTaskbarController(mainWindow, {
    preview: createTaskbarPreview(mainWindow, { nativeImage }),
    icons: Object.fromEntries(['light', 'dark'].map(theme => [theme, Object.fromEntries(
      ['previous', 'play', 'pause', 'next'].map(name =>
        [name, nativeImage.createFromPath(path.join(__dirname, `../assets/taskbar/${theme}/${name}.png`))]),
    )])),
    dispatch: action => send('taskbar:action', action),
    dark: taskbarTheme === 'dark',
  });
  const updateTaskbarTheme = () => taskbar?.setSystemTheme(getTaskbarTheme(nativeTheme));
  nativeTheme.on('updated', updateTaskbarTheme);
  mainWindow.on('closed', () => nativeTheme.removeListener('updated', updateTaskbarTheme));
  mainWindow.on('page-title-updated', event => event.preventDefault());
  mainWindow.webContents.on('did-start-loading', () => taskbar.reset());
  mainWindow.webContents.on('render-process-gone', () => taskbar.reset());
  mainWindow.on('closed', () => taskbar.dispose());
  ipcMain.on('taskbar:state', (event, state) => {
    if (trusted(event)) taskbar.update(state);
  });
  let sourceLayout;
  const browser = createListeningBrowser({
    createView: () => {
      const view = new WebContentsView({ webPreferences: { session: session.defaultSession, contextIsolation: true, sandbox: true,
        nodeIntegration: false, backgroundThrottling: false, disableHtmlFullscreenWindowResize: true } });
      view.setBackgroundColor('#ffffff');
      return view;
    },
    attach: view => mainWindow.contentView.addChildView(view),
    allowed: allowedSource, videoUrl: videoIdentity,
    onSelect: url => send('source:selected', url),
    onState: state => send('browser:state', state),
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
      sourceView.webContents.send('source:playback-policy', { requestId: sourceRequestId, active: ownsListeningPlayback() });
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
        contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, disableHtmlFullscreenWindowResize: true },
    });
    sourceView.setBackgroundColor('#ffffff');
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
  handle('source:mode', mode => {
    if (!['karaoke', 'listen'].includes(mode)) throw new Error('无效的应用模式');
    appMode = mode;
    sourceGestureUntil = 0;
    playbackPolicy();
    if (mode === 'karaoke') browser.hide();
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

  handle('source:open', async (query, accompaniment, requestId) => {
    localSourceIdentity = '';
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
    return true;
  });
  handle('source:control-local', async (identity, action, value) => {
    return controlLocal(identity, action, value);
  });

  ipcMain.on('source:layout', (event, bounds, visible) => {
    if (!trusted(event) || !bounds) return;
    if (!visible) { presentationRequest++; restoringStage = false; sourceLayout.exit(); }
    sourceLayout.update(bounds, visible);
  });
  handle('source:presentation', async (mode, revealPlayback = false) => {
    if (!['page', 'stage', 'screen'].includes(mode)) throw new Error('无效的显示模式');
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
  handle('audio-settings:save', (settings) => audioSettingsStore.save(settings));
  handle('appearance:load', () => currentTheme);
  handle('appearance:save', async (theme) => {
    await appearanceStore.save(theme);
    currentTheme = theme;
    nativeTheme.themeSource = theme;
    mainWindow.setBackgroundColor(theme === 'dark' ? '#1c1c1f' : '#ffffff');
    return theme;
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
  const audioDownloader = createAudioDownloader({
    canonicalVideoUrl: libraryTools.canonicalVideoUrl,
    fetch: (url, options) => ses.fetch(url, options),
    onProgress: state => send('audio-download:progress', state),
    choosePath: filename => dialog.showSaveDialog(mainWindow, {
      title: '导出歌曲音频', defaultPath: path.join(app.getPath('music'), filename),
      filters: [{ name: 'M4A 音频', extensions: ['m4a'] }],
      properties: ['showOverwriteConfirmation'],
    }),
  });
  handle('audio-download:start', input => audioDownloader.download(input));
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
          recentStore.flush(), audioSettingsStore.flush(), appearanceStore.flush(), libraryStore.flush(), workspaceStore.flush(), windowStore.flush(), ses.cookies.flushStore(),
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
