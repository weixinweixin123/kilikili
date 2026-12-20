const { randomUUID } = require('node:crypto');
const { qqMusicPlaylistId } = require('../shared/qqmusic.mjs');
const { isPlayMode, normalizeTaskbarState } = require('./taskbar.cjs');
const { normalizePopupTiming } = require('./ui-settings-store.cjs');
const { fitWindowBounds } = require('./workspace-store.cjs');
const { isTaskbarPreview } = require('./taskbar-popup-order.cjs');

const minWidth = 340, maxWidth = 820;
const widgetHeights = {
  none: { min: 168, preferred: 172, max: 208 },
  visualizer: { min: 180, preferred: 206, max: 640 },
  playlists: { min: 228, preferred: 284, max: 640 },
  lyrics: { min: 220, preferred: 232, max: 640 },
};
const defaultSize = { width: 360, height: widgetHeights.visualizer.preferred };
const widgets = Object.keys(widgetHeights);
const popupPartition = 'kilikili-taskbar-popup';
const slideDirection = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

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

const sameBounds = (first, second) => first && second && first.x === second.x && first.y === second.y &&
  first.width === second.width && first.height === second.height;

function sameTaskbarHover(taskbar, start, cursor) {
  if (!contains(taskbar, cursor, 2)) return false;
  return taskbar.width > taskbar.height ? Math.abs(start.x - cursor.x) <= 12 : Math.abs(start.y - cursor.y) <= 12;
}

function previewMatchesHover(preview, taskbar, cursor) {
  // XAML hosts also appear for Explorer panels. Match only windows adjacent to this taskbar and aligned with the hover.
  const horizontal = taskbar.width > taskbar.height;
  const position = horizontal ? cursor.x : cursor.y;
  const start = horizontal ? preview.x : preview.y;
  const length = horizontal ? preview.width : preview.height;
  const edge = horizontal ? taskbar.y : taskbar.x;
  const thickness = horizontal ? taskbar.height : taskbar.width;
  const near = horizontal ? preview.y : preview.x;
  const depth = horizontal ? preview.height : preview.width;
  return position >= start - 12 && position <= start + length + 12 &&
    (Math.abs(near + depth - edge) <= 32 || Math.abs(near - edge - thickness) <= 32);
}

function taskbarEdge(taskbar, workArea) {
  if (taskbar.width > taskbar.height) {
    return taskbar.y + taskbar.height / 2 < workArea.y + workArea.height / 2 ? 'top' : 'bottom';
  }
  return taskbar.x + taskbar.width / 2 < workArea.x + workArea.width / 2 ? 'left' : 'right';
}

function popupBounds(target, taskbar, workArea, size = defaultSize) {
  const width = Math.min(size.width, workArea.width), height = Math.min(size.height, workArea.height);
  let x = target.x + (target.width - width) / 2, y = target.y + (target.height - height) / 2;
  const edge = taskbarEdge(taskbar, workArea);
  if (edge === 'top' || edge === 'bottom') {
    y = edge === 'top' ? taskbar.y + taskbar.height + 8 : taskbar.y - height - 8;
  } else {
    x = edge === 'left' ? taskbar.x + taskbar.width + 8 : taskbar.x - width - 8;
  }
  return { x: Math.round(Math.max(workArea.x, Math.min(workArea.x + workArea.width - width, x))),
    y: Math.round(Math.max(workArea.y, Math.min(workArea.y + workArea.height - height, y))), width, height };
}

