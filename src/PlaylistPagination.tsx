import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEventCallback } from './useEventCallback';

export function PlaylistPagination({ page, hasMore, disabled, onChange, totalPages, label = '网易云' }: {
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
      <select aria-label={`跳转到${label}页码`} aria-description={`共 ${totalPages} 页`} title="跳转到指定页 · 滚轮翻页"
        value={page} disabled={disabled} onChange={event => onChange(Number(event.target.value))}>
        {Array.from({ length: totalPages }, (_, index) => <option key={index + 1} value={index + 1}>第 {index + 1} 页</option>)}
      </select>
    </div> : <span>第 {page} 页</span>}
    <button className="icon-button" aria-label={`${label}下一页`} title="下一页" disabled={disabled || !hasMore} onClick={() => onChange(page + 1)}><ChevronRight size={totalPages ? 15 : 18} /></button>
  </nav>;
}

