const { randomUUID } = require('node:crypto');
const { normalizeTaskbarState } = require('./taskbar.cjs');
const { normalizePopupTiming } = require('./ui-settings-store.cjs');

const contains = (rect, point, padding = 0) => point.x >= rect.x - padding && point.y >= rect.y - padding &&
  point.x <= rect.x + rect.width + padding && point.y <= rect.y + rect.height + padding;

function popupBounds(thumbnail, taskbar, workArea, size = { width: 360, height: 228 }) {
  const width = Math.min(size.width, workArea.width), height = Math.min(size.height, workArea.height);
  let x = thumbnail.x + (thumbnail.width - width) / 2, y = thumbnail.y + thumbnail.height - height;
  if (taskbar.width > taskbar.height) {
    y = taskbar.y < workArea.y ? taskbar.y + taskbar.height + 8 : taskbar.y - height - 8;
  } else {
    x = taskbar.x < workArea.x ? taskbar.x + taskbar.width + 8 : taskbar.x - width - 8;
  }
  return { x: Math.round(Math.max(workArea.x, Math.min(workArea.x + workArea.width - width, x))),
    y: Math.round(Math.max(workArea.y, Math.min(workArea.y + workArea.height - height, y))), width, height };
}

function normalizePopupAction(input, state) {
  if (!input || typeof input !== 'object') return null;
  const { action, value, sourceKey } = input;
  if (['volume', 'mute'].includes(action)) {
    if (!state.audioReady) return null;
    if (action === 'mute') return typeof value === 'boolean' ? { action, value } : null;
    return typeof value === 'number' && Number.isFinite(value) ? { action, value: Math.max(0, Math.min(1, value)) } : null;
  }
  if (state.locked || !state.sourceKey || sourceKey !== state.sourceKey) return null;
  if (action === 'collect') return state.available && state.canCollect ? { action, sourceKey } : null;
  if (action === 'seek') {
    return state.available && state.duration > 0 && typeof value === 'number' && Number.isFinite(value)
      ? { action, value: Math.max(0, Math.min(state.duration, value)), sourceKey } : null;
  }
  if (action === 'toggle' && state.available || action === 'previous' && state.canPrevious || action === 'next' && state.canNext) {
    return { action, sourceKey };
  }
  return null;
}

