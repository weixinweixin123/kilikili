import { canonicalTrackUrl, normalizeTrack, type VideoTrack } from '../shared/library.mjs';
import { canonicalDouyinUrl, douyinShareUrl } from '../shared/douyin.mjs';
import { neteaseId, neteaseSongId, neteaseTrack } from '../shared/netease.mjs';
import { bindingSourceId, MAX_BOUND_TRACKS } from '../shared/playlist-bindings.mjs';
import { prepareLyrics } from '../shared/lyrics.mjs';
import { isReadableQQMusicDirectory, preferQQMusicPlaylist, qqMusicCollection, qqMusicLink, qqMusicMetadata, qqMusicPlaylistCover, qqMusicSongId, readQQMusicDirectoryPages, readQQMusicLyrics, readQQMusicPlaylistPages } from '../shared/qqmusic.mjs';
import { listDouyinCollections, readDouyinCollection, readDouyinCollectionsAccount } from './douyin-collections';

export type Source = 'bilibili' | 'douyin' | 'netease' | 'qqmusic';

export async function readQQLink(input: string) {
  const link = qqMusicLink(input);
  if (link?.type !== 'short') return link;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch('/api/qqmusic/resolve?' + new URLSearchParams({ code: link.id, host: new URL(link.url).host }),
      { signal: controller.signal });
    const resolved = response.ok ? qqMusicLink(await response.text()) : null;
    if (resolved && resolved.type !== 'short') return resolved;
  } catch { /* Report a consistent error for the short-link request. */ }
  finally { window.clearTimeout(timer); }
  throw new Error('无法解析 QQ 音乐分享链接');
}

export async function resolveBindingSource(provider: Source, input: string) {
  const id = bindingSourceId(provider, input);
  if (provider === 'douyin' && id === 'favorites') {
    const { favorites, signedIn } = readDouyinCollectionsAccount();
    if (favorites?.startsWith('favorites-')) return bindingSourceId('douyin', favorites);
    if (signedIn === false) throw new Error('请先登录抖音');
    const { folders } = await listDouyinCollections();
    return folders.find(folder => folder.id.startsWith('favorites-'))?.id ?? '';
  }
  if (id || provider !== 'qqmusic') return id;
  const link = await readQQLink(input);
  return link?.type === 'playlist' ? link.id : '';
}

export class QQMusicLoginExpired extends Error {
  constructor() { super('QQ 音乐登录已失效，请重新登录'); }
}

class SourceRequestLimited extends Error {
  constructor() { super('平台暂时限制了请求，请稍后重试或粘贴歌曲链接。'); }
}

async function withRequestTimeout<T>(milliseconds: number, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), milliseconds);
  try { return await run(controller.signal); }
  finally { window.clearTimeout(timer); }
}

async function request(provider: Exclude<Source, 'douyin'>, action: string, params: Record<string, string>, signal?: AbortSignal) {
  const controller = signal ? undefined : new AbortController();
  const timer = controller && window.setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch('/api/' + provider + '/' + action + '?' + new URLSearchParams(params),
      { signal: signal ?? controller?.signal });
    if ([412, 429].includes(response.status) || provider === 'qqmusic' && response.status === 403) throw new SourceRequestLimited();
    if (provider === 'qqmusic' && response.status === 401) throw new QQMusicLoginExpired();
    if (!response.ok) throw new Error('暂时无法连接，请稍后重试。');
    const data = await response.json();
    if ([-412, -352, 429].includes(data.code)) throw new SourceRequestLimited();
    if (data.code !== (provider === 'netease' ? 200 : 0)) throw new Error('平台暂未返回可用内容。');
    return data;
  } catch (error) {
    if (error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name)) throw new Error('请求超时，请稍后重试。');
    if (error instanceof TypeError || error instanceof SyntaxError) throw new Error('暂时无法连接，请稍后重试。');
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export type QQAccountPlaylistEntry = { id: string; name: string; count?: number; dir: number; cover?: string };

export async function readQQAccount() {
  const { accountId } = await request('qqmusic', 'account', {});
  if (typeof accountId !== 'string' || accountId && !/^[1-9]\d{0,17}$/.test(accountId)) throw new Error('QQ 音乐账号响应无效');
  return accountId;
}

