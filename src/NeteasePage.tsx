import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronLeft, ChevronRight, Import, ListChecks, ListMusic, ListX, LoaderCircle, LogOut, Music2, Pencil, Play, Plus, QrCode, RefreshCcw, Trash2, X } from 'lucide-react';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import type { NeteaseCollection, NeteasePlaylist, NeteaseProfile, NeteaseSongs, PlaylistDisplayMode, TrackIndicators } from './types';
import { PlaylistAction, PlaylistCoverPlayCount, PlaylistView, type LibraryDialog } from './MusicLibrary';
import { neteasePlaylistId, NETEASE_PLAYLIST_PAGE_SIZE } from '../shared/netease.mjs';
import { createMetadataPageCache } from '../shared/metadata-page-cache.mjs';
import { moveNeteaseCollection, sortNeteaseCollections } from '../shared/netease-order.mjs';
import { sortRecentlyPlayedPlaylists } from '../shared/listening.mjs';
import { loadNeteaseDirectory, refreshNeteaseCollections } from '../shared/netease-directory.mjs';
import { playlistTracksType, remoteTracksType, remoteTrackDrag } from '../shared/remote-track-drag.mjs';
import { NeteasePlaylistPicker } from './NeteasePlaylistPicker';
import { ActionMenu } from './ActionMenu';
import { useReorderPreview } from './useReorderPreview';
import { useEventCallback } from './useEventCallback';
import { usePlaylistTrackOrder } from './usePlaylistTrackOrder';

const bridge = window.shengban;
const collectionOrderType = 'application/x-kilikili-netease-order';
const collectionPageSize = 30;
const playlistPageCount = (total: number) => Math.max(1, Math.ceil(total / NETEASE_PLAYLIST_PAGE_SIZE));
const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '网易云请求失败，请重试';

function CollectionCover({ cover, playCount }: { cover?: string; playCount?: number }) {
  const [failedCover, setFailedCover] = useState<string>();
  return <span className="netease-collection-cover">
    {cover && cover !== failedCover ? <img src={cover} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false}
      onError={() => setFailedCover(cover)} /> : <Music2 size={25} />}
    {playCount !== undefined && <PlaylistCoverPlayCount plays={playCount} />}
  </span>;
}

export interface NeteasePlaylistAccess {
  playFromTaskbar(id: string, commit: (playlist: Playlist) => boolean): Promise<boolean>;
  read(account: string, id: string): Promise<Playlist>;
  contains(account: string, id: string): boolean;
  retryDirectory(): void;
}

export type NeteaseMixDirectory = {
  account: string;
  items: NeteaseCollection[];
  loading: boolean;
  error: string;
};

export type NeteasePlayablePlaylist = Playlist & { partial?: boolean };

interface Props {
  active: boolean;
  enabled: boolean;
  sidebarTarget: HTMLElement | null;
  onOpen(): void;
  search: { query: string; revision: number } | null;
  activeUrl: string;
  ready: boolean;
  displayMode: PlaylistDisplayMode;
  playCounts?: ReadonlyMap<string, number>;
  fullPlaylist: boolean;
  shufflePlaylistTracks?: boolean;
  reorderAnimation: boolean;
  recentPlaylistIds: string[];
  shuffle: boolean;
  playing: boolean;
  indicators: TrackIndicators;
  downloadedUrls: Set<string>;
  onPlay(playlist: NeteasePlayablePlaylist, index?: number): void;
  onPlaylistChange(playlist: NeteasePlayablePlaylist | null): void;
  playlistAccess: Ref<NeteasePlaylistAccess>;
  loadTaskbarDirectory: boolean;
  onTaskbarCollections(items: NeteaseCollection[]): void;
  loadMixDirectory: boolean;
  onMixDirectory(state: NeteaseMixDirectory): void;
  onNext(track: VideoTrack, playlist: Playlist): void;
  onLyrics(track: VideoTrack): void;
  onComments(track: VideoTrack): void;
  onDialog(dialog: LibraryDialog): void;
  onImport(id: string, name: string, tracks: VideoTrack[]): Promise<void>;
}

