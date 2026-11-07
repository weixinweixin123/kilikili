function createSourceLayout(host, getView, onChange = () => {}) {
  let normal = { x: 0, y: 0, width: 0, height: 0 };
  let visible = false;
  let mode = 'page';
  let previousFullscreen = false;
  const apply = () => {
    const view = getView();
    if (!view) return;
    if (host.isDestroyed()) return;
    const [width, height] = host.getContentSize();
    if (width <= 0 || height <= 0) return;
    const clamp = (value, max) => Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
    const scale = host.webContents?.getZoomFactor() || 1;
    const x = clamp(normal.x * scale, width), y = clamp(normal.y * scale, height);
    const bounds = mode === 'screen' ? { x: 0, y: 0, width, height } : {
      x, y, width: clamp(normal.width * scale, width - x), height: clamp(normal.height * scale, height - y),
    };
    view.setBounds(bounds);
    view.setVisible(mode === 'screen' || (visible && bounds.width > 0 && bounds.height > 0));
  };
  const change = (next) => {
    if (next === mode) { apply(); return; }
    const wasScreen = mode === 'screen';
    mode = next;
    if (next === 'screen') {
      previousFullscreen = host.isFullScreen();
      host.setFullScreen(true);
    } else if (wasScreen) {
      host.setFullScreen(previousFullscreen);
    }
    apply();
    onChange(mode);
  };
  const leave = () => change('page');
  return {
    apply,
    get mode() { return mode; },
    update(bounds, show) { normal = { ...bounds }; visible = Boolean(show); apply(); },
    enter(target = 'stage') { change(target); },
    leave,
    nativeLeave() {
      if (mode !== 'screen') return;
      // The OS already left fullscreen; do not re-enter during restoration.
      previousFullscreen = false;
      change('stage');
    },
    exit() {
      const wc = getView()?.webContents;
      if (mode !== 'page' && wc && !wc.isDestroyed()) {
        void wc.executeJavaScript('if (document.fullscreenElement) document.exitFullscreen().catch(() => {})').catch(() => {});
      }
      leave();
    },
  };
}

module.exports = { createSourceLayout };
