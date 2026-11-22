export const BINDING_INTERVAL_MS = 10 * 60000;
export const MAX_BOUND_TRACKS = 10000;

/** Accept an ID or an exact official collection URL; never request a user-supplied host. */
export function bindingSourceId(provider, input) {
  if (!['netease', 'bilibili'].includes(provider) || typeof input !== 'string') return '';
  const value = input.trim();
  const valid = id => typeof id === 'string' && /^[1-9]\d{0,16}$/.test(id) ? id : '';
  if (valid(value)) return value;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    if (provider === 'netease' && ['music.163.com', 'y.music.163.com'].includes(url.hostname)) {
      const target = url.hash.startsWith('#/') ? new URL(url.hash.slice(1), url.origin) : url;
      return /^\/(?:m\/)?playlist\/?$/.test(target.pathname) ? valid(target.searchParams.get('id')) : '';
    }
    if (provider === 'bilibili' && ['space.bilibili.com', 'www.bilibili.com', 'bilibili.com'].includes(url.hostname)) {
      if (/^\/\d+\/favlist\/?$/.test(url.pathname)) return valid(url.searchParams.get('fid'));
      return valid(/^\/medialist\/detail\/ml(\d+)\/?$/.exec(url.pathname)?.[1]);
    }
  } catch { /* Invalid source. */ }
  return '';
}
