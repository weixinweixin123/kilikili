function isBilibili(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && (parsed.hostname === 'bilibili.com' || parsed.hostname.endsWith('.bilibili.com'));
  } catch { return false; }
}

function isDouyinPage(url) {
  try {
    const { origin } = new URL(url);
    return origin === 'https://www.douyin.com' || origin === 'https://douyin.com';
  } catch { return false; }
}

function installDouyinTheme(theme) {
  const key = '__kilikiliDouyinTheme';
  if (window[key]) { window[key](theme); return; }
  let current = theme;
  let observed = [];
  const observer = new MutationObserver(apply);
  function apply() {
    const html = document.documentElement;
    const body = document.body;
    const root = document.getElementById('root');
    const wrapper = root?.querySelector(':scope > #dark, :scope > #light');
    const targets = [document, html, body, root, wrapper];
    if (targets.some((node, index) => node !== observed[index])) {
      observer.disconnect();
      observer.observe(document, { childList: true });
      if (html) observer.observe(html, { childList: true, attributes: true, attributeFilter: ['dark'] });
      if (body) observer.observe(body, { childList: true, attributes: true, attributeFilter: ['theme-mode'] });
      if (root) observer.observe(root, { childList: true });
      if (wrapper) observer.observe(wrapper, { attributes: true, attributeFilter: ['id'] });
      observed = targets;
    }
    if (html) {
      html.toggleAttribute('dark', current === 'dark');
      html.style.colorScheme = current;
    }
    if (body && body.getAttribute('theme-mode') !== current) body.setAttribute('theme-mode', current);
    if (wrapper && wrapper.id !== current) wrapper.id = current;
  }
  window[key] = next => { current = next; apply(); };
  apply();
}

// Run in the isolated preload world before the site's scripts and first paint.
function installWebTheme(theme) {
  const key = '__kilikiliWebTheme';
  if (window[key]) { window[key](theme); return; }
  let current = theme;
  let root;
  let head;
  let themeLink;
  let palettePending = false;
  let initializing = true;
  let domReady = document.readyState !== 'loading';
  const guard = document.createElement('style');
  guard.id = 'kilikili-theme-startup';
  function updateGuard() {
    const text = `html{background-color:${current === 'dark' ? '#17181a' : '#ffffff'}!important;color-scheme:${current}}` +
      (initializing ? 'body{visibility:hidden!important}' : '');
    if (guard.textContent !== text) guard.textContent = text;
  }
  function loaded() { palettePending = false; apply(); }
  function failed() { palettePending = false; initializing = false; apply(); }
  const linkObserver = new MutationObserver(() => apply());
  const headObserver = new MutationObserver(() => apply());
  const rootObserver = new MutationObserver(() => apply());
  const documentObserver = new MutationObserver(() => apply());
  function apply() {
    if (!document.documentElement) return;
    if (root !== document.documentElement) {
      root = document.documentElement;
      documentObserver.disconnect();
      rootObserver.disconnect();
      rootObserver.observe(root, { attributes: true, attributeFilter: ['class'], childList: true });
    }
    if (head !== document.head && document.head) {
      head = document.head;
      headObserver.disconnect();
      headObserver.observe(head, { childList: true });
    }
    if (!guard.isConnected) (head || root).appendChild(guard);
    const link = document.getElementById('__css-map__');
    if (themeLink !== link) {
      linkObserver.disconnect();
      themeLink?.removeEventListener('load', loaded);
      themeLink?.removeEventListener('error', failed);
      themeLink = link?.tagName === 'LINK' ? link : null;
      palettePending = Boolean(themeLink && !themeLink.sheet);
      if (themeLink) {
        linkObserver.observe(themeLink, { attributes: true, attributeFilter: ['href'] });
        themeLink.addEventListener('load', loaded);
        themeLink.addEventListener('error', failed);
      }
    }
    if (themeLink) {
      const href = `https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/${current}.css`;
      if (themeLink.href !== href) { palettePending = true; themeLink.href = href; }
    }
    if (!palettePending) {
      root.classList.toggle('bili_dark', current === 'dark');
      root.style.colorScheme = current;
      if (domReady) initializing = false;
    }
    updateGuard();
  }
  window[key] = next => { current = next; apply(); };
  documentObserver.observe(document, { childList: true });
  document.addEventListener('DOMContentLoaded', () => { domReady = true; apply(); }, { once: true });
  // A blocked CDN must not leave the entire page inaccessible indefinitely.
  const timeout = setTimeout(() => { initializing = false; updateGuard(); }, 8000);
  window.addEventListener('pagehide', () => clearTimeout(timeout), { once: true });
  apply();
}

if (typeof window !== 'undefined' && (isBilibili(location.href) || isDouyinPage(location.href))) {
  const install = isDouyinPage(location.href) ? installDouyinTheme : installWebTheme;
  const { ipcRenderer } = require('electron');
  const initial = ipcRenderer.sendSync('web-theme:initial');
  if (initial === 'light' || initial === 'dark') {
    install(initial);
    ipcRenderer.on('web-theme:changed', (_event, theme) => {
      if (theme === 'light' || theme === 'dark') install(theme);
    });
  }
}

module.exports = { installWebTheme, installDouyinTheme, isBilibili, isDouyinPage };
