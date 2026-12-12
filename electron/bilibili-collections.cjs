const library = import('../shared/library.mjs');
const sources = import('../shared/playlist-bindings.mjs');

function createBilibiliCollections({ fetch: request, account, delay = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const decimal = value => /^[1-9]\d{0,16}$/.test(String(value)) ? String(value) : '';
  async function get(path, parameters) {
    const url = new URL(path, 'https://api.bilibili.com');
    for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, String(value));
    let response;
    try {
      response = await request(url.href, { credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' } });
    } catch (cause) {
      // Preserve the network error for retry classification without showing it in the UI.
      throw new Error('B站收藏夹连接失败，请稍后重试', { cause });
    }
    if (!response.ok) {
      const message = [412, 429].includes(response.status) ? 'B站暂时限制了收藏夹请求，请稍后重试' : 'B站收藏夹暂不可用';
      throw Object.assign(new Error(message), { httpStatus: response.status });
    }
    let body;
    try { body = await response.json(); } catch { throw new Error('B站收藏夹返回数据异常'); }
    if (body?.code === -101) throw new Error('请先在设置中的账号控制登录B站');
    if ([-412, -799, -352].includes(body?.code)) throw new Error('B站暂时限制了收藏夹请求，请稍后重试');
    if (body?.code !== 0 || !body.data) throw new Error('B站收藏夹无法访问，请确认收藏夹存在且当前账号有权限');
    return body.data;
  }
  return {
    async list() {
      const state = await account();
      const id = decimal(state.profile?.id);
      if (!id) throw new Error('请先在设置中的账号控制登录B站');
      const data = await get('/x/v3/fav/folder/created/list-all', { up_mid: id });
      if (!Array.isArray(data.list) && data.count !== 0) throw new Error('B站收藏夹目录返回数据异常');
      if ((data.list?.length || 0) > 1000) throw new Error('收藏夹数量过多，请粘贴需要绑定的收藏夹链接');
      return (data.list || []).flatMap(item => decimal(item.id) ? [{ id: decimal(item.id), name: String(item.title || 'B站收藏夹').slice(0, 100), count: Math.max(0, Number(item.media_count) || 0) }] : []);
    },
    async read(input) {
      const { bindingSourceId, incompleteBindingCollection, MAX_BOUND_TRACKS } = await sources;
      const id = bindingSourceId('bilibili', input);
      if (!id) throw new Error('请输入有效的B站收藏夹链接或 ID');
      const { normalizeTrack } = await library;
      const tracks = new Map(), seen = new Set();
      let name = '', unavailable = 0;
      for (let page = 1; page <= 500; page++) {
        const data = await get('/x/v3/fav/resource/list', { media_id: id, pn: page, ps: 20, order: 'mtime', type: 0, platform: 'web' });
        if (decimal(data.info?.id) !== id || !Number.isInteger(data.info?.media_count) || data.info.media_count < 0 ||
            typeof data.has_more !== 'boolean' || !(data.medias === null && !data.has_more || Array.isArray(data.medias))) {
          throw new Error('B站收藏夹分页返回异常，本次未导入');
        }
        if (data.info.media_count > MAX_BOUND_TRACKS) throw new Error('收藏夹超过 10000 项，请整理后重试');
        if (page === 1) name = String(data.info.title || 'B站收藏夹').slice(0, 100);
        let fresh = 0;
        for (const item of data.medias || []) {
          const identity = `${item.type}:${item.id}`;
          if (seen.has(identity)) continue;
          seen.add(identity); fresh++;
          const url = typeof item.bvid === 'string' && /^BV[a-zA-Z0-9]{10}$/.test(item.bvid) ? item.bvid : '';
          const track = item.type === 2 && url && item.title !== '已失效视频' && normalizeTrack({ url, title: item.title,
            artist: item.upper?.name, duration: item.duration, cover: item.cover });
          if (track) tracks.set(track.url, track); else unavailable++;
        }
        if (seen.size > MAX_BOUND_TRACKS) throw new Error('收藏夹超过 10000 项，请整理后重试');
        if (!data.has_more) {
          if (seen.size < data.info.media_count) throw incompleteBindingCollection('B站收藏夹未完整读取，稍后会重新检查');
          return { id, name, tracks: [...tracks.values()], unavailable };
        }
        if (!fresh) throw incompleteBindingCollection('B站收藏夹分页没有新内容，稍后会重新检查');
        await delay(250);
      }
      throw new Error('B站收藏夹分页过多，本次未导入');
    },
  };
}
module.exports = { createBilibiliCollections };
