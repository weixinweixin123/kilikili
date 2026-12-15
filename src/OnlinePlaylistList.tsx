import { usePlaylistCustomization } from './PlaylistCustomization';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { ArrowDown, ArrowUp, CircleUserRound, ListChecks, ListMusic, ListX, LogOut, Pencil, Trash2 } from 'lucide-react';
import { playlistTracksType, remoteTracksType, remoteTrackDrag } from '../shared/remote-track-drag.mjs';
import { ActionMenu, type MenuAction } from './ActionMenu';
import { CollectionCover } from './PlaylistPresentation';
import type { LibraryDialog } from './MusicLibrary';
import type { PlaylistDisplayMode } from './types';
import { useReorderPreview } from './useReorderPreview';

export function SidebarAccount({ name, avatar, logoutLabel, loggingOut, onLogout }: {
  name: string; avatar?: string; logoutLabel: string; loggingOut?: boolean; onLogout(): void;
}) {
  const [failed, setFailed] = useState<string>();
  return <>
    {avatar && avatar !== failed
      ? <img key={avatar} src={avatar} alt="" referrerPolicy="no-referrer" onError={() => setFailed(avatar)} />
      : <CircleUserRound className="account-placeholder" size={22} aria-hidden="true" />}
    <span title={name}>{name}</span>
    <button className="icon-button" type="button" disabled={loggingOut} title={logoutLabel}
      aria-label={logoutLabel} onClick={onLogout}><LogOut size={16} /></button>
  </>;
}

export interface OnlinePlaylistEntry {
  id: string;
  name: string;
  cover?: string;
  count?: number;
  canEditTracks?: boolean;
  canManage?: boolean;
  followed?: boolean;
}

interface Props {
  provider: 'netease' | 'qqmusic';
  account: string;
  items: OnlinePlaylistEntry[];
  selectedId?: string;
  page: number;
  displayMode: PlaylistDisplayMode;
  reorderAnimation: boolean;
  playCounts?: ReadonlyMap<string, number>;
  pinnedIds: ReadonlySet<string>;
  orderReady: boolean;
  moveSource?: { id: string; playlistId: string; name: string };
  onReorder(from: string, target: string, after: boolean): void;
  onSelect(item: OnlinePlaylistEntry): void;
  onManage?(): void;
  onDialog(dialog: LibraryDialog): void;
}

