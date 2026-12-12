function loadSourcePage(contents, url, isCurrent, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, loaded = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      contents.removeListener('did-start-navigation', started);
      contents.removeListener('did-finish-load', loadedPage);
      contents.removeListener('did-stop-loading', stopped);
      contents.removeListener('destroyed', destroyed);
      if (error) reject(error);
      else resolve(loaded && isCurrent());
    };
    const started = (_event, _url, _inPlace, isMainFrame) => {
      if (isMainFrame && !isCurrent()) finish();
    };
    const loadedPage = () => finish(null, true);
    const stopped = () => finish();
    const destroyed = () => finish();
    const timeout = timeoutMs ? setTimeout(() => finish(), timeoutMs) : undefined;
    contents.on('did-start-navigation', started);
    contents.on('did-finish-load', loadedPage);
    contents.on('did-stop-loading', stopped);
    contents.on('destroyed', destroyed);
    try {
      void contents.loadURL(url).then(() => finish(null, true)).catch(error => {
        if (settled) return;
        if (!isCurrent()) { finish(); return; }
        // A superseded navigation can reject the latest loadURL promise, too.
        // Its abort does not mean the current page stopped loading.
        if (error.code === 'ERR_ABORTED' || error.errno === -3) return;
        finish(error);
      });
    } catch (error) { finish(error); }
  });
}

module.exports = { loadSourcePage };