export async function readQQAccountDirectory(account: string) {
  const items = new Map<string, QQAccountPlaylistEntry>();
  for (const [kind, size] of [['created', 100], ['collected', 50]] as const) {
    const entries = await readQQMusicDirectoryPages<QQAccountPlaylistEntry>(size, async offset => {
      const result = await request('qqmusic', 'account-directory', { account, kind, offset: String(offset) });
      if (result.accountId !== account || !Array.isArray(result.items) || result.items.length > size) {
        throw new Error('QQ 音乐歌单目录未完整读取');
      }
      return { total: result.total, received: result.received, items: result.items };
    });
    for (const { id, name, count, dir, cover } of entries) {
      if (items.has(id)) continue;
      items.set(id, { id, name: typeof name === 'string' && name.trim().slice(0, 80) || 'QQ 音乐歌单',
        count: count !== undefined && Number.isSafeInteger(count) && count >= 0 ? count : undefined,
        dir: kind === 'created' && isReadableQQMusicDirectory(dir) ? dir : 0, cover: qqMusicPlaylistCover(cover) });
    }
  }
  return [...items.values()];
}

type QQPlaylistSource = Pick<QQAccountPlaylistEntry, 'id'> & Partial<Omit<QQAccountPlaylistEntry, 'id'>>;

export async function readQQAccountPlaylist(account: string, entry: QQPlaylistSource, isStale?: (trackCount: number) => boolean) {
  const read = (dir?: number) => {
    const params = { account, id: entry.id, ...(dir ? { dir: String(dir) } : {}) };
    return withRequestTimeout(45_000, signal => readQQMusicPlaylistPages(entry.id, MAX_BOUND_TRACKS, async offset => {
      const page = await request('qqmusic', 'account-playlist', { ...params, offset: String(offset) }, signal);
      const returnedDir = page?.list?.data?.dirinfo?.dirid;
      return entry.dir && returnedDir != null && Number(returnedDir) !== entry.dir ? null : page;
    }));
  };
  const behind = (count: number) => (entry.count !== undefined && count < entry.count) || Boolean(isStale?.(count));
  const recover = (error: unknown) => {
    if (error instanceof QQMusicLoginExpired || error instanceof SourceRequestLimited) throw error;
    return null;
  };
  let result = entry.dir ? await read(entry.dir).catch(recover) : null;
  if (!result || result.partial || behind(result.tracks.length)) {
    const byId = result?.tracks.length ? await read().catch(recover) : await read();
    result = preferQQMusicPlaylist(result, byId, behind);
  }
  if (result && (result.partial || behind(result.tracks.length)) && entry.count !== undefined) {
    const data = await withRequestTimeout(12_000, signal =>
      request('qqmusic', 'playlist', { id: entry.id }, signal)).catch(recover);
    const returnedDir = data?.cdlist?.[0]?.dirid;
    if (!entry.dir || returnedDir == null || Number(returnedDir) === entry.dir) {
      result = preferQQMusicPlaylist(result, qqMusicCollection(data, entry.id), behind);
    }
  }
  if (!result || (!result.tracks.length && entry.count)) throw new Error('QQ 音乐歌单未完整读取，请稍后重试');
  const tracks = qqTracks(result.tracks);
  if (tracks.length !== result.tracks.length) throw new Error('QQ 音乐歌单曲目数据不完整');
  return { id: 'qqmusic-' + entry.id, name: entry.name ?? result.name, tracks,
    ...(result.partial || behind(tracks.length) ? { partial: true } : {}) };
}

export async function readQQPublicPlaylist(id: string) {
  let list: ReturnType<typeof qqMusicCollection> = null;
  let failure: unknown;
  try {
    const data = await withRequestTimeout(12_000, signal => request('qqmusic', 'playlist', { id }, signal));
    list = qqMusicCollection(data, id);
  } catch (error) {
    failure = error;
  }
  if (list && (!list.partial || list.tracks.length >= MAX_BOUND_TRACKS)) {
    return normalizeQQPlaylist(id, list);
  }
  try {
    const full = await withRequestTimeout(45_000, signal => readQQMusicPlaylistPages(id, MAX_BOUND_TRACKS, offset =>
      request('qqmusic', 'playlist-page', { id, offset: String(offset) }, signal)));
    list = preferQQMusicPlaylist(list, full);
  } catch (error) {
    failure ??= error;
  }
  if (list) return normalizeQQPlaylist(id, list);
  throw failure ?? new Error('无法读取 QQ 音乐歌单，请确认歌单已公开');
}

