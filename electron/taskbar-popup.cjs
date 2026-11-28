const { randomUUID } = require('node:crypto');
const { isPlayMode, normalizeTaskbarState } = require('./taskbar.cjs');
const { normalizePopupTiming } = require('./ui-settings-store.cjs');
const { fitWindowBounds } = require('./workspace-store.cjs');

const minWidth = 340, maxWidth = 820;
const widgetHeights = {
  none: { min: 168, preferred: 172, max: 208 },
  visualizer: { min: 204, preferred: 224, max: 640 },
  playlists: { min: 228, preferred: 284, max: 640 },
  lyrics: { min: 220, preferred: 232, max: 640 },
};
const defaultSize = { width: 360, height: widgetHeights.visualizer.preferred };
const widgets = Object.keys(widgetHeights);
const popupPartition = 'kilikili-taskbar-popup';

const limitSize = (value, min, max, fallback) =>
  Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : fallback;

function normalizePopupLayout(value) {
  const position = value?.position;
  const widget = widgets.includes(value?.widget) ? value.widget : 'visualizer';
  // The old layout shared one height. Carry over custom heights for the expanded views.
  const legacyHeight = value?.height === 284 ? undefined : value?.height;
  const heights = Object.fromEntries(widgets.map(key => {
    const { min, preferred, max } = widgetHeights[key];
    const height = value?.heights?.[key] ?? (key === 'visualizer' || key === 'playlists' ? legacyHeight : undefined);
    return [key, limitSize(height, min, max, preferred)];
  }));
  return {
    version: 1, width: limitSize(value?.width, minWidth, maxWidth, defaultSize.width), heights,
    position: Number.isFinite(position?.x) && Number.isFinite(position?.y)
      ? { x: Math.round(position.x), y: Math.round(position.y) } : null,
    widget,
  };
}

const contains = (rect, point, padding = 0) => point.x >= rect.x - padding && point.y >= rect.y - padding &&
  point.x <= rect.x + rect.width + padding && point.y <= rect.y + rect.height + padding;

