import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualRows } from './useVirtualRows';
import { ListMusic, ListPlus, Play, SkipForward, X } from 'lucide-react';
import { MULTI_PLAYLIST_QUEUE_ID, type ListeningQueue } from '../shared/listening.mjs';
import { formatTime } from '../shared/bilibili.mjs';
import { TrackBadges } from './TrackBadges';
import { TrackThumbnail } from './PlaylistPresentation';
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
  const pinnedIndex = useMemo(() => dragging ? ids.indexOf(dragging) : -1, [ids, dragging]);
  const { virtualized, virtualizer, virtualRows, gapBefore, paddingTop, paddingBottom } = useVirtualRows<HTMLDivElement>({
    count: ids.length, container: orderRoot, height: 60, pinnedIndex,
    getItemKey: useCallback((index: number) => ids[index], [ids]),
  });
  useReorderPreview({ root: orderRoot, ids, dragging, enabled: reorderAnimation && !disabled,
    windowRows: virtualized ? virtualRows : undefined,
    context: queue?.playlistId || '', type: 'application/x-kilikili-queue', onReorder, onFinish: clear });
  const rows = virtualized ? virtualRows.map(row => row.index) : ids.map((_, index) => index);
  // Reveal the current song on open, then leave the scroll position under user control.
  const positioned = useRef(false);
  const current = queue?.index ?? -1;
  useLayoutEffect(() => {
    const list = orderRoot.current;
    if (positioned.current || !list || !list.clientHeight || current < 0 || current >= ids.length) return;
    positioned.current = true;
    if (virtualized) virtualizer.scrollToIndex(current, { align: 'center' });
    else list.querySelector('.queue-track.current')?.scrollIntoView({ block: 'nearest' });
  }, [current, ids.length, virtualized, virtualizer]);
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
    <div className="queue-pick-mode" role="radiogroup" aria-label="多歌单播放时点歌">
      <span>多歌单点歌</span>
      <label title="队列外的歌曲会插入当前歌曲后">
        <input type="radio" name="mixed-queue-pick" checked={keepMixedQueue} onChange={() => onKeepMixedQueueChange(true)} />
        保留当前队列
      </label>
      <label>
        <input type="radio" name="mixed-queue-pick" checked={!keepMixedQueue} onChange={() => onKeepMixedQueueChange(false)} />
        切换到该歌单
      </label>
    </div>
    <div ref={orderRoot} className="queue-list" inert={disabled ? true : undefined}>
    {virtualized && <div aria-hidden="true" style={{ height: paddingTop }} />}
    {queue && rows.map((index, offset) => {
      const track = queue.tracks[index];
      const gap = gapBefore(offset);
      return <Fragment key={track.url}>
      {gap > 0 && <div aria-hidden="true" style={{ height: gap }} />}
      <div data-queue-url={track.url} data-reorder-key={track.url} draggable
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
      <button className="queue-track-main" aria-label={`队列播放：${track.title}`} aria-current={current === index || undefined} title={track.title} onClick={() => onPlay(index)}>
        <span className="queue-number">{queue.index === index && playing ? <span className="playing-bars"><i /><i /><i /></span> : <><span>{String(index + 1).padStart(2, '0')}</span><Play size={13} /></>}</span>
        <TrackThumbnail cover={track.cover} />
        <span className="queue-track-text"><strong>{track.title}</strong>
          <small className="track-byline">
            <TrackBadges track={track} indicators={indicators} downloaded={downloadedUrls.has(track.url)} />
            <span>{track.artist || '未知歌手'}</span>
          </small>
        </span>
      </button>
      <span className="queue-track-tail">
        <span className="queue-duration">{track.duration ? formatTime(track.duration) : '--:--'}</span>
        <button className="icon-button queue-next" aria-label={`队列下一首播放：${track.title}`} title="下一首播放" disabled={index === queue.index} onClick={() => onNext(index)}><SkipForward size={15} /></button>
        <button className="icon-button" aria-label={`移出队列：${track.title}`} title="移出队列" onClick={() => onRemove(track.url)}><X size={15} /></button>
      </span>
    </div></Fragment>;
    })}
    {virtualized && <div aria-hidden="true" style={{ height: paddingBottom }} />}
    {!ids.length && <div className="queue-empty"><ListMusic size={32} strokeWidth={1.3} /><span>暂无歌曲</span></div>}
    </div>
  </aside>;
});
