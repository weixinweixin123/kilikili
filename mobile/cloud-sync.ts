import { useEffect, useRef, useState } from 'react';
import { createBaiduTransport } from '../shared/baidu-transport.mjs';
import { captureLibraryEdits, checkedSyncDocument, emptySyncDocument, materializeLibrary, mergeSyncDocuments, portableLibrary, retireDeletedPlaylistBindings } from '../shared/library-sync.mjs';
import { captureSettingsEdits, materializeSettings } from '../shared/settings-sync.mjs';
import { capturePlaybackSession, samePlayback, type PortablePlayback } from '../shared/playback-sync.mjs';
import { latestListeningSnapshots } from '../shared/listening-sync.mjs';
import { filterSyncDocument, normalizeSyncCategories, type SyncCategory } from '../shared/sync-categories.mjs';
import { captureVisibilityEdits, mergeQQMusicPreferences, validNeteaseSelection, validQQMusicId } from '../shared/netease-visibility-sync.mjs';
import type { MusicLibrary } from '../shared/library.mjs';
import { readData, updateData, updateLibraryWithData } from './library-store';
import { readListening, type ListeningSnapshot } from './listening-store';
import { captureTrimEdits, materializeSongTrims, mergeTrimRecords } from '../shared/song-trim-sync.mjs';
import type { SongTrim } from '../shared/song-trim.mjs';
import { mergeBindingRecords, newActiveBindingIds, withBindingRecords, type BindingRecord } from '../shared/binding-sync.mjs';
import { sourceBindingRecords, SOURCE_BINDINGS_KEY, useSourceBindings } from './source-bindings';
import type { useQQMusicAccount } from './qqmusic-account';
import { onNetworkRecovery } from './network-events';

type Status = { loggedIn?: boolean; clientId?: string; appName?: string };
type CloudCall = (id: string) => void;
export interface BaiduBridge {
  baiduStatus(): string;
  baiduLogout(): void;
  baiduAuthorize(id: string, clientId: string, appName: string): void;
  baiduMd5(block: string): string;
  baiduRequest(id: string, url: string, form: string, block: string, limit: number): void;
}

declare global {
  interface Window {
    kilikiliBaiduResult?: (id: string, value: string, error: string) => void;
  }
}

const pending = new Map<string, (value: string, error: string) => void>();
window.kilikiliBaiduResult = (id, value, error) => pending.get(id)?.(value, error);

function callCloud(start: CloudCall, timeout = 65000): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => finish('', '百度网盘操作超时，请重试'), timeout);
    function finish(value: string, error: string) {
      clearTimeout(timer);
      pending.delete(id);
      if (error) { reject(new Error(error)); return; }
      try { resolve(JSON.parse(value)); }
      catch { reject(new Error('百度网盘响应格式无效')); }
    }
    pending.set(id, finish);
    try { start(id); } catch { finish('', '百度网盘操作失败，请重试'); }
  });
}

function base64(bytes: Uint8Array) {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(text);
}

function transport(bridge: BaiduBridge, appName: string) {
  const request = async (url: URL, options: { body?: URLSearchParams; block?: Uint8Array } = {}, limit?: number) => {
      const value = await callCloud(id => bridge.baiduRequest(id, url.href,
        options.body?.toString() || '', options.block ? base64(options.block) : '', limit ?? -1));
      const code = Number(value?.errno ?? value?.error_code ?? 0);
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isFinite(code) ||
          (limit === undefined && !('errno' in value) && !('error_code' in value) && !('md5' in value))) {
        throw new Error('百度网盘响应格式无效');
      }
      if (code !== 0) {
        throw Object.assign(new Error([110, 111, -6, 31045].includes(code)
          ? '百度网盘授权已过期，请重新登录' : `百度网盘同步失败（错误码 ${code}）`), { baiduCode: code });
      }
      return value;
  };
  return {
    ...createBaiduTransport({ appName, token: '', md5: (block: Uint8Array) => bridge.baiduMd5(base64(block)), request }),
    async account() {
      const result = await request(new URL('https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo'));
      if (!/^\d{1,20}$/.test(String(result.uk)) || typeof result.uk === 'number' && !Number.isSafeInteger(result.uk)) {
        throw new Error('无法识别百度网盘账号');
      }
      return String(result.uk);
    },
  };
}


