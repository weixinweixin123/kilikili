import { libraryPlaylistKey, usePlaylistCustomization } from './PlaylistCustomization';
import { memo, useEffect, useRef, useState, type DragEvent } from 'react';
import { Heart, History, ListMusic, Plus, Trash2 } from 'lucide-react';
import { MAX_PLAYLIST_TRACKS, TRASH_PLAYLIST_ID } from '../shared/library.mjs';
import { PLAYBACK_HISTORY_ID } from '../shared/listening.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import type { PlaylistDisplayMode } from './types';
import { playlistTracksType, remoteTracksType, remoteTrackDrag } from '../shared/remote-track-drag.mjs';
import { useReorderPreview } from './useReorderPreview';

import { PlaylistCoverPlayCount } from './PlaylistPresentation';

const playlistOrderType = 'application/x-kilikili-playlist-order';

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
  function previewTracks(event: DragEvent<HTMLButtonElement>, id: string) {
    if (!ready || adding || id === PLAYBACK_HISTORY_ID || !event.dataTransfer.types.includes(playlistTracksType)) return;
    if (id === TRASH_PLAYLIST_ID && event.dataTransfer.types.includes(remoteTracksType)) { setDropTarget(''); return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = id === TRASH_PLAYLIST_ID ? 'move' : 'copy';
    setDropTarget(id);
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
        onDragEnter={event => previewTracks(event, playlist.id)}
        onDragOver={event => {
          if (ready && !adding && event.dataTransfer.types.includes(playlistOrderType)) {
            if (!orderDrag.current || !canReorder(playlist.id) || playlist.id === orderDrag.current) { setOrderDrop(null); return; }
            event.preventDefault(); event.dataTransfer.dropEffect = 'move';
            const rect = event.currentTarget.getBoundingClientRect();
            setOrderDrop({ id: playlist.id, after: displayMode === 'tile'
              ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2 }); return;
          }
          previewTracks(event, playlist.id);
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

function SidebarPlaylistCover({ playlist, playCount }: { playlist: Playlist; playCount?: number }) {
  const cover = usePlaylistCustomization()?.edits?.[libraryPlaylistKey(playlist.id)]?.cover || playlist.tracks.find(track => track.cover)?.cover;
  const [failedCover, setFailedCover] = useState<string>();
  const Icon = playlist.id === 'favorites' ? Heart : playlist.id === PLAYBACK_HISTORY_ID ? History : ListMusic;
  return <span className={`playlist-link-cover ${playlist.id === 'favorites' ? 'favorites-cover' : ''}`}>
    {cover && cover !== failedCover ? <img src={cover} alt="" draggable={false} loading="lazy" referrerPolicy="no-referrer"
      onError={() => setFailedCover(cover)} /> : <Icon size={26} strokeWidth={1.5} />}
    {playCount !== undefined && <PlaylistCoverPlayCount plays={playCount} />}
  </span>;
}
