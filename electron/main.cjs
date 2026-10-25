const { app, BrowserWindow, WebContentsView, session, ipcMain, net } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readMedia, controlMedia } = require('./media.cjs');

let mainWindow, sourceView, mediaFrame, timer;
let armedUntil = 0;
let polling = false;
let closing = false;
const smoke = process.argv.includes('--smoke-test');
const devUrl = process.env.VITE_DEV_SERVER_URL;
const appUrl = devUrl || pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
let tools;

if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'shengban-development'));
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
      url: sourceView.webContents.getURL(),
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
    width: 1480, height: 940, minWidth: 1060, minHeight: 730,
    title: '声伴 · B站练歌台', backgroundColor: '#141717', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((contents, permission, callback) => {
    callback(contents === mainWindow.webContents && permission === 'display-capture');
  });
  ses.setPermissionCheckHandler((contents, permission) => contents === mainWindow.webContents && permission === 'display-capture');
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
        webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
      });
      sourceView.setBackgroundColor('#ffffff');
      sourceView.setVisible(false);
      mainWindow.contentView.addChildView(sourceView);
      const wc = sourceView.webContents;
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
          armedUntil = 0;
          mediaFrame = undefined;
          send('source:reset');
        }
      });
      wc.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
        if (isMainFrame && code !== -3) send('source:state', { error: `B站页面加载失败（${description}），请重试`, available: false });
      });
      wc.on('render-process-gone', () => {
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
    if (!trusted(event) || !sourceView || !bounds) return;
    const [width, height] = mainWindow.getContentSize();
    const x = Math.max(0, Math.min(width, Number(bounds.x) || 0));
    const y = Math.max(0, Math.min(height, Number(bounds.y) || 0));
    sourceView.setBounds({
      x: Math.round(x), y: Math.round(y),
      width: Math.max(0, Math.min(width - x, Math.round(Number(bounds.width) || 0))),
      height: Math.max(0, Math.min(height - y, Math.round(Number(bounds.height) || 0))),
    });
    sourceView.setVisible(Boolean(visible) && bounds.width > 0 && bounds.height > 0);
  });
  handle('source:back', () => {
    if (sourceView?.webContents.navigationHistory.canGoBack()) sourceView.webContents.navigationHistory.goBack();
  });
  handle('source:reload', () => sourceView?.webContents.reload());
  handle('source:control', async (action, value) => {
    if (!['toggle', 'seek', 'volume', 'loop'].includes(action) || !mediaFrame) return false;
    return mediaFrame.executeJavaScript(controlMedia(action, value), true);
  });
  handle('capture:arm', async () => {
    await readSource();
    if (!mediaFrame) throw new Error('请先在 B站画面里选择并播放一个伴奏视频');
    armedUntil = Date.now() + 5000;
    return true;
  });
  handle('capture:disarm', () => { armedUntil = 0; });
  handle('lyrics:search', async (query, duration) => {
    const text = String(query).trim().slice(0, 100);
    if (!text) return [];
    const response = await net.fetch(`https://lrclib.net/api/search?${new URLSearchParams({ q: text })}`, {
      signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Shengban/0.1.0 (personal karaoke companion)' },
    });
    if (!response.ok) throw new Error(`歌词服务暂时不可用（${response.status}）`);
    const records = await response.json();
    if (!Array.isArray(records)) throw new Error('歌词服务返回格式异常');
    return tools.rankLyrics(records.slice(0, 100), text, Number(duration) || 0).slice(0, 20);
  });

  mainWindow.on('close', () => {
    closing = true;
    clearInterval(timer);
    if (sourceView && !sourceView.webContents.isDestroyed()) sourceView.webContents.close();
  });
  await mainWindow.loadURL(appUrl);
}

if (instanceLock) app.whenReady().then(async () => {
  tools = await import('../shared/bilibili.mjs');
  await createWindow();
}).catch((error) => { console.error(error); app.quit(); });
app.on('window-all-closed', () => app.quit());
