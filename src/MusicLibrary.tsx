import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, GripVertical, Heart, ListMusic, ListPlus, MoreHorizontal, Pencil, Play, Plus, Search, Trash2, Video, X } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';

export type LibraryDialog =
  | { type: 'create' }
  | { type: 'rename'; playlist: Playlist }
  | { type: 'rename-track'; playlist: Playlist; track: VideoTrack }
  | { type: 'rename-artist'; playlist: Playlist; track: VideoTrack }
  | { type: 'delete'; playlist: Playlist }
  | { type: 'link'; playlist: Playlist }
  | { type: 'collect'; track: VideoTrack; selectedId: string }
  | { type: 'collect-many'; tracks: VideoTrack[]; selectedId: string };

interface SidebarProps {
  playlists: Playlist[];
  selectedId: string;
  ready: boolean;
  onSelect(id: string): void;
  onCreate(): void;
}
export function PlaylistSidebar({ playlists, selectedId, ready, onSelect, onCreate }: SidebarProps) {
  return <section className="playlist-navigation" aria-label="我的歌单">
    <div className="section-heading"><h2>我的歌单</h2><button className="icon-button" title="新建歌单" aria-label="新建歌单" disabled={!ready} onClick={onCreate}><Plus size={16} /></button></div>
    <div className="playlist-links">{playlists.map(playlist =>
      <button key={playlist.id} className={playlist.id === selectedId ? 'selected' : ''} aria-current={playlist.id === selectedId ? 'page' : undefined} onClick={() => onSelect(playlist.id)} disabled={!ready} title={playlist.name}>
        {playlist.id === 'favorites' ? <Heart size={17} /> : <ListMusic size={17} />}<span>{playlist.name}</span><small>{playlist.tracks.length}</small>
      </button>)}</div>
  </section>;
}

