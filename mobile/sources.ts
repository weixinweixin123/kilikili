import { canonicalTrackUrl, normalizeTrack, type VideoTrack } from '../shared/library.mjs';
import { neteaseSongId, neteaseTrack } from '../shared/netease.mjs';
import { prepareLyrics } from '../shared/lyrics.mjs';

export type Source = 'bilibili' | 'netease';

async function request(provider: Source, action: string, params: Record<string, string>) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20_000);
  const limited = () => new Error('平台暂时限制了请求，请稍后重试或粘贴歌曲链接。');
  try {
    const response = await fetch('/api/' + provider + '/' + action + '?' + new URLSearchParams(params),
      { signal: controller.signal });
    if ([412, 429].includes(response.status)) throw limited();
    if (!response.ok) throw new Error('暂时无法连接，请稍后重试。');
    const data = await response.json();
    if ([-412, -352, 429].includes(data.code)) throw limited();
    if (data.code !== (provider === 'bilibili' ? 0 : 200)) throw new Error('平台暂未返回可用内容。');
    return data;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('请求超时，请稍后重试。');
    if (error instanceof TypeError || error instanceof SyntaxError) throw new Error('暂时无法连接，请稍后重试。');
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

function bilibiliParts(input: string) {
  const url = new URL(input);
  const id = url.pathname.split('/')[2] ?? '';
  const query: Record<string, string> = id.startsWith('BV') ? { bvid: id } : { aid: id.slice(2) };
  return { id, query, page: Number(url.searchParams.get('p')) || 1 };
}

const tracksOnly = (track: VideoTrack | null): track is VideoTrack => Boolean(track);
const plainText = (input: string) => {
  const document = new DOMParser().parseFromString(input, 'text/html');
  return document.body.textContent || '';
};

async function trackFromLink(url: string): Promise<VideoTrack> {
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

export async function searchTracks(input: string, provider: Source): Promise<VideoTrack[]> {
  const link = canonicalTrackUrl(input);
  if (link && !link.startsWith('kilikili-local:')) return [await trackFromLink(link)];
  if (provider === 'netease') {
    const data = await request(provider, 'search', { s: input, type: '1', limit: '25' });
    return (data.result?.songs || []).map(neteaseTrack).filter(tracksOnly);
  }
  const { data } = await request(provider, 'search', { keyword: input, search_type: 'video', page: '1' });
  return (data?.result || []).filter((item: { bvid?: string }) => Boolean(item.bvid))
    .map((item: { bvid: string; title: string; author: string; pic: string }) =>
      normalizeTrack({ url: item.bvid, title: plainText(item.title), artist: item.author, cover: item.pic }))
    .filter(tracksOnly);
}

export function mediaUrl(track: VideoTrack) {
  const id = neteaseSongId(track.url);
  if (id) return '/media/netease?id=' + id;
  const video = bilibiliParts(track.url);
  return '/media/bilibili?' + new URLSearchParams({ ...video.query, p: String(video.page) });
}

export function sourceUrl(track: VideoTrack) {
  const id = neteaseSongId(track.url);
  return id ? 'https://music.163.com/song?id=' + id : track.url;
}

export async function lyricsFor(track: VideoTrack) {
  const id = neteaseSongId(track.url);
  if (!id) return { lines: [], plain: '' };
  const data = await request('netease', 'lyric', { id, lv: '1', tv: '1', rv: '1' });
  return prepareLyrics({ original: data.lrc?.lyric || '', translation: data.tlyric?.lyric || '', romanized: data.romalrc?.lyric || '' });
}
