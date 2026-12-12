import { useEffect, useMemo, useRef, useState } from 'react';
import { type TrackReveal } from './MusicLibrary';
import type { useMusicLibrary } from './useMusicLibrary';
import { useEventCallback } from './useEventCallback';
import { usePlaylistTrackOrder } from './usePlaylistTrackOrder';
import { moveNeteaseCollection, sortNeteaseCollections } from '../shared/netease-order.mjs';
import { qqMusicLink, qqMusicPlaylistId, qqMusicPlaylistUrl } from '../shared/qqmusic.mjs';
import { followedQQMusicRefreshError, updateFollowedQQMusicFailures } from '../shared/qqmusic-refresh.mjs';
import { applyTrackEdits, findTrackInPlaylists, libraryTrackEdits } from '../shared/library.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import { sortRecentlyPlayedPlaylists } from '../shared/listening.mjs';
import type { QQMusicDirectory, QQMusicPlaylistUpdate, QQMusicPreference, WorkspaceState } from './types';

const bridge = window.shengban;

interface Options {
  library: ReturnType<typeof useMusicLibrary>;
  trackEdits: ReturnType<typeof libraryTrackEdits>;
  appMode: 'listen' | 'karaoke';
  listenPage: WorkspaceState['listenPage'];
  neteaseFullPlaylist: boolean;
  shufflePlaylistTracks: boolean;
  selectOnTrackLocate: boolean;
  recentPlaylistsFirst: boolean;
  recentPlaylistIds: string[];
  settingsOpen: boolean;
  taskbarPlaylistSettingsOpen: boolean;
  inform(message: string): void;
  fail(error: unknown): void;
  showPage(): void;
  closePanels(): void;
  isCurrentPage(): boolean;
  onPlaylistSelect(id: string): void;
  setTrackReveal(reveal: TrackReveal): void;
}

