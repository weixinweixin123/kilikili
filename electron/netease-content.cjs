const schema = import('../shared/netease.mjs');
const cacheTools = import('../shared/metadata-page-cache.mjs');
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const decimal = value => typeof value === 'string' && /^[1-9]\d{0,29}$/.test(value) ? value
  : Number.isSafeInteger(value) && value > 0 ? String(value) : '';

function createNeteaseContent({ call }) {
  let generation = 0;
  const caches = cacheTools.then(({ createMetadataPageCache }) => ({
    lyrics: createMetadataPageCache({ maxPages: 20 }),
    comments: createMetadataPageCache({ maxPages: 60, ttlMs: 30000 }),
  }));
  const pending = new Set();
  function clear() {
    generation++;
    void caches.then(values => Object.values(values).forEach(cache => cache.clear()));
  }
  async function cached(kind, key, refresh, loader) {
    const revision = generation;
    const cache = (await caches)[kind];
    if (revision !== generation) throw new Error('网易云账号已变更，请重新打开');
    const entry = cache.peek(key);
    if (!refresh && entry?.fresh) return entry.value;
    if (pending.size >= 16) throw new Error('网易云内容加载中，请稍后重试');
    const task = cache.load(key, async () => {
      const value = await loader();
      if (revision !== generation) throw new Error('网易云账号已变更，请重新打开');
      return value;
    });
    pending.add(task);
    try { return await task; } finally { pending.delete(task); }
  }
  async function lyrics(url, refresh = false) {
    const { neteaseSongId } = await schema;
    const id = neteaseSongId(url);
    if (!id || typeof refresh !== 'boolean') throw new Error('无效的网易云歌词请求');
    return cached('lyrics', id, refresh, async () => {
      const body = await call('lyric', { id });
      const fields = [body.lrc?.lyric, body.tlyric?.lyric, body.romalrc?.lyric];
      if (fields.some(value => value !== undefined && (typeof value !== 'string' || value.length > 200000))) {
        throw new Error('网易云歌词数据异常，请稍后重试');
      }
      return { original: fields[0] || '', translation: fields[1] || '', romanized: fields[2] || '',
        instrumental: body.nolyric === true };
    });
  }
  async function comments(input) {
    const { neteaseSongId, neteaseCover } = await schema;
    const id = neteaseSongId(input?.url);
    const page = input?.page ?? 1, sort = input?.sort ?? 'hot', cursor = input?.cursor ?? 0;
    const root = input?.root === undefined ? '' : decimal(input.root);
    if (!id || !Number.isSafeInteger(page) || page < 1 || page > 10000 || !['hot', 'new'].includes(sort) ||
      !Number.isSafeInteger(cursor) || cursor < 0 || cursor > 8640000000000000 ||
      input?.root !== undefined && !root || input?.refresh !== undefined && typeof input.refresh !== 'boolean' ||
      page > 1 && (root || sort === 'new') && !cursor) throw new Error('无效的网易云评论请求');
    const normalize = (item, preview = true) => {
      const commentId = decimal(item?.commentId);
      if (!commentId || typeof item.content !== 'string') return null;
      const replies = preview && Array.isArray(item.showFloorComment?.comments)
        ? item.showFloorComment.comments.slice(0, 3).map(value => normalize(value, false)).filter(Boolean) : [];
      return { id: commentId, author: text(item.user?.nickname, 100) || '网易云用户',
        avatar: neteaseCover(item.user?.avatarUrl), message: text(item.content, 12000),
        created: Math.floor(count(item.time) / 1000), likes: count(item.likedCount),
        replyCount: count(item.replyCount ?? item.showFloorComment?.replyCount),
        emotes: [], replies, pinned: false };
    };
    return cached('comments', JSON.stringify([id, root, sort, page, cursor]), input?.refresh === true, async () => {
      const body = root
        ? await call('comment_floor', { id, type: 0, parentCommentId: root, time: cursor || -1, limit: 20 })
        : await call('comment_new', { id, type: 0, pageNo: page, pageSize: 20, sortType: sort === 'hot' ? 2 : 3, cursor });
      const data = body.data;
      if (!data || !Array.isArray(data.comments) || typeof data.hasMore !== 'boolean') {
        throw new Error('网易云暂时未返回评论，请稍后重试');
      }
      const seen = new Set();
      const raw = data.comments.slice(0, 20);
      const items = raw.map(item => normalize(item)).filter(item => item && !seen.has(item.id) && seen.add(item.id));
      const nextCursor = count(root ? data.time ?? raw.at(-1)?.time : raw.at(-1)?.time);
      return { items, page, total: count(data.totalCount), nextCursor,
        hasMore: items.length > 0 && data.hasMore && (sort === 'hot' && !root || nextCursor > 0 && nextCursor !== cursor) };
    });
  }
  return { lyrics, comments, clear };
}
module.exports = { createNeteaseContent };