export const NeteasePage = memo(function NeteasePage({ search, active, enabled, sidebarTarget, onOpen, activeUrl, ready, displayMode, playCounts, fullPlaylist, shufflePlaylistTracks = false, reorderAnimation, recentPlaylistIds, shuffle, playing, indicators, downloadedUrls, onPlay, onPlaylistChange, playlistAccess, loadTaskbarDirectory, onTaskbarCollections, loadMixDirectory, onMixDirectory, onNext, onLyrics, onComments, onDialog, onImport }: Props) {
  const [profile, setProfile] = useState<NeteaseProfile | null>(null);
  const [accountReady, setAccountReady] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [collectionError, setCollectionError] = useState('');
  const [collections, setCollections] = useState<NeteaseCollection[]>([]);
  const [collectionPage, setCollectionPage] = useState(1);
  const [recentCollectionPage, setRecentCollectionPage] = useState(1);
  const [collectionsMore, setCollectionsMore] = useState(false);
  const [collectionBusy, setCollectionBusy] = useState(false);
  const [songs, setSongs] = useState<NeteaseSongs | NeteasePlaylist | null>(null);
  const [view, setView] = useState<{ kind: 'search' | 'playlist'; input: string; page: number; all: boolean } | null>(null);
  const [playlistVisit, setPlaylistVisit] = useState(0);
  const [shuffledPage, setShuffledPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [collectionOrder, setCollectionOrder] = useState<{ account: string; ids: string[] } | null>(null);
  const [orderError, setOrderError] = useState('');
  const [orderAttempt, setOrderAttempt] = useState(0);
  const [visibility, setVisibility] = useState<{ account: string; ids: string[] | null } | null>(null);
  const [directory, setDirectory] = useState<{ account: string; items: NeteaseCollection[] } | null>(null);
  const [directoryError, setDirectoryError] = useState('');
  const [directoryAttempt, setDirectoryAttempt] = useState(0);
  const [visibilityError, setVisibilityError] = useState('');
  const [visibilityAttempt, setVisibilityAttempt] = useState(0);
  const [managing, setManaging] = useState(false);
  const visibilityRevision = useRef(0);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const [dragging, setDragging] = useState('');
  const [orderDrop, setOrderDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [songDrop, setSongDrop] = useState('');
  const orderDrag = useRef('');
  const orderRef = useRef(collectionOrder);
  const orderRevision = useRef(0);
  orderRef.current = collectionOrder;
  const [importing, setImporting] = useState(false);
  const [mutating, setMutating] = useState(false);
  const mutationPending = useRef(false);
  const [collectionMenu, setCollectionMenu] = useState<{ item: NeteaseCollection; x: number; y: number } | null>(null);
  const closeCollectionMenu = useCallback(() => setCollectionMenu(null), []);
  const [login, setLogin] = useState(false);
  const [songCache] = useState(() => createMetadataPageCache<NeteaseSongs | NeteasePlaylist>({}));
  const [fullPlaylistCache] = useState(() => createMetadataPageCache<NeteaseSongs | NeteasePlaylist>({ maxPages: 2 }));
  const panel = useRef<HTMLElement>(null);
  const scroll = useRef(0);
  const request = useRef(0);
  const accountRequest = useRef(0);
  const metadataRequest = useRef(0);
  const capabilityChecks = useRef(new Set<string>());
  const mounted = useRef(true);
  const props = useRef({ onImport });
  const appliedSearch = useRef<Props['search'] | undefined>(undefined);
  const live = useRef({ view, songs, collectionPage, visibility, directory });
  live.current = { view, songs, collectionPage, visibility, directory };
  props.current = { onImport };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; appliedSearch.current = undefined; request.current++; accountRequest.current++; metadataRequest.current++; };
  }, []);
  useEffect(() => {
    if (enabled && !accountReady) void refreshAccount();
    if (!enabled) setLogin(false);
  }, [enabled]);
  useEffect(() => bridge?.onNeteaseAccountChanged(state => {
    accountRequest.current++;
    metadataRequest.current++;
    visibilityRevision.current++; setVisibilityAttempt(value => value + 1); setManaging(false);
    profileRef.current = state.profile;
    setCollectionMenu(null);
    clearSongs(); setCollections([]); setCollectionsMore(false); setCollectionPage(1); setRecentCollectionPage(1);
    setCollectionBusy(false); setAccountError(''); setCollectionError(''); setProfile(state.profile);
    setAccountReady(true); setLogin(false);
    if (state.profile) void loadCollections();
  }), []);
  useEffect(() => bridge?.onNeteaseMetadataChanged(update => {
    if (!mounted.current || profileRef.current?.id !== update.account) return;
    if (update.kind === 'invalidated') {
      const current = live.current;
      songCache.clear();
      fullPlaylistCache.clear();
      if (update.deleted) {
        setCollectionMenu(null);
        setCollections(items => items.filter(item => item.id !== update.id));
        setDirectory(value => value ? { ...value, items: value.items.filter(item => item.id !== update.id) } : value);
        const order = orderRef.current;
        if (order?.account === update.account && order.ids.includes(update.id)) {
          saveCollectionOrder({ ...order, ids: order.ids.filter(id => id !== update.id) });
        }
        if (current.view?.kind === 'playlist' && neteasePlaylistId(current.view.input) === update.id) clearSongs();
      }
      if (update.created) {
        const created = update.created;
        setCollections(items => [created, ...items.filter(item => item.id !== created.id)]);
        setDirectory(value => value?.account === update.account
          ? { ...value, items: [created, ...value.items.filter(item => item.id !== created.id)] } : value);
      }
      if (update.renamed) {
        const rename = (item: NeteaseCollection) => item.id === update.id ? { ...item, name: update.renamed! } : item;
        setCollections(items => items.map(rename));
        setDirectory(value => value ? { ...value, items: value.items.map(rename) } : value);
        setSongs(value => value && 'id' in value && value.id === update.id ? { ...value, name: update.renamed! } : value);
      }
      const visible = current.visibility;
      if ((update.created || update.deleted) && visible?.account === update.account && visible.ids !== null) {
        const ids = update.created ? [...new Set([...visible.ids, update.id])] : visible.ids.filter(id => id !== update.id);
        const visibilityRequest = visibilityRevision.current;
        setVisibility({ account: update.account, ids });
        void bridge!.saveNeteaseVisibility(update.account, ids).catch(value => {
          if (mounted.current && visibilityRevision.current === visibilityRequest && profileRef.current?.id === update.account) {
            setVisibilityError(`云端已修改，但歌单显示设置保存失败：${message(value)}`);
          }
        });
      }
      void loadCollections(update.deleted || update.created ? 1 : current.collectionPage, true, true);
      if (!update.deleted && current.view?.kind === 'playlist' &&
          (update.ids || [update.id]).includes(neteasePlaylistId(current.view.input))) {
        void loadSongs('playlist', current.view.input, current.view.page, true, true);
      }
    } else if (update.kind === 'directory') {
      // A complete newer snapshot supersedes pending directory results and their errors.
      if (!update.pages.length || update.pages.at(-1)?.hasMore) return;
      metadataRequest.current++; setCollectionError(''); setCollectionBusy(false);
      const last = update.pages.at(-1);
      const current = update.pages.find(page => page.page === live.current.collectionPage) || (last && !last.hasMore ? last : undefined);
      if (current) { setCollections(current.items); setCollectionPage(current.page); setCollectionsMore(current.hasMore); }
      setDirectory({ account: update.account, items: update.pages.flatMap(page => page.items) });
    } else {
      songCache.set(JSON.stringify(['playlist', update.result.id, update.result.page]), update.result);
      const current = live.current;
      if (current.view?.kind === 'playlist' && !current.view.all && neteasePlaylistId(current.view.input) === update.result.id &&
          current.view.page === update.result.page &&
          current.songs?.page === update.result.page) {
        if (update.result.page > playlistPageCount(update.result.total)) {
          void loadSongs('playlist', current.view.input, playlistPageCount(update.result.total), true);
        } else {
          request.current++; setSongs(update.result); setError(''); setBusy(false);
        }
      }
    }
  }), []);
  useEffect(() => {
    if (!active || appliedSearch.current === search) return;
    appliedSearch.current = search;
    if (search?.query) { setManaging(false); void loadSongs('search', search.query, 1); }
  }, [search, active]);
  useEffect(() => {
    if (active && !managing && accountReady && profile && !view && !collectionBusy && visibilityReady && sidebarCollections.length) {
      void loadSongs('playlist', sidebarCollections[0].id);
    }
  }, [active, managing, accountReady, profile, view, collectionBusy, collections, visibility, directory]);
  useLayoutEffect(() => {
    if (active && !managing && panel.current) panel.current.scrollTop = scroll.current;
  }, [active, managing]);
  useEffect(() => { if (!active) setManaging(false); }, [active]);
  useEffect(() => {
    let current = true;
    const revision = ++visibilityRevision.current;
    setVisibility(null); setDirectory(null); setVisibilityError(''); setManaging(false);
    if (!profile || !bridge) return;
    const account = profile.id;
    const desktop = bridge;
    let selectionRequest = 0;
    const isCurrent = () => current && revision === visibilityRevision.current && profileRef.current?.id === account;
    function report(value: unknown) {
      if (isCurrent()) setVisibilityError(`歌单显示设置读取失败：${message(value)}`);
    }
    async function accept(ids: string[] | null) {
      if (!isCurrent()) return;
      const requestId = ++selectionRequest;
      setVisibility({ account, ids });
      setVisibilityError('');
      const cached = live.current.directory;
      if (!ids?.length || (cached && cached.account === account && ids.every(id => cached.items.some(item => item.id === id)))) return;
      // Selected IDs can span several pages. Apply the filter immediately while the full directory loads.
      const metadata = metadataRequest.current;
      const stillSelected = () => isCurrent() && selectionRequest === requestId;
      try {
        const items = await loadNeteaseDirectory(page => desktop.neteasePlaylists(page), stillSelected);
        if (items && stillSelected() && metadata === metadataRequest.current) setDirectory({ account, items });
      } catch (value) { if (stillSelected()) report(value); }
    }
    const off = desktop.onNeteaseVisibilityChanged?.(value => {
      if (value.id === account) void accept(value.selected);
    });
    void desktop.loadNeteaseVisibility(account).then(ids => {
      if (!selectionRequest) void accept(ids);
    }).catch(value => { if (!selectionRequest) report(value); });
    return () => { current = false; visibilityRevision.current++; off?.(); };
  }, [profile?.id, visibilityAttempt]);
  useEffect(() => {
    let current = true;
    orderRevision.current++;
    setCollectionOrder(null); setOrderError('');
    if (profile && bridge) {
      void bridge.loadNeteaseOrder(profile.id).then(ids => {
        if (current) setCollectionOrder({ account: profile.id, ids });
      }).catch(value => { if (current) setOrderError(`歌单顺序读取失败：${message(value)}`); });
    }
    return () => { current = false; orderRevision.current++; };
  }, [profile?.id, orderAttempt]);
  function clearDrag() { orderDrag.current = ''; setDragging(''); setOrderDrop(null); setSongDrop(''); }
  useEffect(() => { clearDrag(); }, [active, collectionPage, collectionBusy, profile?.id, view, displayMode]);
  useEffect(() => {
    const clear = () => clearDrag();
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') clearDrag(); };
    window.addEventListener('dragend', clear); window.addEventListener('drop', clear);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('dragend', clear); window.removeEventListener('drop', clear);
      window.removeEventListener('keydown', key);
    };
  }, []);
  const orderReady = Boolean(profile && collectionOrder?.account === profile.id);
  const visibilityReady = Boolean(profile && visibility?.account === profile.id);
  const visibleIds = visibilityReady ? visibility!.ids : null;
  const selectedIds = useMemo(() => visibleIds !== null ? new Set(visibleIds) : null, [visibleIds]);
  const explicitSelection = visibilityReady && selectedIds !== null;
  const sortingByRecency = recentPlaylistIds.length > 0;
  const recentIds = useMemo(() => new Set(recentPlaylistIds), [recentPlaylistIds]);
  const fullDirectory = directory?.account === profile?.id ? directory?.items : undefined;
  const recentPagination = Boolean(!explicitSelection && sortingByRecency && fullDirectory);
  const sourceCollections = (explicitSelection || recentPagination) && fullDirectory ? fullDirectory : collections;
  const orderedCollections = useMemo(() => sortRecentlyPlayedPlaylists(sortNeteaseCollections(
    visibilityReady ? sourceCollections.filter(item => !selectedIds || selectedIds.has(item.id)) : [],
    orderReady ? collectionOrder!.ids : []), recentPlaylistIds),
  [visibilityReady, sourceCollections, selectedIds, orderReady, collectionOrder, recentPlaylistIds]);
  const lastSidebarPage = Math.max(1, Math.ceil(orderedCollections.length / collectionPageSize));
  const sidebarPage = recentPagination ? Math.min(recentCollectionPage, lastSidebarPage) : collectionPage;
  const sidebarCollections = recentPagination
    ? orderedCollections.slice((sidebarPage - 1) * collectionPageSize, sidebarPage * collectionPageSize) : orderedCollections;
  const reorderableIds = sidebarCollections.filter(item => !recentIds.has(item.id)).map(item => item.id);
  useEffect(() => { if (!sortingByRecency) setRecentCollectionPage(1); }, [sortingByRecency, profile?.id]);
  const taskbarCollections = useMemo(() => {
    if (!enabled || !visibilityReady) return [];
    const items = directory?.account === profile?.id && directory ? directory.items : collections;
    return sortNeteaseCollections(items.filter(item => !selectedIds || selectedIds.has(item.id)), collectionOrder?.ids || []);
  }, [enabled, visibilityReady, directory, profile?.id, collections, selectedIds, collectionOrder]);
  useEffect(() => onTaskbarCollections(taskbarCollections), [taskbarCollections, onTaskbarCollections]);
  const directoryComplete = Boolean(fullDirectory || (explicitSelection && selectedIds.size === 0) ||
    (collectionPage === 1 && !collectionsMore && !collectionBusy && !collectionError));
  const mixError = accountError || visibilityError || (!directoryComplete && (collectionError || directoryError)) || '';
  const mixLoading = Boolean(bridge && !mixError && (!accountReady || (profile && (!visibilityReady || !directoryComplete))));
  useEffect(() => {
    if (loadMixDirectory) onMixDirectory({ account: profile?.id || '', items: taskbarCollections, loading: mixLoading, error: mixError });
  }, [loadMixDirectory, onMixDirectory, profile?.id, taskbarCollections, mixLoading, mixError]);
  useEffect(() => {
    const desktop = bridge;
    const account = profile?.id;
    if (!desktop || !account || !enabled || !(loadTaskbarDirectory || sortingByRecency || loadMixDirectory) ||
        !visibilityReady || explicitSelection || collectionBusy || collectionError || directoryComplete) return;
    setDirectoryError('');
    const revision = metadataRequest.current;
    let active = true;
    const current = () => active && metadataRequest.current === revision && profileRef.current?.id === account;
    void loadNeteaseDirectory(page => desktop.neteasePlaylists(page), current).then(items => {
      if (items && current()) setDirectory({ account, items });
    }).catch(value => { if (current()) setDirectoryError(message(value)); });
    return () => { active = false; };
  }, [profile?.id, enabled, loadTaskbarDirectory, sortingByRecency, loadMixDirectory, visibilityReady, explicitSelection,
    collectionBusy, collectionError, directoryComplete, collectionPage, directoryAttempt]);
  const retryDirectory = useEventCallback(() => {
    if (visibilityError) {
      setVisibilityError('');
      setVisibilityAttempt(value => value + 1);
    } else if (accountError || collectionError) {
      void refreshAccount(true);
    } else {
      setDirectoryError('');
      setDirectoryAttempt(value => value + 1);
    }
  });
  const containsCollection = useEventCallback((account: string, id: string) => enabled && mounted.current &&
    profileRef.current?.id === account && taskbarCollections.some(item => item.id === id && item.count > 0));
  const readCollection = useEventCallback(async (account: string, id: string) => {
    if (!bridge || !containsCollection(account, id)) throw new Error('网易云歌单已不可用，请重新选择');
    const result = await bridge.neteasePlaylist(id, 1, true);
    if (!containsCollection(account, id) || result.id !== id) throw new Error('网易云歌单已不可用，请重新选择');
    if (result.hasMore || result.tracks.length !== result.total) throw new Error('网易云歌单未能完整读取，请重试');
    return { id: `netease:${id}`, name: result.name, tracks: result.tracks };
  });
  const playTaskbarCollection = useEventCallback(async (id: string, commit: (playlist: Playlist) => boolean) => {
    const account = profileRef.current?.id;
    if (!bridge || !account || !containsCollection(account, id)) return false;
    const revision = request.current;
    const result = await bridge.neteasePlaylist(id, 1, true);
    if (revision !== request.current || !containsCollection(account, id) || result.id !== id || !result.tracks.length ||
        !commit({ id: `netease:${id}`, name: result.name, tracks: result.tracks })) return false;
    showCollection(id);
    return true;
  });
  useImperativeHandle(playlistAccess, () => ({
    playFromTaskbar: playTaskbarCollection, read: readCollection, contains: containsCollection, retryDirectory,
  }), [playTaskbarCollection, readCollection, containsCollection, retryDirectory]);
  const orderRoot = useRef<HTMLDivElement>(null);
  useReorderPreview({ root: orderRoot, ids: reorderableIds, dragging, enabled: reorderAnimation,
    tile: displayMode === 'tile', context: `${profile?.id}:${displayMode}:${active}:${sidebarPage}:${collectionBusy}`,
    type: collectionOrderType, onReorder: reorderCollection, onFinish: clearDrag });
  async function saveVisibility(ids: string[], items: NeteaseCollection[]) {
    if (!bridge || !profile) throw new Error('请先登录网易云音乐');
    const account = profile.id, revision = visibilityRevision.current;
    const saved = await bridge.saveNeteaseVisibility(account, ids);
    if (!mounted.current || revision !== visibilityRevision.current || profileRef.current?.id !== account) return;
    setVisibility({ account, ids: saved }); setDirectory({ account, items }); setManaging(false);
  }
  function saveCollectionOrder(next: { account: string; ids: string[] }) {
    const revision = ++orderRevision.current;
    orderRef.current = next; setCollectionOrder(next); setOrderError('');
    void bridge?.saveNeteaseOrder(next.account, next.ids).catch(value => {
      if (mounted.current && revision === orderRevision.current && orderRef.current?.account === next.account) {
        setOrderError(`歌单顺序保存失败：${message(value)}`);
      }
    });
  }
  function reorderCollection(from: string, target: string, after: boolean) {
    const previous = orderRef.current;
    if (!bridge || !profile || previous?.account !== profile.id || collectionBusy) return;
    const ids = moveNeteaseCollection(previous.ids, reorderableIds, from, target, after);
    if (ids === previous.ids || ids.length === previous.ids.length && ids.every((id, index) => previous.ids[index] === id)) return;
    saveCollectionOrder({ account: profile.id, ids });
  }

  function clearSongs() {
    songCache.clear(); fullPlaylistCache.clear(); request.current++;
    setView(null); setSongs(null); setError(''); setBusy(false);
  }

  async function loadCollections(page = 1, force = false, afterWrite = false) {
    if (!bridge) return;
    const revision = ++metadataRequest.current, account = profileRef.current?.id;
    const isCurrent = () => mounted.current && revision === metadataRequest.current && account === profileRef.current?.id;
    setCollectionBusy(true); setCollectionError('');
    try {
      const result = await refreshNeteaseCollections(number => bridge.neteasePlaylists(number, force), {
        page, all: live.current.visibility?.account === account &&
          Boolean(live.current.visibility?.ids?.length || (force && live.current.directory?.account === account)), isCurrent,
      });
      if (!result?.current || !isCurrent()) return;
      setCollections(result.current.items); setCollectionPage(result.current.page); setCollectionsMore(result.current.hasMore);
      if (result.directory && account) setDirectory({ account, items: result.directory });
      setCollectionError('');
    } catch (value) {
      if (isCurrent()) setCollectionError(afterWrite
        ? `修改已生效，歌单列表暂未刷新。${message(value)}；可点击右上角刷新，无需重复修改。` : message(value));
    } finally {
      if (isCurrent()) setCollectionBusy(false);
    }
  }
  async function refreshAccount(force = false) {
    if (!bridge) { setAccountReady(true); return; }
    const revision = ++accountRequest.current;
    // Invalidate earlier post-write refreshes before waiting for account verification.
    const directoryRevision = ++metadataRequest.current;
    setAccountError(''); setCollectionError(''); setCollectionBusy(true);
    try {
      const result = await bridge.neteaseAccount(force);
      if (!mounted.current || revision !== accountRequest.current) return;
      if (result.profile?.id !== profileRef.current?.id) clearSongs();
      profileRef.current = result.profile;
      setProfile(result.profile); setAccountReady(true);
      if (result.profile) {
        await loadCollections(collectionPage, force);
      }
      else setCollections([]);
    } catch (value) {
      if (mounted.current && revision === accountRequest.current) {
        setAccountError(message(value)); setAccountReady(true);
      }
    } finally {
      if (mounted.current && revision === accountRequest.current && directoryRevision === metadataRequest.current) setCollectionBusy(false);
    }
  }
  async function logout() {
    if (!bridge) return;
    accountRequest.current++;
    metadataRequest.current++;
    setCollectionBusy(false);
    try {
      await bridge.neteaseLogout();
    } catch (value) { if (mounted.current) setAccountError(message(value)); }
  }
  const loadSongs = useEventCallback(async (kind: 'search' | 'playlist', input: string, page: number = 1, force: boolean = false, afterWrite: boolean = false) => {
    const revision = ++request.current;
    const all = kind === 'playlist' && (fullPlaylist || shufflePlaylistTracks);
    if (all) page = 1;
    const key = JSON.stringify([kind, kind === 'playlist' ? neteasePlaylistId(input) || input : input.trim(), page]);
    const cache = all ? fullPlaylistCache : songCache;
    const cached = cache.peek(key);
    const previous = live.current.view;
    const knownPage = cached && (kind === 'search' || all || page <= playlistPageCount(cached.value.total)) ? cached : undefined;
    const sameList = previous?.kind === kind && previous.input === input && previous.all === all;
    const nextView = { kind, input, page, all };
    live.current.view = nextView;
    setView(nextView); setError('');
    setSongs(knownPage?.value ?? (sameList ? live.current.songs : null));
    if (knownPage?.fresh && !force) { setBusy(false); return; }
    setBusy(true);
    try {
      if (!bridge) throw new Error('网易云音乐需要 Windows 桌面版');
      const desktop = bridge;
      const result = await cache.load(key, async () => {
        const value = kind === 'search' ? await desktop.neteaseSearch(input, page) : await desktop.neteasePlaylist(input, page, all, force);
        if (all && (value.hasMore || value.tracks.length !== value.total)) throw new Error('网易云歌单未能完整读取，请重试');
        return value;
      });
      if (mounted.current && revision === request.current) {
        const lastPage = playlistPageCount(result.total);
        if (kind === 'playlist' && !all && page > lastPage) {
          void loadSongs(kind, input, lastPage, true, afterWrite); return;
        }
        setSongs(result);
      }
    } catch (value) {
      if (mounted.current && revision === request.current) setError(afterWrite
        ? `修改已同步到网易云，但歌曲列表刷新失败：${message(value)}` : message(value));
    } finally { if (mounted.current && revision === request.current) setBusy(false); }
  });
  useEffect(() => {
    if (active && view?.kind === 'playlist' && live.current.view === view && view.all !== (fullPlaylist || shufflePlaylistTracks)) {
      scroll.current = 0;
      if (panel.current) panel.current.scrollTop = 0;
      void loadSongs('playlist', view.input);
    }
  }, [active, view, fullPlaylist, shufflePlaylistTracks, loadSongs]);
  const shuffleView = active && view?.kind === 'playlist' && shufflePlaylistTracks;
  const entryKey = JSON.stringify([profile?.id, view?.kind, view?.input, playlistVisit]);
  useLayoutEffect(() => {
    if (!shuffleView) return;
    setShuffledPage(1);
    scroll.current = 0;
    if (panel.current) panel.current.scrollTop = 0;
  }, [shuffleView, entryKey, fullPlaylist]);
  function changeSongPage(page: number) {
    if (!view || busy || !shuffleView && songs?.page === page && view.page === page) return;
    scroll.current = 0;
    if (panel.current) panel.current.scrollTop = 0;
    if (shuffleView) setShuffledPage(page);
    else void loadSongs(view.kind, view.input, page);
  }
  function showCollection(id: string) {
    appliedSearch.current = search;
    if (shufflePlaylistTracks) setPlaylistVisit(visit => visit + 1);
    setManaging(false);
    onOpen(); void loadSongs('playlist', id);
    scroll.current = 0; if (panel.current) panel.current.scrollTop = 0;
  }
  async function importPlaylist() {
    if (!bridge || !view || view.kind !== 'playlist' || importing || !ready) return;
    setImporting(true); setError('');
    try {
      const all = await bridge.neteasePlaylist(view.input, 1, true);
      await props.current.onImport(all.id, all.name, all.tracks);
    } catch (value) { if (mounted.current) setError(message(value)); }
    finally { if (mounted.current) setImporting(false); }
  }
  async function reorderSong(url: string, direction?: number, target?: string, after?: boolean) {
    const current = live.current;
    const list = current.songs && 'id' in current.songs ? current.songs : null;
    const account = profileRef.current?.id;
    if (!bridge || !list || !account || mutationPending.current) return;
    mutationPending.current = true; setMutating(true); setError('');
    try {
      await bridge.neteaseReorderTracks({ account, id: list.id, url, direction, target, after });
      if (mounted.current && profileRef.current?.id === account && live.current.view?.kind === 'playlist' &&
          neteasePlaylistId(live.current.view.input) === list.id) {
        await loadSongs('playlist', live.current.view.input, list.page, true, true);
      }
    } catch (value) {
      if (mounted.current && profileRef.current?.id === account) setError(message(value));
    } finally { mutationPending.current = false; if (mounted.current) setMutating(false); }
  }
  const playlist = songs && 'id' in songs ? songs : null;
  const selectedCollection = view?.kind === 'playlist' ? (fullDirectory ?? collections).find(item => item.id === neteasePlaylistId(view.input)) : null;
  const ownedPlaylist = Boolean(playlist && profile && (playlist.creatorId || selectedCollection?.creatorId) === profile.id);
  const managedPlaylist = Boolean(ownedPlaylist && (playlist?.canManage || selectedCollection?.canManage));
  useEffect(() => {
    const missingOwner = !playlist?.creatorId && !selectedCollection?.creatorId;
    if (!active || !playlist || !profile || busy || !missingOwner && playlist.canManage !== undefined) return;
    const key = `${profile.id}:${playlist.id}`;
    if (capabilityChecks.current.has(key)) return;
    const revision = request.current, metadata = metadataRequest.current;
    // Upgrade old read-only metadata in the background without locking cached rows.
    const timer = setTimeout(() => {
      capabilityChecks.current.add(key);
      const all = view?.all === true;
      void bridge?.neteasePlaylist(playlist.id, playlist.page, all, true).then(result => {
        if (!mounted.current || request.current !== revision || metadataRequest.current !== metadata ||
            profileRef.current?.id !== profile.id) {
          capabilityChecks.current.delete(key);
          return;
        }
        if (all && (result.hasMore || result.tracks.length !== result.total)) {
          capabilityChecks.current.delete(key);
          return;
        }
        const cache = all ? fullPlaylistCache : songCache;
        cache.set(JSON.stringify(['playlist', result.id, result.page]), result);
        setSongs(result);
      }).catch(() => { capabilityChecks.current.delete(key); });
    }, 1500);
    return () => clearTimeout(timer);
  }, [active, profile?.id, playlist, selectedCollection?.creatorId, busy, view?.all]);
  function manageCloud(type: 'cloud-rename' | 'cloud-delete' | 'cloud-add', item: { id: string; name: string }) {
    if (profileRef.current) onDialog({ type, account: profileRef.current.id, id: item.id, name: item.name });
  }
  function cleanCloud(item: { id: string; name: string }) {
    if (profileRef.current) onDialog({ type: 'cloud-cleanup', account: profileRef.current.id, id: item.id, name: item.name });
  }
  const title = view?.kind === 'search' ? `搜索：${view.input}` : playlist?.name || selectedCollection?.name || '网易云歌单';
  const displayOrder = usePlaylistTrackOrder(songs?.tracks, shuffleView, entryKey);
  const totalPages = playlistPageCount(songs?.total || 0);
  const visiblePage = shuffleView ? Math.min(shuffledPage, totalPages) : songs?.page || 1;
  const showFullPlaylist = Boolean(playlist && fullPlaylist);
  const rowOffset = (visiblePage - 1) * (view?.kind === 'search' ? 30 : NETEASE_PLAYLIST_PAGE_SIZE);
  const displayTracks = useMemo(() => {
    if (!shuffleView || !displayOrder) return undefined;
    return showFullPlaylist ? displayOrder : displayOrder.slice(rowOffset, rowOffset + NETEASE_PLAYLIST_PAGE_SIZE);
  }, [shuffleView, displayOrder, rowOffset, showFullPlaylist]);
  const playable = useMemo<NeteasePlayablePlaylist>(() => {
    let tracks = songs?.tracks || [];
    if (displayTracks && !showFullPlaylist) {
      const pageTracks = new Set(displayTracks);
      tracks = tracks.filter(track => pageTracks.has(track));
    }
    return {
      id: playlist ? `netease-playlist-${playlist.id}` : 'netease-search',
      name: title, tracks,
      partial: Boolean(playlist && playlist.total > tracks.length),
    };
  }, [playlist?.id, playlist?.total, title, songs?.tracks, displayTracks, showFullPlaylist]);
  function canDropSongs(item: NeteaseCollection) {
    return Boolean(active && !managing && ready && !busy && !mutating && playlist && ownedPlaylist &&
      item.id !== playlist.id && item.creatorId === profile?.id && remoteTrackDrag.hasSource(playable.id));
  }
  useEffect(() => {
    onPlaylistChange(enabled && view && songs ? playable : null);
  }, [enabled, Boolean(view), songs, playable, onPlaylistChange]);
  const commands = view && <>
    <PlaylistAction label={playlist && shuffle ? '随机播放歌单' : showFullPlaylist ? '播放全部' : '播放当前页'}
      primary disabled={!songs?.tracks.length || !ready || busy || mutating} onClick={() => onPlay(playable)}>
      <Play size={15} fill="currentColor" />
    </PlaylistAction>
    {view.kind === 'playlist' && <PlaylistAction label="导入到我的歌单" disabled={!songs || busy || importing || !ready} onClick={() => void importPlaylist()}>
      {importing ? <LoaderCircle size={15} className="spin" /> : <Import size={15} />}
    </PlaylistAction>}
    {ownedPlaylist && playlist && <PlaylistAction label="添加歌曲" disabled={busy || mutating} onClick={() => manageCloud('cloud-add', playlist)}><Plus size={16} /></PlaylistAction>}
    {ownedPlaylist && playlist && <PlaylistAction label="清除失效歌曲" disabled={busy || mutating || !ready || !playlist.total}
      onClick={() => cleanCloud(playlist)}><ListX size={16} /></PlaylistAction>}
    {managedPlaylist && playlist && <>
      <PlaylistAction label="重命名歌单" disabled={busy || mutating} onClick={() => manageCloud('cloud-rename', playlist)}><Pencil size={16} /></PlaylistAction>
      <PlaylistAction label="删除歌单" disabled={busy || mutating} onClick={() => manageCloud('cloud-delete', playlist)}><Trash2 size={16} /></PlaylistAction>
    </>}
    <button className="icon-button" title="刷新歌曲列表" aria-label="刷新网易云歌曲列表" disabled={busy || importing || mutating}
      onClick={() => void loadSongs(view.kind, view.input, view.page, true)}><RefreshCcw size={16} className={busy ? 'spin' : ''} /></button>
  </>;
  const headingPlaylistId = view?.kind === 'playlist' ? neteasePlaylistId(view.input) : null;
  const heading = <>
    <header className="playlist-header playlist-summary">
      <div className="playlist-cover">
        {(playlist?.cover || selectedCollection?.cover)
          ? <img src={playlist?.cover || selectedCollection?.cover} alt="" referrerPolicy="no-referrer" /> : <Music2 size={40} />}
        {headingPlaylistId && playCounts && <PlaylistCoverPlayCount plays={playCounts.get(`netease:${headingPlaylistId}`) ?? 0} />}
      </div>
      <div className="playlist-heading">
        <h1 title={title}>{title}</h1>
        {!headingPlaylistId && <p>{songs ? `${songs.total} 首歌曲` : busy ? '正在读取' : '网易云音乐'}</p>}
      </div>
    </header>
    {error && view && <div className="netease-error" role="alert"><span>{error}</span>
      <button className="icon-button" aria-label="重试网易云歌曲读取" title="重试" onClick={() => void loadSongs(view.kind, view.input, view.page, true)}><RefreshCcw size={16} /></button></div>}
  </>;
  const loginDialog = login && <NeteaseLogin onClose={() => setLogin(false)} onAuthorized={() => setLogin(false)} />;
  const sidebar = enabled && sidebarTarget && createPortal(<section className="playlist-navigation netease-sidebar" aria-label="网易云歌单">
    <div className="section-heading"><h2>网易云歌单</h2>
      <div className="netease-heading-tools">
      <button className="icon-button" title="新建网易云歌单" aria-label="新建网易云歌单" disabled={!profile || !accountReady || !visibilityReady}
        onClick={() => { if (profile) onDialog({ type: 'cloud-create', account: profile.id }); }}><Plus size={16} /></button>
      <button className="icon-button" title="管理显示的歌单" aria-label="管理显示的网易云歌单" disabled={!profile || !visibilityReady}
        aria-pressed={active && managing} onClick={() => { appliedSearch.current = search; onOpen(); setManaging(true); }}><ListChecks size={16} /></button>
      <button className="icon-button" title="刷新网易云账号" aria-label="刷新网易云账号" disabled={!accountReady || collectionBusy}
        onClick={() => void refreshAccount(true)}><RefreshCcw size={16} className={collectionBusy ? 'spin' : ''} /></button>
      </div>
    </div>
    <div className="netease-account">
        {!accountReady && <LoaderCircle size={16} className="spin" />}
        {profile ? <>
          {profile.avatar && <img src={profile.avatar} alt="" referrerPolicy="no-referrer" />}
          <span title={profile.name}>{profile.name}</span>
          <button className="icon-button" title="退出网易云登录" aria-label="退出网易云登录" onClick={() => void logout()}><LogOut size={16} /></button>
        </> : <button className="command" disabled={!accountReady} onClick={() => setLogin(true)}><QrCode size={16} />扫码登录</button>}
    </div>
    {accountError && <p className="netease-error" role="alert">{accountError}</p>}
    {collectionError && <p className="netease-error" role="alert">{collectionError}</p>}
      {visibilityError && <div className="netease-error" role="alert"><span>{visibilityError}</span>
        <button className="icon-button" title="重试" aria-label="重试网易云歌单显示设置" onClick={() => setVisibilityAttempt(value => value + 1)}><RefreshCcw size={16} /></button></div>}
      {orderError && <div className="netease-error" role="alert"><span>{orderError}</span>
        <button className="icon-button" title="重试" aria-label="重试网易云歌单顺序" onClick={() => {
          if (orderReady) saveCollectionOrder(collectionOrder!);
          else setOrderAttempt(value => value + 1);
        }}><RefreshCcw size={16} /></button></div>}
      {collectionBusy || profile && (!orderReady && !orderError || !visibilityReady && !visibilityError) ? <div className="playlist-empty" role="status"><LoaderCircle className="spin" size={24} /><p>正在读取歌单</p></div>
        : <div ref={orderRoot} className={`netease-collections netease-collections-${displayMode}`}>{sidebarCollections.map(item =>
          <button className={['netease-collection', active && !managing && view?.kind === 'playlist' && view.input === item.id ? 'selected' : '', dragging === item.id ? 'dragging-collection' : '',
            songDrop === item.id ? 'playlist-drop-target' : '',
            orderDrop?.id === item.id ? orderDrop.after ? 'collection-drop-after' : 'collection-drop-before' : ''].filter(Boolean).join(' ')}
            key={item.id} data-collection-id={item.id} data-reorder-key={item.id} draggable={orderReady && !recentIds.has(item.id)}
            data-reorder-excluded={recentIds.has(item.id) || undefined}
            aria-current={active && !managing && view?.kind === 'playlist' && view.input === item.id ? 'page' : undefined}
            onContextMenu={event => {
              event.preventDefault();
              if (profile && item.creatorId === profile.id && (item.canManage || item.count > 0)) {
                event.currentTarget.focus(); setCollectionMenu({ item, x: event.clientX, y: event.clientY });
              }
            }}
            onClick={() => { if (!orderDrag.current) showCollection(item.id); }}
            onDragStart={event => {
              if (!orderReady || recentIds.has(item.id)) { event.preventDefault(); return; }
              orderDrag.current = item.id; setDragging(item.id);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData(collectionOrderType, item.id);
              event.dataTransfer.setDragImage(event.currentTarget, 20, 20);
            }} onDragEnd={clearDrag}
            onDragOver={event => {
              if (event.dataTransfer.types.includes(remoteTracksType) && event.dataTransfer.types.includes(playlistTracksType)) {
                if (!canDropSongs(item)) { setSongDrop(''); return; }
                event.preventDefault(); event.dataTransfer.dropEffect = 'move';
                setOrderDrop(null); setSongDrop(item.id); return;
              }
              if (!orderReady || !orderDrag.current || !event.dataTransfer.types.includes(collectionOrderType)) return;
              event.preventDefault(); event.dataTransfer.dropEffect = 'move';
              if (item.id === orderDrag.current || recentIds.has(item.id)) { setOrderDrop(null); return; }
              const rect = event.currentTarget.getBoundingClientRect();
              setOrderDrop({ id: item.id, after: displayMode === 'tile'
                ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2 });
            }}
            onDragLeave={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setOrderDrop(null); setSongDrop(''); }
            }}
            onDrop={event => {
              if (event.dataTransfer.types.includes(remoteTracksType) && event.dataTransfer.types.includes(playlistTracksType)) {
                event.preventDefault();
                if (canDropSongs(item) && playlist && profile) {
                  try {
                    const payload = JSON.parse(event.dataTransfer.getData(playlistTracksType));
                    const tracks = payload?.playlistId === playable.id ? remoteTrackDrag.resolve(payload) : [];
                    if (tracks.length) onDialog({ type: 'cloud-move', account: profile.id, id: playlist.id,
                      name: playlist.name, tracks, targetId: item.id });
                  } catch { /* Ignore external or stale drag payloads. */ }
                }
                clearDrag(); remoteTrackDrag.clear(); return;
              }
              if (!orderReady || !event.dataTransfer.types.includes(collectionOrderType)) return;
              event.preventDefault();
              if (orderDrag.current && event.dataTransfer.getData(collectionOrderType) === orderDrag.current) {
                const rect = event.currentTarget.getBoundingClientRect();
                reorderCollection(orderDrag.current, item.id, displayMode === 'tile'
                  ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2);
              }
              clearDrag();
            }}
            onKeyDown={event => {
              if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
                event.preventDefault();
                if (profile && item.creatorId === profile.id && (item.canManage || item.count > 0)) {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setCollectionMenu({ item, x: rect.right, y: rect.top });
                }
                return;
              }
              if (!orderReady || !event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
              event.preventDefault();
              const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
              const target = sidebarCollections[sidebarCollections.findIndex(value => value.id === item.id) + (forward ? 1 : -1)];
              if (target) reorderCollection(item.id, target.id, forward);
            }}>
            {displayMode === 'minimal' ? <ListMusic size={17} /> : <CollectionCover cover={item.cover}
              playCount={displayMode === 'tile' && playCounts ? playCounts.get(`netease:${item.id}`) ?? 0 : undefined} />}
            <span className="netease-collection-name" title={item.name}>{item.name}</span>
            {displayMode !== 'tile' && <small className="netease-collection-count">{item.count}</small>}
          </button>)}</div>}
      {!collectionBusy && !sidebarCollections.length && (!profile || visibilityReady) && <div className="playlist-empty"><Music2 size={32} />
        <p>{profile ? explicitSelection ? '未选择显示的歌单' : '暂无歌单' : '尚未登录网易云'}</p></div>}
      {profile && !explicitSelection && <Pagination label="网易云歌单" page={sidebarPage}
        hasMore={recentPagination ? sidebarPage < lastSidebarPage : collectionsMore} disabled={collectionBusy}
        onChange={page => recentPagination ? setRecentCollectionPage(page) : void loadCollections(page)} />}
  </section>, sidebarTarget);
  return <>{sidebar}{loginDialog}{collectionMenu && <ActionMenu label="网易云歌单操作" position={collectionMenu}
    onClose={closeCollectionMenu} actions={[
      ...(collectionMenu.item.count > 0 ? [{ label: '清除失效歌曲', icon: ListX, run: () => cleanCloud(collectionMenu.item) }] : []),
      ...(collectionMenu.item.canManage ? [
        { label: '重命名网易云歌单', icon: Pencil, run: () => manageCloud('cloud-rename', collectionMenu.item) },
        { label: '删除网易云歌单', icon: Trash2, danger: true, run: () => manageCloud('cloud-delete', collectionMenu.item) },
      ] : []),
    ]} />}{active && (managing && profile && visibilityReady
    ? <NeteasePlaylistPicker key={profile.id} profile={profile} selected={visibility!.ids}
      directory={directory?.account === profile.id ? directory.items : undefined}
      onSave={saveVisibility} onClose={() => setManaging(false)} />
    : view && songs && (view.kind !== 'playlist' || view.all === (fullPlaylist || shufflePlaylistTracks))
    ? <PlaylistView playlist={playable} displayTracks={displayTracks} reorderAnimation={reorderAnimation} ready={ready && !busy && !mutating} playing={playing} activeUrl={activeUrl}
      indicators={indicators} downloadedUrls={downloadedUrls} onPlay={index => onPlay(playable, index)}
      onPlayNext={track => onNext(track, playable)} onDialog={onDialog} onLyrics={onLyrics} onComments={onComments}
      remote={{
        resetKey: JSON.stringify([entryKey, view.all, showFullPlaylist, shuffleView, visiblePage]),
        rowOffset,
        fullPlaylist: showFullPlaylist,
        onRemove: playlist && profile && ownedPlaylist ? tracks => onDialog({
          type: 'cloud-remove', account: profile.id, id: playlist.id, name: playlist.name, tracks,
        }) : undefined,
        onMoveTracks: playlist && profile && ownedPlaylist ? tracks => onDialog({
          type: 'cloud-move', account: profile.id, id: playlist.id, name: playlist.name, tracks,
        }) : undefined,
        onMove: ownedPlaylist ? (index, direction) => { if (songs.tracks[index]) void reorderSong(songs.tracks[index].url, direction); } : undefined,
        onReorder: ownedPlaylist ? (url, target, after) => reorderSong(url, undefined, target, after) : undefined,
        total: songs.total,
        header: heading, commands, scrollRef: panel, onScroll: event => { scroll.current = event.currentTarget.scrollTop; },
        pagination: playlist && !showFullPlaylist && totalPages > 1
          ? <Pagination page={visiblePage} hasMore={visiblePage < totalPages} totalPages={totalPages}
              label="网易云歌曲" disabled={busy || importing || mutating} onChange={changeSongPage} /> : null,
        footer: view.kind === 'search' && <Pagination page={songs.page} hasMore={songs.hasMore} disabled={busy || importing}
          onChange={changeSongPage} />,
      }} />
    : <section ref={panel} onScroll={event => { scroll.current = event.currentTarget.scrollTop; }}
      className="playlist-page netease-page" aria-label="网易云音乐">
      {heading}
      {commands && <div className="playlist-toolbar"><div className="playlist-commands">{commands}</div></div>}
      <div className="playlist-empty" role={busy ? 'status' : undefined}>
        {busy ? <><LoaderCircle className="spin" size={24} /><p>正在读取歌曲</p></>
          : <><Music2 size={32} /><p>{profile ? '尚未选择歌单' : '暂无歌曲'}</p></>}
      </div>
    </section>)}</>;
});