function normalizeQQPlaylist(id: string, list: NonNullable<ReturnType<typeof qqMusicCollection>>) {
  const tracks = qqTracks(list.tracks.slice(0, MAX_BOUND_TRACKS));
  return { id: 'qqmusic-' + id, name: list.name, tracks, partial: list.partial || tracks.length !== list.tracks.length };
}

export async function readBoundCollection(provider: Exclude<Source, 'qqmusic'>, id: string):
  Promise<{ id: string; name: string; tracks: VideoTrack[]; unavailable?: number }> {
  if (provider === 'douyin') return readDouyinCollection(id);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 25_000);
  try {
    return await fetchBoundCollection(provider, id, controller.signal);
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchBoundCollection(provider: Exclude<Source, 'douyin' | 'qqmusic'>, id: string, signal: AbortSignal) {
  if (provider === 'netease') {
    const { playlist } = await request(provider, 'playlist', { id }, signal);
    const ids: string[] | undefined = Array.isArray(playlist?.trackIds) ? playlist.trackIds.map((row: { id: unknown }) => neteaseId(row?.id)) : undefined;
    if (neteaseId(playlist?.id) !== id || !ids || ids.length !== playlist.trackCount || ids.some(value => !value) || ids.length > MAX_BOUND_TRACKS) {
      throw new Error('网易云歌单数据不完整或超过 10000 首');
    }
    const tracks: VideoTrack[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      const result = await request(provider, 'batch-detail', { ids: batch.join(',') }, signal);
      if (!Array.isArray(result.songs)) throw new Error('网易云歌单曲目读取失败');
      const songs = new Map<string, VideoTrack>();
      for (const row of result.songs) {
        const track = neteaseTrack(row);
        if (track) songs.set(neteaseSongId(track.url), track);
      }
      for (const songId of batch) {
        const track = songs.get(songId);
        if (track) tracks.push(track);
      }
    }
    return { id, name: String(playlist.name || '网易云歌单'), tracks, unavailable: ids.length - tracks.length };
  }
  const tracks = new Map<string, VideoTrack>();
  const seen = new Set<string>();
  const unavailable = new Set<string>();
  for (let page = 1; page <= 500; page++) {
    const { data } = await request(provider, 'collection', { id, page: String(page) }, signal);
    const total = data?.info?.media_count;
    const rows = data?.medias;
    if (String(data?.info?.id) !== id || !Number.isInteger(total) || total < 0 || total > MAX_BOUND_TRACKS ||
        typeof data.has_more !== 'boolean' || !(Array.isArray(rows) || rows === null && !data.has_more)) {
      throw new Error('B站收藏夹数据不完整或超过 10000 项');
    }
    const before = seen.size;
    for (const row of rows ?? []) {
      const key = `${row?.type}:${row?.id}`;
      seen.add(key);
      const track = row?.type === 2 && row.title !== '已失效视频' && /^BV[a-zA-Z0-9]{10}$/.test(row.bvid)
        ? normalizeTrack({ url: row.bvid, title: row.title, artist: row.upper?.name, duration: row.duration, cover: row.cover }) : null;
      if (track) tracks.set(track.url, track);
      else unavailable.add(key);
    }
    if (!data.has_more && seen.size >= total) {
      return { id, name: String(data.info.title || 'B站收藏夹'), tracks: [...tracks.values()], unavailable: unavailable.size };
    }
    if (!data.has_more || seen.size === before) break;
  }
  throw new Error('B站收藏夹未完整读取');
}

function bilibiliParts(input: string) {
  const url = new URL(input);
  const id = url.pathname.split('/')[2] ?? '';
  const query: Record<string, string> = id.startsWith('BV') ? { bvid: id } : { aid: id.slice(2) };
  return { id, query, page: Number(url.searchParams.get('p')) || 1 };
}

const tracksOnly = (track: VideoTrack | null): track is VideoTrack => Boolean(track);
const qqTracks = (rows: unknown[]) => [...new Map(rows.map(normalizeTrack).filter(tracksOnly).map(track => [track.url, track])).values()];
const plainText = (input: string) => {
  const document = new DOMParser().parseFromString(input, 'text/html');
  return document.body.textContent || '';
};

let pendingDouyinMetadata: { id: string; finish(json: string): void } | undefined;
window.kilikiliDouyinMetadata = (id, json) => {
  if (pendingDouyinMetadata?.id === id) pendingDouyinMetadata.finish(json);
};

function douyinTrackFromLink(url: string) {
  const bridge = window.KilikiliAndroid;
  const fallback = normalizeTrack({ url })!;
  if (!bridge?.readDouyinMetadata) return Promise.resolve(fallback);
  pendingDouyinMetadata?.finish('');
  return new Promise<VideoTrack>(resolve => {
    const id = crypto.randomUUID();
    const finish = (json: string) => {
      clearTimeout(timer);
      pendingDouyinMetadata = undefined;
      try {
        const metadata = json ? JSON.parse(json) : null;
        resolve(normalizeTrack({ ...metadata, url }) ?? fallback);
      } catch { resolve(fallback); }
    };
    const timer = window.setTimeout(() => finish(''), 10000);
    pendingDouyinMetadata = { id, finish };
    try { bridge.readDouyinMetadata?.(id, url.split('/').at(-1)!); }
    catch { finish(''); }
  });
}

async function trackFromLink(url: string): Promise<VideoTrack> {
  const douyin = canonicalDouyinUrl(url);
  if (douyin) return douyinTrackFromLink(douyin);
  const netease = neteaseSongId(url);
  if (netease) {
    const data = await request('netease', 'detail', { ids: '[' + netease + ']' });
    const track = neteaseTrack(data.songs?.[0]);
    if (track) return track as VideoTrack;
  } else {
    const { id, query, page } = bilibiliParts(url);
    const { data } = await request('bilibili', 'detail', query);
    const part = data?.pages?.find((item: { page: number }) => item.page === page);
    if ((id.startsWith('BV') ? data?.bvid === id : String(data?.aid) === id.slice(2)) && part) {
      const suffix = page > 1 ? "?p=" + page : "";
      const canonical = canonicalTrackUrl(`https://www.bilibili.com/video/${data.bvid}/${suffix}`) || url;
      const alias = canonicalTrackUrl(`https://www.bilibili.com/video/av${data.aid}/${suffix}`);
      const track = normalizeTrack({ url: canonical, aliases: [alias, url], title: page > 1 ? part.part : data.title, artist: data.owner?.name,
        cover: data.pic, duration: part.duration });
      if (track) return track;
    }
  }
  throw new Error('找不到这首歌，请检查链接。');
}

export async function searchTracks(input: string, provider: Source, page = 1): Promise<{
  tracks: VideoTrack[]; collection?: { id: string; name: string }; partial?: boolean; hasMore?: boolean;
}> {
  const qqLink = await readQQLink(input);
  if (qqLink?.type === 'song') {
    const result = await request('qqmusic', 'detail', { id: qqLink.id });
    const track = normalizeTrack(qqMusicMetadata(result.data?.[0]));
    if (!track || qqMusicSongId(track.url) !== qqLink.id) throw new Error('找不到这首 QQ 音乐歌曲');
    return { tracks: [track] };
  }
  if (qqLink?.type === 'playlist') {
    const { id, name, tracks, partial } = await readQQPublicPlaylist(qqLink.id);
    return { tracks, collection: { id, name }, partial };
  }
  const link = canonicalTrackUrl(input);
  if (link && !link.startsWith('kilikili-local:')) return { tracks: [await trackFromLink(link)] };
  const share = douyinShareUrl(input);
  if (share && new URL(share).hostname === 'v.douyin.com' && window.KilikiliAndroid) {
    const url = await withRequestTimeout(20_000, async signal => {
      const response = await fetch('/api/douyin/resolve?' + new URLSearchParams({ url: share }), { signal });
      return response.ok && canonicalDouyinUrl(await response.text());
    });
    if (!url) throw new Error('抖音分享链接暂时无法解析，可以粘贴视频详情页链接。');
    return { tracks: [await trackFromLink(url)] };
  }
  if (provider === 'douyin') return { tracks: await searchDouyinTracks(input) };
  if (provider === 'qqmusic') {
    const { data } = await request(provider, 'search', { keyword: input.slice(0, 250), page: String(page) });
    const rows = Array.isArray(data?.song?.list) ? data.song.list : [];
    return { tracks: qqTracks(rows.map(qqMusicMetadata)), hasMore: page < 100 && rows.length > 0 && Number(data.song.totalnum) > page * 30 };
  }
  if (provider === 'netease') {
    const data = await request(provider, 'search', { s: input, type: '1', limit: '25' });
    return { tracks: (data.result?.songs || []).map(neteaseTrack).filter(tracksOnly) };
  }
  const { data } = await request(provider, 'search', { keyword: input, search_type: 'video', page: '1' });
  return { tracks: (data?.result || []).filter((item: { bvid?: string }) => Boolean(item.bvid))
    .map((item: { bvid: string; title: string; author: string; pic: string }) =>
      normalizeTrack({ url: item.bvid, title: plainText(item.title), artist: item.author, cover: item.pic }))
    .filter(tracksOnly) };
}

function searchDouyinTracks(keyword: string) {
  const bridge = window.KilikiliAndroid;
  if (!bridge?.searchDouyin) return Promise.reject(new Error('可打开抖音搜索查看结果'));
  const id = crypto.randomUUID();
  return new Promise<VideoTrack[]>((resolve, reject) => {
    const finish = (json: string, error: string) => {
      window.clearTimeout(timer);
      delete window.kilikiliDouyinSearch;
      if (error) { reject(new Error(error)); return; }
      try {
        const rows: unknown = JSON.parse(json);
        if (!Array.isArray(rows)) throw new Error();
        const tracks = new Map<string, VideoTrack>();
        for (const row of rows.slice(0, 30)) {
          const track = normalizeTrack(row);
          if (track && canonicalDouyinUrl(track.url) && !tracks.has(track.url)) tracks.set(track.url, track);
        }
        resolve([...tracks.values()]);
      } catch { reject(new Error('抖音搜索结果读取失败，可打开抖音搜索')); }
    };
    const timer = window.setTimeout(() => finish('', '读取抖音搜索结果超时，可打开抖音搜索'), 15_000);
    window.kilikiliDouyinSearch = (request, json, error) => { if (request === id) finish(json, error); };
    try { bridge.searchDouyin?.(id, keyword.slice(0, 500)); }
    catch { finish('', '抖音搜索暂时不可用，可打开抖音搜索'); }
  });
}

export function mediaUrl(track: VideoTrack) {
  const douyin = canonicalDouyinUrl(track.url);
  if (douyin) return '/media/douyin?id=' + douyin.split('/').at(-1);
  const qq = qqMusicSongId(track.url);
  if (qq) return '/media/qqmusic?id=' + qq;
  const id = neteaseSongId(track.url);
  if (id) return '/media/netease?id=' + id;
  const video = bilibiliParts(track.url);
  return '/media/bilibili?' + new URLSearchParams({ ...video.query, p: String(video.page) });
}

type DouyinMediaStatus = 'available' | 'missing' | 'unknown';
let pendingDouyin: { request: string; finish(status: DouyinMediaStatus): void } | undefined;
window.kilikiliDouyinMedia = (request, available, missing) => {
  if (pendingDouyin?.request === request) pendingDouyin.finish(available ? 'available' : missing ? 'missing' : 'unknown');
};

export function prepareDouyinMedia(track: VideoTrack) {
  const url = canonicalDouyinUrl(track.url);
  const bridge = window.KilikiliAndroid;
  const id = url.split('/').at(-1);
  if (!id || !bridge?.resolveDouyinMedia) return Promise.resolve<DouyinMediaStatus>('unknown');
  pendingDouyin?.finish('unknown');
  return new Promise<DouyinMediaStatus>(resolve => {
    const request = crypto.randomUUID();
    const finish = (status: DouyinMediaStatus) => {
      clearTimeout(timer);
      if (pendingDouyin?.request === request) pendingDouyin = undefined;
      resolve(status);
    };
    const timer = window.setTimeout(() => finish('unknown'), 27000);
    pendingDouyin = { request, finish };
    try { bridge.resolveDouyinMedia?.(request, id); } catch { finish('unknown'); }
  });
}

export function sourceUrl(track: VideoTrack) {
  const id = neteaseSongId(track.url);
  return id ? 'https://music.163.com/song?id=' + id : track.url;
}

export async function lyricsFor(track: VideoTrack) {
  const qq = qqMusicSongId(track.url);
  if (qq) {
    const data = await request('qqmusic', 'lyric', { id: qq });
    return prepareLyrics(readQQMusicLyrics(data));
  }
  const id = neteaseSongId(track.url);
  if (!id) return { lines: [], plain: '' };
  const data = await request('netease', 'lyric', { id, lv: '1', tv: '1', rv: '1' });
  return prepareLyrics({ original: data.lrc?.lyric || '', translation: data.tlyric?.lyric || '', romanized: data.romalrc?.lyric || '' });
}
