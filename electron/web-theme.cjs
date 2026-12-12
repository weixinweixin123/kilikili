const { installWebTheme, isBilibili, isDouyinPage } = require('./web-theme-preload.cjs');

const supportsWebTheme = url => isBilibili(url) || isDouyinPage(url);

function createWebThemeController({ appTheme = 'light', preference = 'app' } = {}) {
  const views = new Set();
  const resolved = () => preference === 'app' ? appTheme : preference;
  async function apply(view) {
    const wc = view.webContents;
    if (wc.isDestroyed()) return;
    const theme = resolved();
    view.setBackgroundColor(theme === 'dark' ? '#17181a' : '#ffffff');
    if (supportsWebTheme(wc.getURL())) wc.send('web-theme:changed', theme);
  }
  function refresh() { return Promise.all([...views].map(apply)); }
  return {
    initialTheme(event) {
      if (![...views].some(view => view.webContents === event.sender) || !supportsWebTheme(event.senderFrame?.url)) return null;
      return resolved();
    },
    attach(view) {
      views.add(view);
      const update = () => { void apply(view); };
      view.webContents.on('dom-ready', update);
      view.webContents.once('destroyed', () => views.delete(view));
      update();
    },
    setAppTheme(theme) { appTheme = theme; return refresh(); },
    setPreference(value) { preference = value; return refresh(); },
  };
}

module.exports = { createWebThemeController, installWebTheme };