function Pagination({ page, hasMore, disabled, onChange, totalPages, label = '网易云' }: {
  page: number; hasMore: boolean; disabled: boolean; onChange(page: number): void; totalPages?: number; label?: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const lastWheel = useRef<{ time: number; direction: number } | null>(null);
  const handleWheel = useEventCallback((event: WheelEvent) => {
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) || navRef.current?.querySelector('select:where(:open)')) return;
    event.preventDefault();
    const direction = Math.sign(event.deltaY);
    const previous = lastWheel.current;
    lastWheel.current = { time: event.timeStamp, direction };
    // Treat a continuous touchpad swipe as a single page turn.
    if (disabled || previous?.direction === direction && event.timeStamp - previous.time < 150) return;
    if (direction > 0 ? hasMore : page > 1) onChange(page + direction);
  });
  const hasPagePicker = Boolean(totalPages);
  useEffect(() => {
    const nav = navRef.current;
    if (!hasPagePicker || !nav) return;
    nav.addEventListener('wheel', handleWheel, { passive: false });
    return () => nav.removeEventListener('wheel', handleWheel);
  }, [hasPagePicker, handleWheel]);
  return <nav ref={navRef} className={`netease-pagination${totalPages ? ' netease-song-pagination' : ''}`} aria-label={`${label}分页`}>
    <button className="icon-button" aria-label={`${label}上一页`} title="上一页" disabled={disabled || page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={totalPages ? 15 : 18} /></button>
    {totalPages ? <div className="netease-page-select">
      <span className="netease-page-label" aria-hidden="true">
        <strong>{page}</strong><span> / {totalPages}</span><ChevronDown size={11} />
      </span>
      <select aria-label="跳转到网易云歌曲页码" aria-description={`共 ${totalPages} 页`} title="跳转到指定页 · 滚轮翻页"
        value={page} disabled={disabled} onChange={event => onChange(Number(event.target.value))}>
        {Array.from({ length: totalPages }, (_, index) => <option key={index + 1} value={index + 1}>第 {index + 1} 页</option>)}
      </select>
    </div> : <span>第 {page} 页</span>}
    <button className="icon-button" aria-label={`${label}下一页`} title="下一页" disabled={disabled || !hasMore} onClick={() => onChange(page + 1)}><ChevronRight size={totalPages ? 15 : 18} /></button>
  </nav>;
}

