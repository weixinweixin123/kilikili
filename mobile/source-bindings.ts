import { useCallback, useEffect, useRef, useState } from 'react';
import { bindingKey, checkedBindingRecords, MAX_BINDINGS, type ActiveBindingRecord, type BindingRecord } from '../shared/binding-sync.mjs';
import type { MusicLibrary } from '../shared/library.mjs';
import { applyBindingCollection, nextBindingRetryDelay, readyBindingChecks } from '../shared/mobile-binding-refresh.mjs';
import { BINDING_INTERVAL_MS, BINDING_OPEN_REFRESH_MS, recentBindingCollection, type BindingCollection, type BindingCollectionSnapshot } from '../shared/playlist-bindings.mjs';
import { readData, updateLibraryWithData } from './library-store';
import { readBoundCollection, resolveBindingSource, type Source } from './sources';
import type { useQQMusicAccount } from './qqmusic-account';
import { douyinBindingUnavailable, readDouyinCollectionsAccount } from './douyin-collections';
import { onNetworkRecovery } from './network-events';

export const SOURCE_BINDINGS_KEY = 'online-source-bindings:v1';
export const sourceBindingRecords = (value: unknown) => checkedBindingRecords(value ?? []);
export const activeSourceBindings = (records: BindingRecord[]) => records.filter(record => !record.removed);
const nextRevision = (records: BindingRecord[]) => records.reduce((at, record) => Math.max(at, record.at + 1), Date.now());

type Check = { retryAt: number; retryDelay?: number; checkedAt?: number; added?: number; unavailable?: number; error?: string };

type SourceAccess = {
  applyLibrary(library: MusicLibrary): void;
  lookupQQMusic: ReturnType<typeof useQQMusicAccount>['readSourcePlaylist'];
  guardQQMusicAccount: ReturnType<typeof useQQMusicAccount>['guardSourceSnapshot'];
};

