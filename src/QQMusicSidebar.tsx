import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { FolderPlus, Headphones, ListChecks, ListMusic, ListX, LoaderCircle, LogIn, LogOut, Pencil, Plus, RefreshCcw, Search, Trash2 } from 'lucide-react';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import { playlistTracksType, remoteTracksType, remoteTrackDrag } from '../shared/remote-track-drag.mjs';
import type { PlaylistDisplayMode, QQMusicDirectory } from './types';
import { ActionMenu } from './ActionMenu';
import { PlaylistCoverPlayCount, type LibraryDialog } from './MusicLibrary';
import { PlaylistPagination } from './PlaylistPagination';
import { useReorderPreview } from './useReorderPreview';

const orderDragType = 'application/x-kilikili-qqmusic-order';
const collectionPageSize = 30;

export function QQMusicSidebar({ playlists, selectedId, displayMode, reorderAnimation, playCounts, ready, directory, directoryError, syncing,
  visibleItems, pinnedIds, preferencesError, preferencesReady, orderReady, onlineSelectedId, hasPublicPreview, onBrowse, onSelect, onFollow,
  onOnlineSelect, onLogin, onLogout, onSync, onDirectoryRetry, onManage, onCreate, onPreferencesRetry, onReorder, moveSource, onMoveTracks, onDialog }: {
  playlists: Playlist[];
  selectedId: string;
  displayMode: PlaylistDisplayMode;
  reorderAnimation: boolean;
  playCounts?: ReadonlyMap<string, number>;
  ready: boolean;
  directory?: QQMusicDirectory;
  directoryError: string;
  syncing: boolean;
  visibleItems: QQMusicDirectory['items'];
  pinnedIds: ReadonlySet<string>;
  preferencesError: string;
  preferencesReady: boolean;
  orderReady: boolean;
  onlineSelectedId?: string;
  hasPublicPreview: boolean;
  onBrowse(): void;
  onSelect(id: string): void;
  onFollow(value: string): Promise<void>;
  onOnlineSelect(id: string): void;
  onLogin(): void;
  onLogout(): Promise<void>;
  onSync(): void;
  onDirectoryRetry(): void;
  onManage(): void;
  onCreate(): void;
  onPreferencesRetry(): void;
  onReorder(from: string, target: string, after: boolean): void;
  moveSource?: { id: string; playlistId: string };
  onMoveTracks(target: string, tracks: VideoTrack[]): void;
  onDialog(dialog: LibraryDialog): void;
}) {
  const [adding, setAdding] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const [hasBindings, setHasBindings] = useState(false);
  const [pageChoice, setPageChoice] = useState<{ account: string; selected?: string; page: number }>();
  const [dragging, setDragging] = useState('');
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const [trackDropId, setTrackDropId] = useState('');
  const [menu, setMenu] = useState<{ account: string; id: string; x: number; y: number }>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  const account = directory?.accountId || '';
  const totalPages = Math.max(1, Math.ceil(visibleItems.length / collectionPageSize));
  const selectedIndex = visibleItems.findIndex(item => item.id === onlineSelectedId);
  const selectedPage = selectedIndex < 0 ? 1 : Math.floor(selectedIndex / collectionPageSize) + 1;
  const page = pageChoice && pageChoice.account === account && pageChoice.selected === onlineSelectedId
    ? Math.min(pageChoice.page, totalPages) : selectedPage;
  const pageItems = visibleItems.slice((page - 1) * collectionPageSize, page * collectionPageSize);
  const reorderableItems = pageItems.filter(item => !pinnedIds.has(item.id));
  const orderRoot = useRef<HTMLDivElement>(null);

  function clearDrag() { setDragging(''); setDrop(undefined); setTrackDropId(''); }
  useReorderPreview({ root: orderRoot, ids: reorderableItems.map(item => item.id), dragging,
    enabled: reorderAnimation, tile: displayMode === 'tile', context: `${account}:${displayMode}:${page}`,
    type: orderDragType, onReorder, onFinish: clearDrag });
  useEffect(() => {
    const clear = () => setTrackDropId('');
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => { window.removeEventListener('dragend', clear); window.removeEventListener('drop', clear); };
  }, []);
  useEffect(() => {
    const bridge = window.shengban;
    if (!bridge) return;
    let active = true, subscriptionUpdated = false;
    const apply = (state: Awaited<ReturnType<typeof bridge.playlistBindingsStatus>>) => {
      setHasBindings(state.bindings.some(binding => binding.provider === 'qqmusic'));
    };
    const unsubscribe = bridge.onPlaylistBindingsChanged(state => {
      subscriptionUpdated = true;
      if (active) apply(state);
    });
    void bridge.playlistBindingsStatus().then(state => {
      if (active && !subscriptionUpdated) apply(state);
    }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);

  function canMoveTo(item: QQMusicDirectory['items'][number]) {
    return Boolean(moveSource && (item.canManage || item.canEditTracks) && item.id !== moveSource.id && remoteTrackDrag.hasSource(moveSource.playlistId));
  }
  function hasPlaylistActions(item: QQMusicDirectory['items'][number]) {
    return Boolean(item.canManage || item.canEditTracks && item.count !== 0);
  }
  function isAfter(event: DragEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return displayMode === 'tile' ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !input.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onFollow(input);
      setInput('');
      setAdding(false);
    } catch (value) {
      setError(value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '关注失败，请重试');
    } finally { setBusy(false); }
  }

  const menuItem = menu && menu.account === directory?.accountId ? visibleItems.find(item => item.id === menu.id) : undefined;
  function openPlaylistDialog(type: 'cloud-cleanup' | 'cloud-rename' | 'cloud-delete') {
    if (menu && menuItem) onDialog({ type, provider: 'qqmusic', account: menu.account, id: menuItem.id, name: menuItem.name });
  }

  async function logout() {
    setLoggingOut(true);
    try { await onLogout(); }
    finally { setLoggingOut(false); }
  }

  return <section className="playlist-navigation netease-sidebar" aria-label="QQ 音乐歌单">
    <div className="section-heading">
      <h2>QQ 音乐歌单</h2>
      <div className="netease-heading-tools">
        <button className="icon-button" aria-label="浏览 QQ 音乐" title="浏览 QQ 音乐" onClick={onBrowse}><Search size={16} /></button>
        {directory?.accountId && <button className="icon-button" aria-label="新建 QQ 音乐歌单" title="新建 QQ 音乐歌单" onClick={onCreate}><FolderPlus size={16} /></button>}
        {directory?.accountId && <button className="icon-button" aria-label="选择显示的 QQ 音乐歌单" title="选择显示的 QQ 音乐歌单"
          disabled={!preferencesReady} onClick={onManage}><ListChecks size={16} /></button>}
        {window.shengban && (directory?.accountId || playlists.length > 0 || hasBindings || hasPublicPreview) && <button className="icon-button" aria-label="同步 QQ 音乐歌单"
          title="同步 QQ 音乐歌单" disabled={!ready || syncing} aria-busy={syncing} onClick={onSync}>
          <RefreshCcw size={16} className={syncing ? 'spin' : ''} />
        </button>}
        <button className="icon-button" aria-label="关注 QQ 音乐歌单" title="关注 QQ 音乐歌单" aria-expanded={adding} disabled={!ready || busy}
          onClick={() => { setAdding(!adding); setError(''); }}><Plus size={16} /></button>
      </div>
    </div>
    <div className="netease-account">
      {directory?.accountId ? <>
        <span>已登录 QQ 音乐</span>
        <button className="icon-button" type="button" disabled={loggingOut} title="退出 QQ 音乐登录"
          aria-label="退出 QQ 音乐登录" onClick={() => void logout()}><LogOut size={16} /></button>
      </> : window.shengban && <button className="command" type="button" onClick={onLogin}>
        <LogIn size={16} />登录 QQ 音乐
      </button>}
    </div>
    {adding && <form className="qqmusic-follow-form" onSubmit={submit}>
      <input aria-label="QQ 音乐歌单链接" placeholder="粘贴歌单链接" maxLength={1000} value={input} onChange={event => setInput(event.target.value)} autoFocus />
      <button className="command" disabled={busy || !input.trim()}>{busy ? '正在读取' : '关注'}</button>
      {error && <p className="netease-error" role="alert">{error}</p>}
    </form>}
    {directory?.loading && !directoryError && <p className="history-empty" role="status">
      <LoaderCircle size={14} className="spin" />正在读取 QQ 音乐歌单
    </p>}
    {directoryError && <div className="netease-error" role="alert">
      <p>{directoryError}</p><button className="command" disabled={syncing} onClick={onDirectoryRetry}>重试</button>
    </div>}
    {preferencesError && <div className="netease-error" role="alert">
      <p>{preferencesError}</p><button className="command" onClick={onPreferencesRetry}>重试</button>
    </div>}
    {preferencesReady && Boolean(directory?.items.length) && !visibleItems.length && <p className="history-empty">未选择显示的账号歌单</p>}
    {visibleItems.length > 0 && <div ref={orderRoot} className={`netease-collections netease-collections-${displayMode}`} aria-label="QQ 音乐账号歌单">
      {pageItems.map(item => {
        const canReorder = orderReady && !pinnedIds.has(item.id);
        return <button className={`netease-collection${onlineSelectedId === item.id ? ' selected' : ''}${dragging === item.id ? ' dragging-collection' : ''}${trackDropId === item.id ? ' playlist-drop-target' : ''}${drop?.id === item.id ? ` collection-drop-${drop.after ? 'after' : 'before'}` : ''}`}
        aria-pressed={onlineSelectedId === item.id} key={item.id} type="button" draggable={canReorder}
        data-reorder-key={item.id} data-reorder-excluded={pinnedIds.has(item.id) || undefined}
        aria-keyshortcuts={canReorder ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : undefined} onClick={() => {
          setPageChoice({ account, selected: item.id, page });
          onOnlineSelect(item.id);
        }}
        onContextMenu={event => {
          if (!directory?.accountId || !hasPlaylistActions(item)) return;
          event.preventDefault();
          event.currentTarget.focus();
          setMenu({ account: directory.accountId, id: item.id, x: event.clientX, y: event.clientY });
        }}
        onDragStart={event => {
          if (!canReorder) { event.preventDefault(); return; }
          setDragging(item.id);
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(orderDragType, item.id);
        }} onDragEnd={clearDrag}
        onDragOver={event => {
          if (event.dataTransfer.types.includes(remoteTracksType) && event.dataTransfer.types.includes(playlistTracksType)) {
            if (!canMoveTo(item)) { setTrackDropId(''); return; }
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            setTrackDropId(item.id);
            return;
          }
          if (!canReorder || !dragging || !event.dataTransfer.types.includes(orderDragType)) { setDrop(undefined); return; }
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDrop(item.id === dragging ? undefined : { id: item.id, after: isAfter(event) });
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setDrop(undefined); setTrackDropId(''); }
        }}
        onDrop={event => {
          if (event.dataTransfer.types.includes(remoteTracksType) && event.dataTransfer.types.includes(playlistTracksType)) {
            clearDrag();
            if (!canMoveTo(item)) return;
            event.preventDefault();
            try {
              const payload = JSON.parse(event.dataTransfer.getData(playlistTracksType));
              const tracks = payload?.playlistId === moveSource?.playlistId ? remoteTrackDrag.resolve(payload) : [];
              if (tracks.length) onMoveTracks(item.id, tracks);
            } catch { /* Ignore external or stale drag payloads. */ }
            return;
          }
          if (!event.dataTransfer.types.includes(orderDragType)) return;
          event.preventDefault();
          if (canReorder && dragging && event.dataTransfer.getData(orderDragType) === dragging) onReorder(dragging, item.id, isAfter(event));
          clearDrag();
        }}
        onKeyDown={event => {
          if ((event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') && directory?.accountId && hasPlaylistActions(item)) {
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({ account: directory.accountId, id: item.id, x: rect.right, y: rect.top });
            return;
          }
          if (!canReorder || !event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          const after = event.key === 'ArrowRight' || event.key === 'ArrowDown';
          const index = reorderableItems.findIndex(candidate => candidate.id === item.id);
          const target = reorderableItems[index + (after ? 1 : -1)];
          if (target) onReorder(item.id, target.id, after);
        }}>
        {displayMode === 'minimal' ? <ListMusic size={17} /> : <span className="netease-collection-cover">
          {item.cover ? <img src={item.cover} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Headphones size={18} />}
          {playCounts && <PlaylistCoverPlayCount plays={playCounts.get('qqmusic-' + item.id) ?? 0} />}
        </span>}
        <span className="netease-collection-name" title={item.name}>{item.name}</span>
        {displayMode !== 'tile' && item.count !== undefined && <small className="netease-collection-count">{item.count}</small>}
      </button>;
      })}</div>}
    {totalPages > 1 && <PlaylistPagination label="QQ 音乐账号歌单" page={page} totalPages={totalPages}
      hasMore={page < totalPages} disabled={Boolean(dragging)} onChange={next => {
        setMenu(undefined);
        setPageChoice({ account, selected: onlineSelectedId, page: next });
      }} />}
    <div className={`netease-collections netease-collections-${displayMode}`}>{playlists.map(playlist => {
      const cover = playlist.tracks.find(track => track.cover)?.cover;
      const selected = selectedId === playlist.id;
      return <button className={`netease-collection${selected ? ' selected' : ''}`} aria-pressed={selected} type="button"
        key={playlist.id} onClick={() => onSelect(playlist.id)}>
        {displayMode !== 'minimal' && <span className="netease-collection-cover">
          {cover ? <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Headphones size={18} />}
          {playCounts && <PlaylistCoverPlayCount plays={playCounts.get(playlist.id) ?? 0} />}
        </span>}
        <span className="netease-collection-name" title={playlist.name}>{playlist.name}</span>
        {displayMode !== 'tile' && <small className="netease-collection-count">{playlist.tracks.length}</small>}
      </button>;
    })}</div>
    {menu && menuItem && hasPlaylistActions(menuItem) && <ActionMenu label="QQ 音乐歌单操作" position={menu} onClose={closeMenu}
      actions={[
        ...((menuItem.canManage || menuItem.canEditTracks) && menuItem.count !== 0
          ? [{ label: '清除失效歌曲', icon: ListX, run: () => openPlaylistDialog('cloud-cleanup') }] : []),
        ...(menuItem.canManage ? [
          { label: '重命名 QQ 音乐歌单', icon: Pencil, run: () => openPlaylistDialog('cloud-rename') },
          { label: '删除 QQ 音乐歌单', icon: Trash2, danger: true, run: () => openPlaylistDialog('cloud-delete') },
        ] : []),
      ]} />}
  </section>;
}