function createTaskbarPopup({ host, BrowserWindow, screen, url, preload, dispatch, probe, preview,
  createProbe, order, createOrder, timing, theme = 'light', fontFamily = '', platform = process.platform, onError = console.error }) {
  let delays = normalizePopupTiming(timing);
  let state = normalizeTaskbarState(null), popup, ready = false, disposed = false, disabled = platform !== 'win32';
  let requestedAt = 0, lastInvalidate = 0, outsideAt = 0, lastInside = 0, anchor, interacting = false, previousCursor;
  let hoverStart = 0, hoverButton, dismissedButton;
  let raiseRequested = false, monitor;
  let retryTimer, failures = 0, lastErrorAt = -Infinity;
  const pending = new Map();
  const snapshot = () => ({ ...state, theme, fontFamily });
  const publish = () => {
    if (ready && popup && !popup.isDestroyed() && popup.isVisible()) popup.webContents.send('taskbar-popup:state', snapshot());
  };
  const clearRequests = () => { for (const request of pending.values()) { clearTimeout(request.timer); request.resolve(false); } pending.clear(); };
  const isTrusted = event => !disposed && popup && !popup.isDestroyed() && event.sender === popup.webContents &&
    event.senderFrame === popup.webContents.mainFrame && event.senderFrame.url === url;
  function hide() {
    if (anchor?.button) dismissedButton = anchor.button;
    hoverStart = 0; hoverButton = undefined;
    requestedAt = 0; anchor = undefined; outsideAt = 0; interacting = false;
    if (popup && !popup.isDestroyed()) popup.hide();
  }
  function ensureWindow() {
    if (popup && !popup.isDestroyed()) return popup;
    if (!order && createOrder) order = createOrder();
    popup = new BrowserWindow({
      width: 360, height: 228, show: false, frame: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      title: 'kilikili 播放控制', autoHideMenuBar: true, backgroundColor: theme === 'dark' ? '#202023' : '#ffffff',
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false,
        partition: 'kilikili-taskbar-popup', backgroundThrottling: false, zoomFactor: 1 },
    });
    const window = popup;
    window.on('closed', () => {
      if (popup !== window) return;
      ready = false; popup = undefined; clearRequests();
    });
    window.setAlwaysOnTop(true, 'screen-saver');
    order?.protectFromPeek(window.getNativeWindowHandle());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('did-finish-load', () => { if (popup === window) { ready = true; publish(); } });
    window.webContents.on('render-process-gone', (_event, details) => {
      if (popup === window && !disposed) fail(new Error(`Popup renderer exited (${details?.reason || 'unknown'})`), true);
    });
    window.on('show', publish);
    window.on('blur', () => { interacting = false; });
    void window.loadURL(url).catch(error => { if (popup === window && !disposed) fail(error, true); });
    return window;
  }
  function show(thumbnail, taskbar, cursor, button) {
    const window = ensureWindow();
    if (!ready) return;
    const bounds = popupBounds(thumbnail, taskbar, screen.getDisplayNearestPoint(cursor).workArea);
    anchor = { taskbar, cursor, button };
    outsideAt = 0; requestedAt = 0; lastInside = Date.now();
    window.setBounds(bounds);
    window.showInactive();
    window.moveTop();
  }
  function tick() {
    if (disposed || disabled || !delays.enabled || host.isDestroyed()) return;
    try {
      if (!probe && createProbe) probe = createProbe();
      const native = probe.snapshot();
      const cursor = screen.screenToDipPoint(native.cursor);
      const convert = rect => screen.screenToDipRect(null, rect);
      const taskbars = native.taskbars.map(convert), thumbnails = native.thumbnails.map(convert);
      const taskbar = taskbars.find(rect => contains(rect, cursor, 2));
      const button = native.button ? convert(native.button) : null;
      const now = Date.now();
      if (popup?.isVisible() && anchor) {
        const bounds = popup.getBounds();
        const atAnchor = anchor.button ? contains(anchor.button, cursor) :
          contains(anchor.taskbar, cursor, 2) && Math.abs(cursor.x - anchor.cursor.x) < 32 && Math.abs(cursor.y - anchor.cursor.y) < 32;
        const corridor = { x: Math.min(bounds.x, anchor.cursor.x - 24), y: Math.min(bounds.y, anchor.cursor.y - 24),
          width: Math.max(bounds.x + bounds.width, anchor.cursor.x + 24) - Math.min(bounds.x, anchor.cursor.x - 24),
          height: Math.max(bounds.y + bounds.height, anchor.cursor.y + 24) - Math.min(bounds.y, anchor.cursor.y - 24) };
        const ownHover = atAnchor || contains(bounds, cursor, 6) || interacting && native.pressed;
        if (ownHover) {
          const blockers = order?.occlusion(popup.getNativeWindowHandle()) || [];
          if (blockers.length) order?.dismissPreviews(blockers);
          if (raiseRequested || blockers.length) popup.moveTop();
          raiseRequested = false;
        }
        if (contains(bounds, cursor, 6) || atAnchor || interacting && native.pressed) {
          lastInside = now;
          outsideAt = 0;
        } else if (!contains(anchor.taskbar, cursor) && contains(corridor, cursor) && now - lastInside < 500) {
          outsideAt = 0;
        } else {
          outsideAt ||= now;
          if (now - outsideAt >= delays.hideDelay) hide();
        }
      } else {
        if (dismissedButton && !contains(dismissedButton, cursor)) dismissedButton = undefined;
        if (taskbar && now - lastInvalidate > 400) { lastInvalidate = now; preview.invalidate?.(); }
        let candidate, bar, ownButton;
        if (taskbar && button && contains(button, cursor)) {
          candidate = button; bar = taskbar; ownButton = button;
        } else if (requestedAt && now - requestedAt < Math.max(1200, delays.showDelay + 1200)) {
          const thumbnail = thumbnails.find(rect => contains(rect, cursor, 12)) ||
            (taskbar ? thumbnails.find(rect => cursor.x >= rect.x - 120 && cursor.x <= rect.x + rect.width + 120) : null);
          bar = taskbar || taskbars.find(rect => contains(rect, previousCursor || cursor, 2));
          if (bar) candidate = thumbnail;
        }
        if (candidate && !native.pressed && !dismissedButton) {
          if (!hoverButton || hoverButton.x !== candidate.x || hoverButton.y !== candidate.y ||
              hoverButton.width !== candidate.width || hoverButton.height !== candidate.height) {
            hoverButton = candidate; hoverStart = now;
          }
          if (now - hoverStart >= delays.showDelay) show(candidate, bar, cursor, ownButton);
        } else {
          hoverButton = undefined; hoverStart = 0;
        }
      }
      previousCursor = cursor;
      if (ready) failures = 0;
    } catch (error) {
      fail(error);
    }
  }
  function fail(error, discardWindow = false) {
    discardWindow ||= Boolean(popup && !ready);
    stopMonitor(); clearRequests(); hide();
    dismissedButton = undefined; previousCursor = undefined;
    if (discardWindow && popup) {
      const window = popup;
      popup = undefined; ready = false;
      if (!window.isDestroyed()) window.destroy();
    }
    if (disposed || disabled || !delays.enabled || host.isDestroyed()) return;
    if (Date.now() - lastErrorAt >= 30000) {
      lastErrorAt = Date.now();
      onError('Interactive taskbar popup will retry; native controls remain active:', error);
    }
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (disposed || disabled || !delays.enabled || host.isDestroyed()) return;
      prepare();
      startMonitor();
    }, Math.min(4000, 250 * 2 ** Math.min(failures++, 4)));
    retryTimer.unref?.();
  }
  function prepare() {
    if (disabled || disposed || !delays.enabled || host.isDestroyed()) return;
    try { ensureWindow(); }
    catch (error) { fail(error, true); }
  }
  function stopMonitor() { clearInterval(monitor); monitor = undefined; }
  function startMonitor() {
    if (disposed || disabled || !delays.enabled || monitor || retryTimer) return;
    monitor = setInterval(tick, 40);
    monitor.unref?.();
  }
  startMonitor();
  return {
    update(input) {
      const next = normalizeTaskbarState(input);
      if (next.sourceKey !== state.sourceKey) clearRequests();
      state = next;
      publish();
    },
    setSystemTheme(value) {
      theme = value === 'dark' ? 'dark' : 'light';
      popup?.setBackgroundColor(theme === 'dark' ? '#202023' : '#ffffff');
      publish();
    },
    setFontFamily(value) {
      fontFamily = value;
      publish();
    },
    setTiming(value) {
      const wasEnabled = delays.enabled;
      delays = normalizePopupTiming(value);
      if (!delays.enabled) {
        clearTimeout(retryTimer); retryTimer = undefined;
        stopMonitor(); clearRequests(); hide();
        probe?.pause?.();
        dismissedButton = undefined; previousCursor = undefined;
        lastInside = 0; lastInvalidate = 0; raiseRequested = false;
      } else if (!wasEnabled && !disposed && !disabled) {
        clearTimeout(retryTimer); retryTimer = undefined; failures = 0;
        probe?.reset?.();
        prepare(); startMonitor();
      }
    },
    thumbnailRequested() {
      if (disabled || disposed || !delays.enabled) return;
      if (popup?.isVisible()) raiseRequested = true;
      else if (!requestedAt || Date.now() - requestedAt >= Math.max(1200, delays.showDelay + 1200)) requestedAt = Date.now();
    },
    prepare,
    isTrusted,
    closeApp(event) {
      if (!isTrusted(event) || host.isDestroyed()) return false;
      hide();
      // Use the main window's close flow to preserve recording prompts and storage flushing.
      host.close();
      return true;
    },
    snapshot,
    async request(input) {
      const action = normalizePopupAction(input, state);
      if (disposed || disabled || !delays.enabled || !action) return false;
      const id = randomUUID();
      return new Promise(resolve => {
        const timer = setTimeout(() => { pending.delete(id); resolve(false); }, 4500);
        pending.set(id, { resolve, timer });
        dispatch({ ...action, id });
      });
    },
    acknowledge(id, success) {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id); clearTimeout(request.timer); request.resolve(success === true);
    },
    setInteracting(value) { interacting = !disposed && !disabled && delays.enabled && value === true; },
    reset() { state = normalizeTaskbarState(null); clearRequests(); hide(); publish(); },
    hide,
    dispose() {
      if (disposed) return;
      disposed = true; stopMonitor(); clearRequests(); hide();
      clearTimeout(retryTimer); retryTimer = undefined;
      probe?.dispose?.();
      if (popup && !popup.isDestroyed()) popup.destroy();
    },
  };
}

module.exports = { createTaskbarPopup, popupBounds, normalizePopupAction, contains };
