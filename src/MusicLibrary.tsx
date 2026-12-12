import { FieldSelect } from './FieldSelect';
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { MouseEvent, ReactNode, RefObject, UIEvent } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, Check, CheckCheck, Clock3, Cloud, Download, Heart, History, Link2, ListMusic, ListPlus, LoaderCircle, MessageCircle, MoreHorizontal, MoveRight, Music2, Pencil, Play, Plus, RefreshCcw, RotateCcw, Search, SkipForward, Trash2, X, ListX } from 'lucide-react';
import { ActionMenu } from './ActionMenu';
import { formatTime } from '../shared/bilibili.mjs';
import { hasTrackLyrics, isDouyinTrack, isWebVideoTrack, MAX_PLAYLIST_TRACKS, TRASH_PLAYLIST_ID } from '../shared/library.mjs';
import { PLAYBACK_HISTORY_ID } from '../shared/listening.mjs';
import type { Playlist, TrashEntry, VideoTrack } from '../shared/library.mjs';
import type { PlaylistDisplayMode, TrackIndicators } from './types';
import { TrackBadges } from './TrackBadges';
import { playlistTracksType, remoteTracksType, remoteTrackDrag } from '../shared/remote-track-drag.mjs';
import { neteaseSongId } from '../shared/netease.mjs';
import { qqMusicPlaylistId, qqMusicSongId } from '../shared/qqmusic.mjs';
import { loadNeteaseDirectory } from '../shared/netease-directory.mjs';
import { useReorderPreview } from './useReorderPreview';
import { useEventCallback } from './useEventCallback';
import { PlaylistPagination } from './PlaylistPagination';

const playlistOrderType = 'application/x-kilikili-playlist-order';

export type LibraryDialog =
  | { type: 'create' }
  | { type: 'bindings'; playlist: Playlist }
  | { type: 'bind-online-playlist'; provider: 'qqmusic' | 'netease'; id: string; name: string; account?: string }
  | { type: 'rename'; playlist: Playlist }
  | { type: 'rename-track'; track: VideoTrack }
  | { type: 'rename-artist'; track: VideoTrack }
  | { type: 'delete'; playlist: Playlist }
  | { type: 'cleanup'; playlist: Playlist }
  | { type: 'cloud-cleanup'; provider?: 'qqmusic'; account: string; id: string; name: string }
  | { type: 'empty-trash'; entries: TrashEntry[] }
  | { type: 'link'; playlist: Playlist }
  | { type: 'collect'; track: VideoTrack; selectedId: string }
  | { type: 'collect-many'; tracks: VideoTrack[]; selectedId: string }
  | { type: 'cloud-remove'; account: string; id: string; name: string; tracks: VideoTrack[]; provider?: 'qqmusic' }
  | { type: 'cloud-move'; account: string; id: string; name: string; tracks: VideoTrack[]; targetId?: string; provider?: 'qqmusic' }
  | { type: 'cloud-create'; account: string; provider?: 'qqmusic' }
  | { type: 'cloud-rename' | 'cloud-delete'; account: string; id: string; name: string; provider?: 'qqmusic' }
  | { type: 'cloud-add'; account: string; id: string; name: string; provider?: 'qqmusic' };

interface SidebarProps {
  playlists: Playlist[];
  pinnedIds: ReadonlySet<string>;
  selectedId: string;
  ready: boolean;
  trashCount: number;
  displayMode: PlaylistDisplayMode;
  playCounts?: ReadonlyMap<string, number>;
  reorderAnimation: boolean;
  active?: boolean;
  onSelect(id: string): void;
  onCreate(): void;
  onAddTracks(id: string, tracks: VideoTrack[]): Promise<void>;
  onTrashTracks(sourceId: string, urls: string[]): void;
  onReorder(from: string, target: string, after: boolean): void;
}
export const PlaylistSidebar = memo(function PlaylistSidebar({ playlists, pinnedIds, selectedId, ready, trashCount, displayMode, playCounts, reorderAnimation, active = true, onSelect, onCreate, onAddTracks, onTrashTracks, onReorder }: SidebarProps) {
  const [dropTarget, setDropTarget] = useState('');
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState('');
  const orderDrag = useRef('');
  const [orderDrop, setOrderDrop] = useState<{ id: string; after: boolean } | null>(null);
  function clearDrag() { orderDrag.current = ''; setDragging(''); setOrderDrop(null); setDropTarget(''); remoteTrackDrag.clear(); }
  const canReorder = (id: string) => id !== TRASH_PLAYLIST_ID && id !== PLAYBACK_HISTORY_ID && !pinnedIds.has(id);
  function reorder(from: string, target: string, after: boolean) {
    if (canReorder(from) && canReorder(target)) onReorder(from, target, after);
  }
  const orderRoot = useRef<HTMLDivElement>(null);
  useReorderPreview({ root: orderRoot, ids: playlists.filter(item => canReorder(item.id)).map(item => item.id), dragging,
    enabled: reorderAnimation, tile: displayMode === 'tile', context: `${displayMode}:${active}`, type: playlistOrderType,
    onReorder: reorder, onFinish: clearDrag });
  useEffect(() => { clearDrag(); }, [displayMode]);
  useEffect(() => {
    const clear = () => clearDrag();
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => { window.removeEventListener('dragend', clear); window.removeEventListener('drop', clear); };
  }, []);
  return <section className="playlist-navigation" aria-label="我的歌单">
    <div className="section-heading"><h2>我的歌单</h2><button className="icon-button" title="新建歌单" aria-label="新建歌单" disabled={!ready} onClick={onCreate}><Plus size={16} /></button></div>
    <div ref={orderRoot} className={`playlist-links playlist-links-${displayMode}`}>{[...playlists, { id: TRASH_PLAYLIST_ID, name: '回收站', tracks: [] }].map(playlist =>
      <button key={playlist.id} data-reorder-key={canReorder(playlist.id) ? playlist.id : undefined}
        data-reorder-excluded={!canReorder(playlist.id) || undefined} className={[active && playlist.id === selectedId ? 'selected' : '', dropTarget === playlist.id ? 'playlist-drop-target' : '',
        playlist.id === TRASH_PLAYLIST_ID ? 'playlist-trash-link' : '', dragging === playlist.id ? 'dragging-playlist' : '',
        orderDrop?.id === playlist.id ? orderDrop.after ? 'playlist-drop-after' : 'playlist-drop-before' : ''].filter(Boolean).join(' ')}
        aria-current={active && playlist.id === selectedId ? 'page' : undefined} onClick={() => onSelect(playlist.id)} disabled={!ready || adding} title={playlist.name}
        draggable={ready && !adding && canReorder(playlist.id)}
        onDragStart={event => {
          if (!canReorder(playlist.id)) { event.preventDefault(); return; }
          orderDrag.current = playlist.id; setDragging(playlist.id);
          event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(playlistOrderType, playlist.id);
          event.dataTransfer.setDragImage(event.currentTarget, 20, 20);
        }} onDragEnd={clearDrag}
        onKeyDown={event => {
          const keys = displayMode === 'tile' ? ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
          if (!ready || !event.altKey || !canReorder(playlist.id) || !keys.includes(event.key)) return;
          event.preventDefault();
          const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
          const position = playlists.findIndex(item => item.id === playlist.id);
          const target = playlists[position + (forward ? 1 : -1)];
          if (target) reorder(playlist.id, target.id, forward);
        }}
        onDragOver={event => {
          if (ready && !adding && event.dataTransfer.types.includes(playlistOrderType)) {
            if (!orderDrag.current || !canReorder(playlist.id) || playlist.id === orderDrag.current) { setOrderDrop(null); return; }
            event.preventDefault(); event.dataTransfer.dropEffect = 'move';
            const rect = event.currentTarget.getBoundingClientRect();
            setOrderDrop({ id: playlist.id, after: displayMode === 'tile'
              ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2 }); return;
          }
          if (!ready || adding || playlist.id === PLAYBACK_HISTORY_ID || !event.dataTransfer.types.includes(playlistTracksType)) return;
          if (playlist.id === TRASH_PLAYLIST_ID && event.dataTransfer.types.includes(remoteTracksType)) { setDropTarget(''); return; }
          event.preventDefault(); event.dataTransfer.dropEffect = playlist.id === TRASH_PLAYLIST_ID ? 'move' : 'copy'; setDropTarget(playlist.id);
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setDropTarget(''); setOrderDrop(null); }
        }}
        onDrop={event => {
          if (ready && !adding && event.dataTransfer.types.includes(playlistOrderType)) {
            event.preventDefault();
            if (orderDrag.current && event.dataTransfer.getData(playlistOrderType) === orderDrag.current && canReorder(playlist.id)) {
              const rect = event.currentTarget.getBoundingClientRect();
              reorder(orderDrag.current, playlist.id, displayMode === 'tile'
                ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2);
            }
            clearDrag(); return;
          }
          setDropTarget('');
          if (!ready || adding || playlist.id === PLAYBACK_HISTORY_ID || !event.dataTransfer.types.includes(playlistTracksType)) return;
          event.preventDefault();
          let tracks: VideoTrack[];
          let sourceId: string;
          try {
            const payload = JSON.parse(event.dataTransfer.getData(playlistTracksType));
            if (!payload || !Array.isArray(payload.urls) || !payload.urls.length || payload.urls.length > MAX_PLAYLIST_TRACKS ||
              !payload.urls.every((url: unknown) => typeof url === 'string')) return;
            if (payload.remoteToken) {
              if (playlist.id === TRASH_PLAYLIST_ID) return;
              sourceId = '';
              tracks = remoteTrackDrag.resolve(payload);
            } else {
              const source = playlists.find(item => item.id === payload.playlistId);
              if (!source) return;
              sourceId = source.id;
              const urls = new Set(payload.urls);
              tracks = source.tracks.filter(track => urls.has(track.url));
            }
          } catch { return; }
          if (!tracks.length) return;
          if (playlist.id === TRASH_PLAYLIST_ID) { onTrashTracks(sourceId, tracks.map(track => track.url)); return; }
          setAdding(true);
          void onAddTracks(playlist.id, tracks).finally(() => setAdding(false));
        }}>
        {displayMode !== 'minimal' && playlist.id !== TRASH_PLAYLIST_ID ? <SidebarPlaylistCover playlist={playlist}
          playCount={displayMode === 'tile' && playlist.id !== PLAYBACK_HISTORY_ID && playCounts ? playCounts.get(playlist.id) ?? 0 : undefined} />
          : playlist.id === 'favorites' ? <Heart size={17} /> : playlist.id === TRASH_PLAYLIST_ID ? <Trash2 size={17} />
            : playlist.id === PLAYBACK_HISTORY_ID ? <History size={17} /> : <ListMusic size={17} />}
        <span className="playlist-link-name">{playlist.name}</span>
        {(displayMode !== 'tile' || playlist.id === TRASH_PLAYLIST_ID) && <small>{playlist.id === TRASH_PLAYLIST_ID ? trashCount : playlist.tracks.length}</small>}
      </button>)}</div>
  </section>;
});

