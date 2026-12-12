const { randomUUID } = require('node:crypto');
const cacheTools = import('../shared/metadata-page-cache.mjs');

const SCHEME = 'kilikili-qqmusic';
const HOME = 'https://y.qq.com/';
const REFERER = { Referer: HOME };
const API = 'https://c.y.qq.com';
const MAX_AVAILABILITY_BATCH = 50;
const redirectCodes = [301, 302, 303, 307, 308];
const commentAvatarHosts = new Set(['y.gtimg.cn', 'pic6.y.qq.com', 'wx.qlogo.cn', 'thirdwx.qlogo.cn', 'thirdqq.qlogo.cn']);
const commentId = /^1![\w.!*-]{1,250}$/;
const LOGIN_EXPIRED = 1000;

function loginExpiredError() {
  const error = new Error('QQ 音乐登录已失效，请重新登录');
  error.code = LOGIN_EXPIRED;
  return error;
}

function commentAvatar(input) {
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        commentAvatarHosts.has(url.hostname)) return url.href;
  } catch { /* A missing avatar uses the default icon. */ }
  return '';
}

const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

function qqComment(row) {
  return {
    id: row.CmId, author: typeof row.Nick === 'string' && row.Nick || 'QQ 音乐用户',
    avatar: commentAvatar(row.Avatar), message: typeof row.Content === 'string' ? row.Content : '',
    likes: count(row.PraiseNum), created: count(row.PubTime), replyCount: count(row.ReplyCnt),
    pinned: false, replies: [], emotes: [],
  };
}

function cdnUrl(input) {
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
        !(url.hostname === 'aqqmusic.tc.qq.com' || url.hostname.endsWith('.stream.qqmusic.qq.com') ||
          url.hostname.endsWith('.music.tc.qq.com'))) return null;
    url.protocol = 'https:';
    return url;
  } catch { return null; }
}

