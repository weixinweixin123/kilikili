import { usePageWheel, WheelControls } from './useRangeWheel';
import { useContext } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

export function PlaylistPagination({ page, hasMore, disabled, onChange, totalPages, label = '网易云' }: {
  page: number; hasMore: boolean; disabled: boolean; onChange(page: number): void; totalPages?: number; label?: string;
}) {
  const navRef = usePageWheel(page, hasMore, disabled, onChange);
  const wheelEnabled = useContext(WheelControls);
  return <nav ref={navRef} className={`netease-pagination${totalPages ? ' netease-song-pagination' : ''}`} aria-label={`${label}分页`}>
    <button className="icon-button" aria-label={`${label}上一页`} title="上一页" disabled={disabled || page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={totalPages ? 15 : 18} /></button>
    {totalPages ? <div className="netease-page-select">
      <span className="netease-page-label" aria-hidden="true">
        <strong>{page}</strong><span> / {totalPages}</span><ChevronDown size={11} />
      </span>
      <select aria-label={`跳转到${label}页码`} aria-description={`共 ${totalPages} 页`} title={wheelEnabled ? '跳转到指定页 · 滚轮翻页' : '跳转到指定页'}
        value={page} disabled={disabled} onChange={event => onChange(Number(event.target.value))}>
        {Array.from({ length: totalPages }, (_, index) => <option key={index + 1} value={index + 1}>第 {index + 1} 页</option>)}
      </select>
    </div> : <span>第 {page} 页</span>}
    <button className="icon-button" aria-label={`${label}下一页`} title="下一页" disabled={disabled || !hasMore} onClick={() => onChange(page + 1)}><ChevronRight size={totalPages ? 15 : 18} /></button>
  </nav>;
}

