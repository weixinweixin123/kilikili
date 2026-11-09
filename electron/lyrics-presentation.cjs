function createLyricsPresentation(host, onNativeChange = () => {}) {
  let mode = 'page';
  let previousFullscreen = false;
  return {
    get mode() { return mode; },
    change(next) {
      if (!['page', 'stage', 'screen'].includes(next)) throw new Error('无效的歌词显示模式');
      if (host.isDestroyed() || next === mode) return mode;
      const wasScreen = mode === 'screen';
      mode = next;
      if (next === 'screen') {
        previousFullscreen = host.isFullScreen();
        host.setFullScreen(true);
      } else if (wasScreen) {
        host.setFullScreen(previousFullscreen);
      }
      return mode;
    },
    nativeLeave() {
      if (mode !== 'screen' || host.isDestroyed() || host.isFullScreen()) return;
      previousFullscreen = false;
      mode = 'stage';
      onNativeChange(mode);
    },
  };
}

module.exports = { createLyricsPresentation };