export function useSourceBindings(device: string | undefined, access: SourceAccess, onChanged: () => void) {
  const [records, setRecords] = useState<BindingRecord[]>([]);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [error, setError] = useState('');
  const latest = useRef({ device, access, onChanged });
  latest.current = { device, access, onChanged };
  const pending = useRef(new Map<string, Promise<void>>());
  const initialChecks = useRef(new Map<string, () => void>());
  const sourceReads = useRef(new Map<string, Promise<BindingCollection>>());
  const [busy, setBusy] = useState<string[]>([]);
  const checksRef = useRef(checks);
  const recordsRef = useRef('');
  const receivedChecks = useRef(new Set<string>());
  const openedPlaylist = useRef<string | undefined>(undefined);
  const requestedSources = useRef(new Map<Source, Set<string> | null>());
  const refreshedQQCollections = useRef(new Map<string, BindingCollectionSnapshot>());
  const manualQQSync = useRef(false);
  const reconnectChecks = useRef(new Set<string>());
  const wakeChecks = useRef<() => void>(() => {});

  function requestChecks(ids: string[]) {
    for (const id of ids) receivedChecks.current.add(id);
    if (ids.length) wakeChecks.current();
  }

  const refreshOpenedPlaylist = useCallback((playlistId: string | undefined) => {
    openedPlaylist.current = playlistId;
    if (playlistId) wakeChecks.current();
  }, []);

  const requestProviderChecks = useCallback((provider: Source, sourceId?: string) => {
    const existing = requestedSources.current.get(provider);
    if (!sourceId) requestedSources.current.set(provider, null);
    else if (existing !== null) requestedSources.current.set(provider, new Set([...(existing ?? []), sourceId]));
    wakeChecks.current();
  }, []);

  const addRefreshedQQCollection = useCallback((collection: BindingCollection, isCurrent: () => boolean) => {
    const queued = refreshedQQCollections.current;
    queued.delete(collection.id);
    queued.set(collection.id, { collection, at: Date.now(), isCurrent });
    const oldest = queued.keys().next().value;
    if (queued.size > MAX_BINDINGS && oldest) queued.delete(oldest);
    requestProviderChecks('qqmusic', collection.id);
  }, [requestProviderChecks]);

  const loadBoundQQMusicSourceIds = useCallback(async () => activeSourceBindings(
    sourceBindingRecords(await readData<BindingRecord[]>(SOURCE_BINDINGS_KEY)),
  ).filter(binding => binding.provider === 'qqmusic').map(binding => binding.sourceId), []);

  async function load() {
    try {
      const next = sourceBindingRecords(await readData<BindingRecord[]>(SOURCE_BINDINGS_KEY));
      const serialized = JSON.stringify(next);
      if (recordsRef.current !== serialized) {
        recordsRef.current = serialized;
        setRecords(next);
      }
      const retained = new Set(next.filter(record => !record.removed).map(record => record.id));
      if (Object.keys(checksRef.current).some(id => !retained.has(id))) {
        checksRef.current = Object.fromEntries(Object.entries(checksRef.current).filter(([id]) => retained.has(id)));
        setChecks(checksRef.current);
      }
      setError('');
      return next;
    } catch (value) {
      setError(value instanceof Error ? value.message : '无法读取来源绑定');
      return undefined;
    }
  }

  async function change(update: (library: MusicLibrary, records: BindingRecord[]) => { library: MusicLibrary; records: BindingRecord[] }) {
    let changed = false;
    const after = await updateLibraryWithData<BindingRecord[]>(SOURCE_BINDINGS_KEY, (library, saved, store) => {
      const current = sourceBindingRecords(saved);
      const next = update(library, current);
      const clean = sourceBindingRecords(next.records);
      changed = next.library !== library || JSON.stringify(clean) !== JSON.stringify(current);
      if (changed) store.put(clean, SOURCE_BINDINGS_KEY);
      return next.library;
    });
    if (changed) {
      latest.current.access.applyLibrary(after);
      await load();
      latest.current.onChanged();
    }
  }

  async function bind(playlistId: string, provider: Source, input: string, selection?: {
    qqAccount?: string;
    isDouyinCurrent?: () => boolean;
  }) {
    const isCurrent = selection?.qqAccount === undefined ? selection?.isDouyinCurrent
      : latest.current.access.guardQQMusicAccount(selection.qqAccount);
    const assertAccountCurrent = () => {
      if (isCurrent?.() === false) throw new Error(provider === 'douyin' ? '抖音账号已变化，请重新读取' : 'QQ 音乐账号已变化，请重新打开歌单');
    };
    assertAccountCurrent();
    const sourceId = await resolveBindingSource(provider, input);
    const by = latest.current.device;
    if (!sourceId) throw new Error('请选择收藏夹或输入有效的歌单链接');
    if (!by) throw new Error('无法读取本机同步记录');
    const id = crypto.randomUUID();
    let binding: ActiveBindingRecord | undefined;
    if (isCurrent) initialChecks.current.set(id, assertAccountCurrent);
    try {
      await change((library, records) => {
        assertAccountCurrent();
        if (!library.playlists.some(list => list.id === playlistId)) throw new Error('此歌单已被删除');
        const identity = { playlistId, provider, sourceId };
        const key = bindingKey(identity);
        if (records.some(record => bindingKey(record) === key && !record.removed)) throw new Error('已绑定此来源');
        if (activeSourceBindings(records).length >= MAX_BINDINGS) throw new Error(`最多可绑定 ${MAX_BINDINGS} 个来源`);
        binding = { ...identity, id, at: nextRevision(records), by, name: '', seen: [] };
        return { library, records: [...records.filter(record => bindingKey(record) !== key), binding] };
      });
      if (binding) await refresh(binding);
    } finally {
      initialChecks.current.delete(id);
    }
  }

  function updateCheck(id: string, check: Check) {
    checksRef.current = { ...checksRef.current, [id]: check };
    setChecks(checksRef.current);
  }

  function remove(binding: ActiveBindingRecord) {
    return change((library, records) => {
      const by = latest.current.device;
      if (!by) throw new Error('无法读取本机同步记录');
      return { library, records: records.map(record => {
        if (record.id !== binding.id || record.removed) return record;
        return { ...record, at: nextRevision(records), by, removed: true };
      }) };
    });
  }

  function readSource({ provider, sourceId }: ActiveBindingRecord) {
    const key = `${provider}:${sourceId}`;
    const reads = sourceReads.current;
    const existing = reads.get(key);
    if (existing) return existing;
    const result = provider === 'qqmusic' ? readQQBinding(sourceId) : readBoundCollection(provider, sourceId);
    const task = result.finally(() => {
      if (reads.get(key) === task) reads.delete(key);
    });
    reads.set(key, task);
    return task;
  }

  function refresh(binding: ActiveBindingRecord, read: () => Promise<BindingCollection> = () => readSource(binding)) {
    const { id, at, by, provider, sourceId } = binding;
    if (provider === 'douyin' && douyinBindingUnavailable(sourceId, readDouyinCollectionsAccount())) return Promise.resolve();
    const existing = pending.current.get(id);
    if (existing) return existing;
    const assertInitialAccount = initialChecks.current.get(id);
    const task = (async () => {
      let check: Check;
      try {
        assertInitialAccount?.();
        const result = await read();
        if (result.partial) throw new Error('远端歌单未完整读取，稍后会重新检查');
        let added: number | undefined;
        await change((library, records) => {
          const latest = records.find(record => record.id === id && record.at === at && record.by === by);
          if (!latest || latest.removed) return { library, records };
          assertInitialAccount?.();
          const next = applyBindingCollection(library, latest, result, binding);
          added = next.added;
          return { library: next.library, records: records.map(record => record === latest ? next.binding : record) };
        });
        const checkedAt = Date.now();
        check = { checkedAt, retryAt: checkedAt + BINDING_INTERVAL_MS, added, unavailable: result.unavailable };
      } catch (value) {
        const previous = checksRef.current[id];
        const retryDelay = nextBindingRetryDelay(previous?.retryDelay);
        check = { ...previous, retryDelay, retryAt: Date.now() + retryDelay,
          error: value instanceof Error ? value.message : '来源读取失败' };
      }
      updateCheck(id, check);
    })().finally(() => {
      if (reconnectChecks.current.delete(id) && checksRef.current[id]?.error) receivedChecks.current.add(id);
      pending.current.delete(id);
      setBusy([...pending.current.keys()]);
      wakeChecks.current();
    });
    pending.current.set(id, task);
    setBusy([...pending.current.keys()]);
    return task;
  }

  async function readQQBinding(id: string) {
    const playlist = await latest.current.access.lookupQQMusic(id, undefined, true);
    if (!playlist || playlist.partial) throw new Error('QQ 音乐歌单未完整读取，请稍后重试');
    return { id, name: playlist.name, tracks: playlist.tracks, unavailable: 0, isCurrent: playlist.isCurrent };
  }

  async function refreshPlaylist(playlistId: string) {
    const groups = new Map<Source, ActiveBindingRecord[]>();
    for (const binding of activeSourceBindings(records)) {
      if (binding.playlistId !== playlistId) continue;
      const group = groups.get(binding.provider);
      if (group) group.push(binding);
      else groups.set(binding.provider, [binding]);
    }
    await Promise.all([...groups.values()].map(async group => {
      for (const binding of group) await refresh(binding);
    }));
  }

  async function syncQQMusicBindings(collections: ReadonlyMap<string, BindingCollectionSnapshot>, deferredIds: ReadonlySet<string>) {
    manualQQSync.current = true;
    try {
      const records = sourceBindingRecords(await readData<BindingRecord[]>(SOURCE_BINDINGS_KEY));
      const bindings = activeSourceBindings(records).filter(record => record.provider === 'qqmusic' && !deferredIds.has(record.sourceId));
      await Promise.all(bindings.map(record => pending.current.get(record.id)));
      const groups = new Map<string, ActiveBindingRecord[]>();
      for (const record of bindings) {
        const group = groups.get(record.sourceId);
        if (group) group.push(record);
        else groups.set(record.sourceId, [record]);
      }
      let complete = true;
      for (const [id, group] of groups) {
        const lastChecked = Math.max(...group.map(record => checksRef.current[record.id]?.checkedAt ?? 0));
        const collection = recentBindingCollection(collections.get(id), lastChecked, Date.now(), Infinity);
        let result: Promise<BindingCollection> | undefined;
        const read = () => result ??= collection ? Promise.resolve(collection) : readSource(group[0]);
        await Promise.all(group.map(record => refresh(record, read)));
        if (group.some(record => checksRef.current[record.id]?.error)) complete = false;
      }
      return complete;
    } finally {
      manualQQSync.current = false;
      wakeChecks.current();
    }
  }

  useEffect(() => {
    let scanning = false, rescan = false, stopped = false;
    let previousDouyinAccount = readDouyinCollectionsAccount();
    const queueAccountChecks = (provider: 'qqmusic' | 'douyin') => {
      for (const key of sourceReads.current.keys()) {
        if (key.startsWith(`${provider}:`)) sourceReads.current.delete(key);
      }
      requestedSources.current.set(provider, null);
    };
    const tick = async () => {
      if (stopped || document.hidden) return;
      if (scanning) { rescan = true; return; }
      scanning = true;
      try {
        const records = await load();
        if (!records || stopped || document.hidden) return;
        const active = activeSourceBindings(records);
        const douyinAccount = readDouyinCollectionsAccount();
        if (douyinAccount.favorites !== previousDouyinAccount.favorites || douyinAccount.signedIn !== previousDouyinAccount.signedIn) {
          previousDouyinAccount = douyinAccount;
          queueAccountChecks('douyin');
        }
        const bindings = active.filter(record => record.provider !== 'douyin' || !douyinBindingUnavailable(record.sourceId, douyinAccount));
        const liveIds = new Set(bindings.map(record => record.id));
        for (const id of receivedChecks.current) if (!liveIds.has(id)) receivedChecks.current.delete(id);
        const playlistId = openedPlaylist.current;
        openedPlaylist.current = undefined;
        const now = Date.now();
        for (const record of bindings) {
          const sources = requestedSources.current.get(record.provider);
          if (sources === null || sources?.has(record.sourceId)) receivedChecks.current.add(record.id);
          if (record.playlistId !== playlistId || pending.current.has(record.id)) continue;
          const check = checksRef.current[record.id];
          const nextOpenCheck = check?.error ? check.retryAt : (check?.checkedAt ?? 0) + BINDING_OPEN_REFRESH_MS;
          if (now >= nextOpenCheck) receivedChecks.current.add(record.id);
        }
        requestedSources.current.clear();
        const qqCollections = refreshedQQCollections.current;
        const qqSources = new Set(bindings.filter(record => record.provider === 'qqmusic').map(record => record.sourceId));
        for (const [id, snapshot] of qqCollections) {
          if (!qqSources.has(id) || !recentBindingCollection(snapshot, 0)) qqCollections.delete(id);
        }
        const retryAt = (record: ActiveBindingRecord) => checksRef.current[record.id]?.retryAt ?? 0;
        const reads = new Map<Source, ReturnType<typeof readSource>>();
        const candidates = manualQQSync.current ? bindings.filter(record => record.provider !== 'qqmusic') : bindings;
        const due = readyBindingChecks(candidates, pending.current, receivedChecks.current, retryAt, now);
        for (const record of due) {
          receivedChecks.current.delete(record.id);
          void refresh(record, () => {
            let result = reads.get(record.provider);
            if (!result) {
              const snapshot = record.provider === 'qqmusic' ? qqCollections.get(record.sourceId) : undefined;
              if (snapshot) {
                qqCollections.delete(record.sourceId);
                const lastChecked = Math.max(0, ...due.filter(item => item.provider === 'qqmusic' && item.sourceId === record.sourceId)
                  .map(item => checksRef.current[item.id]?.checkedAt ?? 0));
                const collection = recentBindingCollection(snapshot, lastChecked);
                if (collection) result = Promise.resolve(collection);
              }
              result ??= readSource(record);
              reads.set(record.provider, result);
            }
            return result;
          });
        }
      } finally {
        scanning = false;
        if (rescan) { rescan = false; void tick(); }
      }
    };
    wakeChecks.current = () => void tick();
    const refreshQQBindings = () => requestProviderChecks('qqmusic');
    const refreshDouyinBindings = () => requestProviderChecks('douyin');
    const qqAccountChanged = () => {
      queueAccountChecks('qqmusic');
      void tick();
    };
    const douyinAccountChanged = () => {
      previousDouyinAccount = readDouyinCollectionsAccount();
      queueAccountChecks('douyin');
      void tick();
    };
    const stopListeningForNetwork = onNetworkRecovery(() => {
      for (const id of pending.current.keys()) reconnectChecks.current.add(id);
      for (const [id, check] of Object.entries(checksRef.current)) {
        if (check.error && !pending.current.has(id)) receivedChecks.current.add(id);
      }
      void tick();
    });
    const initial = setTimeout(tick, 0);
    const interval = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('kilikiliappresume', tick);
    window.addEventListener('kilikiliqqaccountchange', qqAccountChanged);
    window.addEventListener('kilikiliqqbrowseclosed', refreshQQBindings);
    window.addEventListener('kilikilidouyinaccountchange', douyinAccountChanged);
    window.addEventListener('kilikilidouyinbrowseclosed', refreshDouyinBindings);
    return () => {
      stopped = true;
      wakeChecks.current = () => {};
      clearTimeout(initial);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('kilikiliappresume', tick);
      window.removeEventListener('kilikiliqqaccountchange', qqAccountChanged);
      window.removeEventListener('kilikiliqqbrowseclosed', refreshQQBindings);
      window.removeEventListener('kilikilidouyinaccountchange', douyinAccountChanged);
      window.removeEventListener('kilikilidouyinbrowseclosed', refreshDouyinBindings);
      stopListeningForNetwork();
    };
  }, [requestProviderChecks]);

  return { load, bind, remove, refresh, refreshPlaylist, refreshOpenedPlaylist, requestChecks, requestProviderChecks, loadBoundQQMusicSourceIds, addRefreshedQQCollection, syncQQMusicBindings,
    error, busy, checks, items: activeSourceBindings(records) };
}