export function OnlinePlaylistList({ provider, account, items, selectedId, page, displayMode, reorderAnimation,
  playCounts, pinnedIds, orderReady, moveSource, onReorder, onSelect, onManage, onDialog }: Props) {
  const qq = provider === 'qqmusic';
  const platform = qq ? 'QQ 音乐' : '网易云';
  const type = 'application/x-kilikili-' + provider + '-order';
  const custom = usePlaylistCustomization();
  const root = useRef<HTMLDivElement>(null);
  const orderDrag = useRef('');
  const [dragging, setDragging] = useState('');
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const [songDrop, setSongDrop] = useState('');
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  const ids = items.filter(item => !pinnedIds.has(item.id)).map(item => item.id);
  const context = JSON.stringify([provider, account, page, displayMode, orderReady]);
  const clearDrag = useCallback(() => {
    orderDrag.current = '';
    setDragging(''); setDrop(undefined); setSongDrop('');
  }, []);
  useEffect(() => {
    clearDrag(); closeMenu();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') clearDrag(); };
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('drop', clearDrag);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('drop', clearDrag);
      window.removeEventListener('keydown', escape);
    };
  }, [context, clearDrag, closeMenu]);
  useReorderPreview({ root, ids, dragging, enabled: reorderAnimation && orderReady, tile: displayMode === 'tile',
    context, type, onReorder, onFinish: clearDrag });

  function canMoveSongs(item: OnlinePlaylistEntry) {
    return moveSource && moveSource.id !== item.id && (item.canEditTracks || item.canManage) &&
      remoteTrackDrag.hasSource(moveSource.playlistId);
  }
  function songDrag(event: DragEvent) {
    return event.dataTransfer.types.includes(remoteTracksType) && event.dataTransfer.types.includes(playlistTracksType);
  }
  function afterTarget(event: DragEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return displayMode === 'tile' ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2;
  }
  function shift(id: string, forward: boolean) {
    const index = ids.indexOf(id);
    const target = ids[index + (forward ? 1 : -1)];
    if (orderReady && index >= 0 && target) onReorder(id, target, forward);
  }
  function actions(item: OnlinePlaylistEntry): MenuAction[] {
    const index = ids.indexOf(item.id);
    const options: MenuAction[] = [];
    if (orderReady && index >= 0 && ids.length > 1) {
      options.push(
        { label: '上移歌单', icon: ArrowUp, disabled: index === 0, run: () => shift(item.id, false) },
        { label: '下移歌单', icon: ArrowDown, disabled: index === ids.length - 1, run: () => shift(item.id, true) },
      );
    }
    if (onManage) options.push({ label: '管理显示的歌单', icon: ListChecks, run: onManage });
    const open = (type: 'cloud-rename' | 'cloud-delete' | 'cloud-cleanup') =>
      onDialog({ type, account, id: item.id, name: item.name, ...(qq ? { provider: 'qqmusic' as const } : {}) });
    if (account && (item.canEditTracks || item.canManage) && item.count !== 0) {
      options.push({ label: '清除失效歌曲', icon: ListX, run: () => open('cloud-cleanup') });
    }
    if (account && item.canManage) options.push(
      { label: qq ? '重命名 QQ 音乐歌单' : '重命名网易云歌单', icon: Pencil, run: () => open('cloud-rename') },
      { label: qq ? '删除 QQ 音乐歌单' : '删除网易云歌单', icon: Trash2, danger: true, run: () => open('cloud-delete') },
    );
    return options;
  }
  const menuItem = menu && items.find(item => item.id === menu.id);
  const menuActions = menuItem ? actions(menuItem) : [];
  return <div ref={root} className={`netease-collections netease-collections-${displayMode}`} aria-label={`${platform}歌单列表`}>
    {items.map(item => {
      const canDrag = orderReady && !pinnedIds.has(item.id) && ids.length > 1;
      // A quick release can arrive before the first dragover on this button.
      function preview(event: DragEvent<HTMLButtonElement>) {
        if (songDrag(event)) {
          if (!canMoveSongs(item)) { setSongDrop(''); return; }
          event.preventDefault(); event.dataTransfer.dropEffect = 'move';
          setDrop(undefined); setSongDrop(item.id); return;
        }
        if (!canDrag || !orderDrag.current || !event.dataTransfer.types.includes(type)) return;
        event.preventDefault(); event.dataTransfer.dropEffect = 'move';
        setDrop(item.id === orderDrag.current ? undefined : { id: item.id, after: afterTarget(event) });
      }
      return <button key={item.id} type="button" data-collection-id={item.id} data-reorder-key={item.id}
        data-reorder-excluded={!canDrag || undefined} draggable={canDrag}
        className={['netease-collection', selectedId === item.id ? 'selected' : '', dragging === item.id ? 'dragging-collection' : '',
          songDrop === item.id ? 'playlist-drop-target' : '',
          drop?.id === item.id ? drop.after ? 'collection-drop-after' : 'collection-drop-before' : ''].filter(Boolean).join(' ')}
        aria-current={selectedId === item.id ? 'page' : undefined}
        aria-keyshortcuts={canDrag ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : undefined}
        title={pinnedIds.has(item.id) ? '最近播放的歌单已自动排在前面' : undefined}
        onClick={() => { if (!orderDrag.current) onSelect(item); }}
        onContextMenu={event => {
          event.preventDefault();
          event.currentTarget.focus();
          setMenu({ id: item.id, x: event.clientX, y: event.clientY });
        }}
        onKeyDown={event => {
          if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
            event.preventDefault();
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({ id: item.id, x: rect.right, y: rect.top });
            return;
          }
          if (!canDrag || !event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          shift(item.id, event.key === 'ArrowRight' || event.key === 'ArrowDown');
        }}
        onDragStart={event => {
          if (!canDrag) { event.preventDefault(); return; }
          orderDrag.current = item.id; setDragging(item.id);
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(type, item.id);
          event.dataTransfer.setDragImage(event.currentTarget, 20, 20);
        }} onDragEnd={clearDrag}
        onDragEnter={preview} onDragOver={preview}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setDrop(undefined); setSongDrop(''); }
        }}
        onDrop={event => {
          if (songDrag(event)) {
            event.preventDefault();
            if (moveSource && canMoveSongs(item)) {
              try {
                const payload = JSON.parse(event.dataTransfer.getData(playlistTracksType));
                const tracks = payload?.playlistId === moveSource.playlistId ? remoteTrackDrag.resolve(payload) : [];
                if (tracks.length) onDialog({ type: 'cloud-move', account, id: moveSource.id, name: moveSource.name,
                  tracks, targetId: item.id, ...(qq ? { provider: 'qqmusic' as const } : {}) });
              } catch { /* Ignore invalid external drag data. */ }
            }
            clearDrag(); remoteTrackDrag.clear(); return;
          }
          if (!canDrag || !event.dataTransfer.types.includes(type)) return;
          event.preventDefault();
          if (orderDrag.current && event.dataTransfer.getData(type) === orderDrag.current) {
            onReorder(orderDrag.current, item.id, afterTarget(event));
          }
          clearDrag();
        }}>
        {displayMode === 'minimal' ? <ListMusic size={17} /> : <CollectionCover cover={custom?.edits?.[provider + ':' + item.id]?.cover || item.cover}
          playCount={displayMode === 'tile' && playCounts ? playCounts.get((qq ? 'qqmusic-' : 'netease:') + item.id) ?? 0 : undefined} />}
        <span className="netease-collection-name" title={item.name}>{item.name}</span>
        {displayMode !== 'tile' && item.count !== undefined && <small className="netease-collection-count">{item.count}</small>}
      </button>;
    })}
    {menu && menuActions.length > 0 && <ActionMenu label={`${platform}歌单操作`} position={menu} actions={menuActions} onClose={closeMenu} />}
  </div>;
}
