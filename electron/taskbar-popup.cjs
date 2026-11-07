const { randomUUID } = require('node:crypto');
const { normalizeTaskbarState } = require('./taskbar.cjs');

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
  order, theme = 'light', platform = process.platform, onError = console.error }) {
  let state = normalizeTaskbarState(null), popup, ready = false, disposed = false, disabled = platform !== 'win32';
  let requestedAt = 0, lastInvalidate = 0, outsideAt = 0, lastInside = 0, anchor, interacting = false, previousCursor;
  let hoverStart = 0, hoverButton, dismissedButton;
  let raiseRequested = false;
  const pending = new Map();
  const snapshot = () => ({ ...state, theme });
  const publish = () => { if (ready && popup && !popup.isDestroyed()) popup.webContents.send('taskbar-popup:state', snapshot()); };
  const clearRequests = () => { for (const request of pending.values()) { clearTimeout(request.timer); request.resolve(false); } pending.clear(); };
  function hide() {
    if (anchor?.button) dismissedButton = anchor.button;
    hoverStart = 0; hoverButton = undefined;
    requestedAt = 0; anchor = undefined; outsideAt = 0; interacting = false;
    if (popup && !popup.isDestroyed()) popup.hide();
  }
  function ensureWindow() {
    if (popup && !popup.isDestroyed()) return popup;
    popup = new BrowserWindow({
      width: 360, height: 228, show: false, frame: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      title: 'kilikili 播放控制', autoHideMenuBar: true, backgroundColor: theme === 'dark' ? '#202023' : '#ffffff',
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false,
        partition: 'kilikili-taskbar-popup', backgroundThrottling: false, zoomFactor: 1 },
    });
    popup.setAlwaysOnTop(true, 'screen-saver');
    order?.protectFromPeek(popup.getNativeWindowHandle());
    popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    popup.webContents.on('will-navigate', event => event.preventDefault());
    popup.webContents.on('did-finish-load', () => { ready = true; publish(); });
    popup.on('closed', () => { ready = false; popup = undefined; clearRequests(); });
    popup.on('blur', () => { interacting = false; });
    void popup.loadURL(url).catch(error => { onError('Failed to load taskbar popup:', error); hide(); });
    return popup;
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
    publish();
  }
  function tick() {
    if (disposed || disabled || host.isDestroyed()) return;
    try {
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
          if (now - outsideAt > 260) hide();
        }
      } else {
        if (dismissedButton && !contains(dismissedButton, cursor)) dismissedButton = undefined;
        if (taskbar && button && contains(button, cursor) && !native.pressed && !dismissedButton) {
          if (!hoverButton || hoverButton.x !== button.x || hoverButton.y !== button.y ||
              hoverButton.width !== button.width || hoverButton.height !== button.height) {
            hoverButton = button; hoverStart = now;
          } else if (now - hoverStart >= 60) {
            show(button, taskbar, cursor, button);
            previousCursor = cursor;
            return;
          }
        } else { hoverButton = undefined; hoverStart = 0; }
        if (taskbar && now - lastInvalidate > 400) { lastInvalidate = now; preview.invalidate?.(); }
        if (!dismissedButton && requestedAt && now - requestedAt < 1200) {
          const thumbnail = thumbnails.find(rect => contains(rect, cursor, 12)) ||
            (taskbar ? thumbnails.find(rect => cursor.x >= rect.x - 120 && cursor.x <= rect.x + rect.width + 120) : null);
          const bar = taskbar || taskbars.find(rect => contains(rect, previousCursor || cursor, 2));
          if (thumbnail && bar) show(thumbnail, bar, cursor);
        }
      }
      previousCursor = cursor;
    } catch (error) {
      disabled = true; hide();
      onError('Interactive taskbar popup unavailable; native controls remain active:', error);
    }
  }
  const timer = setInterval(tick, 40);
  timer.unref?.();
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
    thumbnailRequested() {
      if (disabled || disposed) return;
      if (popup?.isVisible()) raiseRequested = true;
      else requestedAt = Date.now();
    },
    prepare() { if (!disabled && !disposed) ensureWindow(); },
    isTrusted(event) {
      return !disposed && popup && !popup.isDestroyed() && event.sender === popup.webContents &&
        event.senderFrame === popup.webContents.mainFrame && event.senderFrame.url === url;
    },
    snapshot,
    async request(input) {
      const action = normalizePopupAction(input, state);
      if (disposed || !action) return false;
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
    setInteracting(value) { interacting = value === true; },
    reset() { state = normalizeTaskbarState(null); clearRequests(); hide(); publish(); },
    hide,
    dispose() {
      if (disposed) return;
      disposed = true; clearInterval(timer); clearRequests(); hide();
      if (popup && !popup.isDestroyed()) popup.destroy();
    },
  };
}

module.exports = { createTaskbarPopup, popupBounds, normalizePopupAction, contains };