function popupBounds(thumbnail, taskbar, workArea, size = defaultSize) {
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
  if (action === 'playMode') return isPlayMode(state.playMode) && isPlayMode(value) ? { action, value } : null;
  if (action === 'playlist') {
    return isPlayMode(state.playMode) && !state.locked && state.playlists?.some(list => list.id === value && list.count > 0)
      ? { action, value } : null;
  }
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
  createProbe, order, createOrder, timing, theme = 'light', fontFamily = '', wheelControls = true,
  layout, saveLayout, getAudioFrame, onPlaylistWidget, loadLyrics, hiddenPlaylists = [], platform = process.platform, onError = console.error }) {
  let delays = normalizePopupTiming(timing);
  let preferences = normalizePopupLayout(layout);
  let detached = false, layoutTimer;
  let state = normalizeTaskbarState(null), popup, ready = false, disposed = false, disabled = platform !== 'win32';
  let requestedAt = 0, lastInvalidate = 0, outsideAt = 0, lastInside = 0, anchor, interacting = false, previousCursor;
  let hoverStart = 0, hoverButton, dismissedButton;
  let raiseRequested = false, monitor;
  let retryTimer, failures = 0, lastErrorAt = -Infinity;
  const pending = new Map();
  let spectrumGrant;
  let playlistWidgetOpen = false;
  let hiddenPlaylistIds = new Set(hiddenPlaylists);
  const popupSize = () => ({ width: preferences.width, height: preferences.heights[preferences.widget] });
  const visible = () => Boolean(popup && !popup.isDestroyed() && popup.isVisible());
  const spectrumKey = () => !disposed && !disabled && delays.enabled && ready &&
    preferences.widget === 'visualizer' && state.available && state.playing && !state.muted && state.volume > 0 ? state.sourceKey : '';
  const snapshot = () => ({ ...state, theme, fontFamily, wheelControls, detached, widget: preferences.widget,
    playlists: hiddenPlaylistIds.size ? state.playlists.filter(list => !hiddenPlaylistIds.has(list.id)) : state.playlists,
    visible: visible(), spectrumSourceKey: spectrumKey() });
  const publish = (includeHidden = false) => {
    const open = visible() && preferences.widget === 'playlists';
    if (playlistWidgetOpen !== open) {
      playlistWidgetOpen = open;
      onPlaylistWidget?.(open);
    }
    if (ready && popup && !popup.isDestroyed() && (includeHidden || visible())) popup.webContents.send('taskbar-popup:state', snapshot());
  };
  function clearRequests(sourceOnly = false) {
    for (const [id, request] of pending) {
      if (sourceOnly && !request.expiresWithSource) continue;
      pending.delete(id);
      clearTimeout(request.timer);
      request.resolve(false);
    }
  }
  const isTrusted = event => !disposed && popup && !popup.isDestroyed() && event.sender === popup.webContents &&
    event.senderFrame === popup.webContents.mainFrame && event.senderFrame.url === url;
  function savePreferences() {
    if (layoutTimer) clearTimeout(layoutTimer);
    layoutTimer = undefined;
    return saveLayout?.(preferences).catch(error => onError('Failed to save taskbar popup layout:', error));
  }
  function rememberGeometry(resized = false) {
    if (!popup?.isVisible()) return;
    const { x, y, width, height } = popup.getBounds();
    if (resized) {
      preferences = normalizePopupLayout({ ...preferences, width,
        heights: { ...preferences.heights, [preferences.widget]: height } });
    }
    if (detached) preferences = { ...preferences, position: { x, y } };
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(savePreferences, 250);
  }
  function resizeForWidget() {
    if (!popup || popup.isDestroyed()) return;
    const { min, max } = widgetHeights[preferences.widget];
    const current = popup.getBounds();
    const display = screen.getDisplayNearestPoint({ x: current.x + current.width / 2, y: current.y + current.height / 2 });
    const height = Math.min(preferences.heights[preferences.widget], display.workArea.height);
    const taskbar = anchor?.taskbar;
    const aboveTaskbar = !detached && taskbar && taskbar.width > taskbar.height && taskbar.y >= display.workArea.y;
    const y = aboveTaskbar ? current.y + current.height - height : current.y;
    if (preferences.widget !== 'none') popup.setMaximumSize(maxWidth, max);
    popup.setMinimumSize(minWidth, min);
    if (preferences.widget === 'none') popup.setMaximumSize(maxWidth, max);
    popup.setBounds(fitWindowBounds({ ...current, y, height }, [display]));
  }
  function hide() {
    if (anchor?.button) dismissedButton = anchor.button;
    hoverStart = 0; hoverButton = undefined;
    requestedAt = 0; anchor = undefined; outsideAt = 0; interacting = false;
    const wasVisible = visible();
    if (!spectrumKey()) spectrumGrant = undefined;
    if (wasVisible) popup.hide();
    if (detached) {
      detached = false;
      popup?.setMovable(false);
      popup?.setAlwaysOnTop(true, 'screen-saver');
    }
    if (wasVisible) publish(true);
  }
  function setDetached(value) {
    if (!popup?.isVisible() || !delays.enabled || typeof value !== 'boolean') return false;
    if (value === detached) return true;
    if (!value) { hide(); return true; }
    detached = true;
    outsideAt = 0;
    const bounds = popup.getBounds();
    if (preferences.position) {
      popup.setBounds(fitWindowBounds({ ...bounds, ...preferences.position }, screen.getAllDisplays()));
    }
    popup.setMovable(true);
    popup.setAlwaysOnTop(true, 'floating');
    rememberGeometry();
    publish();
    return true;
  }
  function ensureWindow() {
    if (popup && !popup.isDestroyed()) return popup;
    if (!order && createOrder) order = createOrder();
    const { min, max } = widgetHeights[preferences.widget];
    popup = new BrowserWindow({
      ...popupSize(), show: false, frame: false, resizable: true, movable: false,
      minWidth, minHeight: min, maxWidth, maxHeight: max,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      title: 'kilikili 播放控制', autoHideMenuBar: true, backgroundColor: theme === 'dark' ? '#202023' : '#ffffff',
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false,
        partition: popupPartition, backgroundThrottling: false, zoomFactor: 1 },
    });
    const window = popup;
    window.on('closed', () => {
      if (popup !== window) return;
      spectrumGrant = undefined;
      ready = false; detached = false; popup = undefined; clearRequests(); publish();
    });
    window.setAlwaysOnTop(true, 'screen-saver');
    order?.protectFromPeek(window.getNativeWindowHandle());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    window.webContents.on('did-finish-load', () => { if (popup === window) { ready = true; publish(Boolean(spectrumKey())); } });
    window.webContents.on('render-process-gone', (_event, details) => {
      if (popup === window && !disposed) fail(new Error(`Popup renderer exited (${details?.reason || 'unknown'})`), true);
    });
    window.on('show', () => publish());
    window.on('blur', () => { interacting = false; });
    window.on('will-resize', () => { outsideAt = 0; lastInside = Date.now(); });
    window.on('resized', () => rememberGeometry(true));
    window.on('move', () => { if (detached) rememberGeometry(); });
    window.on('close', event => { if (!disposed) { event.preventDefault(); hide(); } });
    void window.loadURL(url).catch(error => { if (popup === window && !disposed) fail(error, true); });
    return window;
  }
  function show(thumbnail, taskbar, cursor, button) {
    const window = ensureWindow();
    if (!ready) return;
    const bounds = popupBounds(thumbnail, taskbar, screen.getDisplayNearestPoint(cursor).workArea, popupSize());
    anchor = { taskbar, cursor, button };
    outsideAt = 0; requestedAt = 0; lastInside = Date.now();
    window.setBounds(bounds);
    window.showInactive();
    window.moveTop();
  }
  function tick() {
    if (disposed || disabled || detached || !delays.enabled || host.isDestroyed()) return;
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
      const previousSpectrum = spectrumKey();
      const next = normalizeTaskbarState(input);
      if (next.sourceKey !== state.sourceKey) { clearRequests(true); spectrumGrant = undefined; }
      state = next;
      if (!spectrumKey()) spectrumGrant = undefined;
      publish(previousSpectrum !== spectrumKey());
    },
    setTheme(value) {
      if (theme === value) return;
      theme = value;
      if (popup && !popup.isDestroyed()) popup.setBackgroundColor(theme === 'dark' ? '#202023' : '#ffffff');
      publish(true);
    },
    setFontFamily(value) {
      fontFamily = value;
      publish();
    },
    setWheelControls(value) {
      wheelControls = value;
      publish();
    },
    setHiddenPlaylists(ids) {
      hiddenPlaylistIds = new Set(ids);
      publish();
    },
    setTiming(value) {
      const wasEnabled = delays.enabled;
      const hadSpectrum = Boolean(spectrumKey());
      const wasVisible = visible();
      delays = normalizePopupTiming(value);
      if (!delays.enabled) {
        clearTimeout(retryTimer); retryTimer = undefined;
        stopMonitor(); clearRequests(); hide();
        if (hadSpectrum && !wasVisible) publish(true);
        probe?.pause?.();
        dismissedButton = undefined; previousCursor = undefined;
        lastInside = 0; lastInvalidate = 0; raiseRequested = false;
      } else if (!wasEnabled && !disposed && !disabled) {
        clearTimeout(retryTimer); retryTimer = undefined; failures = 0;
        probe?.reset?.();
        prepare(); startMonitor(); publish(Boolean(spectrumKey()));
      }
    },
    thumbnailRequested() {
      if (disabled || disposed || detached || !delays.enabled) return;
      if (popup?.isVisible()) raiseRequested = true;
      else if (!requestedAt || Date.now() - requestedAt >= Math.max(1200, delays.showDelay + 1200)) requestedAt = Date.now();
    },
    prepare,
    isTrusted,
    isPlaylistWidgetOpen: () => playlistWidgetOpen,
    async requestLyrics(event, sourceKey, songId) {
      if (!isTrusted(event) || !visible() || preferences.widget !== 'lyrics' ||
          !state.sourceKey || sourceKey !== state.sourceKey || !state.lyricSongId || songId !== state.lyricSongId) {
        throw new Error('当前歌曲不可加载歌词');
      }
      return loadLyrics(state.lyricSongId);
    },
    async startSpectrum(event, sourceKey, id) {
      if (!isTrusted(event) || !spectrumKey() || sourceKey !== spectrumKey() || !Number.isSafeInteger(id)) return false;
      const audio = getAudioFrame?.();
      if (!audio) return false;
      const grant = { frame: event.senderFrame, audio, until: Date.now() + 1500 };
      spectrumGrant = grant;
      // getDisplayMedia requires transient activation even with a scoped Electron session handler.
      try {
        if (await popup.webContents.executeJavaScript(
          `!window.dispatchEvent(new CustomEvent('kilikili:spectrum', { cancelable: true, detail: ${id} }))`, true) === true) return true;
      } catch { /* The popup can close before the capture event is dispatched. */ }
      if (spectrumGrant === grant) spectrumGrant = undefined;
      return false;
    },
    grantSpectrum(request, callback) {
      const grant = spectrumGrant;
      if (!grant || !spectrumKey() || request.frame !== grant.frame || request.frame.url !== url ||
          !request.audioRequested || !request.videoRequested || !request.userGesture ||
          Date.now() > grant.until || grant.audio !== getAudioFrame?.()) { callback(null); return; }
      spectrumGrant = undefined;
      // Chromium requires video for this API. Only the popup itself supplies that track, which is stopped immediately.
      callback({ video: grant.frame, audio: grant.audio, enableLocalEcho: true });
    },
    isDetached: () => detached,
    setDetached,
    setWidget(value) {
      if (!widgets.includes(value)) return false;
      if (value === preferences.widget) return true;
      preferences = { ...preferences, widget: value };
      resizeForWidget();
      if (!spectrumKey()) spectrumGrant = undefined;
      void savePreferences();
      publish(true);
      return true;
    },
    flushLayout() { if (layoutTimer) return savePreferences(); },
    closeApp(event) {
      if (!isTrusted(event) || host.isDestroyed()) return false;
      hide();
      // Use the main window's close flow to preserve recording prompts and storage flushing.
      host.close();
      return true;
    },
    snapshot,
    async request(input) {
      if (input?.action === 'playlist' && hiddenPlaylistIds.has(input.value)) return false;
      const action = normalizePopupAction(input, state);
      if (disposed || disabled || !delays.enabled || !action) return false;
      const id = randomUUID();
      return new Promise(resolve => {
        const timeout = action.action === 'playlist' && action.value.startsWith('netease:') ? 30000 : 4500;
        const timer = setTimeout(() => { pending.delete(id); resolve(false); }, timeout);
        // Skip commands can replace the source before the renderer acknowledges them.
        const expiresWithSource = ['seek', 'toggle', 'collect'].includes(action.action);
        pending.set(id, { resolve, timer, expiresWithSource });
        dispatch({ ...action, id });
      });
    },
    acknowledge(id, success) {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id); clearTimeout(request.timer); request.resolve(success === true);
    },
    setInteracting(value) { interacting = !disposed && !disabled && delays.enabled && value === true; },
    resetSource(loading = false) {
      const hadSpectrum = Boolean(spectrumKey());
      spectrumGrant = undefined;
      const { volume, muted, audioReady, playMode, playlists, playlistId, title, artist, cover } = state;
      state = normalizeTaskbarState({ volume, muted, audioReady, playMode, playlists, playlistId,
        ...(loading ? { title, artist, cover, loading: true, locked: true } : {}) });
      clearRequests(true);
      publish(hadSpectrum);
    },
    reset() {
      const hiddenSpectrum = !visible() && Boolean(spectrumKey());
      state = normalizeTaskbarState(null); spectrumGrant = undefined; clearRequests();
      if (!detached) hide();
      publish(hiddenSpectrum);
    },
    hide,
    dispose() {
      if (disposed) return;
      disposed = true; stopMonitor(); clearRequests(); hide();
      if (layoutTimer) void savePreferences();
      clearTimeout(retryTimer); retryTimer = undefined;
      probe?.dispose?.();
      if (popup && !popup.isDestroyed()) popup.destroy();
    },
  };
}

module.exports = { createTaskbarPopup, popupBounds, normalizePopupAction, normalizePopupLayout, contains, popupPartition };