const storageKey = 'kilikili:song-trims:v1';
const categoryKey = 'kilikili:sync-categories:v1';
type QQPreference = 'qqMusicVisibility' | 'qqMusicOrder';

function readDocument() {
  try {
    const saved = localStorage.getItem(storageKey);
    return checkedSyncDocument(saved ? JSON.parse(saved) : emptySyncDocument(crypto.randomUUID()));
  } catch { return null; }
}

type MobileSyncState = {
  document: ReturnType<typeof checkedSyncDocument>;
  baseline: MusicLibrary | null;
  settingsBaseline: Record<string, unknown> | null;
  settingsOptIn?: string;
  playbackBaseline: PortablePlayback | null;
  listening: ListeningSnapshot[];
};
type Bindings = {
  settings(): { values: Record<string, unknown>; qqMusicRefreshExplicit: boolean };
  applySettings(settings: Record<string, any>): void;
  playback(): PortablePlayback;
  playbackUpdatedAt(): number;
  applyPlayback(next: PortablePlayback, expected: PortablePlayback): boolean;
  applyLibrary(library: MusicLibrary): void;
  onSyncedLibrary(before: MusicLibrary, after: MusicLibrary): void;
  lookupQQMusic: ReturnType<typeof useQQMusicAccount>['readSourcePlaylist'];
  guardQQMusicAccount: ReturnType<typeof useQQMusicAccount>['guardSourceSnapshot'];
};
export function useMobileSync(bridge: BaiduBridge | undefined, bindings: Bindings) {
  const [document, setDocument] = useState(readDocument);
  const current = useRef(document);
  const [status, setStatus] = useState<Status>(() => bridge ? JSON.parse(bridge.baiduStatus()) : {});
  const [selection, setSelection] = useState(() => {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(categoryKey) || '{}'); }
    catch { saved = null; }
    return {
      categories: normalizeSyncCategories(saved),
      settingsOptIn: typeof saved?.settingsOptIn === 'string' ? saved.settingsOptIn as string : undefined,
    };
  });
  const { categories } = selection;
  const latest = useRef({ bindings, ...selection });
  latest.current = { bindings, ...selection };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastSync, setLastSync] = useState(0);
  const [peers, setPeers] = useState<ListeningSnapshot[]>([]);
  const sourceBindings = useSourceBindings(document?.device, bindings, () => {
    if (latest.current.categories.playlists) soon();
  });
  const scope = useRef('');
  const inFlight = useRef(false);
  const rerun = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function write(next: NonNullable<typeof document>) {
    localStorage.setItem(storageKey, JSON.stringify(next));
    current.current = next;
    setDocument(next);
  }

  async function sync() {
    if (!bridge || !current.current || !status.loggedIn || !status.appName) return;
    if (inFlight.current) { rerun.current = true; return; }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const cloud = transport(bridge, status.appName);
      if (!scope.current) {
        const account = await cloud.account();
        scope.current = JSON.stringify([status.clientId, status.appName, account]);
        const cached = await readData<MobileSyncState>(scope.current);
        if (latest.current.categories.listening) setPeers(cached?.listening ?? []);
      }
      const key = scope.current;
      const previous = await readData<MobileSyncState>(key);
      const entries = await cloud.read();
      const { categories: enabled, settingsOptIn, bindings: app } = latest.current;
      const localListening = enabled.listening ? await readListening() : undefined;
      const remoteListening = enabled.listening
        ? latestListeningSnapshots(entries.flatMap(({ document }) => document.listening ? [document.listening] : []), localListening?.id) as ListeningSnapshot[]
        : previous?.listening ?? [];
      const trims = current.current;
      const local = previous?.document ?? checkedSyncDocument(emptySyncDocument(crypto.randomUUID()));
      const existing = entries.find(entry => entry.document.device === local.device)?.document;
      const incoming = entries.map(entry => filterSyncDocument(entry.document, enabled));
      const playback = enabled.playback ? app.playback() : null;
      const localSettings = enabled.settings ? app.settings() : null;
      const settings = localSettings?.values;
      let merged!: ReturnType<typeof checkedSyncDocument>;
      let baseline = previous?.baseline ?? null;
      // Re-enabling settings adopts cloud values before capturing new local changes.
      const settingsBaseline = previous?.settingsOptIn === settingsOptIn ? previous?.settingsBaseline ?? null : null;
      const playbackBaseline = previous?.playbackBaseline ?? null;
      let bindingsChanged = false;
      let receivedBindings: string[] = [];
      let previousLibrary: MusicLibrary | undefined;
      const mergedLibrary = await updateLibraryWithData<BindingRecord[]>(enabled.playlists ? SOURCE_BINDINGS_KEY : undefined, (library, saved, store) => {
        let draft = enabled.netease && current.current ? mergeQQMusicPreferences(local, current.current) : local;
        const localBindings = enabled.playlists ? sourceBindingRecords(saved) : [];
        if (enabled.playlists) {
          draft = captureLibraryEdits(draft, baseline, library);
          draft = withBindingRecords(draft, mergeBindingRecords(local.playlistBindings ?? [], localBindings));
        }
        if (settings) draft = captureSettingsEdits(draft, settingsBaseline, settings, Date.now(), false, localSettings ?? undefined);
        if (playback) draft = capturePlaybackSession(draft, playbackBaseline, playback, app.playbackUpdatedAt() || Date.now());
        draft = mergeSyncDocuments(draft, incoming);
        if (enabled.playlists) draft = retireDeletedPlaylistBindings(draft);
        if (settings) draft = captureSettingsEdits(draft, settingsBaseline, settings, Date.now(), true);
        if (playback) draft = capturePlaybackSession(draft, null, playback, Date.now(), true);
        if (enabled.trims) {
          draft = { ...draft, clock: Math.max(draft.clock, trims.clock), songTrims: mergeTrimRecords([draft, trims]) };
        }
        merged = checkedSyncDocument(draft);
        const result = enabled.playlists ? materializeLibrary(merged, library) : library;
        if (result !== library) previousLibrary = library;
        if (enabled.playlists) {
          const records = merged.playlistBindings ?? [];
          bindingsChanged = JSON.stringify(localBindings) !== JSON.stringify(records);
          if (bindingsChanged) {
            store.put(records, SOURCE_BINDINGS_KEY);
            receivedBindings = newActiveBindingIds(localBindings, records);
          }
          baseline = portableLibrary(result);
        }
        store.put({ document: merged, baseline, settingsBaseline, settingsOptIn: previous?.settingsOptIn,
          playbackBaseline, listening: remoteListening }, key);
        return result;
      });
      if (enabled.playlists) {
        app.applyLibrary(mergedLibrary);
        if (bindingsChanged) {
          void sourceBindings.load();
          sourceBindings.requestChecks(receivedBindings);
        }
      }
      const recent = current.current!;
      let updated = enabled.netease ? mergeQQMusicPreferences(recent, merged) : recent;
      if (enabled.trims && merged.songTrims) {
        const songTrims = mergeTrimRecords([recent, merged]);
        if (JSON.stringify(recent.songTrims ?? []) !== JSON.stringify(songTrims)) {
          updated = { ...updated, clock: Math.max(updated.clock, merged.clock), songTrims };
        }
      }
      if (updated !== recent) write(updated);
      const mergedSettings = settings ? materializeSettings(merged, settings) : settingsBaseline;
      if (settings && mergedSettings) {
        const live = app.settings().values;
        app.applySettings({ ...mergedSettings, ...Object.fromEntries(Object.entries(live).filter(([key, value]) =>
          JSON.stringify(value) !== JSON.stringify(settings[key]))) });
      }
      if (previousLibrary) app.onSyncedLibrary(previousLibrary, mergedLibrary);
      const remotePlayback = merged.playbackSession?.state;
      const applied = playback && remotePlayback && !samePlayback(playback, remotePlayback) && app.applyPlayback(remotePlayback, playback);
      await updateData<MobileSyncState>(key, () => ({
        document: merged, baseline, settingsBaseline: mergedSettings, settingsOptIn: settings ? settingsOptIn : previous?.settingsOptIn,
        playbackBaseline: applied ? remotePlayback! : playback ?? playbackBaseline,
        listening: remoteListening,
      }));
      if (enabled.listening) setPeers(remoteListening);
      const outgoing = checkedSyncDocument(filterSyncDocument({ ...merged, listening: localListening ?? existing?.listening }, enabled, existing));
      if (JSON.stringify(existing) !== JSON.stringify(outgoing)) await cloud.write(outgoing);
      setLastSync(Date.now());
    } catch (value) {
      setError(value instanceof Error ? value.message : '百度网盘同步失败');
      if (value && typeof value === 'object' && 'baiduCode' in value && [110, 111, -6, 31045].includes(Number(value.baiduCode))) {
        scope.current = '';
        setStatus(previous => ({ ...previous, loggedIn: false }));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
      if (rerun.current) { rerun.current = false; soon(); }
    }
  }

  function soon() {
    if (!status.loggedIn || timer.current !== undefined) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      void sync();
    }, 1000);
  }

  useEffect(() => {
    if (!status.loggedIn) return;
    const refresh = () => { if (!window.document.hidden && !inFlight.current) void sync(); };
    // Resume and reconnect can arrive during a stalled request. Queue a follow-up instead of skipping it.
    const queueForegroundSync = () => { if (!window.document.hidden) soon(); };
    const initial = setTimeout(refresh, 0);
    const interval = setInterval(refresh, 30000);
    const stopListeningForNetwork = onNetworkRecovery(queueForegroundSync);
    window.document.addEventListener('visibilitychange', queueForegroundSync);
    window.addEventListener('kilikiliappresume', queueForegroundSync);
    return () => {
      clearTimeout(initial); clearTimeout(timer.current); clearInterval(interval);
      timer.current = undefined;
      stopListeningForNetwork();
      window.document.removeEventListener('visibilitychange', queueForegroundSync);
      window.removeEventListener('kilikiliappresume', queueForegroundSync);
    };
  }, [status.loggedIn, status.appName]);

  return {
    status, busy, categories, error: current.current ? error : '本机同步设置读取失败', lastSync, sync, soon,
    peers, sourceBindings,
    trims: materializeSongTrims(document),
    qqMusicPreferences(account: string) {
      return {
        selected: document?.qqMusicVisibility?.find(item => item.id === account)?.selected ?? null,
        order: document?.qqMusicOrder?.find(item => item.id === account)?.selected ?? [],
      };
    },
    saveQQMusicPreference(field: QQPreference, id: string, selected: string[]) {
      if (!current.current || !validQQMusicId(id) || !validNeteaseSelection(selected, validQQMusicId)) {
        throw new Error('无法保存 QQ 音乐歌单设置');
      }
      const next = captureVisibilityEdits(current.current, [{ id, selected: [...new Set(selected)] }], Date.now(), false, field);
      if (next === current.current) return;
      write(checkedSyncDocument(next));
      if (latest.current.categories.netease) soon();
    },
    setCategory(id: SyncCategory, enabled: boolean) {
      const previous = latest.current;
      const next = {
        categories: { ...previous.categories, [id]: enabled },
        settingsOptIn: id === 'settings' && enabled && !previous.categories.settings ? crypto.randomUUID() : previous.settingsOptIn,
      };
      try {
        localStorage.setItem(categoryKey, JSON.stringify({ ...next.categories, settingsOptIn: next.settingsOptIn }));
        latest.current = { ...previous, ...next };
        setSelection(next);
        soon();
      } catch { setError('无法保存同步项目设置'); }
    },
    async login(clientId: string, appName: string) {
      if (!bridge || inFlight.current) return;
      inFlight.current = true;
      setBusy(true); setError('');
      try {
        const next = await callCloud(id => bridge.baiduAuthorize(id, clientId, appName), 300000);
        scope.current = '';
        setPeers([]);
        setStatus(next);
      } catch (value) { setError(value instanceof Error ? value.message : '百度网盘授权失败'); }
      finally { inFlight.current = false; setBusy(false); }
    },
    logout() {
      if (inFlight.current || !bridge) return;
      bridge.baiduLogout();
      scope.current = '';
      setPeers([]);
      setStatus(previous => ({ ...previous, loggedIn: false })); setLastSync(0); setError('');
    },
    save(url: string, trim: SongTrim | null, alias?: string) {
      if (!current.current) throw new Error('本机裁剪设置无法读取');
      const edits = [{ url, trim }];
      if (alias && alias !== url) edits.push({ url: alias, trim: null });
      write(captureTrimEdits(current.current, edits));
      if (latest.current.categories.trims) soon();
    },
  };
}
