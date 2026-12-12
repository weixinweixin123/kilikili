function createListeningBrowser({ createView, attach, detach, allowed, videoUrl, onSelect, onState, onChange, onActivate, onLeave, leavesPage, idleMs = 30000 }) {
  let view;
  let active = false;
  let revision = 0;
  let openRequest = 0;
  let disposed = false;
  let idleTimer, saved, browseUrl;
  let pageVisible = true, leaveNotified = false;
  const emit = (extra = {}) => onState({ active, loading: false, ...extra });
  const cancelPendingOpen = () => { openRequest++; };
  function activate() {
    if (disposed) return;
    clearTimeout(idleTimer);
    pageVisible = true;
    leaveNotified = false;
    const entering = !active;
    active = true;
    if (entering) onActivate?.();
    onChange();
    emit();
  }
  function leavePage() {
    if (!active || leaveNotified) return;
    leaveNotified = true;
    onLeave?.(browseUrl);
  }
  function setBrowseUrl(url, visible = pageVisible) {
    if (visible && browseUrl && leavesPage?.(browseUrl, url)) {
      leavePage();
      leaveNotified = false;
    }
    browseUrl = url;
  }
  function hide() {
    cancelPendingOpen();
    leavePage();
    active = false;
    view?.setVisible(false);
    onChange();
    emit();
    releaseLater();
  }
  function releaseLater() {
    clearTimeout(idleTimer);
    if (disposed || !view || view.webContents.isDestroyed()) return;
    const current = view, id = revision;
    idleTimer = setTimeout(async () => {
      if (disposed || active && pageVisible || view !== current || revision !== id || current.webContents.isDestroyed()) return;
      const wc = current.webContents;
      try {
        const entries = wc.navigationHistory.getAllEntries();
        const index = wc.navigationHistory.getActiveIndex();
        if (!entries.length || !allowed(entries[index]?.url)) return;
        const scroll = await wc.executeJavaScript('({ x: scrollX, y: scrollY })').catch(() => ({ x: 0, y: 0 }));
        if (disposed || active && pageVisible || view !== current || revision !== id || wc.isDestroyed()) return;
        saved = { entries, index, scroll };
        view = undefined;
        detach?.(current);
        wc.close();
      } catch { /* Keep the live page if its navigation state cannot be saved. */ }
    }, idleMs);
    idleTimer.unref?.();
  }
  function select(url) {
    hide();
    onSelect(url);
  }
  function intercept(event, url) {
    if (!allowed(url)) { event.preventDefault(); return; }
    const video = videoUrl(url);
    if (video) {
      event.preventDefault();
      if (active && pageVisible) select(video);
    }
  }
  function ensureView() {
    if (view && !view.webContents.isDestroyed()) return view;
    view = createView();
    view.setVisible(false);
    // Search pages, ads and hover previews must never become a second audio source.
    view.webContents.setAudioMuted(true);
    attach(view);
    const wc = view.webContents;
    wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban)\/\S+/gi, ''));
    wc.on('will-navigate', (event, url) => intercept(event, event.url || url));
    wc.on('will-redirect', (event, url, _inPlace, isMainFrame) => {
      if (isMainFrame !== false) intercept(event, event.url || url);
      else if (!allowed(event.url || url)) event.preventDefault();
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (active && pageVisible && allowed(url)) void open(url);
      return { action: 'deny' };
    });
    wc.on('did-navigate', (_event, url) => {
      if (!disposed && view?.webContents === wc && allowed(url) && !videoUrl(url)) setBrowseUrl(url);
    });
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame || !allowed(url) || disposed || view?.webContents !== wc) return;
      const video = videoUrl(url);
      if (!video) { setBrowseUrl(url); return; }
      if (active && pageVisible) select(video);
      if (!browseUrl) return;
      // Search results can open video overlays without starting a new document.
      // Return the browser to the results so reopening it does not show the selected video again.
      const history = wc.navigationHistory;
      const previousIndex = history.getActiveIndex() - 1;
      if (previousIndex >= 0 && history.getEntryAtIndex(previousIndex)?.url === browseUrl) history.goBack();
      else void wc.loadURL(browseUrl).catch(() => {});
    });
    wc.on('did-start-loading', () => { if (active) emit({ loading: true }); });
    wc.on('did-stop-loading', () => { if (active) emit({ url: wc.getURL() }); });
    wc.on('did-finish-load', () => { if (active) onChange(); });
    wc.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (active && isMainFrame && code !== -3) emit({ error: '视频网页加载失败，请刷新重试' });
    });
    wc.on('render-process-gone', () => {
      if (active) emit({ error: '视频网页已退出，请刷新重试' });
    });
    return view;
  }
  async function open(url) {
    cancelPendingOpen();
    if (disposed || !allowed(url)) return false;
    const video = videoUrl(url);
    if (video) { select(video); return true; }
    const wc = ensureView().webContents;
    saved = undefined;
    setBrowseUrl(url, true);
    const id = ++revision;
    activate();
    emit({ loading: true, url });
    try { await wc.loadURL(url); return !disposed && revision === id; }
    catch (error) {
      if (disposed || revision !== id || error.code === 'ERR_ABORTED') return false;
      emit({ error: '视频网页加载失败，请刷新重试' });
      return false;
    }
  }
  async function openResolved(resolveUrl) {
    if (disposed) return false;
    const request = ++openRequest;
    let url;
    try { url = await resolveUrl(); }
    catch (error) {
      if (!disposed && request === openRequest) throw error;
      return false;
    }
    return !disposed && request === openRequest ? open(url) : false;
  }
  function resume() {
    if (disposed || !saved) return false;
    const snapshot = saved;
    saved = undefined;
    const wc = ensureView().webContents, id = ++revision;
    browseUrl = snapshot.entries[snapshot.index].url;
    activate();
    emit({ loading: true, url: browseUrl });
    void wc.navigationHistory.restore({ entries: snapshot.entries, index: snapshot.index }).then(async () => {
      if (disposed || id !== revision || wc.isDestroyed()) return;
      const x = Number(snapshot.scroll?.x) || 0, y = Number(snapshot.scroll?.y) || 0;
      await wc.executeJavaScript(`scrollTo(${x}, ${y})`);
    }).catch(() => {
      if (!disposed && id === revision) emit({ error: '视频网页恢复失败，请刷新重试' });
    });
    return true;
  }
  return {
    get view() { return view; },
    get active() { return active; },
    open, openResolved, cancelPendingOpen, hide,
    setPageVisible(value, notifyLeave = true) {
      if (disposed) return;
      if (!value && notifyLeave) leavePage();
      if (pageVisible === Boolean(value)) return;
      pageVisible = Boolean(value);
      if (pageVisible) {
        leaveNotified = false;
        clearTimeout(idleTimer);
        if (active) resume();
      } else releaseLater();
    },
    back(matchesPage) {
      cancelPendingOpen();
      if (disposed) return false;
      if (!active && matchesPage && !matchesPage(saved?.entries[saved.index]?.url ?? browseUrl)) return false;
      if (resume()) return true;
      if (!view || view.webContents.isDestroyed()) return false;
      if (!active) { activate(); return true; }
      if (view.webContents.navigationHistory.canGoBack()) view.webContents.navigationHistory.goBack();
      return true;
    },
    reload() {
      cancelPendingOpen();
      if (disposed) return false;
      if (resume()) return true;
      if (!view || view.webContents.isDestroyed()) return false;
      activate();
      view.webContents.reload();
      return true;
    },
    close() {
      disposed = true;
      clearTimeout(idleTimer);
      saved = undefined;
      revision++;
      if (view && !view.webContents.isDestroyed()) { detach?.(view); view.webContents.close(); }
      view = undefined;
    },
  };
}
module.exports = { createListeningBrowser };