const compactPlayCount = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });

export function PlaylistCoverPlayCount({ plays }: { plays: number }) {
  const label = `累计播放 ${plays.toLocaleString('zh-CN')} 次`;
  return <span className="playlist-cover-plays" title={label}>
    <Play size={9} fill="currentColor" strokeWidth={0} aria-hidden="true" />
    <span aria-hidden="true">{plays < 10000 ? plays : compactPlayCount.format(plays)}</span>
    <span className="visually-hidden">{label}</span>
  </span>;
}

const defaultSleeve = `${import.meta.env.BASE_URL}assets/afterglow.webp`;

function playlistDuration(seconds: number) {
  if (seconds < 3600) return formatTime(seconds);
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`;
}

function TrackArtwork({ cover }: { cover?: string }) {
  const [failed, setFailed] = useState<string>();
  if (cover && cover !== failed) {
    return <img draggable={false} src={cover} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(cover)} />;
  }
  return <span className="track-disc" aria-hidden="true" />;
}

export function PlaylistSummary({ title, cover, plays, count, duration, history, pending }: {
  title: string; cover?: string; plays?: number; count?: number; duration?: number; history?: boolean; pending?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const artwork = cover && cover !== failed ? cover : undefined;
  return <header className="playlist-header playlist-summary album-header" data-history={history} data-artwork={!!artwork}>
    <div className="album-ambient" aria-hidden="true">
      <img src={artwork || defaultSleeve} alt="" referrerPolicy="no-referrer" draggable={false} />
    </div>
    <div className="album-sleeve">
      <div className="playlist-cover">
        <img src={artwork || defaultSleeve} alt="" referrerPolicy="no-referrer" draggable={false}
          onError={() => { if (artwork) setFailed(artwork); }} />
        {plays !== undefined && <PlaylistCoverPlayCount plays={plays} />}
      </div>
    </div>
    <div className="playlist-heading">
      <h1 title={title}>{title}</h1>
      <p>{pending ? '正在读取' : count !== undefined && <span><Music2 size={14} />{count.toLocaleString('zh-CN')} 首歌曲</span>}
        {!!duration && <span><Clock3 size={14} />{playlistDuration(duration)}</span>}
      </p>
    </div>
  </header>;
}

function SidebarPlaylistCover({ playlist, playCount }: { playlist: Playlist; playCount?: number }) {
  const cover = playlist.tracks.find(track => track.cover)?.cover;
  const [failedCover, setFailedCover] = useState<string>();
  const Icon = playlist.id === 'favorites' ? Heart : playlist.id === PLAYBACK_HISTORY_ID ? History : ListMusic;
  return <span className={`playlist-link-cover ${playlist.id === 'favorites' ? 'favorites-cover' : ''}`}>
    {cover && cover !== failedCover ? <img src={cover} alt="" draggable={false} loading="lazy" referrerPolicy="no-referrer"
      onError={() => setFailedCover(cover)} /> : <Icon size={26} strokeWidth={1.5} />}
    {playCount !== undefined && <PlaylistCoverPlayCount plays={playCount} />}
  </span>;
}

export interface TrackReveal { playlistId: string; url: string; select: boolean; }

export const PlaylistIconButtons = createContext(false);

export function PlaylistAction({ label, primary, disabled, onClick, children }: {
  label: string; primary?: boolean; disabled?: boolean; onClick?(): void; children: ReactNode;
}) {
  const iconOnly = useContext(PlaylistIconButtons);
  return <button type="button" className={iconOnly ? 'icon-button' : primary ? 'command primary' : 'command'}
    title={label} aria-label={label} disabled={disabled} onClick={onClick}>
    {children}{!iconOnly && <span className="playlist-action-label">{label}</span>}
  </button>;
}

interface ViewProps {
  displayTracks?: VideoTrack[];
  pageSize?: number;
  onPagePlaylistChange?(page: { source: Playlist; playlist: Playlist }): void;
  onlinePlaylistPlayback?: { shuffle: boolean; onPlay(playlist: Playlist, currentPage: boolean, index?: number): void };
  searchPage?: { number: number; rowOffset: number; footer: ReactNode };
  playlist: Playlist;
  playlistCover?: string;
  playCount?: number;
  reorderAnimation: boolean;
  ready: boolean;
  loadError?: string;
  onRetryLoad?(): void;
  activeUrl: string;
  playing: boolean;
  reveal?: TrackReveal | null;
  onRevealComplete?(): void;
  onPlay(index?: number): void;
  onDialog(dialog: LibraryDialog): void;
  onRemove?(urls: string[]): void;
  onMove?(index: number, direction: number): void;
  onReorder?(from: string, target: string, after: boolean): void;
  onPlayNext(track: VideoTrack): void;
  onImport?(): void;
  onDownload?(track: VideoTrack): void;
  onComments?(track: VideoTrack): void;
  onOpenDouyinVideo?(track: VideoTrack): void;
  onLyrics?(track: VideoTrack): void;
  onDownloadMany?(tracks: VideoTrack[]): void;
  downloading?: boolean;
  downloadedUrls: Set<string>;
  downloadedVideoUrls?: Set<string>;
  indicators: TrackIndicators;
  readOnly?: boolean;
  remoteTrackProvider?: 'qqmusic';
  emptyMessage?: string;
  extraActions?: ReactNode;
  qqTrackActions?: {
    onRemove(tracks: VideoTrack[]): void;
    onMoveTracks(tracks: VideoTrack[]): void;
  };
  remote?: {
    resetKey: string;
    rowOffset: number;
    fullPlaylist: boolean;
    header: ReactNode;
    commands: ReactNode;
    pagination: ReactNode;
    footer: ReactNode;
    scrollRef: RefObject<HTMLElement | null>;
    onScroll(event: UIEvent<HTMLElement>): void;
    onRemove?(tracks: VideoTrack[]): void;
    onMoveTracks?(tracks: VideoTrack[]): void;
    onReorder?(from: string, target: string, after: boolean): Promise<void>;
    onMove?(index: number, direction: number): void;
    total?: number;
  };
}
export const PlaylistView = memo(function PlaylistView({ playlist, playlistCover, displayTracks, pageSize, onPagePlaylistChange, onlinePlaylistPlayback, searchPage, playCount, reorderAnimation, ready, loadError, onRetryLoad, activeUrl, playing, reveal, onRevealComplete, onPlay, onDialog, onRemove, onMove, onReorder, onPlayNext, onImport, onDownload, onComments, onOpenDouyinVideo, onLyrics, onDownloadMany, downloading, downloadedUrls, downloadedVideoUrls, indicators, remote, qqTrackActions, readOnly, remoteTrackProvider, extraActions, emptyMessage }: ViewProps) {
  const isHistory = playlist.id === PLAYBACK_HISTORY_ID;
  const editable = !readOnly && !remote && !isHistory;
  const onlineTrackActions = qqTrackActions ?? remote;
  const onlinePlatform = qqTrackActions ? 'QQ 音乐' : '网易云';
  const dragProvider = remote ? 'netease' : remoteTrackProvider;
  const localPageRef = useRef<HTMLElement>(null);
  const pageRef = remote?.scrollRef || localPageRef;
  const searchPageNumber = searchPage?.number;
  const rowOffset = remote?.rowOffset ?? searchPage?.rowOffset ?? 0;
  const pageScoped = Boolean(pageSize || searchPage || remote && !remote.fullPlaylist);
  const headerRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [listGeometry, setListGeometry] = useState({ top: 0, toolbar: 0 });
  const [rowToFocus, setRowToFocus] = useState<{ url: string; center: boolean; reveal?: TrackReveal } | null>(null);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState(new Set<string>());
  const [dragging, setDragging] = useState('');
  const [drop, setDrop] = useState<{ url: string; after: boolean } | null>(null);
  const drag = useRef<{ playlistId: string; url: string } | null>(null);
  const dragBlocked = useRef(false);
  const selectionAnchor = useRef('');
  const pendingTrackClick = useRef<{ url: string; timer: number; select(): void } | null>(null);
  const [focusedUrl, setFocusedUrl] = useState('');
  const [located, setLocated] = useState<TrackReveal | null>(null);
  const [menu, setMenu] = useState<{ url: string; x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  function clearDrag() { drag.current = null; setDragging(''); setDrop(null); remoteTrackDrag.clear(); }
  const cancelTrackClick = useCallback(() => {
    window.clearTimeout(pendingTrackClick.current?.timer);
    pendingTrackClick.current = null;
  }, []);
  useLayoutEffect(() => cancelTrackClick, [cancelTrackClick, playlist.id, remote?.resetKey, searchPageNumber, filter, ready]);
  function clearSelection() { cancelTrackClick(); setSelection(new Set()); selectionAnchor.current = ''; }
  useLayoutEffect(() => {
    setPage(1); setFilter(''); setSelection(new Set()); selectionAnchor.current = ''; setFocusedUrl('');
    setLocated(null); setRowToFocus(null); clearDrag(); setMenu(null);
  }, [playlist.id, remote?.resetKey, pageSize, searchPageNumber]);
  useLayoutEffect(() => {
    if (searchPageNumber !== undefined && localPageRef.current) localPageRef.current.scrollTop = 0;
  }, [searchPageNumber]);
  useEffect(() => {
    if (!located) return;
    const timer = setTimeout(() => setLocated(null), 1800);
    return () => clearTimeout(timer);
  }, [located]);
  useEffect(() => () => remoteTrackDrag.clear(), [playlist.id, remote?.resetKey]);
  useEffect(() => {
    setSelection(previous => {
      if (!previous.size) return previous;
      const valid = new Set(playlist.tracks.map(track => track.url));
      return [...previous].every(url => valid.has(url)) ? previous : new Set([...previous].filter(url => valid.has(url)));
    });
  }, [playlist.tracks]);
  const cover = useMemo(() => playlistCover || playlist.tracks.find(track => track.cover)?.cover,
    [playlistCover, playlist.tracks]);
  const hasOnlineTracks = useMemo(() => playlist.tracks.some(track =>
    isWebVideoTrack(track) || track.kind === 'netease' || track.kind === 'qqmusic'), [playlist.tracks]);
  const ordered = useMemo(() => {
    if (!displayTracks) return playlist.tracks.map((track, index) => ({ track, index, number: index + 1 }));
    const indices = new Map(playlist.tracks.map((track, index) => [track.url, index]));
    return displayTracks.map((track, position) => ({ track, index: indices.get(track.url)!, number: position + 1 }));
  }, [playlist.tracks, displayTracks]);
  const filtered = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    return query ? ordered.filter(({ track }) => `${track.title} ${track.artist}`.toLocaleLowerCase().includes(query)) : ordered;
  }, [ordered, filter]);
  const totalPages = pageSize ? Math.max(1, Math.ceil(filtered.length / pageSize)) : 1;
  const visiblePage = Math.min(page, totalPages);
  const tracks = useMemo(() => pageSize ? filtered.slice((visiblePage - 1) * pageSize, visiblePage * pageSize) : filtered,
    [filtered, pageSize, visiblePage]);
  const pagePlaylist = useMemo(() => pageSize ? { ...playlist, tracks: tracks.map(row => row.track) } : playlist,
    [pageSize, playlist, tracks]);
  useLayoutEffect(() => {
    if (pageSize) onPagePlaylistChange?.({ source: playlist, playlist: pagePlaylist });
  }, [onPagePlaylistChange, pageSize, playlist, pagePlaylist]);
  const playCurrentPage = Boolean(onlinePlaylistPlayback && pageSize && !onlinePlaylistPlayback.shuffle);
  const playLabel = onlinePlaylistPlayback?.shuffle ? '随机播放歌单' : searchPage || playCurrentPage ? '播放当前页' : '播放全部';
  function playTracks(index?: number) {
    if (!onlinePlaylistPlayback) { onPlay(index); return; }
    if (!playCurrentPage) { onlinePlaylistPlayback.onPlay(playlist, false, index); return; }
    const pageIndex = index === undefined ? undefined : tracks.findIndex(row => row.index === index);
    if (pageIndex === -1) return;
    onlinePlaylistPlayback.onPlay(pagePlaylist, true, pageIndex);
  }
  function changePage(next: number) {
    clearSelection();
    setMenu(null);
    setPage(next);
    if (pageRef.current) pageRef.current.scrollTop = 0;
  }
  useLayoutEffect(() => {
    if (page !== visiblePage) setPage(visiblePage);
  }, [page, visiblePage]);
  useLayoutEffect(() => {
    if (!ready || !reveal || reveal.playlistId !== playlist.id) return;
    setFilter('');
    if (pageSize) {
      const position = ordered.findIndex(({ track }) => track.url === reveal.url);
      if (position >= 0) setPage(Math.floor(position / pageSize) + 1);
    }
    if (reveal.select) {
      cancelTrackClick();
      setSelection(new Set([reveal.url]));
      selectionAnchor.current = reveal.url;
    }
    setFocusedUrl(reveal.url);
    setMenu(null);
    setRowToFocus({ url: reveal.url, center: true, reveal });
  }, [ready, reveal, playlist.id, cancelTrackClick, pageSize, ordered]);
  const reorderIds = useMemo(() => tracks.map(item => item.track.url), [tracks]);
  const reorder = displayTracks || isHistory ? undefined : remote ? remote.onReorder : onReorder;
  const orderRoot = useRef<HTMLTableSectionElement>(null);
  const orderPending = useReorderPreview({ root: orderRoot, ids: reorderIds, dragging,
    enabled: reorderAnimation && Boolean(reorder),
    context: `${playlist.id}:${remote?.resetKey || ''}:${filter}`, type: 'application/x-kilikili-track',
    onReorder: (from, target, after) => reorder?.(from, target, after), onFinish: clearDrag });
  const virtualized = tracks.length > 80 && !dragging && !orderPending;
  const virtualizer = useVirtualizer<HTMLElement, HTMLTableRowElement>({
    count: virtualized ? tracks.length : 0, getScrollElement: () => pageRef.current,
    estimateSize: () => 56, overscan: 6, enabled: virtualized,
    getItemKey: useCallback((index: number) => tracks[index].track.url, [tracks]),
    scrollMargin: listGeometry.top, scrollPaddingStart: listGeometry.toolbar,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const rows = virtualized ? virtualRows.map(row => ({ ...tracks[row.index], position: row.index })) :
    tracks.map((row, position) => ({ ...row, position }));
  const paddingTop = virtualized && virtualRows.length ? Math.max(0, virtualRows[0].start - listGeometry.top) : 0;
  const paddingBottom = virtualized && virtualRows.length
    ? Math.max(0, virtualizer.getTotalSize() - (virtualRows.at(-1)!.end - listGeometry.top)) : 0;
  useLayoutEffect(() => {
    const page = pageRef.current!, table = tableRef.current!;
    const update = () => {
      const top = table.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop;
      const toolbar = toolbarRef.current!.offsetHeight;
      setListGeometry(previous => Math.abs(previous.top - top) < 0.5 && previous.toolbar === toolbar ? previous : { top, toolbar });
    };
    const observer = new ResizeObserver(update);
    for (const node of [page, headerRef.current!, toolbarRef.current!]) observer.observe(node);
    update();
    return () => observer.disconnect();
  }, [playlist.id, remote?.resetKey]);
  useLayoutEffect(() => {
    if (!rowToFocus) return;
    const index = tracks.findIndex(item => item.track.url === rowToFocus.url);
    if (index < 0) return;
    if (virtualized) virtualizer.scrollToIndex(index, { align: rowToFocus.center ? 'center' : 'auto' });
    let focusFrame = 0;
    const frame = requestAnimationFrame(() => {
      const page = pageRef.current;
      const row = Array.from(page?.querySelectorAll<HTMLElement>('tr[data-track-url]') || [])
        .find(node => node.dataset.trackUrl === rowToFocus.url);
      if (!page || !row) return;
      if (rowToFocus.center) {
        const bounds = row.getBoundingClientRect(), toolbar = listGeometry.toolbar;
        page.scrollTop += bounds.top - page.getBoundingClientRect().top - toolbar
          - (page.clientHeight - toolbar - bounds.height) / 2;
      } else if (!virtualized) row.scrollIntoView({ block: 'nearest' });
      // Scrolling may replace virtual rows; focus the settled row, not its old DOM node.
      focusFrame = requestAnimationFrame(() => {
        const target = Array.from(page.querySelectorAll<HTMLElement>('tr[data-track-url]'))
          .find(node => node.dataset.trackUrl === rowToFocus.url);
        if (!target?.getClientRects().length) return;
        target.focus({ preventScroll: true });
        if (document.activeElement !== target) return;
        setRowToFocus(null);
        if (rowToFocus.reveal) {
          setLocated(rowToFocus.reveal);
          onRevealComplete?.();
        }
      });
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(focusFrame); };
  }, [rowToFocus, tracks, virtualRows, virtualized, virtualizer, listGeometry, onRevealComplete]);
  const total = useMemo(() => playlist.tracks.reduce((sum, track) => sum + track.duration, 0), [playlist.tracks]);
  const selected = useMemo(() => selection.size
    ? (pageSize ? tracks.map(row => row.track) : displayTracks || playlist.tracks).filter(track => selection.has(track.url)) : [],
    [displayTracks, pageSize, playlist.tracks, selection, tracks]);
  const tabStop = rows.some(({ track }) => track.url === focusedUrl) ? focusedUrl : rows[0]?.track.url;
  const selectTrack = useEventCallback((url: string, modifiers: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}, toggleSelected = false) => {
    if (!ready) return;
    const additive = modifiers.ctrlKey || modifiers.metaKey;
    const anchor = tracks.findIndex(({ track }) => track.url === selectionAnchor.current);
    const target = tracks.findIndex(({ track }) => track.url === url);
    if (target < 0) return;
    if (modifiers.shiftKey && anchor >= 0) {
      const range = tracks.slice(Math.min(anchor, target), Math.max(anchor, target) + 1).map(({ track }) => track.url);
      setSelection(previous => new Set(additive ? [...previous, ...range] : range));
    } else {
      selectionAnchor.current = url;
      setSelection(previous => {
        const deselect = (additive || (toggleSelected && !modifiers.shiftKey)) && previous.has(url);
        if (!additive && !deselect) return new Set([url]);
        const next = new Set(previous);
        if (deselect) next.delete(url); else next.add(url);
        return next;
      });
    }
  });
  function commitTrackClick() {
    const pending = pendingTrackClick.current;
    cancelTrackClick();
    pending?.select();
  }
  function clickTrack(event: MouseEvent<HTMLTableRowElement>, url: string) {
    if (!ready || (event.target as HTMLElement).closest('button, input')) return;
    event.currentTarget.focus({ preventScroll: true });
    if (event.detail > 1) return;
    commitTrackClick();
    const { shiftKey, ctrlKey, metaKey } = event;
    const select = () => selectTrack(url, { shiftKey, ctrlKey, metaKey }, true);
    if (event.detail === 0) { select(); return; }
    // A double-click emits an ordinary click before the browser knows it is a pair.
    const timer = window.setTimeout(commitTrackClick, (window.shengban?.doubleClickTime ?? 500) + 30);
    pendingTrackClick.current = { url, timer, select };
  }
  function selectVisible() {
    cancelTrackClick();
    if (ready) setSelection(previous => new Set([...previous, ...tracks.map(({ track }) => track.url)]));
  }
  const menuIndex = menu ? playlist.tracks.findIndex(track => track.url === menu.url) : -1;
  const menuTrack = playlist.tracks[menuIndex];
  const menuHasSelection = selected.length > 1 && selection.has(menuTrack?.url);
  return <section className={`playlist-page ${remote ? 'netease-page' : ''}`} ref={pageRef} style={{ scrollPaddingTop: listGeometry.toolbar }}
    aria-label={remote ? '网易云音乐' : '歌单内容'} onScroll={remote?.onScroll} onClick={event => {
    if (event.target === event.currentTarget) clearSelection();
  }}>
    <div ref={headerRef}>{remote ? remote.header : <PlaylistSummary title={playlist.name} cover={cover}
      plays={playCount} history={isHistory} count={playlist.tracks.length} duration={total} />}</div>
    <div className="playlist-toolbar" ref={toolbarRef}>
      <div className="playlist-toolbar-actions">
        <div className="playlist-commands" hidden={selected.length > 0}>
          {remote ? remote.commands : <>
            <PlaylistAction label={playLabel} primary disabled={!ready || !(playCurrentPage ? tracks.length : playlist.tracks.length)}
              onClick={() => playTracks()}><Play size={15} fill="currentColor" /></PlaylistAction>
            {editable && <>
              <PlaylistAction label="添加链接" disabled={!ready} onClick={() => onDialog({ type: 'link', playlist })}><Plus size={16} /></PlaylistAction>
              <PlaylistAction label="导入本地歌曲" disabled={!ready} onClick={onImport}><Music2 size={16} /></PlaylistAction>
              <PlaylistAction label="绑定歌单" disabled={!ready || !window.shengban} onClick={() => onDialog({ type: 'bindings', playlist })}><Link2 size={16} /></PlaylistAction>
              <PlaylistAction label="清除失效歌曲" disabled={!ready || !window.shengban || !hasOnlineTracks}
                onClick={() => onDialog({ type: 'cleanup', playlist })}><ListX size={16} /></PlaylistAction>
              {playlist.id !== 'favorites' && <>
                <PlaylistAction label="重命名歌单" onClick={() => onDialog({ type: 'rename', playlist })}><Pencil size={16} /></PlaylistAction>
                <PlaylistAction label="删除歌单" onClick={() => onDialog({ type: 'delete', playlist })}><Trash2 size={16} /></PlaylistAction>
              </>}
            </>}
            {extraActions}
          </>}
        </div>
        {selected.length > 0 && <div className="track-selection-bar" role="region" aria-label="批量操作">
          <span>已选 {selected.length} 首</span>
          <button className="icon-button" disabled={!ready || selected.length === (pageSize ? tracks.length : playlist.tracks.length)}
            aria-label={pageScoped ? '全选当前页歌曲' : '全选所有歌曲'}
            title={pageScoped ? '全选当前页歌曲' : '全选所有歌曲'}
            onClick={() => {
              if (pageSize) selectVisible();
              else { cancelTrackClick(); setSelection(new Set(playlist.tracks.map(track => track.url))); }
            }}><CheckCheck size={16} /></button>
          {!remote && onDownloadMany && <button className="icon-button" disabled={!ready || downloading || !selected.some(track => isWebVideoTrack(track) && (!downloadedUrls.has(track.url) || downloadedVideoUrls?.has(track.url)))}
            aria-label="下载所选歌曲" title="下载所选歌曲" onClick={() => onDownloadMany?.(selected)}><Download size={16} /></button>}
          <button className="icon-button" disabled={!ready} aria-label="将所选歌曲加入歌单" title="加入歌单" onClick={() => onDialog({ type: 'collect-many', tracks: selected, selectedId: playlist.id })}><ListPlus size={16} /></button>
          {editable && <button className="icon-button" disabled={!ready} aria-label="将所选歌曲移入回收站" title="移入回收站" onClick={() => onRemove?.(selected.map(track => track.url))}><Trash2 size={16} /></button>}
          {onlineTrackActions?.onRemove && <button className="icon-button" disabled={!ready} aria-label={`从${onlinePlatform}歌单移除所选歌曲`} title={`从${onlinePlatform}歌单移除`} onClick={() => onlineTrackActions.onRemove?.(selected)}><Trash2 size={16} /></button>}
          {onlineTrackActions?.onMoveTracks && <button className="icon-button" disabled={!ready} aria-label={`将所选歌曲移动到${onlinePlatform}歌单`} title="移动到其他歌单" onClick={() => onlineTrackActions.onMoveTracks?.(selected)}><MoveRight size={16} /></button>}
          <button className="icon-button" aria-label="取消选择" title="取消选择" onClick={clearSelection}><X size={16} /></button>
        </div>}
      </div>
      <div className="playlist-toolbar-controls">
        <label className="playlist-filter"><Search size={14} /><input aria-label={remote && !remote.fullPlaylist ? '筛选当前页歌曲' : '搜索歌单'} value={filter} onChange={event => {
          setFilter(event.target.value);
          if (pageSize) changePage(1);
        }} placeholder={searchPage || remote && !remote.fullPlaylist ? '筛选当前页' : '搜索歌单'} maxLength={200} /></label>
        {totalPages > 1 && <PlaylistPagination label={remoteTrackProvider === 'qqmusic' ? 'QQ 音乐歌曲' : '歌单'} page={visiblePage} totalPages={totalPages}
          hasMore={visiblePage < totalPages} disabled={!ready} onChange={changePage} />}
        {remote?.pagination}
      </div>
    </div>
    <table ref={tableRef} className={`track-table ${remote ? 'netease-tracks' : ''}`} role="grid" aria-label={remote ? '网易云歌曲列表' : '歌曲列表'} aria-multiselectable="true" aria-rowcount={tracks.length + 1} onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); selectVisible(); }
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); clearSelection(); }
    }}><thead className="playlist-column-headings"><tr>
      <th className="track-number" scope="col"><span className="visually-hidden">序号</span></th>
      <th scope="col"><span className="visually-hidden">标题</span></th>
      <th className="track-artist" scope="col"><span className="visually-hidden">{remote ? '歌手' : 'UP主 / 歌手'}</span></th>
      <th className="track-duration" scope="col"><span className="visually-hidden">时长</span></th>
      <th className="track-menu-cell" scope="col"><span className="visually-hidden">操作</span></th>
    </tr></thead>
      <tbody ref={orderRoot}>
      {paddingTop > 0 && <tr className="virtual-spacer" aria-hidden="true" style={{ height: paddingTop }}><td colSpan={5} /></tr>}
      {rows.map(({ track, index, number, position }) => <tr key={track.url} data-track-url={track.url} data-reorder-key={track.url}
        ref={virtualized ? virtualizer.measureElement : undefined} data-index={position} aria-rowindex={position + 2}
        tabIndex={track.url === tabStop ? 0 : -1} aria-selected={selection.has(track.url)} aria-label={track.title} draggable={ready && !isHistory}
        className={[track.url === activeUrl ? 'current' : '', selection.has(track.url) ? 'selected-track' : '', located?.url === track.url ? 'located-track' : '', dragging === track.url ? 'dragging-track' : '', drop?.url === track.url ? (drop.after ? 'drop-after' : 'drop-before') : ''].filter(Boolean).join(' ')}
        onFocus={() => setFocusedUrl(track.url)}
        onPointerDown={event => { dragBlocked.current = Boolean((event.target as HTMLElement).closest('button, input')); }}
        onClick={event => clickTrack(event, track.url)} onDragStart={event => {
          if (isHistory || dragBlocked.current) { event.preventDefault(); return; }
          cancelTrackClick();
          drag.current = { playlistId: playlist.id, url: track.url }; setDragging(track.url);
          const urls = selection.has(track.url) ? selected.map(item => item.url) : [track.url];
          const payload = dragProvider ? remoteTrackDrag.start(playlist, urls, dragProvider) : { playlistId: playlist.id, urls };
          if (!payload) { event.preventDefault(); clearDrag(); return; }
          const copyOnly = remote ? !remote.onReorder : dragProvider && !qqTrackActions?.onMoveTracks;
          event.dataTransfer.effectAllowed = copyOnly ? 'copy' : 'copyMove';
          event.dataTransfer.setData('application/x-kilikili-track', track.url);
          if (dragProvider) event.dataTransfer.setData(remoteTracksType, 'true');
          event.dataTransfer.setData(playlistTracksType, JSON.stringify(payload));
          event.dataTransfer.setDragImage(event.currentTarget, 20, 20);
        }} onDragEnd={clearDrag}
        onDragOver={event => {
          if (!reorder || !ready || !drag.current || drag.current.playlistId !== playlist.id || drag.current.url === track.url) return;
          event.preventDefault(); event.dataTransfer.dropEffect = 'move';
          const rect = event.currentTarget.getBoundingClientRect();
          setDrop({ url: track.url, after: event.clientY > rect.top + rect.height / 2 });
        }} onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
        }} onDrop={event => {
          if (!reorder || !ready || !drag.current || drag.current.playlistId !== playlist.id) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          reorder(drag.current.url, track.url, event.clientY > rect.top + rect.height / 2); clearDrag();
        }} onContextMenu={event => {
          if (!ready) return;
          cancelTrackClick();
          if (!selection.has(track.url)) selectTrack(track.url);
          event.currentTarget.focus({ preventScroll: true });
          event.preventDefault(); setMenu({ url: track.url, x: event.clientX, y: event.clientY });
        }} onKeyDown={event => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault(); const rect = event.currentTarget.getBoundingClientRect();
            setMenu({ url: track.url, x: rect.right - 190, y: rect.top });
          }
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter') { event.preventDefault(); cancelTrackClick(); if (ready) playTracks(index); }
          if (event.key === ' ') { event.preventDefault(); commitTrackClick(); selectTrack(track.url, event, true); }
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            commitTrackClick();
            const position = tracks.findIndex(item => item.track.url === track.url);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tracks.length - 1
              : Math.max(0, Math.min(tracks.length - 1, position + (event.key === 'ArrowDown' ? 1 : -1)));
            setFocusedUrl(tracks[next].track.url);
            setRowToFocus({ url: tracks[next].track.url, center: false });
            if ((!event.ctrlKey && !event.metaKey) || event.shiftKey) selectTrack(tracks[next].track.url, event);
          }
        }} onDoubleClick={event => {
          if (!ready || (event.target as HTMLElement).closest('button, input')) return;
          if (pendingTrackClick.current?.url === track.url) cancelTrackClick();
          playTracks(index);
        }}>
        <td className="track-number"><button aria-label={`播放第 ${rowOffset + number} 首歌曲`} title="播放" disabled={!ready} onClick={event => { if (event.detail < 2) playTracks(index); }}><span>{!isHistory && track.url === activeUrl && playing ? <span className="playing-bars"><i /><i /><i /></span> : String(rowOffset + number).padStart(2, '0')}</span><Play size={13} /></button></td>
        <td><div className="track-title" title={track.title}>
          {hasTrackLyrics(track) && onLyrics ? <button className="track-cover" title="查看歌词" aria-label={`查看歌词：${track.title}`}
            onClick={() => onLyrics(track)}>
            <TrackArtwork cover={track.cover} />
          </button> : <span className="track-cover">
            <TrackArtwork cover={track.cover} />
          </span>}
          <TrackBadges track={track} indicators={indicators} downloaded={downloadedUrls.has(track.url)} />
          <span className="track-title-name"><span className="track-title-text">{track.title}</span><button className="track-title-edit" disabled={!ready} title="重命名歌曲" aria-label={`重命名歌曲：${track.title}`} onClick={() => onDialog({ type: 'rename-track', track })}><Pencil size={11} /></button></span>
        </div></td>
        <td className="track-artist"><button className="track-artist-edit" disabled={!ready} title={track.artist || '编辑 UP主 / 歌手'} aria-label={`编辑 UP主 / 歌手：${track.title}`} onClick={() => onDialog({ type: 'rename-artist', track })}>{track.artist || '-'}<Pencil size={11} /></button></td>
        <td className="track-duration">{track.duration ? formatTime(track.duration) : '--:--'}</td>
        <td className="track-menu-cell"><div className="track-actions">
          <button className="icon-button track-quick" title="播放" aria-label={`${remote ? '播放网易云歌曲' : '快捷播放'}：${track.title}`} disabled={!ready} onClick={() => playTracks(index)}><Play size={15} /></button>
          <button className="icon-button track-quick" title="下一首播放" aria-label={`下一首播放：${track.title}`} disabled={!ready} onClick={() => onPlayNext(track)}><SkipForward size={15} /></button>
          <button className="icon-button" title="歌曲操作" aria-label={`歌曲操作：${track.title}`} aria-haspopup="menu" aria-expanded={menu?.url === track.url} disabled={!ready} onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({ url: track.url, x: rect.right - 190, y: rect.bottom + 4 });
          }}><MoreHorizontal size={17} /></button>
        </div></td>
      </tr>)}
      {paddingBottom > 0 && <tr className="virtual-spacer" aria-hidden="true" style={{ height: paddingBottom }}><td colSpan={5} /></tr>}
      </tbody>
    </table>
    {!tracks.length && <div className="playlist-empty"><Music2 size={36} strokeWidth={1.2} />
      <p role={loadError ? 'alert' : undefined}>{loadError || (!ready ? '正在读取歌单' : filter ? '没有匹配的歌曲' : emptyMessage || (isHistory ? '暂无播放记录' : '暂无歌曲'))}</p>
      {loadError && onRetryLoad && <button className="command" onClick={onRetryLoad}>重试</button>}
    </div>}
    {remote?.footer ?? searchPage?.footer}
    {menu && menuTrack && <ActionMenu position={menu} onClose={closeMenu} actions={[
      { label: '播放', icon: Play, run: () => playTracks(menuIndex) },
      { label: '下一首播放', icon: SkipForward, run: () => onPlayNext(menuTrack) },
      ...(isWebVideoTrack(menuTrack) ? [{ label: isDouyinTrack(menuTrack) ? '查看抖音评论' : '查看B站评论',
        icon: MessageCircle, run: () => onComments?.(menuTrack) }] : []),
      ...(onOpenDouyinVideo && isDouyinTrack(menuTrack) ? [{ label: '打开抖音原视频', icon: ArrowUpRight,
        run: () => onOpenDouyinVideo(menuTrack) }] : []),
      ...(hasTrackLyrics(menuTrack) ? [{ label: '查看歌词', icon: Music2, run: () => onLyrics?.(menuTrack) }] : []),
      ...(menuTrack.kind === 'netease' || menuTrack.kind === 'qqmusic' ? [
        { label: menuTrack.kind === 'netease' ? '查看网易云评论' : '查看 QQ 音乐评论', icon: MessageCircle, run: () => onComments?.(menuTrack) },
      ] : []),
      ...(onDownload && isWebVideoTrack(menuTrack) ? [{ label: downloadedVideoUrls?.has(menuTrack.url) ? '从已下载视频提取音频' : downloadedUrls.has(menuTrack.url) ? '已下载' : '下载歌曲', icon: Download,
        disabled: downloading || downloadedUrls.has(menuTrack.url) && !downloadedVideoUrls?.has(menuTrack.url), run: () => onDownload(menuTrack) }] : []),
      { label: menuHasSelection ? '将所选歌曲加入歌单' : '加入其他歌单', icon: ListPlus,
        run: () => onDialog(menuHasSelection ? { type: 'collect-many', tracks: selected, selectedId: playlist.id }
          : { type: 'collect', track: menuTrack, selectedId: playlist.id }) },
      { label: '重命名歌曲', icon: Pencil, disabled: !ready, run: () => onDialog({ type: 'rename-track', track: menuTrack }) },
      { label: '编辑 UP主 / 歌手', icon: Pencil, disabled: !ready, run: () => onDialog({ type: 'rename-artist', track: menuTrack }) },
      ...((editable || onMove) && !displayTracks ? [
      { label: '上移', icon: ArrowUp, disabled: !ready || menuIndex === 0, run: () => onMove?.(menuIndex, -1) },
      { label: '下移', icon: ArrowDown, disabled: !ready || menuIndex === playlist.tracks.length - 1, run: () => onMove?.(menuIndex, 1) }] : []),
      { label: remote ? '全选当前页歌曲' : '全选当前列表', icon: CheckCheck, run: selectVisible },
      ...(selected.length ? [{ label: '取消选择', icon: X, run: clearSelection }] : []),
      ...(editable ? [{ label: menuHasSelection ? '将所选歌曲移入回收站' : '移入回收站', icon: Trash2, danger: true,
        run: () => onRemove?.(menuHasSelection ? selected.map(track => track.url) : [menuTrack.url]) }] : []),
      ...(onlineTrackActions?.onRemove ? [{ label: `从${onlinePlatform}歌单移除${menuHasSelection ? '所选歌曲' : ''}`, icon: Trash2, danger: true,
        run: () => onlineTrackActions.onRemove?.(menuHasSelection ? selected : [menuTrack]) }] : []),
      ...(onlineTrackActions?.onMoveTracks ? [{ label: `${menuHasSelection ? '将所选歌曲' : ''}移动到${onlinePlatform}歌单`, icon: MoveRight,
        run: () => onlineTrackActions.onMoveTracks?.(menuHasSelection ? selected : [menuTrack]) }] : []),
      ...(remote?.onMove && !displayTracks ? [
        { label: '上移', icon: ArrowUp, disabled: !ready || (remote.rowOffset + menuIndex === 0), run: () => remote.onMove?.(menuIndex, -1) },
        { label: '下移', icon: ArrowDown, disabled: !ready || (remote.rowOffset + menuIndex >= (remote.total || 0) - 1), run: () => remote.onMove?.(menuIndex, 1) },
      ] : []),
    ]} />}
  </section>;
});

export const TrashView = memo(function TrashView({ entries, playlists, ready, loadError, onRestore, onEmpty, indicators, downloadedUrls }: {
  entries: TrashEntry[]; playlists: Playlist[]; ready: boolean; loadError?: string; onRestore(ids: string[]): void;
  onEmpty(): void;
  indicators: TrackIndicators; downloadedUrls: Set<string>;
}) {
  const [filter, setFilter] = useState('');
  const [selection, setSelection] = useState(new Set<string>());
  const anchor = useRef('');
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  useEffect(() => {
    const valid = new Set(entries.map(entry => entry.id));
    setSelection(previous => [...previous].every(id => valid.has(id)) ? previous : new Set([...previous].filter(id => valid.has(id))));
    if (!entries.length) { setFilter(''); anchor.current = ''; }
  }, [entries]);
  const names = useMemo(() => new Map(playlists.map(item => [item.id, item.name])), [playlists]);
  const originName = useCallback((entry: TrashEntry) => names.get(entry.playlistId) || entry.playlistName, [names]);
  const visible = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    const newestFirst = [...entries].reverse();
    return query ? newestFirst.filter(entry =>
      `${entry.track.title} ${entry.track.artist} ${originName(entry)}`.toLocaleLowerCase().includes(query)) : newestFirst;
  }, [entries, filter, originName]);
  const pageRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [margin, setMargin] = useState(0);
  const virtualized = visible.length > 80;
  useLayoutEffect(() => {
    if (!virtualized) return;
    const page = pageRef.current!, body = bodyRef.current!;
    const update = () => setMargin(body.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop);
    const observer = new ResizeObserver(update);
    observer.observe(page);
    for (const child of page.children) observer.observe(child);
    update();
    return () => observer.disconnect();
  }, [virtualized]);
  const virtualizer = useVirtualizer<HTMLElement, HTMLTableRowElement>({
    count: visible.length, getScrollElement: () => pageRef.current, scrollMargin: margin,
    estimateSize: () => 56, overscan: 8, enabled: virtualized,
    getItemKey: useCallback((index: number) => visible[index].id, [visible]),
  });
  const rows = virtualizer.getVirtualItems();
  const start = virtualized ? rows[0]?.index ?? 0 : 0;
  const end = virtualized ? (rows.at(-1)?.index ?? -1) + 1 : visible.length;
  function select(id: string, modifiers: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }, toggleSelected = false) {
    if (!ready) return;
    const additive = modifiers.ctrlKey || modifiers.metaKey;
    const start = visible.findIndex(entry => entry.id === anchor.current), end = visible.findIndex(entry => entry.id === id);
    if (modifiers.shiftKey && start >= 0 && end >= 0) {
      const range = visible.slice(Math.min(start, end), Math.max(start, end) + 1).map(entry => entry.id);
      setSelection(previous => new Set(additive ? [...previous, ...range] : range));
    } else {
      anchor.current = id;
      setSelection(previous => {
        const deselect = (additive || (toggleSelected && !modifiers.shiftKey)) && previous.has(id);
        if (!additive && !deselect) return new Set([id]);
        const next = new Set(previous);
        if (deselect) next.delete(id); else next.add(id);
        return next;
      });
    }
  }
  const selected = useMemo(() => entries.filter(entry => selection.has(entry.id)).map(entry => entry.id),
    [entries, selection]);
  const menuEntry = menu && entries.find(entry => entry.id === menu.id);
  return <section ref={pageRef} className="playlist-page trash-page" aria-label="回收站内容">
    <header className="playlist-header playlist-summary">
      <div className="playlist-cover trash-cover"><Trash2 size={44} strokeWidth={1.3} /></div>
      <div className="playlist-heading"><h1>回收站</h1><p>{entries.length} 首歌曲</p>
      </div>
    </header>
    <div className="playlist-toolbar">
      {selected.length ? <div className="track-selection-bar" role="region" aria-label="批量操作">
        <span>已选 {selected.length} 首</span>
        <button className="icon-button" disabled={!ready} aria-label="恢复所选歌曲" title="恢复到原歌单" onClick={() => onRestore(selected)}><RotateCcw size={16} /></button>
        <button className="icon-button" aria-label="取消选择" title="取消选择" onClick={() => setSelection(new Set())}><X size={16} /></button>
      </div> : <div className="playlist-commands">
        <PlaylistAction label="全部恢复" disabled={!ready || !entries.length}
          onClick={() => onRestore(entries.map(entry => entry.id))}><RotateCcw size={15} /></PlaylistAction>
        <button className="command danger" title="清空回收站" aria-label="清空回收站" disabled={!ready || !entries.length}
          onClick={onEmpty}><Trash2 size={15} /><span className="playlist-action-label">清空回收站</span></button>
      </div>}
      <div className="playlist-toolbar-controls">
        <label className="playlist-filter"><Search size={14} /><input aria-label="搜索回收站" placeholder="搜索回收站" value={filter} onChange={event => {
          setFilter(event.target.value);
          if (pageRef.current) pageRef.current.scrollTop = 0;
        }} maxLength={200} /></label>
      </div>
    </div>
    <table className="track-table trash-table" role="grid" aria-rowcount={visible.length + 1} aria-label="回收站歌曲" aria-multiselectable="true" onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelection(new Set(visible.map(entry => entry.id))); }
      if (event.key === 'Escape') setSelection(new Set());
    }}><thead><tr><th className="track-number">#</th><th>标题</th><th className="trash-origin">原歌单</th><th className="track-menu-cell"><span className="visually-hidden">操作</span></th></tr></thead>
      <tbody ref={bodyRef}>
      {start > 0 && <tr className="virtual-spacer" aria-hidden="true" style={{ height: rows[0].start - margin }}><td colSpan={4} /></tr>}
      {visible.slice(start, end).map((entry, offset) => <tr key={entry.id} data-trash-id={entry.id} tabIndex={0}
        ref={virtualized ? virtualizer.measureElement : undefined} data-index={start + offset} aria-rowindex={start + offset + 2}
        aria-label={`${entry.track.title}，原歌单：${originName(entry)}`} aria-selected={selection.has(entry.id)}
        className={selection.has(entry.id) ? 'selected-track' : ''}
        onClick={event => { if (!(event.target as HTMLElement).closest('button')) select(entry.id, event, true); }}
        onKeyDown={event => { if (event.target === event.currentTarget && event.key === ' ') { event.preventDefault(); select(entry.id, event, true); } }}
        onContextMenu={event => {
          if (!ready) return;
          event.preventDefault();
          if (!selection.has(entry.id)) select(entry.id, event);
          setMenu({ id: entry.id, x: event.clientX, y: event.clientY });
        }}>
        <td className="track-number">{String(start + offset + 1).padStart(2, '0')}</td>
        <td><div className="track-title" title={entry.track.title}>
          {entry.track.cover && <img draggable={false} src={entry.track.cover} alt="" referrerPolicy="no-referrer" loading="lazy" />}
          <TrackBadges track={entry.track} indicators={indicators} downloaded={downloadedUrls.has(entry.track.url)} />
          <span className="track-title-text">{entry.track.title}</span>
        </div></td>
        <td className="trash-origin" title={originName(entry)}>{originName(entry)}</td>
        <td className="track-menu-cell"><button className="icon-button" disabled={!ready} title="恢复到原歌单" aria-label={`恢复歌曲：${entry.track.title}`}
          onClick={() => onRestore([entry.id])}><RotateCcw size={16} /></button></td>
      </tr>)}
      {end < visible.length && <tr className="virtual-spacer" aria-hidden="true"
        style={{ height: virtualizer.getTotalSize() - ((rows.at(-1)?.end ?? margin) - margin) }}><td colSpan={4} /></tr>}
      </tbody>
    </table>
    {!visible.length && <div className="playlist-empty"><Trash2 size={36} strokeWidth={1.2} /><p role={loadError ? 'alert' : undefined}>{loadError || (!ready ? '正在读取歌单' : filter ? '没有匹配的歌曲' : '回收站为空')}</p></div>}
    {menu && menuEntry && <ActionMenu position={menu} onClose={closeMenu} actions={[
      { label: selection.has(menuEntry.id) && selected.length > 1 ? '恢复所选歌曲到原歌单' : '恢复到原歌单', icon: RotateCcw,
        run: () => onRestore(selection.has(menuEntry.id) && selected.length > 1 ? selected : [menuEntry.id]) },
    ]} />}
  </section>;
});

interface DialogProps {
  dialog: Exclude<LibraryDialog, { type: 'cleanup' | 'cloud-cleanup' | 'bindings' | 'bind-online-playlist' }>;
  playlists: Playlist[];
  onClose(): void;
  onCreate(name: string): void;
  onRename(id: string, name: string): void;
  onRenameTrack(track: VideoTrack, title: string): void | Promise<void>;
  onRenameArtist(track: VideoTrack, artist: string): void | Promise<void>;
  onDelete(id: string): void;
  onEmptyTrash(ids: string[]): Promise<void>;
  onAdd(id: string, track: Partial<VideoTrack>): void | Promise<void>;
  onAddMany(id: string, tracks: VideoTrack[]): void | Promise<void>;
  onNotice(message: string): void;
}
export function PlaylistDialog({ dialog, playlists, onClose, onCreate, onRename, onRenameTrack, onRenameArtist, onDelete, onEmptyTrash, onAdd, onAddMany, onNotice }: DialogProps) {
  const [name, setName] = useState(dialog.type === 'rename' ? dialog.playlist.name : dialog.type === 'rename-track' ? dialog.track.title : dialog.type === 'rename-artist' ? dialog.track.artist : dialog.type === 'cloud-rename' ? dialog.name : '');
  const [url, setUrl] = useState('');
  const [playlistId, setPlaylistId] = useState(dialog.type === 'collect' || dialog.type === 'collect-many' ? (playlists.find(item => item.id !== dialog.selectedId)?.id || dialog.selectedId) : playlists[0]?.id || '');
  const unfollowingQQ = dialog.type === 'delete' && Boolean(qqMusicPlaylistId(dialog.playlist.id));
  const [destination, setDestination] = useState<'local' | 'cloud'>(dialog.type === 'cloud-move' ? 'cloud' : 'local');
  const [cloudLists, setCloudLists] = useState<{ id: string; name: string }[]>([]);
  const [cloudAccount, setCloudAccount] = useState('account' in dialog ? dialog.account : '');
  const [cloudId, setCloudId] = useState('');
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [cloudAttempt, setCloudAttempt] = useState(0);
  const cloudRevision = useRef(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [partialMove, setPartialMove] = useState(false);
  const submitting = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const collecting = dialog.type === 'collect' || dialog.type === 'collect-many';
  const moving = dialog.type === 'cloud-move';
  const collectTracks = dialog.type === 'collect' ? [dialog.track] : dialog.type === 'collect-many' || dialog.type === 'cloud-move' ? dialog.tracks : [];
  const qqManagement = ('provider' in dialog && dialog.provider === 'qqmusic') ||
    (collecting && collectTracks.length > 0 && collectTracks.every(track => qqMusicSongId(track.url)));
  const platform = qqManagement ? 'QQ 音乐' : '网易云';
  const title = { create: '新建歌单', rename: '重命名歌单', 'rename-track': '重命名歌曲', 'rename-artist': '编辑 UP主 / 歌手', delete: unfollowingQQ ? '取消关注 QQ 音乐歌单' : '删除歌单', 'empty-trash': '清空回收站', link: '添加链接', collect: '加入歌单', 'collect-many': '批量加入歌单', 'cloud-remove': `从${platform}歌单移除`,
    'cloud-create': `新建${platform}歌单`, 'cloud-rename': `重命名${platform}歌单`, 'cloud-delete': `删除${platform}歌单`, 'cloud-move': `移动到${platform}歌单`, 'cloud-add': `添加${platform}歌曲` }[dialog.type];
  const supportsCloud = (collecting || moving) && collectTracks.length > 0 && collectTracks.every(track =>
    qqManagement ? qqMusicSongId(track.url) : track.kind === 'netease' && neteaseSongId(track.url));
  const cloudWrite = dialog.type.startsWith('cloud-') || collecting && destination === 'cloud';
  const targetRequired = (collecting || moving) && destination === 'cloud';
  const destructive = dialog.type === 'delete' || dialog.type === 'empty-trash' || dialog.type === 'cloud-remove' || dialog.type === 'cloud-delete';
  function dialogIcon() {
    if (destructive) return Trash2;
    if (moving) return MoveRight;
    if (collecting) return ListMusic;
    if (dialog.type === 'link' || dialog.type === 'cloud-add') return Link2;
    if (dialog.type === 'create' || dialog.type === 'cloud-create') return ListPlus;
    return Pencil;
  }
  const DialogIcon = dialogIcon();
  const locked = saving;
  useEffect(() => {
    const revision = ++cloudRevision.current;
    if (destination !== 'cloud' || !supportsCloud) return;
    let current = true;
    setCloudLoading(true); setCloudError(''); setError(''); setCloudId(''); setCloudLists([]); setCloudAccount('');
    void (async () => {
      try {
        const bridge = window.shengban;
        if (!bridge) throw new Error(`${platform}歌单同步需要 Windows 桌面版`);
        const state = qqManagement ? await bridge.qqMusicAccount() : await bridge.neteaseAccount(true);
        if (!current || revision !== cloudRevision.current) return;
        if (!state.profile) throw new Error(`请先在账号控制中登录${platform}`);
        const account = state.profile.id;
        if ('account' in dialog && dialog.account !== account) throw new Error(`${platform}账号已变更，请关闭窗口后重新选择`);
        let items;
        if (qqManagement) {
          const directory = await bridge.qqMusicDirectory(true);
          if (directory.accountId !== account) throw new Error('QQ 音乐账号已变更，请重新选择');
          items = directory.items.filter(item => item.canManage || item.canEditTracks);
        } else {
          items = (await loadNeteaseDirectory(page => bridge.neteasePlaylists(page, true),
            () => current && revision === cloudRevision.current))?.filter(item => item.creatorId === account);
        }
        if (!items || !current || revision !== cloudRevision.current) return;
        const owned = items.filter(item => dialog.type !== 'cloud-move' || item.id !== dialog.id);
        const preferred = dialog.type === 'cloud-move' ? dialog.targetId : undefined;
        setCloudAccount(account); setCloudLists(owned);
        setCloudId(preferred ? owned.find(item => item.id === preferred)?.id || '' : owned[0]?.id || '');
        if (preferred && !owned.some(item => item.id === preferred)) {
          setCloudError('目标歌单已不可编辑，请重新选择');
        }
        if (!owned.length) setCloudError(`当前账号没有可编辑的${platform}歌单`);
      } catch (value) {
        if (current && revision === cloudRevision.current) setCloudError(dialogError(value));
      } finally {
        if (current && revision === cloudRevision.current) setCloudLoading(false);
      }
    })();
    return () => { current = false; };
  }, [destination, supportsCloud, cloudAttempt, qqManagement, platform]);
  useEffect(() => {
    const bridge = window.shengban;
    const changed = () => {
      cloudRevision.current++;
      setCloudAccount(''); setCloudId(''); setCloudLists([]); setCloudLoading(false);
      setCloudError(`${platform}账号已变更，请重新读取目标歌单`);
    };
    return qqManagement ? bridge?.onQQMusicAccountChanged(changed) : bridge?.onNeteaseAccountChanged(changed);
  }, [qqManagement, platform]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    (panel.current?.querySelector<HTMLElement>('input, select') || panel.current?.querySelector<HTMLElement>('button'))?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (panel.current?.querySelector('select:where(:open)')) return;
        event.preventDefault();
        if (!submitting.current) onClose();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)') || []);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); before?.focus(); };
  }, [onClose]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true; setSaving(true);
    setError('');
    try {
      if (cloudWrite) {
        const bridge = window.shengban;
        if (!bridge || !cloudAccount || targetRequired && (!cloudId || cloudLoading)) throw new Error(`请先读取并选择可编辑的${platform}歌单`);
        if (dialog.type === 'cloud-create' || dialog.type === 'cloud-rename' || dialog.type === 'cloud-delete') {
          const operation = dialog.type === 'cloud-create' ? 'create' : dialog.type === 'cloud-rename' ? 'rename' : 'delete';
          const input = { account: cloudAccount, operation, id: 'id' in dialog ? dialog.id : undefined, name } as const;
          if (qqManagement) {
            const result = await bridge.qqMusicManagePlaylist(input);
            const notice = result.refreshed ? 'QQ 音乐歌单已同步' : 'QQ 音乐已接受修改，歌单目录将在下次刷新时更新';
            onNotice(result.visibilityWarning ? `${notice}，侧栏显示名单更新失败` : notice);
          } else {
            await bridge.neteaseManagePlaylist(input);
            onNotice(operation === 'create' ? '已在网易云新建歌单' : operation === 'rename' ? '已同步重命名网易云歌单' : '已删除网易云歌单');
          }
        } else if (qqManagement) {
          const operation = moving ? 'move' : dialog.type === 'cloud-remove' ? 'del' : 'add';
          const urls = dialog.type === 'cloud-add' ? [url.trim()]
            : (dialog.type === 'cloud-remove' ? dialog.tracks : collectTracks).map(track => track.url);
          const result = await bridge.qqMusicChangeTracks({ account: cloudAccount, operation,
            id: 'id' in dialog ? dialog.id : cloudId, target: moving ? cloudId : undefined, urls });
          if (result.warning) { setError(result.warning); setPartialMove(true); return; }
          onNotice(operation === 'move' ? '已同步移动到目标 QQ 音乐歌单' : operation === 'del' ? '已从 QQ 音乐歌单移除' : '已加入 QQ 音乐歌单');
        } else if (dialog.type === 'cloud-move') {
          const result = await bridge.neteaseMoveTracks({ account: cloudAccount, source: dialog.id, target: cloudId, urls: dialog.tracks.map(track => track.url) });
          if (result.warning) {
            setError(result.warning); setPartialMove(true); return;
          }
          onNotice('已同步移动到目标网易云歌单');
        } else if (dialog.type === 'cloud-add') {
          await bridge.neteaseChangeTracks({ account: cloudAccount, id: dialog.id, operation: 'add', urls: [url.trim()] });
          onNotice('已同步加入网易云歌单');
        } else {
          const result = await bridge.neteaseChangeTracks({
            account: cloudAccount, id: dialog.type === 'cloud-remove' ? dialog.id : cloudId,
            operation: dialog.type === 'cloud-remove' ? 'del' : 'add',
            urls: (dialog.type === 'cloud-remove' ? dialog.tracks : collectTracks).map(track => track.url),
          });
          onNotice(result.operation === 'add' ? '已同步加入网易云歌单' : '已从网易云歌单移除');
        }
      }
      else if (dialog.type === 'create') onCreate(name);
      else if (dialog.type === 'rename') onRename(dialog.playlist.id, name);
      else if (dialog.type === 'rename-track') await onRenameTrack(dialog.track, name);
      else if (dialog.type === 'rename-artist') await onRenameArtist(dialog.track, name);
      else if (dialog.type === 'delete') onDelete(dialog.playlist.id);
      else if (dialog.type === 'empty-trash') await onEmptyTrash(dialog.entries.map(entry => entry.id));
      else if (dialog.type === 'link') await onAdd(dialog.playlist.id, { url, title: name, customTitle: Boolean(name.trim()) });
      else if (dialog.type === 'collect-many') await onAddMany(playlistId, dialog.tracks);
      else if (dialog.type === 'collect') await onAdd(playlistId, dialog.track);
      onClose();
    } catch (value) { setError(dialogError(value)); }
    finally { submitting.current = false; setSaving(false); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (!locked && event.target === event.currentTarget) onClose(); }}>
    <section className="modal library-modal" ref={panel} role="dialog" aria-modal="true" aria-labelledby="library-modal-title">
      <div className="modal-heading">
        <h2 id="library-modal-title"><DialogIcon size={18} aria-hidden="true" />{title}</h2>
        <button className="icon-button" aria-label="关闭歌单窗口" title="关闭" disabled={locked} onClick={onClose}><X size={18} /></button>
      </div>
      <form onSubmit={submit} className="library-form">
        {dialog.type === 'delete' ? <p>{unfollowingQQ ? '取消关注' : '删除'}「{dialog.playlist.name}」？歌单中的歌曲将移入回收站。</p>
          : dialog.type === 'empty-trash' ? <p>确定清空回收站中的 {dialog.entries.length} 首歌曲记录？清空后无法通过回收站恢复。本地音乐文件和已下载的歌曲文件会保留。</p>
          : dialog.type === 'cloud-delete' ? <p>确认从你的{platform}账号删除「{dialog.name}」？</p>
          : dialog.type === 'cloud-add' ? <>
            <p>加入{platform}歌单「{dialog.name}」</p>
            <label>歌曲链接<input aria-label={`${platform}歌曲链接`} value={url} disabled={locked} onChange={event => setUrl(event.target.value)}
              placeholder={qqManagement ? '粘贴 QQ 音乐单曲分享链接' : 'https://music.163.com/song?id=...'} required maxLength={1000} /></label>
          </>
          : dialog.type === 'cloud-remove' ? <>
            <p>确认从你账号的{platform}歌单「{dialog.name}」移除 {dialog.tracks.length} 首歌曲？</p>
            {cloudError && <p className="form-error" role="alert">{cloudError}</p>}
          </>
          : dialog.type === 'collect' || dialog.type === 'collect-many' || dialog.type === 'cloud-move' ? <>
            <p className="collect-track-title"><Music2 size={16} />{dialog.type === 'collect' ? dialog.track.title : `已选择 ${dialog.tracks.length} 首歌曲`}</p>
            {moving && <p>从「{dialog.name}」移动到目标{platform}歌单。确认加入目标后，才会从原歌单移除。</p>}
            {supportsCloud && !moving && <div className="collect-destinations" role="group" aria-label="歌单位置">
              <button type="button" className="command" aria-pressed={destination === 'local'} disabled={locked}
                onClick={() => { setDestination('local'); setError(''); }}><ListMusic size={15} />本地歌单</button>
              <button type="button" className="command" aria-pressed={destination === 'cloud'} disabled={locked}
                onClick={() => setDestination('cloud')}><Cloud size={15} />{platform}歌单</button>
            </div>}
            {destination === 'local' ? <label>歌单<FieldSelect aria-label="目标歌单" value={playlistId} disabled={locked} onChange={event => setPlaylistId(event.target.value)}>{playlists.map(playlist => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}</FieldSelect></label>
              : <>
                <label>{platform}歌单<FieldSelect aria-label={`目标${platform}歌单`} value={cloudId} disabled={locked || cloudLoading || !cloudLists.length} onChange={event => setCloudId(event.target.value)}>
                  {!cloudLists.length && <option value="">{cloudLoading ? '正在读取歌单' : '暂无可编辑歌单'}</option>}
                  {cloudLists.length > 0 && !cloudId && <option value="" disabled>请选择可编辑的歌单</option>}
                  {cloudLists.map(playlist => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
                </FieldSelect></label>
                <p className="collect-cloud-note">{cloudLoading ? <><LoaderCircle className="spin" size={14} />正在读取{platform}歌单</> : `仅列出自己创建的歌单，确定后会同步到${platform}。`}</p>
                {cloudError && <div className="collect-cloud-error"><p className="form-error" role="alert">{cloudError}</p>
                  <button type="button" className="icon-button" title="重新读取" aria-label={`重新读取${platform}目标歌单`} disabled={locked} onClick={() => setCloudAttempt(value => value + 1)}><RefreshCcw size={16} /></button></div>}
              </>}
          </> : dialog.type === 'rename-artist' ? <label>UP主 / 歌手<input aria-label="UP主 / 歌手" value={name} disabled={locked} onChange={event => setName(event.target.value)} maxLength={100} /></label> : <>
            {dialog.type === 'link' && <label>歌曲或视频链接<input value={url} onChange={event => setUrl(event.target.value)} placeholder="B站、抖音或 QQ 音乐分享链接" required maxLength={1000} /></label>}
            <label>{dialog.type === 'link' ? '名称（可选）' : dialog.type === 'rename-track' ? '歌曲名称' : '歌单名称'}<input value={name} disabled={locked} onChange={event => setName(event.target.value)} required={dialog.type !== 'link'} maxLength={dialog.type === 'link' || dialog.type === 'rename-track' ? 300 : 80} /></label>
            {(dialog.type === 'cloud-create' || dialog.type === 'cloud-rename') && <p>修改会同步到你的{platform}账号。</p>}
          </>}
        {cloudWrite && !targetRequired && cloudError && dialog.type !== 'cloud-remove' && <p className="form-error" role="alert">{cloudError}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions"><button type="button" className="command" disabled={locked} onClick={onClose}>{partialMove ? '关闭' : '取消'}</button><button type="submit" disabled={saving || partialMove || dialog.type === 'empty-trash' && !dialog.entries.length || cloudWrite && (!cloudAccount || targetRequired && (!cloudId || cloudLoading))} className={`command ${destructive ? 'danger' : 'primary'}`}>{destructive ? <Trash2 size={15} /> : <Check size={15} />}{saving ? cloudWrite ? '正在同步' : '正在保存' : unfollowingQQ ? '取消关注' : dialog.type === 'delete' ? '删除' : dialog.type === 'cloud-delete' ? '确认删除' : dialog.type === 'empty-trash' ? '确认清空' : dialog.type === 'cloud-remove' ? '确认移除' : '确定'}</button></div>
      </form>
    </section>
  </div>;
}

function dialogError(value: unknown) {
  return value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败';
}