function normalizePopupAction(input, state) {
  if (!input || typeof input !== 'object') return null;
  const { action, value, sourceKey } = input;
  if (action === 'playMode') return isPlayMode(state.playMode) && isPlayMode(value) ? { action, value } : null;
  if (action === 'playlist') {
    return isPlayMode(state.playMode) && (!state.locked || state.loading) && state.playlists?.some(list => list.id === value &&
      (list.count > 0 || list.count === undefined && qqMusicPlaylistId(list.id)))
      ? { action, value } : null;
  }
  if (['volume', 'mute'].includes(action)) {
    if (!state.audioReady) return null;
    if (action === 'mute') return typeof value === 'boolean' ? { action, value } : null;
    return typeof value === 'number' && Number.isFinite(value) ? { action, value: Math.max(0, Math.min(1, value)) } : null;
  }
  // A queue skip survives source changes and audio capture setup, unlike seeking.
  if (isPlayMode(state.playMode) &&
      (action === 'previous' && state.canPrevious || action === 'next' && state.canNext)) return { action };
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
  createProbe, order, createOrder, motionEnabled = () => true, timing, theme = 'light', accent = 'bilibili', fontFamily = '', wheelControls = true, coverGlow = true, coverGlowStrength = 100,
  fontWeight = 400, fontScale = 1, popupFont = {},
  layout, saveLayout, getAudioFrame, onPlaylistWidget, loadLyrics, hiddenPlaylists = [], platform = process.platform, onError = console.error }) {
  let delays = normalizePopupTiming(timing);
  let preferences = normalizePopupLayout(layout);
  let detached = false, layoutTimer;
  let state = normalizeTaskbarState(null), popup, ready = false, disposed = false, disabled = platform !== 'win32';
  let requestedAt = 0, requestCursor, requestAnchor, lastInvalidate = 0, outsideAt = 0, lastInside = 0, anchor, interacting = false;
  let hover, dismissedHover;
  let slide, slideOffset = 0, fadeTimer, opacity = 1, fadingOut = false;
  function stopFade() {
    clearTimeout(fadeTimer);
    fadeTimer = undefined;
  }
  function setAppearance(window, alpha) {
    const offset = Math.round((1 - alpha) * 6 * slide.scaleFactor);
    const change = offset - slideOffset;
    if (change && order?.movePopupBy?.(window.getNativeWindowHandle(), change * slide.x, change * slide.y)) {
      slideOffset = offset;
    }
    window.setOpacity(alpha);
    opacity = alpha;
  }
  function finishMotion() {
    stopFade();
    if (slide && popup && !popup.isDestroyed()) setAppearance(popup, 1);
    slide = undefined; slideOffset = 0; opacity = 1; fadingOut = false;
  }
  function fadeTo(target, duration) {
    stopFade();
    const window = popup;
    const start = Date.now(), from = opacity;
    function frame() {
      if (window !== popup || window.isDestroyed()) return;
      const t = Math.min(1, Math.max(0, (Date.now() - start) / duration));
      const eased = target === 1 ? 1 - (1 - t) ** 3 : t * t * (3 - 2 * t);
      setAppearance(window, from + (target - from) * eased);
      fadeTimer = t < 1 ? setTimeout(frame, 16) : undefined;
    }
    fadeTimer = setTimeout(frame, 16);
  }
  function cancelDeparture() {
    outsideAt = 0;
    if (!fadingOut) return;
    fadingOut = false;
    fadeTo(1, 100);
  }
  let raiseRequested = false, monitor;
  let retryTimer, failures = 0, lastErrorAt = -Infinity;
  const pending = new Map();
  let spectrumGrant;
  let playlistWidgetOpen = false;
  let hiddenPlaylistIds = new Set(hiddenPlaylists);
  const popupSize = () => ({ width: preferences.width, height: preferences.heights[preferences.widget] });
  const popupBackground = () => theme === 'dark' ? '#19191f' : '#ffffff';
  const visible = () => Boolean(popup && !popup.isDestroyed() && popup.isVisible());
  // The main progress bar and popup use a single analyser, even with another widget selected.
  const needsProgress = () => state.musicMotionStrength !== 0 && state.progressSpectrum && state.available && state.playing &&
    !state.muted && state.volume > 0 && Boolean(state.sourceKey);
  const spectrumKey = () => !disposed && !disabled && ready && (needsProgress() ||
    state.musicMotionStrength !== 0 && delays.enabled && preferences.widget === 'visualizer' && state.available && state.playing && !state.muted && state.volume > 0)
    ? state.sourceKey : '';
  const snapshot = () => ({ ...state, theme, accent, fontFamily, wheelControls, coverGlow, coverGlowStrength, detached, widget: preferences.widget,
    fontScale, fontWeight, popupFont,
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
    const aboveTaskbar = !detached && taskbar && taskbarEdge(taskbar, display.workArea) === 'bottom';
    const y = aboveTaskbar ? current.y + current.height - height : current.y;
    if (preferences.widget !== 'none') popup.setMaximumSize(maxWidth, max);
    popup.setMinimumSize(minWidth, min);
    if (preferences.widget === 'none') popup.setMaximumSize(maxWidth, max);
    popup.setBounds(fitWindowBounds({ ...current, y, height }, [display]));
  }
  function hide() {
    if (anchor?.button || anchor?.verified) dismissedHover = anchor;
    hover = undefined;
    requestedAt = 0; requestCursor = undefined; requestAnchor = undefined; anchor = undefined; outsideAt = 0; interacting = false;
    const wasVisible = visible();
    if (!spectrumKey()) spectrumGrant = undefined;
    if (wasVisible) popup.hide();
    finishMotion();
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
    finishMotion();
    outsideAt = 0;
    detached = true;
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
      ...popupSize(), show: false, frame: false, roundedCorners: true, resizable: true, movable: false,
      minWidth, minHeight: min, maxWidth, maxHeight: max,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      title: 'kilikili 播放控制', autoHideMenuBar: true, backgroundColor: popupBackground(),
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false,
        partition: popupPartition, backgroundThrottling: false, zoomFactor: 1 },
    });
    const window = popup;
    window.on('closed', () => {
      if (popup !== window) return;
      spectrumGrant = undefined;
      finishMotion();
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
    window.on('will-resize', () => { cancelDeparture(); lastInside = Date.now(); });
    window.on('resized', () => rememberGeometry(true));
    window.on('move', () => { if (detached) rememberGeometry(); });
    window.on('close', event => { if (!disposed) { event.preventDefault(); hide(); } });
    void window.loadURL(url).catch(error => { if (popup === window && !disposed) fail(error, true); });
    return window;
  }
  function show(target, { taskbar, cursor, button, verified }, previews) {
    const window = ensureWindow();
    if (!ready) return;
    const { workArea, scaleFactor = 1 } = screen.getDisplayNearestPoint(cursor);
    const bounds = popupBounds(target, taskbar, workArea, popupSize());
    slide = window.setOpacity && motionEnabled() ? { ...slideDirection[taskbarEdge(taskbar, workArea)], scaleFactor } : undefined;
    anchor = { taskbar, cursor, button, verified };
    outsideAt = 0; requestedAt = 0; requestCursor = undefined; requestAnchor = undefined; lastInside = Date.now();
    window.setBounds(bounds);
    if (slide) setAppearance(window, 0);
    window.showInactive();
    if (slide) fadeTo(1, 150);
    raisePopup(previews, true);
  }
  function dismissPreviews(previews, target) {
    if (!order) return;
    const matches = new Map();
    for (const preview of previews) {
      if (isTaskbarPreview(preview) && (preview.verified ||
          previewMatchesHover(screen.screenToDipRect(null, preview.bounds), target.taskbar, target.cursor))) {
        matches.set(preview.handle, preview);
      }
    }
    if (matches.size) order.dismissPreviews(matches.values());
  }
  function raisePopup(previews, force = false) {
    const blockers = order?.occlusion(popup.getNativeWindowHandle()) || [];
    dismissPreviews([...previews, ...blockers], anchor);
    if (force || raiseRequested || blockers.length) popup.moveTop();
    raiseRequested = false;
  }
  function tick() {
    if (disposed || disabled || !delays.enabled || host.isDestroyed()) return;
    try {
      if (!probe && createProbe) probe = createProbe();
      const native = probe.snapshot({ refreshPreviews: Boolean(!detached && (anchor || hover || requestedAt)), title: host.getTitle?.() });
      const cursor = screen.screenToDipPoint(native.cursor);
      const convert = rect => screen.screenToDipRect(null, rect);
      const taskbars = native.taskbars.map(rect => ({ ...convert(rect), handle: rect.handle }));
      const button = native.button && convert(native.button);
      const taskbar = taskbars.find(rect => contains(rect, cursor, 2));
      const followWindows = delays.followWindows !== false;
      order?.watchTaskbarFlyout(ready && !native.pressed ? taskbar?.handle : undefined, native.button);
      const now = Date.now();
      const confirmedPreview = taskbar && !button && !native.pressed && native.thumbnails.find(preview =>
        preview.verified && previewMatchesHover(convert(preview.bounds), taskbar, cursor));
      if (detached) {
        // The pinned player stays where it is, but its taskbar button still owns this hover.
        if (taskbar && (button || confirmedPreview) && !native.pressed) dismissPreviews(native.thumbnails, { taskbar, cursor, button });
        return;
      }
      if (popup?.isVisible() && anchor) {
        const windowBounds = popup.getBounds();
        const bounds = slideOffset ? { ...windowBounds,
          x: windowBounds.x - slideOffset * slide.x / slide.scaleFactor,
          y: windowBounds.y - slideOffset * slide.y / slide.scaleFactor } : windowBounds;
        if (!anchor.button && button && contains(button, anchor.cursor)) anchor.button = button;
        const atAnchor = anchor.button ? contains(anchor.button, cursor) :
          sameTaskbarHover(anchor.taskbar, anchor.cursor, cursor);
        if (followWindows && atAnchor && native.pressed && !interacting) { hide(); return; }
        const corridor = { x: Math.min(bounds.x, anchor.cursor.x - 24), y: Math.min(bounds.y, anchor.cursor.y - 24),
          width: Math.max(bounds.x + bounds.width, anchor.cursor.x + 24) - Math.min(bounds.x, anchor.cursor.x - 24),
          height: Math.max(bounds.y + bounds.height, anchor.cursor.y + 24) - Math.min(bounds.y, anchor.cursor.y - 24) };
        const ownHover = atAnchor || contains(bounds, cursor, 6) || interacting && native.pressed;
        if (ownHover) {
          if (!taskbar || atAnchor && !native.pressed) raisePopup(native.thumbnails);
          lastInside = now;
          cancelDeparture();
        } else if (!contains(anchor.taskbar, cursor) && contains(corridor, cursor) && now - lastInside < 500) {
          raisePopup(native.thumbnails);
          cancelDeparture();
        } else {
          outsideAt ||= now;
          const remaining = delays.hideDelay - (now - outsideAt);
          if (remaining <= 0) {
            hide();
            dismissedHover = undefined;
          } else if (slide && !fadingOut && remaining <= 100) {
            // Fade within the configured grace period, never add another delay.
            fadingOut = true;
            fadeTo(0, remaining);
          }
        }
      } else {
        if (dismissedHover && !(dismissedHover.button ? contains(dismissedHover.button, cursor)
          : sameTaskbarHover(dismissedHover.taskbar, dismissedHover.cursor, cursor))) dismissedHover = undefined;
        if (dismissedHover && taskbar && !native.pressed) {
          dismissPreviews(native.thumbnails, { taskbar, cursor, button: button || dismissedHover.button });
          return;
        }
        if (taskbar && now - lastInvalidate > 400) { lastInvalidate = now; preview.invalidate?.(); }
        const requestPoint = requestCursor ?? cursor;
        if (requestedAt && !requestAnchor) {
          const requestTaskbar = taskbars.find(rect => contains(rect, requestPoint, 2));
          if (requestTaskbar) requestAnchor = { taskbar: requestTaskbar, cursor: requestPoint };
        }
        let requestIsRecent = requestedAt && now - requestedAt < delays.showDelay + 1200;
        if (confirmedPreview) {
          if (!requestIsRecent || !requestAnchor || !sameTaskbarHover(requestAnchor.taskbar, requestAnchor.cursor, cursor)) {
            requestedAt = now;
            requestCursor = cursor;
            requestAnchor = { taskbar, cursor };
            requestIsRecent = true;
          }
          requestAnchor.verified = true;
        }
        const onRequestAnchor = requestAnchor && sameTaskbarHover(requestAnchor.taskbar, requestAnchor.cursor, cursor);
        const onRequestedPreview = requestIsRecent && requestAnchor &&
          (onRequestAnchor || !taskbar && hover && sameBounds(hover.taskbar, requestAnchor.taskbar));
        const matchesAnchor = rect => previewMatchesHover(rect, requestAnchor.taskbar, requestAnchor.cursor) &&
          (onRequestAnchor || contains(rect, cursor, 12));
        const nativeBounds = confirmedPreview ? convert(confirmedPreview.bounds) : onRequestedPreview
          ? native.thumbnails.filter(isTaskbarPreview).map(preview => convert(preview.bounds)).find(matchesAnchor) : undefined;
        // The accessibility result can disappear while Explorer changes the elements under the pointer.
        const knownButton = button || (sameBounds(taskbar, hover?.taskbar) ? hover.button : null);
        let candidate, target;
        if (taskbar && knownButton && contains(knownButton, cursor)) {
          candidate = knownButton; target = { taskbar, cursor, button: knownButton };
        } else if (onRequestedPreview) {
          candidate = nativeBounds || (hover?.targetBounds && matchesAnchor(hover.targetBounds) ? hover.targetBounds : null);
          target = requestAnchor;
        }
        if (!onRequestAnchor && (!candidate || taskbar)) {
          requestedAt = 0; requestCursor = undefined; requestAnchor = undefined;
        }
        if (candidate && !native.pressed) {
          if (!hover || !sameBounds(hover.taskbar, target.taskbar) ||
              !(hover.button && target.button ? sameBounds(hover.button, target.button)
                : sameTaskbarHover(hover.taskbar, hover.cursor, target.cursor))) {
            hover = { ...target, startedAt: now };
          } else if (target.button) {
            hover.button = target.button;
          }
          if (target.verified) hover.verified = true;
          hover.targetBounds = candidate;
          const showDelay = followWindows ? (hover.windowsDelay ??= probe.getHoverDelay?.() ?? 400) : delays.showDelay;
          // An owned thumbnail already waited for Explorer's trigger.
          if ((followWindows && nativeBounds) || now - hover.startedAt >= showDelay) {
            show(candidate, hover, native.thumbnails);
          } else if (ready && taskbar) {
            dismissPreviews(native.thumbnails, hover);
          }
        } else {
          hover = undefined;
        }
      }
      if (ready) failures = 0;
    } catch (error) {
      fail(error);
    }
  }
  function fail(error, discardWindow = false) {
    discardWindow ||= Boolean(popup && !ready);
    stopMonitor(); clearRequests(); hide();
    dismissedHover = undefined;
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
    if (disabled || disposed || (!delays.enabled && !needsProgress()) || host.isDestroyed()) return;
    try { ensureWindow(); }
    catch (error) { fail(error, true); }
  }
  function stopMonitor() {
    clearInterval(monitor);
    monitor = undefined;
    order?.unwatchFlyouts();
  }
  function startMonitor() {
    if (disposed || disabled || !delays.enabled || monitor || retryTimer) return;
    monitor = setInterval(tick, 40);
    monitor.unref?.();
  }
  startMonitor();
  return {
    update(input) {
      const previousSpectrum = spectrumKey();
      const previousProgress = state.progressSpectrum;
      const next = normalizeTaskbarState(input);
      if (next.sourceKey !== state.sourceKey) { clearRequests(true); spectrumGrant = undefined; }
      state = next;
      if (!spectrumKey()) spectrumGrant = undefined;
      if (needsProgress() && !popup) prepare();
      publish(previousSpectrum !== spectrumKey() || previousProgress !== next.progressSpectrum);
    },
    updateTime(sourceKey, time) {
      if (!state.sourceKey || state.sourceKey !== sourceKey || !Number.isFinite(time)) return;
      const next = Math.min(state.duration, Math.max(0, time));
      if (state.time === next) return;
      state.time = next;
      if (ready && visible()) popup.webContents.send('taskbar-popup:time', sourceKey, next);
    },
    setTheme(value) {
      if (theme === value) return;
      theme = value;
      if (popup && !popup.isDestroyed()) popup.setBackgroundColor(popupBackground());
      publish(true);
    },
    setAccent(value) {
      if (accent === value) return;
      accent = value;
      publish(true);
    },
    setFontFamily(value) {
      fontFamily = value;
      publish();
    },
    setTypography(value) {
      fontScale = value.fontScale ?? fontScale;
      fontWeight = value.fontWeight ?? fontWeight;
      popupFont = value.popupFont ?? popupFont;
      publish(true);
    },
    setWheelControls(value) {
      wheelControls = value;
      publish();
    },
    setCoverGlow(value) {
      if (coverGlow === value) return;
      coverGlow = value;
      publish(true);
    },
    setCoverGlowStrength(value) {
      if (coverGlowStrength === value) return;
      coverGlowStrength = value;
      publish(true);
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
      if (fadingOut && delays.enabled) cancelDeparture();
      if (!delays.enabled) {
        clearTimeout(retryTimer); retryTimer = undefined;
        stopMonitor(); clearRequests(); hide();
        if (hadSpectrum && !wasVisible) publish(true);
        probe?.pause?.();
        dismissedHover = undefined;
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
      else if (!requestedAt || Date.now() - requestedAt >= Math.max(1200, delays.showDelay + 1200)) {
        requestedAt = Date.now();
        requestCursor = screen.getCursorScreenPoint?.();
        requestAnchor = undefined;
      }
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
    acceptsProgress(event, sourceKey, levels) {
      return isTrusted(event) && needsProgress() && sourceKey === spectrumKey() &&
        Array.isArray(levels) && levels.length === 3 &&
        levels.every(level => Number.isFinite(level) && level >= 0 && level <= 1);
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
        const onlinePlaylist = action.action === 'playlist' &&
          (action.value.startsWith('netease:') || qqMusicPlaylistId(action.value));
        const timeout = onlinePlaylist ? 30000 : 4500;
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
    setInteracting(value) {
      interacting = !disposed && !disabled && delays.enabled && value === true;
      if (interacting) cancelDeparture();
    },
    resetSource(loading = false) {
      const hadSpectrum = Boolean(spectrumKey());
      spectrumGrant = undefined;
      const { volume, muted, audioReady, playMode, playlists, playlistId, title, artist, cover, canPrevious, canNext } = state;
      state = normalizeTaskbarState({ volume, muted, audioReady, playMode, playlists, playlistId,
        ...(loading ? { title, artist, cover, canPrevious, canNext, loading: true, locked: true } : {}) });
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
