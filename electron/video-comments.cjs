function createVideoCommentsService({ canonicalVideoUrl, videoCover, fetch: request = globalThis.fetch, now = Date.now }) {
  const identities = new Map();
  const pages = new Map();
  const pending = new Map();
  let tail = Promise.resolve();
  const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const decimal = value => typeof value === 'string' && /^[1-9]\d{0,29}$/.test(value) ? value
    : Number.isSafeInteger(value) && value > 0 ? String(value) : '';
  function remember(cache, key, value, ttl, limit) {
    cache.delete(key);
    cache.set(key, { value, until: now() + ttl });
    if (cache.size > limit) cache.delete(cache.keys().next().value);
    return value;
  }
  async function getJson(endpoint) {
    let response;
    try {
      response = await request(endpoint.href, {
        credentials: 'include', headers: { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(10000), redirect: 'error',
      });
    } catch { throw new Error('评论加载失败，请检查网络后重试'); }
    if (!response.ok) throw new Error([412, 429].includes(response.status)
      ? 'B站请求过于频繁，请稍后重试' : '评论加载失败，请检查网络后重试');
    let body;
    try { body = await response.json(); } catch { throw new Error('评论加载失败，请稍后重试'); }
    if (body?.code === 12002) throw new Error('该视频的评论区已关闭');
    if ([-412, -799, -352].includes(body?.code)) throw new Error('B站暂时限制了评论请求，请稍后重试');
    if (body?.code === -101) throw new Error('请先在B站网页中登录后重试');
    if (body?.code !== 0 || !body.data || typeof body.data !== 'object') throw new Error('暂时无法读取该视频的评论');
    return body.data;
  }
  async function resolve(url) {
    const id = new URL(url).pathname.split('/')[2];
    const cached = identities.get(id);
    if (cached?.until > now()) return cached.value;
    const endpoint = new URL('https://api.bilibili.com/x/web-interface/view');
    endpoint.searchParams.set(id.startsWith('BV') ? 'bvid' : 'aid', id.startsWith('BV') ? id : id.slice(2));
    const data = await getJson(endpoint);
    const aid = decimal(data.aid);
    if (!aid || (id.startsWith('BV') ? data.bvid !== id : aid !== id.slice(2))) throw new Error('无法确认评论所属的视频');
    return remember(identities, id, aid, 3600000, 200);
  }
  function normalize(item, preview = true) {
    const id = decimal(item?.rpid_str) || decimal(item?.rpid);
    if (!id || !item?.content || typeof item.content.message !== 'string') return null;
    const emotes = Object.entries(item.content.emote || {}).slice(0, 100).flatMap(([label, value]) => {
      const url = videoCover(value?.url);
      return url && label.length <= 50 ? [{ text: label, url }] : [];
    });
    return {
      id, author: text(item.member?.uname, 100) || 'B站用户', avatar: videoCover(item.member?.avatar),
      message: text(item.content.message, 12000), created: count(item.ctime), likes: count(item.like),
      replyCount: count(item.rcount ?? item.count), emotes,
      replies: preview && Array.isArray(item.replies) ? item.replies.slice(0, 3).map(reply => normalize(reply, false)).filter(Boolean) : [],
      pinned: false,
    };
  }
  function get(input) {
    const url = canonicalVideoUrl(input?.url);
    const page = input?.page ?? 1;
    const sort = input?.sort ?? 'hot';
    const cursor = input?.cursor ?? 0;
    const root = input?.root === undefined ? '' : decimal(input.root);
    if (!url || !Number.isSafeInteger(page) || page < 1 || page > 10000 ||
        !['hot', 'new'].includes(sort) || !Number.isSafeInteger(cursor) || cursor < 0 ||
        (input?.root !== undefined && !root)) {
      return Promise.reject(new Error('无效的评论请求'));
    }
    const key = `${new URL(url).pathname}:${sort}:${root}:${page}:${cursor}`;
    const cached = pages.get(key);
    if (!input.refresh && cached?.until > now()) return Promise.resolve(cached.value);
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 16) return Promise.reject(new Error('评论加载中，请稍后再试'));
    const task = tail.then(async () => {
      try {
        const aid = await resolve(url);
        const endpoint = new URL(`https://api.bilibili.com/x/v2/reply/${root ? 'reply' : 'main'}`);
        endpoint.searchParams.set('type', '1');
        endpoint.searchParams.set('oid', aid);
        endpoint.searchParams.set('ps', '20');
        if (root) {
          endpoint.searchParams.set('root', root);
          endpoint.searchParams.set('pn', String(page));
        } else {
          endpoint.searchParams.set('mode', sort === 'hot' ? '3' : '2');
          endpoint.searchParams.set('next', String(cursor));
        }
        const data = await getJson(endpoint);
        if (root ? !data.page || data.page.num !== page || !Number.isSafeInteger(data.page.size) || data.page.size < 1
          : !data.cursor || data.cursor.mode !== (sort === 'hot' ? 3 : 2) ||
            typeof data.cursor.is_end !== 'boolean' || !Number.isSafeInteger(data.cursor.next) || data.cursor.next < 0) {
          throw new Error('B站暂时未返回评论，请稍后重试');
        }
        const replies = Array.isArray(data.replies) ? data.replies.slice(0, 20).map(item => normalize(item)).filter(Boolean) : [];
        const pinned = !root && page === 1 ? [data.upper?.top, data.top?.upper, data.top?.admin,
          ...(Array.isArray(data.top_replies) ? data.top_replies.slice(0, 3) : [])]
          .map(item => normalize(item)).filter(Boolean).map(item => ({ ...item, pinned: true })) : [];
        const seen = new Set();
        const items = [...pinned, ...replies].filter(item => !seen.has(item.id) && seen.add(item.id));
        const total = count(root ? data.page.count : data.cursor.all_count);
        const hasMore = replies.length > 0 && (root ? page * data.page.size < total : !data.cursor.is_end && data.cursor.next !== cursor);
        return remember(pages, key, { items, page, total, hasMore, nextCursor: root ? undefined : data.cursor.next }, 30000, 60);
      } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError) {
          throw new Error('评论加载失败，请检查网络后重试');
        }
        throw error;
      }
    });
    pending.set(key, task);
    tail = task.then(() => {}, () => {});
    void task.then(() => pending.delete(key), () => pending.delete(key));
    return task;
  }
  return { get };
}
module.exports = { createVideoCommentsService };
