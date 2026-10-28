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
        value = normalizeTrack({ url, title: page > 1 ? part.part || data.title : data.title,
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
module.exports = { createVideoMetadataService };
