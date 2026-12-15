import { useCallback, useEffect, useRef, useState } from 'react';
import { changedQQMusicPlaylistCounts, qqMusicPlaylistId, qqMusicPlaylistNeedsUpdate, QQ_MUSIC_DIRECTORY_RECHECK_MS,
  queuePendingQQMusicPlaylists, queueUnopenedQQMusicPlaylists } from '../shared/qqmusic.mjs';
import { readQQMusicPlaylistAfterDirectoryMiss } from '../shared/qqmusic-refresh.mjs';
import { readData, updateData } from './library-store';
import { QQMusicLoginExpired, readQQAccount, readQQAccountDirectory, readQQAccountPlaylist, readQQPublicPlaylist, type QQAccountPlaylistEntry } from './sources';

export interface QQMusicAccountBridge { openQQMusicLogin?(): void; logoutQQMusic?(): void; }

export type AccountPlaylist = Awaited<ReturnType<typeof readQQAccountPlaylist>> & { isCurrent?: () => boolean };
type RefreshSelection = (id: string, read: () => Promise<AccountPlaylist | null>) => Promise<unknown>;
type AccountCache = { account: string; items: QQAccountPlaylistEntry[]; playlists: AccountPlaylist[]; stale: string[]; directoryKnown?: boolean; nextUnopened?: number };
const cacheKey = 'qqmusic-account-playlists';
const cachedPlaylistsLimit = 20;
const alwaysContinue = () => true;
const failure = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

