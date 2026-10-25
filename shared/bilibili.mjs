export function isBilibiliUrl(input) {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' &&
      (url.hostname === 'bilibili.com' || url.hostname.endsWith('.bilibili.com') || url.hostname === 'b23.tv') &&
      !url.username && !url.password && (!url.port || url.port === '443');
  } catch {
    return false;
  }
}

export function sourceUrl(input, accompaniment = true) {
  const value = String(input).trim().slice(0, 500);
  if (!value) throw new Error('请输入歌名或 B 站视频链接');
  const bv = value.match(/^BV[0-9a-zA-Z]{10}$/);
  if (bv) return `https://www.bilibili.com/video/${bv[0]}/`;
  if (/^https?:\/\//i.test(value)) {
    if (!isBilibiliUrl(value)) throw new Error('这里只支持 HTTPS 的 B 站链接');
    return value;
  }
  const query = accompaniment && !/伴奏|instrumental|karaoke/i.test(value) ? `${value} 伴奏 动态歌词` : value;
  return `https://search.bilibili.com/all?${new URLSearchParams({ keyword: query })}`;
}

export function songQuery(title) {
  const quoted = title.match(/[《「]([^》」]+)[》」]/);
  if (quoted) return quoted[1].trim();
  return title
    .replace(/[_-]\s*哔哩哔哩.*$/u, '')
    .replace(/[\[【][^\]】]*[\]】]/gu, ' ')
    .replace(/(?:动态歌词|无损音质|高品质|高音质|纯伴奏|伴奏|原版|原调|带歌词|完整版|卡拉OK|KTV|4K|1080P)/giu, ' ')
    .replace(/[（(]\s*[)）]/gu, ' ')
    .replace(/[-—–|｜]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

export function formatTime(value) {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export function rankLyrics(records, query, duration = 0) {
  const normalize = (value) => value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  const target = normalize(query);
  return records.filter((r) => r && typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim())
    .map((r) => {
      const name = normalize(String(r.trackName || ''));
      const artist = normalize(String(r.artistName || ''));
      const exact = target === name || target === artist + name || target === name + artist;
      const nameMatch = name.length > 0 && (target.includes(name) || name.includes(target));
      const gap = duration > 0 && Number.isFinite(r.duration) ? Math.abs(r.duration - duration) : Infinity;
      return { ...r, score: (exact ? 100 : nameMatch ? 50 : 0) + (gap < 4 ? 30 : gap < 12 ? 10 : 0), confident: exact && gap < 4 };
    })
    .sort((a, b) => b.score - a.score);
}
