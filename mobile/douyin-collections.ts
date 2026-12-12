import { normalizeTrack, type VideoTrack } from '../shared/library.mjs';
import { bindingSourceId, MAX_BOUND_TRACKS } from '../shared/playlist-bindings.mjs';
import { canonicalDouyinUrl } from '../shared/douyin.mjs';

export interface DouyinCollectionsBridge {
  douyinSignedIn?(): boolean;
  douyinFavoritesId?(): string;
  douyinCollectionSession?(): number;
  openDouyinCollections?(): void;
  logoutDouyin?(): void;
  readDouyinCollections?(request: string, source: string): void;
}

export function readDouyinCollectionsAccount() {
  const bridge = window.KilikiliAndroid;
  const favorites = bridge?.douyinFavoritesId?.();
  return { favorites, signedIn: favorites === undefined ? bridge?.douyinSignedIn?.() : Boolean(favorites) };
}

export function douyinBindingUnavailable(sourceId: string, account: ReturnType<typeof readDouyinCollectionsAccount>) {
  if (!window.KilikiliAndroid?.readDouyinCollections || account.signedIn === false) return '可在抖音登录设备上检查新增';
  if (sourceId.startsWith('favorites-') && account.favorites && account.favorites !== sourceId) return '登录绑定时的抖音账号后继续更新';
  return '';
}

type Reply = { folders?: unknown; id?: unknown; name?: unknown; tracks?: unknown; unavailable?: unknown };
export type DouyinFolder = { id: string; name: string; count?: number };
const pending = new Map<string, (value: string, error: string) => void>();
const pendingSources = new Map<string, { result: Promise<Reply>; isCurrent: () => boolean }>();
let accountRevision = 0;
const accountChangedError = '抖音账号已变化，请重新读取';
window.addEventListener('kilikilidouyinaccountchange', () => {
  accountRevision++;
  for (const finish of pending.values()) finish('', accountChangedError);
});
window.addEventListener('kilikilidouyinbrowseclosed', () => {
  // The open directory read may predate changes made in the browser.
  pendingSources.delete('');
});

export function guardDouyinSession(account = readDouyinCollectionsAccount()) {
  const revision = accountRevision;
  const version = window.KilikiliAndroid?.douyinCollectionSession?.();
  return () => {
    if (revision !== accountRevision || version !== window.KilikiliAndroid?.douyinCollectionSession?.()) return false;
    const current = readDouyinCollectionsAccount();
    return current.favorites === account.favorites && current.signedIn === account.signedIn;
  };
}
// Native reads are serialized. This fallback covers one active read and up to five queued reads.
const BRIDGE_TIMEOUT_MS = 37 * 60_000;
declare global {
  interface Window {
    kilikiliDouyinCollections(request: string, value: string, error: string): void;
  }
}
window.kilikiliDouyinCollections = (request, value, error) => pending.get(request)?.(value, error);

function read(source: string, isCurrent: () => boolean): Promise<Reply> {
  const bridge = window.KilikiliAndroid;
  if (!bridge?.readDouyinCollections) return Promise.reject(new Error('请使用新版安卓应用读取抖音收藏'));
  const existing = pendingSources.get(source);
  if (existing?.isCurrent()) return existing.result;
  const result = new Promise<Reply>((resolve, reject) => {
    const request = crypto.randomUUID();
    const timeout = window.setTimeout(() => finish('', '读取抖音收藏超时，请稍后重试'), BRIDGE_TIMEOUT_MS);
    function finish(value: string, error: string) {
      window.clearTimeout(timeout);
      pending.delete(request);
      if (error || !isCurrent()) { reject(new Error(error || accountChangedError)); return; }
      try { resolve(JSON.parse(value)); }
      catch { reject(new Error('抖音收藏夹响应无效')); }
    }
    pending.set(request, finish);
    try { bridge.readDouyinCollections!(request, source); }
    catch { finish('', '无法打开抖音收藏夹'); }
  }).finally(() => {
    if (pendingSources.get(source)?.result === result) pendingSources.delete(source);
  });
  pendingSources.set(source, { result, isCurrent });
  return result;
}

export async function listDouyinCollections() {
  const account = readDouyinCollectionsAccount();
  const isCurrent = guardDouyinSession(account);
  const { folders } = await read('', isCurrent);
  if (!isCurrent()) throw new Error(accountChangedError);
  if (!Array.isArray(folders) || folders.length > 10001) throw new Error('抖音收藏夹列表无效');
  const result: DouyinFolder[] = [];
  for (const row of folders) {
    const id = bindingSourceId('douyin', row?.id);
    if (!id || id === 'favorites' || typeof row?.name !== 'string' || !row.name.trim()) continue;
    const count = typeof row.count === 'number' && Number.isSafeInteger(row.count) && row.count >= 0 ? row.count : undefined;
    result.push({ id, name: row.name.slice(0, 100), count });
  }
  result.sort((a, b) => Number(b.id.startsWith('favorites-')) - Number(a.id.startsWith('favorites-')));
  return { folders: result, isCurrent, account };
}

export async function readDouyinCollection(id: string) {
  const isCurrent = guardDouyinSession();
  const result = await read(id, isCurrent);
  if (result.id !== id || !Array.isArray(result.tracks) || result.tracks.length > MAX_BOUND_TRACKS) {
    throw new Error('抖音收藏夹响应无效');
  }
  const tracks = new Map<string, VideoTrack>();
  for (const row of result.tracks) {
    const track = normalizeTrack(row);
    if (!track || !canonicalDouyinUrl(track.url)) throw new Error('抖音收藏夹包含无效的视频');
    tracks.set(track.url, track);
  }
  const unavailable = result.unavailable ?? 0;
  if (typeof unavailable !== 'number' || !Number.isInteger(unavailable) || unavailable < 0 ||
      unavailable + result.tracks.length > MAX_BOUND_TRACKS) throw new Error('抖音收藏夹响应无效');
  return { id, name: String(result.name || '抖音收藏夹').slice(0, 100), tracks: [...tracks.values()], unavailable, isCurrent };
}
