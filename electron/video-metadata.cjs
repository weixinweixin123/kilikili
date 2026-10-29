function createVideoMetadataService({ canonicalVideoUrl, normalizeTrack, fetch: request = globalThis.fetch, now = Date.now }) {
  const cache = new Map();
  const pending = new Map();
  let tail = Promise.resolve();
  function get(input) {
    const url = canonicalVideoUrl(input);
    if (!url) return Promise.resolve(null);
    const cached = cache.get(url);
    if (cached && cached.until > now()) return Promise.resolve(cached.value);
    if (pending.has(url)) return pending.get(url);
    const task = tail.then(async () => {
      let value = null;
      try {
        const video = new URL(url);
        const id = video.pathname.split('/')[2];
        const endpoint = new URL('https://api.bilibili.com/x/web-interface/view');
        endpoint.searchParams.set(id.startsWith('BV') ? 'bvid' : 'aid', id.startsWith('BV') ? id : id.slice(2));
        const response = await request(endpoint.href, {
          credentials: 'include',
          headers: { Referer: 'https://www.bilibili.com/' },
          signal: AbortSignal.timeout(8000), redirect: 'error',
        });
        if (!response.ok) return null;
        const body = await response.json();
        const data = body?.data;
        if (body?.code !== 0 || !data || (id.startsWith('BV') ? data.bvid !== id : String(data.aid) !== id.slice(2))) return null;
        const page = Number(video.searchParams.get('p')) || 1;
        const part = data.pages?.find(item => item.page === page);
        if (page > 1 && !part) return null;
        const suffix = page > 1 ? `?p=${page}` : '';
        const aliases = [
          typeof data.bvid === 'string' ? `https://www.bilibili.com/video/${data.bvid}/${suffix}` : '',
          Number.isSafeInteger(data.aid) && data.aid > 0 ? `https://www.bilibili.com/video/av${data.aid}/${suffix}` : '',
        ];
        value = normalizeTrack({ url, aliases, title: page > 1 ? part.part || data.title : data.title,
          artist: data.owner?.name || '', cover: data.pic, duration: part?.duration || data.duration });
        return value;
      } catch { return null; }
      finally {
        cache.delete(url);
        cache.set(url, { value, until: now() + (value ? 3600000 : 60000) });
        if (cache.size > 600) cache.delete(cache.keys().next().value);
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    });
    pending.set(url, task);
    tail = task.then(() => {}, () => {});
    void task.finally(() => pending.delete(url));
    return task;
  }
  return { get };
}
function createVideoAvailabilityService({ canonicalVideoUrl, fetch: request = globalThis.fetch, delay = 200 }) {
  const pending = new Map();
  let tail = Promise.resolve();
  function check(input) {
    const url = canonicalVideoUrl(input);
    const unknown = reason => ({ status: 'unknown', reason });
    if (!url) return Promise.resolve(unknown('unverified'));
    if (pending.has(url)) return pending.get(url);
    // No success/failure cache: every cleanup is a fresh check with the current account.
    const task = tail.then(async () => {
      try {
        const video = new URL(url);
        const id = video.pathname.split('/')[2];
        const endpoint = new URL('https://api.bilibili.com/x/web-interface/view');
        endpoint.searchParams.set(id.startsWith('BV') ? 'bvid' : 'aid', id.startsWith('BV') ? id : id.slice(2));
        const response = await request(endpoint.href, {
          credentials: 'include', headers: { Referer: 'https://www.bilibili.com/' },
          signal: AbortSignal.timeout(8000), redirect: 'error',
        });
        if (!response.ok) return unknown(response.status === 429 || response.status === 412 ? 'rate-limited' : 'network');
        const body = await response.json();
        if (body?.code === -404) return { status: 'invalid', reason: 'not-found' };
        if ([-412, -799, -352].includes(body?.code)) return unknown('rate-limited');
        if (body?.code !== 0) return unknown('restricted');
        const data = body.data;
        if (!data || (id.startsWith('BV') ? data.bvid !== id : String(data.aid) !== id.slice(2))) return unknown('unverified');
        if (typeof data.state !== 'number' || data.state !== 0) return unknown('restricted');
        if (!Array.isArray(data.pages) || !data.pages.length ||
            data.pages.some(part => !Number.isSafeInteger(part?.page) || part.page < 1)) return unknown('unverified');
        const page = Number(video.searchParams.get('p')) || 1;
        return data.pages.some(part => part.page === page)
          ? { status: 'valid', reason: 'available' } : { status: 'invalid', reason: 'missing-part' };
      } catch { return unknown('network'); }
      finally { if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay)); }
    });
    pending.set(url, task);
    tail = task.then(() => {}, () => {});
    void task.finally(() => pending.delete(url));
    return task;
  }
  return { check };
}
module.exports = { createVideoMetadataService, createVideoAvailabilityService };