export function useQQMusic({
  library, trackEdits, appMode, listenPage, neteaseFullPlaylist, shufflePlaylistTracks, selectOnTrackLocate,
  recentPlaylistsFirst, recentPlaylistIds, settingsOpen, taskbarPlaylistSettingsOpen, inform, fail,
  showPage, closePanels, isCurrentPage, onPlaylistSelect, setTrackReveal,
}: Options) {
  const [qqSearch, setQQSearch] = useState<{ query: string; revision: number; accountId?: string; playlistId?: string } | null>(null);
  const [qqDirectory, setQQDirectory] = useState<QQMusicDirectory>();
  const [qqDirectoryError, setQQDirectoryError] = useState('');
  const [qqDirectoryAttempt, setQQDirectoryAttempt] = useState(0);
  const [qqDirectoryReading, setQQDirectoryReading] = useState(false);
  const qqDirectoryAttemptHandled = useRef(0);
  const [qqSyncError, setQQSyncError] = useState('');
  const [qqPreferences, setQQPreferences] = useState<{ id: string; selected: string[] | null; order: string[] }>();
  const [qqPreferenceError, setQQPreferenceError] = useState('');
  const [qqPreferenceAttempt, setQQPreferenceAttempt] = useState(0);
  const [qqPickerAccount, setQQPickerAccount] = useState('');
  const [qqOrderSaving, setQQOrderSaving] = useState(false);
  const [qqImporting, setQQImporting] = useState(false);
  const [qqFollowing, setQQFollowing] = useState(false);
  const [qqResults, setQQResults] = useState<Playlist & { partial?: boolean; page?: number; hasMore?: boolean } | null>(null);
  const [qqAccountSyncing, setQQAccountSyncing] = useState(false);
  const [qqLoading, setQQLoading] = useState(false);
  const [qqError, setQQError] = useState('');
  const qqSearchRequest = useRef(0);
  const qqPublishedPlaylist = useRef<Extract<QQMusicPlaylistUpdate, { result: Playlist }> | null>(null);
  const [qqPlaylistVisit, setQQPlaylistVisit] = useState(0);
  const [qqRefreshing, setQQRefreshing] = useState('');
  const [qqFollowedFailures, setQQFollowedFailures] = useState(() => new Set<string>());
  const qqRefreshes = useRef(new Map<string, Promise<void>>());
  const followedQQPlaylistId = qqSearch ? !qqSearch.accountId && qqResults?.id : library.selected.id;
  const qqSavedPlaylist = qqMusicPlaylistId(followedQQPlaylistId)
    ? library.library.playlists.find(item => item.id === followedQQPlaylistId) : undefined;
  const qqFollowedError = qqSavedPlaylist && qqFollowedFailures.has(qqSavedPlaylist.id) ? followedQQMusicRefreshError : '';
  useEffect(() => bridge?.onFollowedQQMusicRefresh?.(({ id, failed }) => {
    setQQFollowedFailures(previous => updateFollowedQQMusicFailures(previous, id, failed));
  }), []);
  const visibleFollowedQQPlaylist = appMode === 'listen' && listenPage === 'qqmusic' ? qqSavedPlaylist?.id : undefined;
  useEffect(() => {
    if (visibleFollowedQQPlaylist) void bridge?.refreshQQMusicPlaylist(visibleFollowedQQPlaylist, true).catch(() => {});
  }, [visibleFollowedQQPlaylist, qqPlaylistVisit]);
  const qqDisplayedPlaylist = useMemo(() => {
    const playlist = qqSavedPlaylist ?? (qqSearch ? qqResults : null);
    return playlist && { ...playlist, tracks: playlist.tracks.map(track => applyTrackEdits(track, trackEdits)) };
  }, [qqSavedPlaylist, qqSearch, qqResults, trackEdits]);
  const qqWorkspaceAccount = listenPage === 'qqmusic' ? qqSearch?.accountId : undefined;
  const qqWorkspacePlaylist = qqWorkspaceAccount ? qqSearch?.playlistId : undefined;
  const qqPlaylistView = Boolean(qqMusicPlaylistId(qqDisplayedPlaylist?.id));
  const qqSearchLink = qqSearch && qqMusicLink(qqSearch.query);
  const qqPublicPlaylistId = qqSearch && !qqSearch.accountId && !qqSavedPlaylist
    ? qqMusicPlaylistId(qqResults?.id) || (qqSearchLink?.type === 'playlist' ? qqSearchLink.id : '') : '';
  const qqKeywordSearch = qqSearch && !qqSearchLink ? qqSearch : null;
  const qqSearchPage = qqKeywordSearch ? qqResults?.page : undefined;
  const qqDisplayTracks = usePlaylistTrackOrder(qqDisplayedPlaylist?.tracks, listenPage === 'qqmusic' && qqPlaylistView && shufflePlaylistTracks,
    `${qqDisplayedPlaylist?.id ?? ''}:${qqSearch?.revision ?? qqPlaylistVisit}`);
  const [qqPagePlaylist, setQQPagePlaylist] = useState<{ source: Playlist; playlist: Playlist }>();
  const qqPaginated = qqPlaylistView && !neteaseFullPlaylist;
  const qqInspirationPlaylist = qqPaginated
    ? (qqPagePlaylist?.source === qqDisplayedPlaylist ? qqPagePlaylist?.playlist : undefined)
    : qqDisplayedPlaylist;
  const recentQQIds = useMemo(() => recentPlaylistsFirst ? recentPlaylistIds.map(qqMusicPlaylistId).filter(Boolean) : [],
    [recentPlaylistIds, recentPlaylistsFirst]);
  const pinnedQQIds = useMemo(() => new Set(recentQQIds), [recentQQIds]);
  const qqAccountId = qqDirectory?.accountId ?? '';
  const activeQQPreferences = qqAccountId && qqPreferences?.id === qqAccountId ? qqPreferences : undefined;
  const qqManualItems = useMemo(() => {
    if (!activeQQPreferences || !qqDirectory) return [];
    const selected = activeQQPreferences.selected && new Set(activeQQPreferences.selected);
    return sortNeteaseCollections(qqDirectory.items.filter(item => !selected || selected.has(item.id)), activeQQPreferences.order);
  }, [activeQQPreferences, qqDirectory]);
  const qqVisibleItems = useMemo(() => sortRecentlyPlayedPlaylists(qqManualItems, recentQQIds), [qqManualItems, recentQQIds]);
  const qqVisiblePlaylistIds = useMemo(() => new Set(qqVisibleItems.map(item => `qqmusic-${item.id}`)), [qqVisibleItems]);
  async function searchQQMusic(input: string, { page, accountPlaylist, refresh = false, revealTrack, revealFallback }: {
    page?: number; accountPlaylist?: { accountId: string; playlistId: string }; refresh?: boolean; revealTrack?: VideoTrack;
    revealFallback?: ReturnType<typeof findTrackInPlaylists>;
  } = {}) {
    let query = input.trim();
    if (!query) return;
    const opening = page === undefined && !refresh;
    const revision = ++qqSearchRequest.current;
    const publishedAtStart = qqPublishedPlaylist.current;
    const newerPlaylist = () => {
      const published = qqPublishedPlaylist.current;
      if (published && published !== publishedAtStart && published.accountId === accountPlaylist?.accountId &&
          published.playlistId === accountPlaylist.playlistId) return published.result;
    };
    if (opening) {
      setQQSearch({ query, revision, ...accountPlaylist });
      setQQResults(null);
      showPage();
    }
    setQQLoading(true); setQQError('');
    function revealInFallback() {
      if (!revealFallback || !isCurrentPage()) return false;
      onPlaylistSelect(revealFallback.playlist.id);
      setTrackReveal({ playlistId: revealFallback.playlist.id, url: revealFallback.track.url, select: selectOnTrackLocate });
      return true;
    }
    try {
      if (!bridge) throw new Error('请在桌面版中搜索 QQ 音乐');
      if (opening && !accountPlaylist && qqMusicLink(query)?.type === 'short') {
        query = await bridge.resolveQQMusicLink(query);
        if (qqSearchRequest.current !== revision) return;
        setQQSearch({ query, revision });
      }
      const received: Awaited<ReturnType<typeof bridge.qqMusicLookup>> = accountPlaylist
        ? await bridge.qqMusicAccountPlaylist(accountPlaylist.accountId, accountPlaylist.playlistId, refresh)
        : await bridge.qqMusicLookup(query, page ?? 1, refresh ? 'refresh' : opening);
      if (qqSearchRequest.current !== revision) return;
      if (received.followedPlaylist) {
        if (!revealTrack) { openQQMusic(received.id); return; }
        const location = findTrackInPlaylists([received], revealTrack);
        if (location) {
          openQQMusic(received.id);
          setTrackReveal({ playlistId: received.id, url: location.track.url, select: selectOnTrackLocate });
        } else if (!revealInFallback()) {
          openQQMusic(received.id);
          inform('当前歌曲已不在这张 QQ 音乐歌单中');
        }
        return;
      }
      if (received.accountPlaylist) setQQSearch({ query, revision, ...received.accountPlaylist });
      const published = newerPlaylist();
      const result = published ?? received;
      if (!published) {
        setQQResults(previous => {
          if (!refresh || !result.partial || previous?.id !== result.id) return result;
          return accountPlaylist ? { ...result, tracks: previous.tracks } : previous;
        });
        if (refresh && result.partial && !accountPlaylist) setQQError('平台只返回了部分歌曲，请稍后重试');
      }
      if (revealTrack) {
        const location = findTrackInPlaylists([result], revealTrack);
        if (location) setTrackReveal({ playlistId: result.id, url: location.track.url, select: selectOnTrackLocate });
        else if (!revealInFallback()) inform('当前歌曲已不在这张 QQ 音乐歌单中');
      }
    } catch (error) {
      if (qqSearchRequest.current === revision && !newerPlaylist() && !revealInFallback()) setQQError(error instanceof Error
        ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'QQ 音乐加载失败');
    } finally {
      if (qqSearchRequest.current === revision) setQQLoading(false);
    }
  }

  const openQQMusic = useEventCallback((playlistId?: string) => {
    setQQPickerAccount('');
    qqSearchRequest.current++;
    setQQSearch(null); setQQResults(null); setQQLoading(false); setQQError('');
    closePanels();
    if (playlistId) { library.select(playlistId); setQQPlaylistVisit(visit => visit + 1); }
    else {
      library.select('favorites');
      requestAnimationFrame(() => document.getElementById('song-search')?.focus());
    }
    showPage();
  });
  const openQQAccountPlaylist = (id: string) => {
    if (!qqDirectory?.accountId) return;
    setQQPickerAccount('');
    closePanels();
    void searchQQMusic(qqMusicPlaylistUrl('qqmusic-' + id), {
      accountPlaylist: { accountId: qqDirectory.accountId, playlistId: id },
    });
  };
  const containsQQAccountPlaylist = useEventCallback((account: string, id: string) =>
    Boolean(account && account === qqAccountId && qqVisibleItems.some(item => item.id === id && item.count !== 0)));
  const readQQAccountPlaylist = useEventCallback(async (account: string, id: string) => {
    if (!bridge || !containsQQAccountPlaylist(account, id)) throw new Error('QQ 音乐歌单已不可用，请重新选择');
    const result = await bridge.qqMusicAccountPlaylist(account, id);
    if (!containsQQAccountPlaylist(account, id) || result.id !== 'qqmusic-' + id) throw new Error('QQ 音乐歌单已不可用，请重新选择');
    if (result.partial) throw new Error('QQ 音乐歌单未能完整读取，请重试');
    if (!result.tracks.length) throw new Error('QQ 音乐歌单里还没有可播放的歌曲');
    return result;
  });
  const acceptQQDirectory = useEventCallback((directory: QQMusicDirectory) => {
    setQQDirectory(directory);
    setQQDirectoryError(directory.error ?? '');
    if (listenPage !== 'qqmusic' || !qqSearch?.accountId) return;
    if ((directory.loading || directory.error) && qqSearch.accountId === directory.accountId) return;
    const entry = directory.items.find(item => item.id === qqSearch.playlistId);
    if (qqSearch.accountId !== directory.accountId || !entry) {
      openQQMusic();
    } else {
      setQQResults(previous => previous?.id === 'qqmusic-' + entry.id && previous.name !== entry.name
        ? { ...previous, name: entry.name } : previous);
    }
  });
  const showingQQPlaylist = appMode === 'listen' && listenPage === 'qqmusic';
  const visibleQQPreview = showingQQPlaylist && !settingsOpen && !qqPickerAccount && !qqLoading ? qqPublicPlaylistId : '';
  const acceptQQPlaylist = useEventCallback((update: QQMusicPlaylistUpdate) => {
    const { accountId, playlistId } = update;
    if (accountId ? qqSearch?.accountId !== accountId || qqSearch?.playlistId !== playlistId
      : visibleQQPreview !== playlistId) return;
    if (!update.result) {
      if (!qqLoading) setQQError(update.error);
      return;
    }
    const { result } = update;
    if (result.partial) {
      if (accountId) setQQResults(previous => previous?.id === result.id ? { ...result, tracks: previous.tracks } : result);
      return;
    }
    if (accountId) qqPublishedPlaylist.current = update;
    setQQResults(result);
    if (accountId) setQQLoading(false);
    setQQError('');
  });
  const visibleQQAccount = showingQQPlaylist ? qqSearch?.accountId ?? (visibleQQPreview ? '' : undefined) : undefined;
  const visibleQQPlaylist = visibleQQAccount ? qqSearch?.playlistId : visibleQQPreview || undefined;
  const failedQQPreview = Boolean(visibleQQPreview && (qqError || qqResults?.partial));
  useEffect(() => {
    void bridge?.setVisibleQQMusicPlaylist(visibleQQAccount, visibleQQPlaylist, failedQQPreview).catch(() => {});
  }, [visibleQQAccount, visibleQQPlaylist, failedQQPreview]);
  const retryOnlineSources = useEventCallback(() => {
    const failedVisiblePlaylist = Boolean(visibleQQPlaylist && !qqLoading && (qqError || qqResults?.partial));
    const failedAccountRead = Boolean(qqDirectoryError) || Boolean(visibleQQAccount && failedVisiblePlaylist);
    const failedPreview = !visibleQQAccount && failedVisiblePlaylist;
    const failedRead = failedAccountRead ? (failedPreview ? 'both' : 'account') : failedPreview ? 'preview' : undefined;
    void bridge?.retryOnlineSourcesAfterReconnect(failedRead).catch(() => {});
  });
  useEffect(() => {
    window.addEventListener('online', retryOnlineSources);
    return () => window.removeEventListener('online', retryOnlineSources);
  }, [retryOnlineSources]);
  useEffect(() => {
    if (!bridge || (appMode !== 'listen' && !taskbarPlaylistSettingsOpen)) return;
    let active = true;
    const offDirectory = bridge.onQQMusicDirectoryChanged(value => { if (active) acceptQQDirectory(value); });
    const offPlaylist = bridge.onQQMusicPlaylistChanged(value => { if (active) acceptQQPlaylist(value); });
    const force = qqDirectoryAttempt > qqDirectoryAttemptHandled.current;
    qqDirectoryAttemptHandled.current = qqDirectoryAttempt;
    setQQDirectoryReading(true);
    if (force) setQQDirectoryError('');
    void bridge.qqMusicDirectory(force).then(value => { if (active) acceptQQDirectory(value); })
      .catch(error => {
        if (active) setQQDirectoryError(error instanceof Error
          ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'QQ 音乐歌单目录读取失败');
      }).finally(() => { if (active) setQQDirectoryReading(false); });
    return () => { active = false; offDirectory(); offPlaylist(); };
  }, [appMode, taskbarPlaylistSettingsOpen, acceptQQDirectory, acceptQQPlaylist, qqDirectoryAttempt]);

  const qqOwnedPlaylist = qqAccountId && qqSearch?.accountId === qqAccountId
    ? qqDirectory?.items.find(item => item.id === qqSearch.playlistId && (item.canManage || item.canEditTracks)) : undefined;
  const canReorderQQTracks = qqOwnedPlaylist && qqOwnedPlaylist.canManage && qqResults && !qqResults.partial &&
    (qqOwnedPlaylist.count === undefined || qqResults.tracks.length === qqOwnedPlaylist.count) && !qqLoading && !shufflePlaylistTracks;

  async function reorderQQTracks(from: string, target: string, after: boolean) {
    if (!bridge || !qqOwnedPlaylist || !canReorderQQTracks) return;
    try {
      const { warning } = await bridge.qqMusicReorderTracks({ account: qqAccountId, id: qqOwnedPlaylist.id, from, target, after });
      if (warning) inform(warning);
    } catch (error) { fail(error); }
  }

  function moveQQTrack(index: number, direction: number) {
    const from = qqResults?.tracks[index];
    const target = qqResults?.tracks[index + direction];
    if (from && target) void reorderQQTracks(from.url, target.url, direction > 0);
  }

  useEffect(() => {
    setQQPreferenceError('');
    if (!bridge || !qqAccountId) { setQQPreferences(undefined); return; }
    let active = true;
    const received: Partial<{ selected: string[]; order: string[] }> = {};
    const off = bridge.onQQMusicPreferenceChanged(({ field, id, selected }) => {
      if (!active || id !== qqAccountId) return;
      const key = field === 'qqMusicVisibility' ? 'selected' : 'order';
      received[key] = selected;
      setQQPreferences(previous => previous?.id === id ? { ...previous, [key]: selected } : previous);
    });
    void bridge.qqMusicPreferences(qqAccountId).then(value => {
      if (active) setQQPreferences({ id: qqAccountId, ...value, ...received });
    }).catch(() => { if (active) setQQPreferenceError('QQ 音乐歌单设置读取失败'); });
    return () => { active = false; off(); };
  }, [qqAccountId, qqPreferenceAttempt]);

  useEffect(() => {
    if (appMode !== 'listen' || listenPage !== 'qqmusic' || qqPickerAccount !== qqAccountId) setQQPickerAccount('');
  }, [appMode, listenPage, qqPickerAccount, qqAccountId]);

  async function saveQQPreference(field: QQMusicPreference, values: string[]) {
    if (!bridge || !activeQQPreferences) return;
    const saved = await bridge.saveQQMusicPreference(field, qqAccountId, values);
    const key = field === 'qqMusicVisibility' ? 'selected' : 'order';
    setQQPreferences(previous => previous?.id === qqAccountId ? { ...previous, [key]: saved } : previous);
  }

  function reorderQQPlaylist(from: string, target: string, after: boolean) {
    if (!activeQQPreferences || qqOrderSaving || pinnedQQIds.has(from) || pinnedQQIds.has(target)) return;
    const eligible = qqManualItems.filter(item => !pinnedQQIds.has(item.id));
    const previous = [...new Set([...activeQQPreferences.order, ...qqManualItems.map(item => item.id)])];
    const order = moveNeteaseCollection(previous, eligible.map(item => item.id), from, target, after);
    if (order.every((id, index) => previous[index] === id)) return;
    setQQOrderSaving(true);
    void saveQQPreference('qqMusicOrder', order).catch(fail).finally(() => setQQOrderSaving(false));
  }

  async function importQQPlaylist() {
    if (!bridge || !qqDisplayedPlaylist || !library.ready || qqImporting) return;
    const id = qqMusicPlaylistId(qqDisplayedPlaylist.id);
    if (!id) return;
    setQQImporting(true);
    try {
      const accountId = qqSearch?.accountId && qqSearch.playlistId === id ? qqSearch.accountId
        : qqDirectory?.items.some(item => item.id === id) ? qqDirectory.accountId : undefined;
      const result = accountId
        ? await bridge.qqMusicAccountPlaylist(accountId, id, true)
        : await bridge.qqMusicLookup(qqMusicPlaylistUrl(qqDisplayedPlaylist.id), 1, 'refresh');
      if (result.id !== qqDisplayedPlaylist.id) throw new Error('QQ 音乐返回了其他歌单，请重新选择');
      await library.importQQCollection(result);
    } catch (error) { fail(error); }
    finally { setQQImporting(false); }
  }

  const followQQMusic = useEventCallback(async (input: string, account?: string) => {
    if (qqFollowing) return;
    setQQFollowing(true);
    try {
      const id = await library.followQQCollection(input, account);
      openQQMusic(id);
    } finally {
      setQQFollowing(false);
    }
  });

  const refreshQQMusic = useEventCallback((id: string) => {
    if (!bridge) return Promise.resolve();
    const current = qqRefreshes.current.get(id);
    if (current) return current;
    setQQRefreshing(id);
    const task = bridge.refreshQQMusicPlaylist(id)
      .then(result => {
        if (result.stale) inform('刷新期间 QQ 音乐账号已变化，请重试');
        else if (result.conflict) inform('刷新期间歌单已更新，已保留最新内容');
        else if (result.partial) inform('平台只返回了部分歌曲，原有歌曲已保留');
      })
      .catch(fail)
      .finally(() => {
        qqRefreshes.current.delete(id);
        setQQRefreshing(active => active === id ? '' : active);
      });
    qqRefreshes.current.set(id, task);
    return task;
  });
  const retryQQDirectory = useEventCallback(() => {
    if (qqDirectoryError) setQQDirectoryAttempt(attempt => attempt + 1);
    else if (qqPreferenceError) setQQPreferenceAttempt(attempt => attempt + 1);
  });
  const syncQQAccountPlaylists = useEventCallback(async () => {
    if (!bridge || qqAccountSyncing) return;
    setQQAccountSyncing(true);
    setQQSyncError('');
    try {
      if (await bridge.syncQQMusicAccountPlaylists() === false) setQQSyncError('部分 QQ 音乐歌单暂未完整更新，请重试');
    } catch (error) {
      setQQSyncError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'QQ 音乐歌单同步失败');
    } finally { setQQAccountSyncing(false); }
  });

  function showAccountPlaylist(result: Playlist, qqId: string) {
    setQQSearch({ query: qqMusicPlaylistUrl(result.id), revision: ++qqSearchRequest.current, accountId: qqAccountId, playlistId: qqId });
    setQQResults(result); setQQLoading(false); setQQError(''); setQQPickerAccount('');
  }
  const retryQQPreferences = () => setQQPreferenceAttempt(attempt => attempt + 1);
  return {
    qqInspirationPlaylist, searchQQMusic, qqWorkspaceAccount, qqWorkspacePlaylist, qqDisplayedPlaylist,
    qqDirectory, setQQPickerAccount, qqVisiblePlaylistIds, qqVisibleItems, containsQQAccountPlaylist,
    qqAccountId, readQQAccountPlaylist, qqResults, qqSavedPlaylist, qqSearch, openQQMusic, refreshQQMusic,
    qqDirectoryError, qqSyncError, qqAccountSyncing, pinnedQQIds, qqPreferenceError, activeQQPreferences,
    qqOrderSaving, visibleQQPreview, qqPickerAccount, qqLoading, qqOwnedPlaylist, retryQQDirectory,
    syncQQAccountPlaylists, reorderQQPlaylist, followQQMusic, openQQAccountPlaylist, qqPaginated,
    saveQQPreference, qqPlaylistView, qqDisplayTracks, setQQPagePlaylist, qqKeywordSearch, qqSearchPage,
    qqError, qqFollowedError, canReorderQQTracks, reorderQQTracks, moveQQTrack, qqImporting,
    importQQPlaylist, qqRefreshing, qqFollowing, qqPublicPlaylistId, qqDirectoryReading,
    showAccountPlaylist, retryQQPreferences,
  };
}

export type QQMusicController = ReturnType<typeof useQQMusic>;
