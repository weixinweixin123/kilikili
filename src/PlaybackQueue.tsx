import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ListMusic, ListPlus, Play, SkipForward, X } from 'lucide-react';
import { MULTI_PLAYLIST_QUEUE_ID, type ListeningQueue } from '../shared/listening.mjs';
import { formatTime } from '../shared/bilibili.mjs';
import { TrackBadges } from './TrackBadges';
import type { TrackIndicators } from './types';
import { useReorderPreview } from './useReorderPreview';

export const PlaybackQueue = memo(function PlaybackQueue({ queue, playing, onPlay, onNext, onRemove, onReorder, onClose, indicators, downloadedUrls, reorderAnimation, disabled = false,
  canMix, onMix, keepMixedQueue, onKeepMixedQueueChange }: {
  queue: ListeningQueue | null; playing: boolean; onPlay(index: number): void;
  onNext(index: number): void; onRemove(url: string): void;
  onReorder(from: string, target: string, after: boolean): void; onClose(): void; disabled?: boolean;
  indicators: TrackIndicators; downloadedUrls: Set<string>;
  reorderAnimation: boolean;
  canMix: boolean; onMix(): void;
  keepMixedQueue: boolean; onKeepMixedQueueChange(keep: boolean): void;
}) {
  const drag = useRef('');
  const dragBlocked = useRef(false);
  const [dragging, setDragging] = useState('');
  const [drop, setDrop] = useState<{ url: string; after: boolean } | null>(null);
  const panel = useRef<HTMLElement>(null);
  function clear() { drag.current = ''; setDragging(''); setDrop(null); }
  const orderRoot = useRef<HTMLDivElement>(null);
  const ids = useMemo(() => queue?.tracks.map(track => track.url) || [], [queue?.tracks]);
  const orderPending = useReorderPreview({ root: orderRoot, ids, dragging, enabled: reorderAnimation && !disabled,
    context: queue?.playlistId || '', type: 'application/x-kilikili-queue', onReorder, onFinish: clear });
  // The animated drag preview measures all drop targets, including those reached by autoscroll.
  const virtualized = ids.length > 80 && !dragging && !orderPending;
  const virtualizer = useVirtualizer({
    count: ids.length, getScrollElement: () => orderRoot.current,
    getItemKey: useCallback((index: number) => ids[index], [ids]),
    enabled: virtualized, estimateSize: () => 60, overscan: 8,
  });
  const rows = virtualizer.getVirtualItems();
  const start = virtualized ? rows[0]?.index ?? 0 : 0;
  const end = virtualized ? (rows.at(-1)?.index ?? -1) + 1 : ids.length;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose(); } };
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('keydown', escape); if (previous?.isConnected) previous.focus(); };
  }, [onClose]);
  return <aside className="queue-panel" aria-label="当前播放队列" ref={panel} tabIndex={-1}>
    <header className="queue-heading">
      <h2>播放队列 <span>{queue?.tracks.length || 0}</span></h2>
      <div className="queue-heading-actions">
        <button type="button" className="command queue-mix" data-active={queue?.playlistId === MULTI_PLAYLIST_QUEUE_ID}
          disabled={!canMix} aria-haspopup="dialog" onClick={onMix}><ListPlus size={15} />多歌单播放</button>
        <button className="icon-button" title="关闭播放队列" aria-label="关闭播放队列" onClick={onClose}><X size={18} /></button>
      </div>
    </header>
    <fieldset className="queue-pick-mode">
      <legend>多歌单播放时点歌</legend>
      <label title="队列外的歌曲会插入当前歌曲后">
        <input type="radio" name="mixed-queue-pick" checked={keepMixedQueue} onChange={() => onKeepMixedQueueChange(true)} />
        保留当前队列
      </label>
      <label>
        <input type="radio" name="mixed-queue-pick" checked={!keepMixedQueue} onChange={() => onKeepMixedQueueChange(false)} />
        切换到该歌单
      </label>
    </fieldset>
    <div ref={orderRoot} className="queue-list" inert={disabled ? true : undefined}>
    {virtualized && <div aria-hidden="true" style={{ height: rows[0]?.start ?? 0 }} />}
    {queue?.tracks.slice(start, end).map((track, offset) => {
      const index = start + offset;
      return <div key={track.url} data-queue-url={track.url} data-reorder-key={track.url} draggable
      ref={virtualized ? virtualizer.measureElement : undefined} data-index={index}
      className={['queue-track', queue.index === index ? 'current' : '', dragging === track.url ? 'dragging-track' : '',
        drop?.url === track.url ? drop.after ? 'drop-after' : 'drop-before' : ''].join(' ')}
      onPointerDown={event => { dragBlocked.current = Boolean((event.target as HTMLElement).closest('.icon-button')); }}
      onDragStart={event => {
        if (dragBlocked.current) { event.preventDefault(); return; }
        drag.current = track.url; setDragging(track.url); event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-kilikili-queue', track.url);
        event.dataTransfer.setDragImage(event.currentTarget, 12, 12);
      }} onDragEnd={clear}
      onDragOver={event => {
        if (!drag.current || drag.current === track.url) return;
        event.preventDefault(); event.dataTransfer.dropEffect = 'move';
        const rect = event.currentTarget.getBoundingClientRect();
        setDrop({ url: track.url, after: event.clientY > rect.top + rect.height / 2 });
      }} onDrop={event => {
        if (!drag.current) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        onReorder(drag.current, track.url, event.clientY > rect.top + rect.height / 2); clear();
      }}>
      <button className="queue-track-main" aria-label={`队列播放：${track.title}`} title={track.title} onClick={() => onPlay(index)}>
        <span className="queue-number">{queue.index === index && playing ? <span className="playing-bars"><i /><i /><i /></span> : <><span>{String(index + 1).padStart(2, '0')}</span><Play size={13} /></>}</span>
        <TrackBadges track={track} indicators={indicators} downloaded={downloadedUrls.has(track.url)} />
        <span className="queue-track-text"><strong>{track.title}</strong><small>{track.artist || '--'}{track.duration ? ` · ${formatTime(track.duration)}` : ''}</small></span>
      </button>
      <button className="icon-button queue-next" aria-label={`队列下一首播放：${track.title}`} title="下一首播放" disabled={index === queue.index} onClick={() => onNext(index)}><SkipForward size={15} /></button>
      <button className="icon-button" aria-label={`移出队列：${track.title}`} title="移出队列" onClick={() => onRemove(track.url)}><X size={15} /></button>
    </div>;
    })}
    {virtualized && <div aria-hidden="true" style={{ height: virtualizer.getTotalSize() - (rows.at(-1)?.end ?? 0) }} />}
    {!queue && <div className="queue-empty"><ListMusic size={32} strokeWidth={1.3} /><span>暂无歌曲</span></div>}
    </div>
  </aside>;
});