export function useQQMusicAccount(available: boolean) {
  const [account, setAccount] = useState('');
  const [items, setItems] = useState<QQAccountPlaylistEntry[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [playlist, setPlaylist] = useState<AccountPlaylist>();
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [playlistError, setPlaylistError] = useState('');
  const opened = useRef(new Map<string, AccountPlaylist>());
  const stale = useRef(new Set<string>());
  const unopenedRetries = useRef(new Set<string>());
  const pending = useRef(new Map<string, Promise<AccountPlaylist>>());
  const selection = useRef('');
  const identity = useRef('');
  const expiredAccount = useRef('');
  const revision = useRef(0);
  const snapshotRevision = useRef(0);
  const directory = useRef<QQAccountPlaylistEntry[]>([]);
  const directoryKnown = useRef(false);
  const nextUnopened = useRef(0);
  const directoryRecoveryAt = useRef(-Infinity);
  const directoryVerifiedAt = useRef(-Infinity);
  const directoryRequest = useRef<{ result: Promise<boolean>; consumers: Set<() => boolean> } | undefined>(undefined);
  const cacheWrites = useRef(Promise.resolve());
  const cacheReady = useRef(false);

  const saveCache = useCallback(() => {
    if (!cacheReady.current) return;
    const snapshot = { account: identity.current, items: directory.current, directoryKnown: directoryKnown.current, playlists: [...opened.current.values()],
      stale: [...stale.current], nextUnopened: nextUnopened.current };
    cacheWrites.current = cacheWrites.current.then(async () => { await updateData<AccountCache>(cacheKey, () => snapshot); })
      .catch(() => { /* A storage failure should not prevent online refresh. */ });
  }, []);

  const closePlaylist = useCallback(() => {
    selection.current = '';
    setSelectedId('');
    setPlaylist(undefined);
    setPlaylistLoading(false);
    setPlaylistError('');
  }, []);

  const resetAccount = useCallback((id: string, cached?: AccountCache) => {
    revision.current++;
    identity.current = id;
    opened.current.clear();
    stale.current = new Set(cached?.stale);
    unopenedRetries.current.clear();
    pending.current.clear();
    for (const value of cached?.playlists ?? []) opened.current.set(qqMusicPlaylistId(value.id), value);
    directory.current = cached?.items ?? [];
    directoryKnown.current = cached?.directoryKnown ?? Boolean(cached?.items.length);
    const cursor = cached?.nextUnopened ?? 0;
    nextUnopened.current = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
    directoryRecoveryAt.current = -Infinity;
    directoryVerifiedAt.current = -Infinity;
    setItems(directory.current);
    setAccount(id);
    closePlaylist();
  }, [closePlaylist]);

  const expireAccount = useCallback(() => {
    expiredAccount.current = identity.current;
    resetAccount('');
    saveCache();
  }, [resetAccount, saveCache]);

  const refreshDirectory = useCallback((force = false, shouldContinue = alwaysContinue) => {
    if (!available) return Promise.resolve(false);
    if (!force && directoryRequest.current) {
      directoryRequest.current.consumers.add(shouldContinue);
      return directoryRequest.current.result;
    }
    setDirectoryError('');
    setDirectoryLoading(true);
    const consumers = new Set([shouldContinue]);
    const canApply = () => directoryRequest.current === job && [...consumers].some(reading => reading());
    const job = { consumers, result: Promise.resolve().then(async () => {
      const id = await readQQAccount();
      if (!canApply()) return false;
      if (id && id === expiredAccount.current) throw new QQMusicLoginExpired();
      if (!cacheReady.current) {
        const cached = await readData<AccountCache>(cacheKey).catch(() => undefined);
        if (!canApply()) return false;
        resetAccount(id, id && cached?.account === id ? cached : undefined);
        cacheReady.current = true;
        if (cached && cached.account !== id) saveCache();
      }
      if (id !== identity.current) {
        resetAccount(id);
        saveCache();
      }
      const current = revision.current;
      const latest = id ? await readQQAccountDirectory(id) : [];
      if (!canApply() || current !== revision.current) return false;
      const before = new Map(directory.current.map(entry => [entry.id, entry]));
      const after = new Map(latest.map(entry => [entry.id, entry]));
      for (const id of stale.current) if (!after.has(id)) stale.current.delete(id);
      for (const id of unopenedRetries.current) if (!after.has(id)) unopenedRetries.current.delete(id);
      for (const entry of before.values()) {
        const updated = after.get(entry.id);
        if (!updated || updated.dir !== entry.dir) {
          opened.current.delete(entry.id);
          pending.current.delete(entry.id);
          if (selection.current === entry.id) closePlaylist();
        } else {
          const cached = opened.current.get(entry.id);
          if (cached && cached.name !== updated.name) opened.current.set(entry.id, { ...cached, name: updated.name });
          if (selection.current === entry.id) {
            setPlaylist(current => current && current.name !== updated.name ? { ...current, name: updated.name } : current);
          }
        }
      }
      for (const id of changedQQMusicPlaylistCounts(directoryKnown.current ? directory.current : undefined, latest)) stale.current.add(id);
      directory.current = latest;
      directoryKnown.current = true;
      directoryVerifiedAt.current = Date.now();
      setItems(latest);
      saveCache();
      return true;
    }).catch(error => {
      if (canApply()) {
        if (error instanceof QQMusicLoginExpired && identity.current) expireAccount();
        setDirectoryError(failure(error, 'QQ 音乐歌单目录读取失败'));
      }
      return false;
    }).finally(() => {
      if (directoryRequest.current !== job) return;
      directoryRequest.current = undefined;
      setDirectoryLoading(false);
    }) };
    directoryRequest.current = job;
    return job.result;
  }, [available, closePlaylist, expireAccount, resetAccount, saveCache]);

  const matchesPlaylistSource = useCallback((id: string, sourceEntry: QQAccountPlaylistEntry | undefined) => {
    const latest = directory.current.find(item => item.id === id);
    return latest?.dir === sourceEntry?.dir && latest?.count === sourceEntry?.count && latest?.name === sourceEntry?.name;
  }, []);

  const lookup = useCallback(async (id: string) => {
    await directoryRequest.current?.result;
    const running = pending.current.get(id);
    if (running) return running;
    const account = identity.current, entry = directory.current.find(item => item.id === id);
    const current = revision.current;
    if (!account || !entry) return null;
    const previousTrackCount = opened.current.get(id)?.tracks.length;
    const job = readQQAccountPlaylist(account, entry, count =>
      qqMusicPlaylistNeedsUpdate(entry.count, count, previousTrackCount, stale.current.has(id))).then(async result => {
      await directoryRequest.current?.result;
      const latest = directory.current.find(item => item.id === id);
      if (current !== revision.current || pending.current.get(id) !== job || !latest || latest.dir !== entry.dir) {
        throw new Error('QQ 音乐账号或歌单已变化，请重新选择');
      }
      const partial = result.partial || qqMusicPlaylistNeedsUpdate(latest.count, result.tracks.length, previousTrackCount,
        stale.current.has(id) || latest.count !== entry.count);
      return { ...result, name: latest.name,
        ...(partial ? { partial: true } : {}),
        isCurrent: () => current === revision.current && matchesPlaylistSource(id, latest) };
    }).catch(error => {
      if (error instanceof QQMusicLoginExpired && current === revision.current && pending.current.get(id) === job) {
        expireAccount();
        setDirectoryError(error.message);
      }
      throw error;
    }).finally(() => {
      if (pending.current.get(id) === job) pending.current.delete(id);
    });
    pending.current.set(id, job);
    return job;
  }, [expireAccount, matchesPlaylistSource]);

  const readSourcePlaylist = useCallback(async (id: string, shouldContinue = alwaysContinue, guardBinding = false):
    Promise<(AccountPlaylist & { partial?: boolean; isCurrent?: () => boolean }) | null> => {
    if (!qqMusicPlaylistId('qqmusic-' + id) || !shouldContinue()) return null;
    const session = snapshotRevision.current;
    let directoryUnavailable = false;
    if (available && !directory.current.some(entry => entry.id === id) && (!directoryKnown.current || directoryRequest.current ||
        identity.current && Date.now() - directoryVerifiedAt.current >= QQ_MUSIC_DIRECTORY_RECHECK_MS)) {
      const refreshed = await refreshDirectory(false, shouldContinue);
      if (!shouldContinue()) return null;
      if (session !== snapshotRevision.current) return null;
      if (!refreshed && !directory.current.some(entry => entry.id === id)) {
        if (!guardBinding) return readQQPublicPlaylist(id);
        if (!identity.current) throw new Error('QQ 音乐歌单目录尚未读取，请稍后重试');
        directoryUnavailable = true;
      }
    }
    const current = revision.current;
    const isCurrent = () => shouldContinue() && current === revision.current && session === snapshotRevision.current;
    const accountEntry = () => directory.current.find(entry => entry.id === id);
    let sourceEntry: QQAccountPlaylistEntry | undefined;
    const readAccountSource = async () => {
      const entry = accountEntry();
      if (!entry) return null;
      const result = await lookup(id);
      if (!result || !isCurrent()) return null;
      sourceEntry = entry;
      return result;
    };
    const readSignedIn = async () => {
      try {
        const linked = await readQQAccountPlaylist(identity.current, { id });
        if (!isCurrent()) return null;
        return accountEntry() ? readAccountSource() : linked;
      } catch (error) {
        if (error instanceof QQMusicLoginExpired && isCurrent()) {
          expireAccount();
          setDirectoryError(error.message);
        }
        throw error;
      }
    };
    let result: (AccountPlaylist & { partial?: boolean }) | null = accountEntry() ? await readAccountSource() : null;
    if (!result && directoryUnavailable) {
      result = await readSignedIn();
    } else if (!result) {
      result = await readQQMusicPlaylistAfterDirectoryMiss<AccountPlaylist & { partial?: boolean }>(() => readQQPublicPlaylist(id), async recoverDirectory => {
        if (!available || !isCurrent()) return null;
        if (accountEntry()) return readAccountSource();
        if (!recoverDirectory) return null;
        if (directoryRequest.current) {
          await refreshDirectory(false, isCurrent);
        } else if (identity.current && Date.now() - directoryRecoveryAt.current >= QQ_MUSIC_DIRECTORY_RECHECK_MS) {
          directoryRecoveryAt.current = Date.now();
          await refreshDirectory(false, isCurrent);
        }
        if (!isCurrent()) return null;
        return readAccountSource();
      }, isCurrent, identity.current ? readSignedIn : undefined);
    }
    if (!result || !guardBinding) return result;
    const { isCurrent: resultIsCurrent, ...playlist } = result;
    return { ...playlist, isCurrent: () => isCurrent() && resultIsCurrent?.() !== false && matchesPlaylistSource(id, sourceEntry) };
  }, [available, expireAccount, lookup, matchesPlaylistSource, refreshDirectory]);

  const refreshPlaylist = useCallback(async (id: string, shouldContinue = alwaysContinue, opportunistic = false) => {
    const current = revision.current;
    try {
      const result = await lookup(id);
      if (!result || current !== revision.current || !shouldContinue() || result.isCurrent?.() === false) return null;
      const { isCurrent: _isCurrent, ...playlist } = result;
      if (playlist.partial) {
        if (!opportunistic || opened.current.has(id)) stale.current.add(id);
        if (selection.current === id) {
          const cached = opened.current.get(id);
          const displayed = cached?.tracks.length ? { ...cached, partial: true } : playlist;
          const count = directory.current.find(item => item.id === id)?.count;
          setPlaylist(displayed);
          setPlaylistError(count && displayed.tracks.length < count
            ? `已读取 ${displayed.tracks.length} / ${count} 首` : '部分歌曲暂未更新，已保留原有歌曲');
        }
        saveCache();
        return result;
      }
      stale.current.delete(id);
      if (!opportunistic || opened.current.has(id) || opened.current.size < cachedPlaylistsLimit) {
        opened.current.delete(id);
        opened.current.set(id, playlist);
        if (opened.current.size > cachedPlaylistsLimit) {
          const oldest = [...opened.current.keys()].find(id => id !== selection.current);
          if (oldest) opened.current.delete(oldest);
        }
      }
      saveCache();
      if (selection.current === id) { setPlaylist(playlist); setPlaylistError(''); }
      return result;
    } catch (error) {
      if (current === revision.current && selection.current === id && shouldContinue()) setPlaylistError(failure(error, 'QQ 音乐歌单读取失败'));
      return null;
    } finally {
      if (current === revision.current && selection.current === id && shouldContinue()) setPlaylistLoading(false);
    }
  }, [lookup, saveCache]);

  const refresh = useCallback(async (shouldContinue: () => boolean, onRefreshed?: (result: AccountPlaylist) => void,
    playlistId?: string, sourceIds: string[] = [], onDirectoryReady?: () => void, scanUnopened?: 'batch' | 'all') => {
    const session = snapshotRevision.current;
    const beforeDirectoryRefresh = new Map(pending.current);
    const startingAccount = identity.current;
    if (!shouldContinue()) return false;
    const directoryRefreshed = await refreshDirectory(false, shouldContinue);
    if (session !== snapshotRevision.current || !shouldContinue() || (!directoryRefreshed && !directoryKnown.current)) return false;
    if (playlistId && startingAccount !== identity.current) return false;
    if (directoryRefreshed) onDirectoryReady?.();
    const revisionAtStart = revision.current;
    const toRefresh = new Set(playlistId ? [playlistId] : [selection.current]);
    toRefresh.delete('');
    if (!playlistId) {
      const accountIds = new Set(directory.current.map(item => item.id));
      for (const id of sourceIds) if (accountIds.has(id)) toRefresh.add(id);
      for (const id of opened.current.keys()) toRefresh.add(id);
      queuePendingQQMusicPlaylists(stale.current, toRefresh);
    }
    const priority = new Set(toRefresh);
    if (!playlistId) {
      if (scanUnopened !== 'all') queuePendingQQMusicPlaylists(unopenedRetries.current, toRefresh);
      if (scanUnopened === 'all' && directoryRefreshed) {
        for (const { id } of directory.current) toRefresh.add(id);
      } else if (scanUnopened === 'batch' && directoryRefreshed) {
        nextUnopened.current = queueUnopenedQQMusicPlaylists(directory.current, toRefresh, nextUnopened.current);
        saveCache();
      }
    }
    let complete = Boolean(playlistId) || directoryRefreshed;
    for (const id of toRefresh) {
      if (!shouldContinue() || revisionAtStart !== revision.current) return false;
      // Lookups already in flight may contain the previous order even when the count stayed the same.
      await beforeDirectoryRefresh.get(id)?.catch(() => {});
      if (!shouldContinue() || revisionAtStart !== revision.current) return false;
      const backgroundScan = !priority.has(id);
      const sourceEntry = directory.current.find(item => item.id === id);
      const isSourceCurrent = () => shouldContinue() && session === snapshotRevision.current &&
        revisionAtStart === revision.current && matchesPlaylistSource(id, sourceEntry);
      const result = await refreshPlaylist(id, shouldContinue, backgroundScan);
      if (!shouldContinue() || revisionAtStart !== revision.current) return false;
      if (!result || result.partial || result.isCurrent?.() === false || !isSourceCurrent()) {
        if (backgroundScan) unopenedRetries.current.add(id);
        complete = false;
      } else {
        unopenedRetries.current.delete(id);
        onRefreshed?.({ ...result, isCurrent: () => result.isCurrent?.() !== false && isSourceCurrent() });
      }
    }
    return complete && (Boolean(playlistId) || !stale.current.size && !unopenedRetries.current.size);
  }, [matchesPlaylistSource, refreshDirectory, refreshPlaylist, saveCache]);

  useEffect(() => {
    if (!available) return;
    let checkingAccount = false;
    void refreshDirectory();
    const afterLogin = () => {
      const session = ++snapshotRevision.current;
      revision.current++;
      pending.current.clear();
      directoryVerifiedAt.current = -Infinity;
      expiredAccount.current = '';
      void refreshDirectory(true).then(ready => {
        if (session !== snapshotRevision.current || !selection.current) return;
        if (ready) void refreshPlaylist(selection.current);
        else setPlaylistLoading(false);
      });
    };
    const afterBrowse = () => {
      if (expiredAccount.current) afterLogin();
      else void refreshDirectory();
    };
    const afterResume = async () => {
      if (checkingAccount) return;
      checkingAccount = true;
      const session = snapshotRevision.current;
      try {
        const id = await readQQAccount();
        if (session !== snapshotRevision.current || id === identity.current || (id && id === expiredAccount.current)) return;
        window.dispatchEvent(new Event('kilikiliqqaccountchange'));
      } catch {
        // Keep the last confirmed account when its local session cannot be read.
      } finally {
        checkingAccount = false;
      }
    };
    window.addEventListener('kilikiliqqaccountchange', afterLogin);
    window.addEventListener('kilikiliqqbrowseclosed', afterBrowse);
    window.addEventListener('kilikiliappresume', afterResume);
    return () => {
      window.removeEventListener('kilikiliqqaccountchange', afterLogin);
      window.removeEventListener('kilikiliqqbrowseclosed', afterBrowse);
      window.removeEventListener('kilikiliappresume', afterResume);
      revision.current++;
      snapshotRevision.current++;
      directoryRequest.current = undefined;
      pending.current.clear();
    };
  }, [available, refreshDirectory, refreshPlaylist]);

  function select(id: string, refreshSelection?: RefreshSelection) {
    selection.current = id;
    setSelectedId(id);
    setPlaylist(opened.current.get(id));
    setPlaylistLoading(true);
    setPlaylistError('');
    const read = () => refreshPlaylist(id);
    if (refreshSelection) void refreshSelection(id, read);
    else void read();
  }

  async function openLinkedPlaylist(id: string, refreshSelection?: RefreshSelection) {
    await directoryRequest.current?.result;
    if (!identity.current) return false;
    const current = revision.current;
    if (!directory.current.some(entry => entry.id === id)) {
      directoryRecoveryAt.current = Date.now();
      await refreshDirectory();
    }
    if (current !== revision.current || !directory.current.some(entry => entry.id === id)) return false;
    select(id, refreshSelection);
    return true;
  }

  const isAccountPlaylist = useCallback((id: string) => directoryKnown.current
    ? directory.current.some(entry => entry.id === id) : undefined, []);
  const guardSourceSnapshot = useCallback((expectedAccount?: string) => {
    const current = revision.current, session = snapshotRevision.current;
    return () => current === revision.current && session === snapshotRevision.current &&
      (expectedAccount === undefined || identity.current === expectedAccount);
  }, []);
  return { available, account, items, directoryLoading, directoryError, playlist, playlistLoading, playlistError, selectedId, isAccountPlaylist,
    refresh, refreshDirectory, openLinkedPlaylist, select, closePlaylist, readSourcePlaylist, guardSourceSnapshot };
}