function audioCandidates(data, item) {
  const media = item?.purl;
  if (typeof media !== 'string' || !/^(?:C\d{3}[A-Za-z0-9]+\.m4a|M\d{3}[A-Za-z0-9]+\.mp3)(?:\?[^\s#]*)?$/i.test(media)) return [];
  if (!Array.isArray(data.sip)) return [];
  return [...new Set(data.sip.slice(0, 8).map(cdnUrl).filter(Boolean).map(base => new URL(media, base).href))];
}

function createQQMusic({ fetch, fetchAccount = fetch, accountId = async () => '', links, normalizeTrack, maxTracks }) {
  let active, lyricsCache;
  const request = (url, options) => fetch(url, { credentials: 'omit', redirect: 'manual',
    signal: AbortSignal.timeout(12000), ...options, headers: { ...REFERER, ...options?.headers } });
  const json = async (url, authenticated = false, parse, signal = AbortSignal.timeout(12000)) => {
    const response = authenticated ? await fetchAccount(url, { credentials: 'include', redirect: 'error',
      signal, headers: REFERER }) : await request(url, { signal });
    if ([403, 429].includes(response.status)) throw new Error('QQ 音乐暂时限制了请求，请稍后重试');
    if (!response.ok) throw Object.assign(new Error('QQ 音乐暂时无法连接，请稍后重试'), { httpStatus: response.status });
    return parse ? JSON.parse(await response.text(), parse) : response.json();
  };
  const normalized = rows => [...new Map(rows.map(row => normalizeTrack(row))
    .filter(Boolean).map(track => [track.url, track])).values()].slice(0, maxTracks);

  async function lookupPlaylist(id, owner, includeReferences = false, isStale) {
    if (!links.qqMusicPlaylistUrl('qqmusic-' + id)) throw new Error('无效的 QQ 音乐歌单');
    const { accountId: uin, dirId } = owner ?? {};
    const signedIn = /^[1-9]\d{0,17}$/.test(uin);
    const owned = signedIn && links.isReadableQQMusicDirectory(dirId);
    let list, failure;
    if (includeReferences && !owned) {
      throw new Error('只能读取当前 QQ 音乐账号自建歌单或「我喜欢」的曲目编号');
    }
    if (!signedIn) {
      try {
        const query = new URLSearchParams({ type: '1', json: '1', utf8: '1', onlysong: '0', disstid: id, format: 'json' });
        const result = await json(API + '/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?' + query, true,
          (key, value, context) => key === 'disstid' && typeof value === 'number' ? context.source : value);
        list = links.qqMusicCollection(result, id);
      } catch (error) { failure = error; }
    }

    const timeout = AbortSignal.timeout(45000);
    const readPages = byDirectory => links.readQQMusicPlaylistPages(id, maxTracks, async offset => {
      const playlist = byDirectory ? { dirid: dirId, optype: 3 } : { disstid: JSON.rawJSON(id), enc_host_uin: '' };
      const data = { comm: { ct: 24, cv: 0, ...(signedIn ? { uin } : {}) }, list: {
        module: 'music.srfDissInfo.aiDissInfo', method: 'uniform_get_Dissinfo',
        param: { ...playlist, tag: 1, userinfo: 1, orderlist: 1, song_begin: offset, song_num: 100, onlysonglist: 0 },
      } };
      const page = await json('https://u.y.qq.com/cgi-bin/musicu.fcg?' + new URLSearchParams({ format: 'json', data: JSON.stringify(data) }), true,
        (key, value, context) => key === 'id' && typeof value === 'number' && !Number.isSafeInteger(value) ? context.source : value,
        AbortSignal.any([timeout, AbortSignal.timeout(12000)]));
      if (signedIn && (page?.code === LOGIN_EXPIRED || page?.list?.code === LOGIN_EXPIRED)) throw loginExpiredError();
      const returnedDirectory = page?.list?.data?.dirinfo?.dirid;
      // The exact-ID endpoint can omit dirid. The page reader still checks the playlist ID on every page.
      if (owned && (byDirectory || returnedDirectory != null) && Number(returnedDirectory) !== dirId) return null;
      return page;
    }, includeReferences).catch(error => {
      if (error.code === LOGIN_EXPIRED) throw error;
      failure = error;
      return null;
    });
    if (!list || list.partial && list.tracks.length < maxTracks) {
      let full = owned ? await readPages(true) : null;
      if (!includeReferences && (!full || isStale?.(full.tracks.length))) {
        const byId = await readPages(false);
        if (byId && (!full || !isStale?.(byId.tracks.length))) full = byId;
      }
      if (full) list = full;
    }
    if (!list) throw failure ?? new Error('无法读取 QQ 音乐歌单，请确认歌单权限或重新登录');
    const tracks = normalized(list.tracks);
    const partial = list.partial || list.tracks.length > maxTracks || (signedIn && tracks.length !== list.tracks.length);
    return { id: 'qqmusic-' + id, name: list.name, tracks, partial,
      ...(includeReferences && !partial ? { songReferences: list.songReferences } : {}) };
  }

  async function resolveLink(input) {
    if (typeof input !== 'string' || input.length > 1000 || !input.trim()) throw new Error('请输入歌曲、歌手或 QQ 音乐分享链接');
    let link = links.qqMusicLink(input);
    for (let step = 0; step < 5 && link?.type === 'short'; step++) {
      const response = await request(link.url);
      const location = response.headers.get('location');
      await response.body?.cancel();
      link = location && redirectCodes.includes(response.status) ? links.qqMusicLink(new URL(location, link.url).href) : null;
      if (!link) throw new Error('无法解析 QQ 音乐分享链接');
    }
    if (link?.type === 'short') throw new Error('无法解析 QQ 音乐分享链接');
    return link;
  }

  const readSongDetail = (mid, authenticated = false) => json(API + '/v8/fcg-bin/fcg_play_single_song.fcg?' +
    new URLSearchParams({ songmid: mid, format: 'json' }), authenticated);

  async function songDetail(mid) {
    const data = await readSongDetail(mid);
    const row = data?.data?.[0];
    if (data?.code !== 0 || (row?.mid ?? row?.songmid) !== mid) throw new Error('找不到这首 QQ 音乐歌曲');
    return row;
  }

  async function trackReference(input) {
    const link = await resolveLink(input);
    if (link?.type !== 'song') throw new Error('请选择 QQ 音乐歌曲或粘贴单曲分享链接');
    const reference = links.qqMusicTrackReference(await songDetail(link.id));
    if (!reference) throw new Error('QQ 音乐未返回可编辑的歌曲编号');
    return { url: links.qqMusicSongUrl(link.id), ...reference };
  }

  async function lookup(input, page = 1, openPlaylist = lookupPlaylist) {
    const link = await resolveLink(input);
    if (link?.type === 'song') {
      const tracks = normalized([links.qqMusicMetadata(await songDetail(link.id))]);
      if (!tracks.length) throw new Error('找不到这首 QQ 音乐歌曲');
      return { id: 'qqmusic-search', name: 'QQ 音乐', tracks };
    }
    if (link?.type === 'playlist') return openPlaylist(link.id);
    const p = Number.isInteger(page) && page > 0 && page <= 100 ? page : 1;
    const pageSize = links.QQ_MUSIC_SEARCH_PAGE_SIZE;
    const query = new URLSearchParams({ w: input.trim().slice(0, 250), format: 'json', n: String(pageSize), p: String(p) });
    const result = await json(API + '/soso/fcgi-bin/client_search_cp?' + query);
    if (result?.code !== 0) throw new Error('QQ 音乐搜索暂时不可用，请稍后重试');
    const songs = result?.data?.song;
    const rows = Array.isArray(songs?.list) ? songs.list : [];
    return { id: 'qqmusic-search', name: 'QQ 音乐搜索结果', tracks: normalized(rows.map(links.qqMusicMetadata)),
      page: p, hasMore: p < 100 && rows.length > 0 && Number(songs.totalnum) > p * pageSize };
  }

  async function lyrics(url, refresh = false) {
    const id = links.qqMusicSongId(url);
    if (!id || typeof refresh !== 'boolean') throw new Error('无效的 QQ 音乐歌词请求');
    const { createMetadataPageCache } = await cacheTools;
    const cache = lyricsCache ??= createMetadataPageCache();
    const entry = cache.peek(id);
    if (!refresh && entry?.fresh) return entry.value;
    const query = new URLSearchParams({ songmid: id, format: 'json', nobase64: '1' });
    return cache.load(id, async () => links.readQQMusicLyrics(await json(API + '/lyric/fcgi-bin/fcg_query_lyric_new.fcg?' + query)));
  }

  async function comments(input) {
    const mid = links.qqMusicSongId(input?.url);
    if (!mid) throw new Error('无效的 QQ 音乐歌曲');
    const { root, sort, cursor } = input;
    const page = Number.isSafeInteger(input.page) && input.page > 0 && input.page <= 1000 ? input.page : 1;
    if (root !== undefined && (typeof root !== 'string' || !commentId.test(root))) throw new Error('无效的 QQ 音乐评论');
    const sequence = page > 1 && typeof cursor === 'string' && /^\d{1,30}(?::\d{1,30})?$/.test(cursor)
      ? cursor.split(':') : [];
    if (page > 1 && !sequence[0]) throw new Error('请从第一页重新加载评论');

    let method, param;
    const pagination = { LastCommentSeqNo: sequence[0] ?? '', PageSize: 20, PageNum: page - 1, PicEnable: 1 };
    if (root) {
      method = 'GetReplyCommentList';
      param = { RootCmId: root, LastRankScore: sequence[1] ?? '', RankType: 1, ...pagination };
    } else {
      const { songId } = await trackReference(input.url);
      const song = { BizType: 1, BizId: String(songId), ...pagination };
      method = sort === 'new' ? 'GetNewCommentList' : 'GetHotCommentList';
      param = sort === 'new' ? { ...song, FromCommentId: '', WithHot: 0, LastTotal: 0, LastTotalVer: '0' }
        : { ...song, HotType: 1, WithAirborne: 0 };
    }
    const data = { comm: { ct: 24, cv: 0 }, req: { module: 'music.globalComment.CommentRead', method, param } };
    const result = await json('https://u.y.qq.com/cgi-bin/musicu.fcg?' + new URLSearchParams({ data: JSON.stringify(data) }));
    const list = result?.req?.data?.CommentList;
    if (result?.code !== 0 || result?.req?.code !== 0 || !Array.isArray(list?.Comments)) {
      throw new Error('QQ 音乐评论暂时无法读取，请稍后重试');
    }
    const last = list.Comments.at(-1);
    const seq = last?.SeqNo;
    const score = last?.RankScore;
    const hasMore = page < 1000 && list.HasMore === 1 && typeof seq === 'string' && /^\d{1,30}$/.test(seq) &&
      (!root || typeof score === 'string' && /^\d{1,30}$/.test(score));
    const items = new Map(list.Comments.filter(row => typeof row?.CmId === 'string' && commentId.test(row.CmId))
      .map(row => [row.CmId, qqComment(row)]));
    return {
      items: [...items.values()], page, hasMore,
      total: count(root ? list.Total : result.req.data.TotalCmNum),
      ...(hasMore ? { nextCursor: root ? `${seq}:${score}` : seq } : {}),
    };
  }

  async function requestAudio(ids, uin) {
    const data = { comm: { uin: uin || 0, format: 'json', ct: 24, cv: 0 }, req: {
      module: 'vkey.GetVkeyServer', method: 'CgiGetVkey',
      param: { guid: '5194827610', songmid: ids, songtype: ids.map(() => 0), uin: uin || '0', loginflag: uin ? 1 : 0, platform: '20' },
    } };
    const result = await json('https://u.y.qq.com/cgi-bin/musicu.fcg?' + new URLSearchParams({ data: JSON.stringify(data) }), Boolean(uin));
    if (result?.code !== 0 || result?.req?.code !== 0) throw new Error('QQ 音乐播放服务暂不可用，请稍后重试');
    return result.req.data;
  }

  async function inspectAudio(ids) {
    const account = await accountId();
    const uin = /^[1-9]\d{0,17}$/.test(account) ? account : '';
    const data = await requestAudio(ids, uin);
    const rows = new Map();
    for (const row of Array.isArray(data?.midurlinfo) ? data.midurlinfo : []) {
      if (typeof row?.songmid === 'string') rows.set(row.songmid, rows.has(row.songmid) ? null : row);
    }
    const results = [];
    for (let offset = 0; offset < ids.length; offset += 6) {
      const batch = await Promise.all(ids.slice(offset, offset + 6).map(async id => {
        const row = rows.get(id);
        const sources = audioCandidates(data, row);
        if (sources.length) return { sources, status: 'valid', reason: 'available' };
        if (row?.purl === '') {
          if (row.result === 104003) return { sources, status: 'unknown', reason: 'qqmusic-restricted' };
          if (row.result === 101404) {
            const detail = await readSongDetail(id, Boolean(uin)).catch(() => null);
            if (detail?.code === 0 && Array.isArray(detail.data) && detail.data.length === 0) {
              return { sources, status: 'invalid', reason: 'qqmusic-not-found' };
            }
          }
        }
        return { sources, status: 'unknown', reason: 'unverified' };
      }));
      results.push(...batch);
    }
    if (await accountId() !== account) throw new Error('QQ 音乐账号已变化，请重试');
    return results;
  }

  async function resolvePlayback(id) {
    return (await inspectAudio([id]))[0];
  }

  async function checkTracks(urls) {
    if (!Array.isArray(urls) || !urls.length || urls.length > MAX_AVAILABILITY_BATCH) {
      throw new Error(`请选择 1–${MAX_AVAILABILITY_BATCH} 首 QQ 音乐歌曲`);
    }
    const ids = urls.map(url => typeof url === 'string' && url.length <= 1000 ? links.qqMusicSongId(url) : '');
    if (ids.some(id => !id)) throw new Error('请选择有效的 QQ 音乐歌曲');
    const results = await inspectAudio(ids);
    return results.map(({ status, reason }, index) => ({ url: links.qqMusicSongUrl(ids[index]), status, reason }));
  }

  function open(sources) {
    const url = `${SCHEME}://audio/${randomUUID()}`;
    active = { url, sources };
    return url;
  }

  async function handle(request) {
    const track = active;
    if (request.method !== 'GET' || track?.url !== request.url) return new Response(null, { status: 404 });
    const range = request.headers.get('range');
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return new Response(null, { status: 416 });
    for (const source of track.sources) {
      let url = cdnUrl(source);
      try {
        for (let step = 0; url && step < 5 && active === track; step++) {
          const response = await fetch(url.href, { credentials: 'omit', redirect: 'manual',
            signal: request.signal, headers: { ...REFERER, 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) } });
          const contentType = response.headers.get('content-type')?.split(';')[0]?.toLowerCase();
          if (response.status === 416 || [200, 206].includes(response.status) &&
              /^(?:audio\/[\w.+-]+|video\/mp4|application\/(?:mp4|octet-stream))$/.test(contentType || '')) {
            const headers = new Headers({ 'Content-Type': contentType?.startsWith('audio/') ? contentType :
              url.pathname.endsWith('.mp3') ? 'audio/mpeg' : 'audio/mp4', 'Cache-Control': 'no-store' });
            for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges']) {
              const value = response.headers.get(name);
              if (value !== null) headers.set(name, value);
            }
            return new Response(response.body, { status: response.status, headers });
          }
          const location = response.headers.get('location');
          await response.body?.cancel();
          url = location && redirectCodes.includes(response.status) ? cdnUrl(new URL(location, url).href) : null;
        }
      } catch { if (request.signal.aborted) break; }
    }
    return new Response(null, { status: 502 });
  }

  return { lookup, lookupPlaylist, resolveLink, lyrics, comments, resolvePlayback, checkTracks, open, handle,
    trackReference, clear: () => { active = undefined; } };
}

module.exports = { SCHEME, createQQMusic, LOGIN_EXPIRED, loginExpiredError };