export function NeteaseLogin({ onClose, onAuthorized }: { onClose(): void; onAuthorized(value: NeteaseProfile): void }) {
  const [image, setImage] = useState('');
  const [status, setStatus] = useState('正在生成二维码');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const callbacks = useRef({ onClose, onAuthorized });
  callbacks.current = { onClose, onAuthorized };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); callbacks.current.onClose(); }
      if (event.key !== 'Tab') return;
      const controls = [...panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []];
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus(); }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setImage(''); setError(''); setStatus('正在生成二维码');
    async function poll() {
      if (!active || !bridge) return;
      try {
        const result = await bridge.neteaseLoginCheck();
        if (!active) return;
        if (result.status === 'authorized' && result.profile) { callbacks.current.onAuthorized(result.profile); return; }
        if (result.status === 'expired') { setError('二维码已过期，请刷新'); setImage(''); return; }
        setStatus(result.status === 'scanned' ? '已扫码，请在网易云音乐确认' : '请使用网易云音乐扫码');
        timer = setTimeout(() => void poll(), 3000);
      } catch (value) { if (active) setError(message(value)); }
    }
    void (async () => {
      try {
        if (!bridge) throw new Error('扫码登录需要 Windows 桌面版');
        const result = await bridge.neteaseLoginStart();
        if (!active || !result) return;
        setImage(result.image); setStatus('请使用网易云音乐扫码');
        timer = setTimeout(() => void poll(), 3000);
      } catch (value) { if (active) setError(message(value)); }
    })();
    return () => { active = false; clearTimeout(timer); void bridge?.neteaseLoginCancel().catch(() => {}); };
  }, [attempt]);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal netease-login" ref={panel} role="dialog" aria-modal="true" aria-labelledby="netease-login-title">
      <div className="modal-heading"><h2 id="netease-login-title">登录网易云音乐</h2>
        <button className="icon-button" aria-label="关闭网易云登录" title="关闭" onClick={onClose}><X size={18} /></button></div>
      <div className="netease-qr">{image ? <img src={image} alt="网易云登录二维码" /> : error ? <QrCode size={48} /> : <LoaderCircle className="spin" size={30} />}</div>
      <p role={error ? 'alert' : 'status'}>{error || status}</p>
      <button className="command" onClick={() => setAttempt(value => value + 1)}><RefreshCcw size={16} />刷新二维码</button>
    </section>
  </div>;
}