interface ViewProps {
  playlist: Playlist;
  ready: boolean;
  loadError?: string;
  activeUrl: string;
  playing: boolean;
  onPlay(index?: number): void;
  onDialog(dialog: LibraryDialog): void;
  onRemove(url: string): void;
  onMove(index: number, direction: number): void;
  onReorder(from: string, target: string, after: boolean): void;
}
export function PlaylistView({ playlist, ready, loadError, activeUrl, playing, onPlay, onDialog, onRemove, onMove, onReorder }: ViewProps) {
  const [filter, setFilter] = useState('');
  const [selection, setSelection] = useState(new Set<string>());
  const [dragging, setDragging] = useState('');
  const [drop, setDrop] = useState<{ url: string; after: boolean } | null>(null);
  const drag = useRef<{ playlistId: string; url: string } | null>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  function clearDrag() { drag.current = null; setDragging(''); setDrop(null); }
  useEffect(() => { setFilter(''); setSelection(new Set()); clearDrag(); }, [playlist.id]);
  useEffect(() => {
    const valid = new Set(playlist.tracks.map(track => track.url));
    setSelection(previous => [...previous].every(url => valid.has(url)) ? previous : new Set([...previous].filter(url => valid.has(url))));
  }, [playlist.tracks]);
  const cover = playlist.tracks.find(track => track.cover)?.cover;
  const tracks = playlist.tracks.map((track, index) => ({ track, index })).filter(({ track }) =>
    `${track.title} ${track.artist}`.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  const total = playlist.tracks.reduce((sum, track) => sum + track.duration, 0);
  const selected = playlist.tracks.filter(track => selection.has(track.url));
  const allVisibleSelected = tracks.length > 0 && tracks.every(({ track }) => selection.has(track.url));
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = !allVisibleSelected && tracks.some(({ track }) => selection.has(track.url));
  }, [allVisibleSelected, tracks, selection]);
  function toggleSelection(url: string) {
    setSelection(previous => { const next = new Set(previous); if (next.has(url)) next.delete(url); else next.add(url); return next; });
  }
  return <section className="playlist-page" aria-label="歌单内容">
    <header className="playlist-header">
      <div className={`playlist-cover ${playlist.id === 'favorites' ? 'favorites-cover' : ''}`}>
        {cover ? <img src={cover} alt="" referrerPolicy="no-referrer" /> : playlist.id === 'favorites' ? <Heart size={44} strokeWidth={1.3} /> : <ListMusic size={44} strokeWidth={1.3} />}
      </div>
      <div className="playlist-heading">
        <h1 title={playlist.name}>{playlist.name}</h1>
        <p>{playlist.tracks.length} 个视频{total > 0 ? ` · ${formatTime(total)}` : ''}</p>
        <div className="playlist-commands">
          <button className="command primary" disabled={!ready || !playlist.tracks.length} onClick={() => onPlay(0)}><Play size={15} fill="currentColor" />播放全部</button>
          <button className="command" disabled={!ready} onClick={() => onDialog({ type: 'link', playlist })}><Plus size={16} />添加视频</button>
          {playlist.id !== 'favorites' && <>
            <button className="icon-button" title="重命名歌单" aria-label="重命名歌单" onClick={() => onDialog({ type: 'rename', playlist })}><Pencil size={16} /></button>
            <button className="icon-button" title="删除歌单" aria-label="删除歌单" onClick={() => onDialog({ type: 'delete', playlist })}><Trash2 size={16} /></button>
          </>}
        </div>
      </div>
    </header>
    <div className="playlist-list-heading"><h2>视频列表 <span>{playlist.tracks.length}</span></h2>
      <label className="playlist-filter"><Search size={14} /><input aria-label="搜索歌单" value={filter} onChange={event => setFilter(event.target.value)} placeholder="搜索歌单" maxLength={200} /></label>
    </div>
    {selected.length > 0 && <div className="track-selection-bar" role="region" aria-label="批量操作">
      <span>已选 {selected.length} 首</span>
      <button className="command" disabled={!ready} onClick={() => onDialog({ type: 'collect-many', tracks: selected, selectedId: playlist.id })}><ListPlus size={15} />加入歌单</button>
      <button className="icon-button" aria-label="取消选择" title="取消选择" onClick={() => setSelection(new Set())}><X size={16} /></button>
    </div>}
    <table className="track-table"><thead><tr>
      <th className="track-check"><input ref={selectAll} type="checkbox" aria-label="全选当前列表" checked={allVisibleSelected} disabled={!tracks.length || !ready} onChange={() => setSelection(previous => {
        const next = new Set(previous);
        for (const { track } of tracks) { if (allVisibleSelected) next.delete(track.url); else next.add(track.url); }
        return next;
      })} /></th>
      <th className="track-drag-cell"><span className="visually-hidden">排序</span></th>
      <th className="track-number">#</th><th>标题</th><th className="track-artist">UP主 / 歌手</th><th className="track-duration">时长</th><th className="track-menu-cell"><span className="visually-hidden">操作</span></th></tr></thead>
      <tbody>{tracks.map(({ track, index }) => <tr key={track.url} data-track-url={track.url}
        className={[track.url === activeUrl ? 'current' : '', selection.has(track.url) ? 'selected-track' : '', dragging === track.url ? 'dragging-track' : '', drop?.url === track.url ? (drop.after ? 'drop-after' : 'drop-before') : ''].filter(Boolean).join(' ')}
        onDragOver={event => {
          if (!drag.current || drag.current.playlistId !== playlist.id || drag.current.url === track.url) return;
          event.preventDefault(); event.dataTransfer.dropEffect = 'move';
          const rect = event.currentTarget.getBoundingClientRect();
          setDrop({ url: track.url, after: event.clientY > rect.top + rect.height / 2 });
        }} onDrop={event => {
          if (!drag.current || drag.current.playlistId !== playlist.id) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          onReorder(drag.current.url, track.url, event.clientY > rect.top + rect.height / 2); clearDrag();
        }} onDoubleClick={event => {
          if (!(event.target as HTMLElement).closest('button, details, input')) onPlay(index);
        }}>
        <td className="track-check"><input type="checkbox" aria-label={`选择：${track.title}`} checked={selection.has(track.url)} disabled={!ready} onChange={() => toggleSelection(track.url)} /></td>
        <td className="track-drag-cell"><button className="track-drag" aria-label={`拖动排序：${track.title}`} title="拖动排序" draggable={ready} onDragStart={event => {
          drag.current = { playlistId: playlist.id, url: track.url }; setDragging(track.url);
          event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-kilikili-track', track.url);
          event.dataTransfer.setDragImage(event.currentTarget.closest('tr')!, 20, 20);
        }} onDragEnd={clearDrag}><GripVertical size={14} /></button></td>
        <td className="track-number"><button aria-label={`播放第 ${index + 1} 个视频`} title="播放" onClick={() => onPlay(index)}><span>{track.url === activeUrl && playing ? <span className="playing-bars"><i /><i /><i /></span> : String(index + 1).padStart(2, '0')}</span><Play size={13} /></button></td>
        <td><button className="track-title" title={track.title} onClick={() => onPlay(index)}>{track.cover && <img draggable={false} src={track.cover} alt="" referrerPolicy="no-referrer" loading="lazy" />}<span>{track.title}</span></button></td>
        <td className="track-artist"><button className="track-artist-edit" title={track.artist || '编辑 UP主 / 歌手'} aria-label={`编辑 UP主 / 歌手：${track.title}`} onClick={() => onDialog({ type: 'rename-artist', playlist, track })}>{track.artist || '-'}<Pencil size={11} /></button></td>
        <td className="track-duration">{track.duration ? formatTime(track.duration) : '--:--'}</td>
        <td className="track-menu-cell"><details className="track-menu"><summary title="视频操作" aria-label={`视频操作：${track.title}`}><MoreHorizontal size={17} /></summary>
          <div role="menu">
            <button role="menuitem" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onDialog({ type: 'rename-track', playlist, track }); }}><Pencil size={14} />重命名歌曲</button>
            <button role="menuitem" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onDialog({ type: 'rename-artist', playlist, track }); }}><Pencil size={14} />编辑 UP主 / 歌手</button>
            <button role="menuitem" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onDialog({ type: 'collect', track, selectedId: playlist.id }); }}><ListPlus size={14} />加入其他歌单</button>
            <button role="menuitem" disabled={index === 0} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onMove(index, -1); }}><ArrowUp size={14} />上移</button>
            <button role="menuitem" disabled={index === playlist.tracks.length - 1} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); onMove(index, 1); }}><ArrowDown size={14} />下移</button>
            <button role="menuitem" className="danger-text" onClick={() => onRemove(track.url)}><Trash2 size={14} />从歌单移除</button>
          </div>
        </details></td>
      </tr>)}</tbody>
    </table>
    {!tracks.length && <div className="playlist-empty"><Video size={36} strokeWidth={1.2} /><p role={loadError ? 'alert' : undefined}>{loadError || (!ready ? '正在读取歌单' : filter ? '没有匹配的视频' : '暂无视频')}</p></div>}
  </section>;
}

