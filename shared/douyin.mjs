const hosts = new Set(['www.douyin.com', 'douyin.com', 'v.douyin.com', 'm.douyin.com', 'www.iesdouyin.com']);
const videoId = /^[0-9]{10,25}$/;

/** @param {unknown} input */
export function isDouyinUrl(input) {
  if (typeof input !== 'string') return false;
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && hosts.has(url.hostname) && !url.username && !url.password && !url.port;
  } catch { return false; }
}

/** @param {string} previous @param {string} next */
export function leavesDouyinPage(previous, next) {
  if (!isDouyinUrl(previous)) return false;
  if (!isDouyinUrl(next)) return true;
  const collection = url => {
    const { pathname, searchParams } = new URL(url);
    return /^\/user\/[^/]+\/?$/.test(pathname) && searchParams.get('showTab') === 'favorite_collection';
  };
  return collection(previous) && !collection(next);
}

/** @param {unknown} input */
export function douyinShareUrl(input) {
  if (typeof input !== 'string') return '';
  const urls = input.trim().match(/https:\/\/[^\s<>"，。！、；（）【】]+/g) || [];
  return urls.map(url => url.replace(/[),.;!]+$/, '')).find(isDouyinUrl) || '';
}

/** @param {unknown} input */
export function canonicalDouyinUrl(input) {
  const link = douyinShareUrl(input);
  if (!link) return '';
  const url = new URL(link);
  if (url.hostname === 'v.douyin.com') return '';
  const direct = url.pathname.match(/^\/(?:share\/)?video\/([0-9]+)\/?$/)?.[1];
  const modal = /^\/(?:$|(?:search|user|jingxuan|recommend)(?:\/|$))/.test(url.pathname)
    ? url.searchParams.get('modal_id') : null;
  const id = direct ?? modal;
  return id && videoId.test(id) ? `https://www.douyin.com/video/${id}` : '';
}

/** @param {string} input */
export function douyinSourceUrl(input) {
  const link = douyinShareUrl(input);
  if (link) return canonicalDouyinUrl(link) || link;
  const query = input.trim().slice(0, 500);
  if (!query || /^https?:\/\//i.test(query)) throw new Error('请输入抖音搜索关键词或有效的抖音视频链接');
  return `https://www.douyin.com/search/${encodeURIComponent(query)}?type=video`;
}

/** @param {unknown} input */
export function douyinPlayerUrl(input) {
  const video = canonicalDouyinUrl(input);
  return video ? `https://open.douyin.com/player/video?vid=${video.split('/').at(-1)}&autoplay=0` : '';
}

/** @param {unknown} input */
export function douyinPlayerVideo(input) {
  if (typeof input !== 'string') return '';
  try {
    const url = new URL(input);
    const id = url.searchParams.get('vid') || '';
    return url.origin === 'https://open.douyin.com' && !url.username && !url.password &&
      url.pathname === '/player/video' && videoId.test(id) ? `https://www.douyin.com/video/${id}` : '';
  } catch { return ''; }
}

/** @param {unknown} input */
export function douyinMediaUrl(input) {
  if (typeof input !== 'string' || input.length > 16000) return '';
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      url.hostname.endsWith('.douyinvod.com') ? url.href : '';
  } catch { return ''; }
}

/** Resolve only official short links, with explicit redirect and time limits. */
export async function resolveDouyinVideo(input, fetch) {
  let url = douyinShareUrl(input);
  const signal = AbortSignal.timeout(8000);
  for (let attempt = 0; url && attempt < 5; attempt++) {
    const video = canonicalDouyinUrl(url);
    if (video) return video;
    if (new URL(url).hostname !== 'v.douyin.com') break;
    const response = await fetch(url, { redirect: 'manual', credentials: 'omit', signal });
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    const next = new URL(location, url).href;
    if (!isDouyinUrl(next)) break;
    url = next;
  }
  throw new Error('未能识别抖音视频，请复制视频详情页的链接后重试');
}

/** @param {unknown} input */
export function douyinCover(input) {
  if (typeof input !== 'string' || input.length > 2000) return '';
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      /\.(?:douyinpic\.com|douyincdn\.com|byteimg\.com)$/.test(url.hostname) ? url.href : '';
  } catch { return ''; }
}
