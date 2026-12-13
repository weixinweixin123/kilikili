import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, ReactNode, RefObject, UIEvent } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, CheckCheck, Download, Link2, ListPlus, MessageCircle, MoreHorizontal, MoveRight, Music2, Pencil, Play, Plus, Search, SkipForward, Trash2, X, ListX } from 'lucide-react';
import { ActionMenu } from './ActionMenu';
import { formatTime } from '../shared/bilibili.mjs';
import { hasTrackLyrics, isDouyinTrack, isWebVideoTrack } from '../shared/library.mjs';
import { PLAYBACK_HISTORY_ID } from '../shared/listening.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import type { TrackIndicators } from './types';
import { TrackBadges } from './TrackBadges';
import { playlistTracksType, remoteTracksType, remoteTrackDrag } from '../shared/remote-track-drag.mjs';
import { useReorderPreview } from './useReorderPreview';
import { useEventCallback } from './useEventCallback';
import { PlaylistPagination } from './PlaylistPagination';

import type { LibraryDialog } from './PlaylistDialog';
import { PlaylistSummary, PlaylistAction, TrackArtwork } from './PlaylistPresentation';
import { useVirtualRows } from './useVirtualRows';

export interface TrackReveal { playlistId: string; url: string; select: boolean; }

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
    if (localPageRef.current) localPageRef.current.scrollTop = 0;
  }, [playlist.id, searchPageNumber]);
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
    // Clamp the latest state so a shorter playlist cannot override its page-one reset.
    setPage(current => Math.min(current, totalPages));
  }, [totalPages]);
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
  const pinnedIndex = useMemo(() => dragging ? reorderIds.indexOf(dragging) : -1, [reorderIds, dragging]);
  const { virtualized, virtualizer, virtualRows, gapBefore, paddingTop, paddingBottom } = useVirtualRows<HTMLTableRowElement>({
    container: pageRef, count: tracks.length, pinnedIndex, overscan: 6,
    getItemKey: useCallback((index: number) => tracks[index].track.url, [tracks]),
    margin: listGeometry.top, toolbar: listGeometry.toolbar,
  });
  useReorderPreview({ root: orderRoot, ids: reorderIds, dragging,
    enabled: reorderAnimation && Boolean(reorder), windowRows: virtualized ? virtualRows : undefined,
    context: `${playlist.id}:${remote?.resetKey || ''}:${filter}`, type: 'application/x-kilikili-track',
    onReorder: (from, target, after) => reorder?.(from, target, after), onFinish: clearDrag });
  const rows = virtualized ? virtualRows.map(row => ({ ...tracks[row.index], position: row.index })) :
    tracks.map((row, position) => ({ ...row, position }));
  useLayoutEffect(() => {
    const page = pageRef.current!, table = tableRef.current!;
    const update = () => {
      if (!page.clientHeight) return;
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
      {rows.map(({ track, index, number, position }, offset) => <Fragment key={track.url}>
        {gapBefore(offset) > 0 && <tr className="virtual-spacer" aria-hidden="true" style={{ height: gapBefore(offset) }}><td colSpan={5} /></tr>}
        <tr data-track-url={track.url} data-reorder-key={track.url}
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
      </tr></Fragment>)}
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
