const { app, BrowserWindow, WebContentsView, session, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { readMedia, controlMedia, requestPlayerFullscreen } = require('./media.cjs');
const { createSourceLayout } = require('./source-layout.cjs');
const { createRecentStore } = require('./recent-store.cjs');
const { createAudioSettingsStore } = require('./audio-settings-store.cjs');
const { exportRecording, allowMicrophone } = require('./recording.cjs');

let mainWindow, sourceView, mediaFrame, timer;
let armedUntil = 0;
let polling = false;
let closing = false;
let presentationRequest = 0;
let microphoneArmedUntil = 0;
let recordingDirty = false;
let savingRecording = false;
const smoke = process.argv.includes('--smoke-test');
const devUrl = process.env.VITE_DEV_SERVER_URL;
const appUrl = devUrl || pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
let tools;

const appDataPath = path.join(app.getPath('appData'), app.isPackaged ? 'shengban' : 'shengban-development');
app.setPath('userData', appDataPath);
app.setPath('sessionData', appDataPath);
const recentStore = createRecentStore(path.join(appDataPath, 'recent.json'));
const audioSettingsStore = createAudioSettingsStore(path.join(appDataPath, 'audio-settings.json'));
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
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function allowedSource(url) {
  return tools.isBilibiliUrl(url) || (smoke && url === new URL('/test-source.html', devUrl).href);
}

async function readSource() {
  if (polling || !sourceView || sourceView.webContents.isDestroyed() || closing) return;
  polling = true;
  try {
    const pageUrl = sourceView.webContents.getURL();
    if (!new URL(pageUrl).pathname.startsWith('/video/') && !(smoke && pageUrl.endsWith('/test-source.html'))) {
      mediaFrame = undefined;
      send('source:state', { loaded: true, available: false, pageTitle: sourceView.webContents.getTitle(), url: pageUrl });
      return;
    }
    let found = null;
    for (const frame of sourceView.webContents.mainFrame.framesInSubtree) {
      try {
        const state = await frame.executeJavaScript(readMedia);
        if (state && (!found || (!state.paused && found.state.paused) || state.duration > found.state.duration && state.paused === found.state.paused)) {
          found = { frame, state };
        }
      } catch { /* A platform frame may navigate between polls. */ }
    }
    mediaFrame = found?.frame;
    send('source:state', {
      loaded: true,
      available: Boolean(found),
      pageTitle: sourceView.webContents.getTitle(),
      ...(found?.state || {}),
      url: pageUrl,
    });
  } catch {
    mediaFrame = undefined;
  } finally {
    polling = false;
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480, height: 940, minWidth: 600, minHeight: 480,
    title: '声伴', backgroundColor: '#ffffff', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const sourceLayout = createSourceLayout(mainWindow, () => sourceView, (mode) => send('source:presentation', mode));
  let restoringStage = false;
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
  mainWindow.webContents.on('before-input-event', exitOnEscape);
  const ses = session.defaultSession;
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

  handle('source:open', async (query, accompaniment) => {
    const url = smoke && query === '__test__' ? new URL('/test-source.html', devUrl).href : tools.sourceUrl(query, accompaniment);
    if (!sourceView) {
      sourceView = new WebContentsView({
        webPreferences: { session: session.defaultSession, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, disableHtmlFullscreenWindowResize: true },
      });
      sourceView.setBackgroundColor('#ffffff');
      sourceView.setVisible(false);
      mainWindow.contentView.addChildView(sourceView);
      sourceLayout.apply();
      const wc = sourceView.webContents;
      wc.on('did-finish-load', sourceLayout.apply);
      wc.on('enter-html-full-screen', () => { sourceLayout.enter(); wc.focus(); });
      wc.on('leave-html-full-screen', () => {
        if (restoringStage) return;
        if (sourceLayout.mode === 'screen') void restoreStage();
        else sourceLayout.leave();
      });
      wc.on('before-input-event', exitOnEscape);
      wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban)\/\S+/gi, ''));
      wc.on('will-navigate', (event, next) => {
        if (!allowedSource(next)) event.preventDefault();
      });
      wc.on('will-redirect', (event, next) => {
        if (!allowedSource(next)) event.preventDefault();
      });
      wc.setWindowOpenHandler(({ url: next }) => {
        if (allowedSource(next)) void wc.loadURL(next).catch(() => {});
        return { action: 'deny' };
      });
      wc.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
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
        if (isMainFrame && code !== -3) send('source:state', { error: `B站页面加载失败（${description}），请重试`, available: false });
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
    }
    send('source:reset');
    await sourceView.webContents.loadURL(url);
    return true;
  });

  ipcMain.on('source:layout', (event, bounds, visible) => {
    if (!trusted(event) || !bounds) return;
    if (!visible) { presentationRequest++; restoringStage = false; sourceLayout.exit(); }
    sourceLayout.update(bounds, visible);
  });
  handle('source:presentation', async (mode) => {
    if (!['page', 'stage', 'screen'].includes(mode)) throw new Error('无效的显示模式');
    if (mode === 'stage' && sourceLayout.mode === 'screen') return restoreStage();
    const id = ++presentationRequest;
    restoringStage = false;
    if (mode === 'page') { sourceLayout.exit(); return sourceLayout.mode; }
    if (!sourceView || sourceView.webContents.isDestroyed() || !mediaFrame) throw new Error('请先选择一个视频');
    const wc = sourceView.webContents;
    try {
      await wc.executeJavaScript(requestPlayerFullscreen, true);
      if (id !== presentationRequest) return sourceLayout.mode;
      sourceLayout.enter(mode);
      wc.focus();
      return sourceLayout.mode;
    } catch {
      throw new Error('无法切换视频模式，请在 B站播放器中点击全屏后重试');
    }
  });
  handle('source:back', () => {
    if (sourceView?.webContents.navigationHistory.canGoBack()) sourceView.webContents.navigationHistory.goBack();
  });
  handle('source:reload', () => sourceView?.webContents.reload());
  handle('recent:load', () => recentStore.load((url) => tools.isBilibiliUrl(url)));
  handle('recent:save', (tracks) => recentStore.save(tracks, (url) => tools.isBilibiliUrl(url)));
  handle('audio-settings:load', () => audioSettingsStore.load());
  handle('audio-settings:save', (settings) => audioSettingsStore.save(settings));
  handle('source:control', async (action, value) => {
    if (!['toggle', 'play', 'pause', 'seek', 'volume', 'loop'].includes(action) || !mediaFrame) return false;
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
    clearInterval(timer);
    void (async () => {
      try {
        await recentStore.flush();
        await audioSettingsStore.flush();
        await ses.cookies.flushStore();
        ses.flushStorageData();
      } catch (error) {
        console.error('Failed to flush application data:', error.message);
      } finally {
        if (sourceView && !sourceView.webContents.isDestroyed()) sourceView.webContents.close();
        if (!mainWindow.isDestroyed()) mainWindow.destroy();
      }
    })();
  });
  await mainWindow.loadURL(appUrl);
}

if (instanceLock) app.whenReady().then(async () => {
  tools = await import('../shared/bilibili.mjs');
  await createWindow();
}).catch((error) => { console.error(error); app.quit(); });
app.on('window-all-closed', () => app.quit());
