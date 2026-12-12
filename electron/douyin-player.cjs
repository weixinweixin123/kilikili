const { setTimeout: wait } = require('node:timers/promises');

const isConnectionError = error => /\bERR_(?:INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|NETWORK_CHANGED|CONNECTION_[A-Z_]+|TIMED_OUT)\b/.test(
  String(error?.code ?? '') + ' ' + String(error?.message ?? '')
);

const expandedPlayerCSS = `
  html, body {
    overflow: hidden !important;
  }
  .xgplayer.video-container {
    position: fixed !important;
    inset: 0 !important;
    width: 100% !important;
    height: 100% !important;
    max-width: none !important;
    max-height: none !important;
    margin: 0 !important;
    z-index: 2147483647 !important;
    background: #000 !important;
  }
  .xgplayer.video-container video {
    width: 100% !important;
    height: 100% !important;
    object-fit: contain !important;
  }
`;

const readPlayer = metadataOnly => `(() => {
  const video = document.querySelector('video');
  const duration = Number.isFinite(video?.duration) && video.duration > 0 ? video.duration : 0;
  const title = document.querySelector('.video-info-container .video-desc')?.textContent?.trim();
  const metadataOnly = ${metadataOnly};
  if (metadataOnly ? !title : !video?.currentSrc || !duration) return null;
  return { page: location.href, ...(metadataOnly ? {} : { source: video.currentSrc }), duration, title,
    artist: document.querySelector('.video-info-container .video-title')?.textContent?.trim()?.replace(/^@\\s*/, ''),
    cover: video?.poster || navigator.mediaSession?.metadata?.artwork?.[0]?.src || '' };
})()`;

const readMissingVideo = `(() => {
  const prompt = document.querySelector('#douyin-right-container p[data-e2e="error-page"]');
  return { page: location.href, missing: prompt?.innerText.trim() === '你要观看的视频不存在' &&
    prompt.checkVisibility({ opacityProperty: true, visibilityProperty: true }) };
})()`;

function createDouyinPlayer({ BrowserWindow, session, douyin }) {
  const { canonicalDouyinUrl, douyinMediaUrl, douyinPlayerUrl, douyinPlayerVideo } = douyin;
  function openWindow(cancellation, matchesPage) {
    cancellation.throwIfAborted();
    const window = new BrowserWindow({ show: false,
      webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const wc = window.webContents;
    const close = () => {
      cancellation.removeEventListener('abort', close);
      if (!window.isDestroyed()) window.destroy();
    };
    cancellation.addEventListener('abort', close, { once: true });
    const intercept = (event, url) => {
      if (!matchesPage(event.url || url)) event.preventDefault();
    };
    wc.on('will-navigate', intercept);
    wc.on('will-redirect', intercept);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.setAudioMuted(true);
    wc.setUserAgent(wc.getUserAgent().replace(/\s(?:Electron|shengban|kilikili)\/\S+/gi, ''));
    return { wc, close };
  }

  async function readEmbed(input, signal, metadataOnly) {
    const canonical = canonicalDouyinUrl(input);
    if (!canonical) throw new Error('无效的抖音视频');
    const cancellation = AbortSignal.any([signal, AbortSignal.timeout(18000)]);
    const matchesPage = url => douyinPlayerVideo(url) === canonical;
    const { wc, close } = openWindow(cancellation, matchesPage);
    const script = readPlayer(metadataOnly);
    let status;
    wc.on('did-navigate', (_event, url, code) => { if (matchesPage(url)) status = code; });
    try {
      await wc.loadURL(douyinPlayerUrl(canonical)).catch(error => {
        if (![403, 404, 410, 429].includes(status)) throw error;
      });
      if (status === 404 || status === 410) throw new Error('抖音播放器未找到该视频', { cause: 'not-found' });
      if (status === 403) throw new Error('抖音暂时限制访问', { cause: 'restricted' });
      if (status === 429) throw new Error('抖音暂时限制访问', { cause: 'rate-limited' });
      while (!cancellation.aborted) {
        const result = await wc.executeJavaScript(script);
        if (matchesPage(result?.page) && matchesPage(wc.getURL()) &&
            (metadataOnly ? result.title : douyinMediaUrl(result.source))) return result;
        await wait(350, undefined, { signal: cancellation });
      }
    } catch (error) {
      if (cancellation.aborted) throw cancellation.reason;
      throw error;
    } finally {
      close();
    }
    throw cancellation.reason;
  }

  const resolve = (input, signal) => readEmbed(input, signal, false);
  const readMetadata = (input, signal) => readEmbed(input, signal, true);

  async function confirmMissing(input, isCurrent = () => true) {
    const canonical = canonicalDouyinUrl(input);
    if (!canonical || !isCurrent()) return false;
    const cancellation = AbortSignal.timeout(8500);
    const matchesPage = url => typeof url === 'string' && url.split(/[?#]/, 1)[0] === canonical;
    const { wc, close } = openWindow(cancellation, matchesPage);
    let failed = false;
    try {
      void wc.loadURL(canonical).catch(error => {
        failed = error.code !== 'ERR_ABORTED' && error.errno !== -3;
      });
      while (!failed && !cancellation.aborted && isCurrent()) {
        if (matchesPage(wc.getURL())) {
          const result = await wc.executeJavaScript(readMissingVideo).catch(() => null);
          if (result?.missing === true && isCurrent() && matchesPage(result.page) && matchesPage(wc.getURL())) return true;
        }
        await wait(250, undefined, { signal: cancellation });
      }
      return false;
    } catch { return false; }
    finally { close(); }
  }

  async function check(input) {
    const canonical = canonicalDouyinUrl(input);
    if (!canonical) return { status: 'unknown', reason: 'unverified' };
    try {
      await resolve(canonical, AbortSignal.timeout(10000));
      return { status: 'valid', reason: 'available' };
    } catch (error) {
      if (error?.cause === 'restricted' || error?.cause === 'rate-limited') return { status: 'unknown', reason: error.cause };
      if (isConnectionError(error)) return { status: 'unknown', reason: 'network' };
    }
    return await confirmMissing(canonical).catch(() => false)
      ? { status: 'invalid', reason: 'not-found' } : { status: 'unknown', reason: 'unverified' };
  }
  return { resolve, readMetadata, check, confirmMissing };
}

module.exports = { createDouyinPlayer, expandedPlayerCSS };
