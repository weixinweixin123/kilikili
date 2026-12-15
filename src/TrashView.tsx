import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ListMusic, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { ActionMenu } from './ActionMenu';
import type { Playlist, TrashEntry } from '../shared/library.mjs';
import type { TrackIndicators } from './types';
import { TrackBadges } from './TrackBadges';

import { PlaylistAction, TrackThumbnail } from './PlaylistPresentation';
import { useVirtualRows } from './useVirtualRows';

const removalDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });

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
  const { virtualized, virtualizer, start, end, paddingTop, paddingBottom } = useVirtualRows<HTMLTableRowElement>({
    container: pageRef, count: visible.length, margin,
    getItemKey: useCallback((index: number) => visible[index].id, [visible]),
  });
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
    <header className="trash-heading">
      <h1>回收站</h1><span>{entries.length} 首歌曲</span>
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
    }}><thead><tr><th className="track-number">#</th><th>歌曲</th><th className="trash-origin">原歌单</th><th className="trash-date">移入日期</th><th className="track-menu-cell"><span className="visually-hidden">操作</span></th></tr></thead>
      <tbody ref={bodyRef}>
      {start > 0 && <tr className="virtual-spacer" aria-hidden="true" style={{ height: paddingTop }}><td colSpan={5} /></tr>}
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
          <TrackThumbnail cover={entry.track.cover} />
          <span className="trash-track-info">
            <span className="track-title-text">{entry.track.title}</span>
            <span className="track-byline">
              <TrackBadges track={entry.track} indicators={indicators} downloaded={downloadedUrls.has(entry.track.url)} />
              {entry.track.artist && <span className="trash-artist" title={entry.track.artist}>{entry.track.artist}</span>}
              <span className="trash-origin-compact" title={originName(entry)}><ListMusic size={13} aria-hidden="true" />{originName(entry)}</span>
            </span>
          </span>
        </div></td>
        <td className="trash-origin" title={originName(entry)}>{originName(entry)}</td>
        <td className="trash-date">{entry.deletedAt > 0 && Number.isFinite(new Date(entry.deletedAt).getTime()) ? removalDate.format(entry.deletedAt) : '—'}</td>
        <td className="track-menu-cell"><button className="icon-button" disabled={!ready} title="恢复到原歌单" aria-label={`恢复歌曲：${entry.track.title}`}
          onClick={() => onRestore([entry.id])}><RotateCcw size={16} /></button></td>
      </tr>)}
      {end < visible.length && <tr className="virtual-spacer" aria-hidden="true"
        style={{ height: paddingBottom }}><td colSpan={5} /></tr>}
      </tbody>
    </table>
    {!visible.length && <div className="playlist-empty"><Trash2 size={36} strokeWidth={1.2} /><p role={loadError ? 'alert' : undefined}>{loadError || (!ready ? '正在读取歌单' : filter ? '没有匹配的歌曲' : '回收站为空')}</p></div>}
    {menu && menuEntry && <ActionMenu position={menu} onClose={closeMenu} actions={[
      { label: selection.has(menuEntry.id) && selected.length > 1 ? '恢复所选歌曲到原歌单' : '恢复到原歌单', icon: RotateCcw,
        run: () => onRestore(selection.has(menuEntry.id) && selected.length > 1 ? selected : [menuEntry.id]) },
    ]} />}
  </section>;
});
