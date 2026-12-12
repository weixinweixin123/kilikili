const { randomUUID } = require('node:crypto');
const { audioUrl } = require('./audio-download.cjs');

const SCHEME = 'kilikili-bilibili';

function createBilibiliAudioSource(fetch, { fallbackMs = 1500 } = {}) {
  let active;

  function clear() {
    active?.controller.abort();
    active = undefined;
  }

  function open(sources) {
    clear();
    const url = `${SCHEME}://audio/${randomUUID()}`;
    active = { url, sources: sources.map(audioUrl).filter(Boolean), controller: new AbortController() };
    return url;
  }

  async function handle(request) {
    const track = active;
    if (request.method !== 'GET' || track?.url !== request.url) return new Response(null, { status: 404 });
    const range = request.headers.get('range');
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return new Response(null, { status: 416 });
    const signal = AbortSignal.any([request.signal, track.controller.signal]);
    for (const [index, source] of track.sources.entries()) {
      if (signal.aborted) break;
      const attempt = new AbortController();
      const timeout = index < track.sources.length - 1 ? setTimeout(() => attempt.abort(), fallbackMs) : undefined;
      try {
        const response = await fetch(source, { credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, attempt.signal]),
          headers: { Referer: 'https://www.bilibili.com/', 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) } });
        clearTimeout(timeout);
        const type = response.headers.get('content-type')?.split(';')[0]?.trim();
        if (!signal.aborted && (response.status === 416 || [200, 206].includes(response.status) && response.body &&
            /^(?:audio\/mp4|video\/mp4|application\/(?:mp4|octet-stream))$/i.test(type || ''))) {
          const headers = new Headers({ 'Content-Type': 'audio/mp4', 'Cache-Control': 'no-store' });
          for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges']) {
            const value = response.headers.get(name);
            if (value !== null) headers.set(name, value);
          }
          return new Response(response.body, { status: response.status, headers });
        }
        await response.body?.cancel();
      } catch { /* Try the next CDN when this one is unavailable. */ }
      finally { clearTimeout(timeout); }
    }
    return new Response(null, { status: signal.aborted ? 404 : 502 });
  }

  return { open, handle, clear };
}

module.exports = { SCHEME, createBilibiliAudioSource };
