import { qqMusicLink } from './qqmusic.mjs';
import { isDouyinUrl } from './douyin.mjs';

export const BINDING_INTERVAL_MS = 10 * 60000;
export const BINDING_OPEN_REFRESH_MS = 60000;
export const MAX_BOUND_TRACKS = 10000;

export function incompleteBindingCollection(message = '远端歌单未完整读取，稍后会重新检查') {
  return Object.assign(new Error(message), { code: 'INCOMPLETE_BINDING_COLLECTION' });
}

/**
 * @typedef {{ id: string, name: string, tracks: import('./library.mjs').VideoTrack[], unavailable?: number, partial?: boolean, isCurrent?: () => boolean }} BindingCollection
 * @typedef {{ collection: BindingCollection, at: number, isCurrent?: () => boolean }} BindingCollectionSnapshot
 */

/** @param {BindingCollectionSnapshot | undefined} snapshot @param {number} lastCheckedAt */
export function recentBindingCollection(snapshot, lastCheckedAt, now = Date.now(), maxAge = 15_000) {
  if (!snapshot || snapshot.at < lastCheckedAt || now - snapshot.at > maxAge || snapshot.isCurrent?.() === false) return undefined;
  const { collection, isCurrent } = snapshot;
  if (collection.partial || collection.isCurrent?.() === false) return undefined;
  return isCurrent ? { ...collection, isCurrent: () => isCurrent() && (collection.isCurrent?.() ?? true) } : collection;
}

/** @param {BindingCollection} collection */
export function assertBindingCollectionCurrent(collection) {
  if (collection.isCurrent?.() === false) throw new Error('来源账号已变化，请重新检查新增');
}

/** @param {readonly {id: string, name: string}[]} folders */
export function douyinFolderLabels(folders) {
  const names = new Map();
  for (const { name } of folders) names.set(name, (names.get(name) ?? 0) + 1);
  return new Map(folders.map(({ id, name }) => [id, names.get(name) > 1 ? `${name} · ${id}` : name]));
}

/** Accept an ID or an exact official collection URL; never request a user-supplied host. */
export function bindingSourceId(provider, input) {
  if (!['netease', 'bilibili', 'qqmusic', 'douyin'].includes(provider) || typeof input !== 'string') return '';
  const value = input.trim();
  if (provider === 'douyin') {
    if (value === 'favorites' || /^favorites-[a-f0-9]{24}$/.test(value) || /^[1-9]\d{9,24}$/.test(value)) return value;
    if (!isDouyinUrl(value)) return '';
    const url = new URL(value);
    return /^\/user\/self\/?$/.test(url.pathname) &&
      url.searchParams.get('showTab') === 'favorite_collection' ? 'favorites' : '';
  }
  if (provider === 'qqmusic') {
    if (/^[1-9]\d{0,17}$/.test(value)) return value;
    const link = qqMusicLink(value);
    return link?.type === 'playlist' ? link.id : '';
  }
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