interface DialogProps {
  dialog: LibraryDialog;
  playlists: Playlist[];
  onClose(): void;
  onCreate(name: string): void;
  onRename(id: string, name: string): void;
  onRenameTrack(id: string, url: string, title: string): void;
  onRenameArtist(id: string, url: string, artist: string): void;
  onDelete(id: string): void;
  onAdd(id: string, track: Partial<VideoTrack>): void;
  onAddMany(id: string, tracks: VideoTrack[]): void;
}
export function PlaylistDialog({ dialog, playlists, onClose, onCreate, onRename, onRenameTrack, onRenameArtist, onDelete, onAdd, onAddMany }: DialogProps) {
  const [name, setName] = useState(dialog.type === 'rename' ? dialog.playlist.name : dialog.type === 'rename-track' ? dialog.track.title : dialog.type === 'rename-artist' ? dialog.track.artist : '');
  const [url, setUrl] = useState('');
  const [playlistId, setPlaylistId] = useState(dialog.type === 'collect' || dialog.type === 'collect-many' ? (playlists.find(item => item.id !== dialog.selectedId)?.id || dialog.selectedId) : playlists[0].id);
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const title = { create: '新建歌单', rename: '重命名歌单', 'rename-track': '重命名歌曲', 'rename-artist': '编辑 UP主 / 歌手', delete: '删除歌单', link: '添加视频', collect: '加入歌单', 'collect-many': '批量加入歌单' }[dialog.type];
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    (panel.current?.querySelector<HTMLElement>('input, select') || panel.current?.querySelector<HTMLElement>('button'))?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key !== 'Tab') return;
      const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select') || []);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); before?.focus(); };
  }, [onClose]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    try {
      if (dialog.type === 'create') onCreate(name);
      else if (dialog.type === 'rename') onRename(dialog.playlist.id, name);
      else if (dialog.type === 'rename-track') onRenameTrack(dialog.playlist.id, dialog.track.url, name);
      else if (dialog.type === 'rename-artist') onRenameArtist(dialog.playlist.id, dialog.track.url, name);
      else if (dialog.type === 'delete') onDelete(dialog.playlist.id);
      else if (dialog.type === 'link') onAdd(dialog.playlist.id, { url, title: name, customTitle: Boolean(name.trim()) });
      else if (dialog.type === 'collect-many') onAddMany(playlistId, dialog.tracks);
      else onAdd(playlistId, dialog.track);
      onClose();
    } catch (value) { setError(value instanceof Error ? value.message : '操作失败'); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal library-modal" ref={panel} role="dialog" aria-modal="true" aria-labelledby="library-modal-title">
      <div className="modal-heading"><h2 id="library-modal-title">{title}</h2><button className="icon-button" aria-label="关闭歌单窗口" title="关闭" onClick={onClose}><X size={18} /></button></div>
      <form onSubmit={submit} className="library-form">
        {dialog.type === 'delete' ? <p>删除“{dialog.playlist.name}”？歌单中的视频记录也会移除。</p>
          : dialog.type === 'collect' || dialog.type === 'collect-many' ? <>
            <p className="collect-track-title">{dialog.type === 'collect' ? dialog.track.title : `已选择 ${dialog.tracks.length} 首歌曲`}</p>
            <label>歌单<select aria-label="目标歌单" value={playlistId} onChange={event => setPlaylistId(event.target.value)}>{playlists.map(playlist => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}</select></label>
          </> : dialog.type === 'rename-artist' ? <label>UP主 / 歌手<input aria-label="UP主 / 歌手" value={name} onChange={event => setName(event.target.value)} maxLength={100} /></label> : <>
            {dialog.type === 'link' && <label>B站链接<input aria-label="B站视频链接" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://www.bilibili.com/video/..." required maxLength={1000} /></label>}
            <label>{dialog.type === 'link' ? '视频名称（可选）' : dialog.type === 'rename-track' ? '歌曲名称' : '歌单名称'}<input aria-label={dialog.type === 'link' ? '视频名称' : dialog.type === 'rename-track' ? '歌曲名称' : '歌单名称'} value={name} onChange={event => setName(event.target.value)} required={dialog.type !== 'link'} maxLength={dialog.type === 'link' || dialog.type === 'rename-track' ? 300 : 80} /></label>
          </>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions"><button type="button" className="command" onClick={onClose}>取消</button><button type="submit" className={`command ${dialog.type === 'delete' ? 'danger' : 'primary'}`}>{dialog.type === 'delete' ? <Trash2 size={15} /> : <Check size={15} />}{dialog.type === 'delete' ? '删除' : '确定'}</button></div>
      </form>
    </section>
  </div>;
}
