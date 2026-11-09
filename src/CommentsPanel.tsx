import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, MessageCircle, RefreshCcw, ThumbsUp, UserRound, X } from 'lucide-react';
import type { VideoComment, VideoCommentsPage, VideoCommentsRequest } from './types';
import { neteaseSongId } from '../shared/netease.mjs';

const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '评论加载失败，请重试';
const compact = (value: number) => value >= 10000 ? `${(value / 10000).toFixed(1)}万` : String(value);
const date = (value: number) => value ? new Date(value * 1000).toLocaleDateString('zh-CN') : '';
function readComments(input: VideoCommentsRequest) {
  return neteaseSongId(input.url) ? window.shengban!.neteaseComments(input) : window.shengban!.videoComments(input);
}
function Message({ comment }: { comment: VideoComment }) {
  const emotes = new Map(comment.emotes.map(item => [item.text, item.url]));
  const parts = comment.message.split(/(\[[^\]\n]{1,48}\])/g);
  return <p className="comment-message">{parts.map((part, index) => emotes.has(part)
    ? <img key={index} className="comment-emote" src={emotes.get(part)} alt={part} title={part} loading="lazy" referrerPolicy="no-referrer" />
    : part)}</p>;
}
function Comment({ comment, children }: { comment: VideoComment; children?: React.ReactNode }) {
  return <article className="comment" data-comment-id={comment.id}>
    <span className="comment-avatar">{comment.avatar
      ? <img src={comment.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <UserRound size={17} />}</span>
    <div className="comment-content"><div className="comment-author">{comment.pinned && <span className="comment-pinned">置顶</span>}<strong>{comment.author}</strong></div>
      <Message comment={comment} />
      <div className="comment-meta"><time>{date(comment.created)}</time><span aria-label={`${comment.likes}个赞`}><ThumbsUp size={12} />{compact(comment.likes)}</span></div>
      {children}
    </div>
  </article>;
}
function Replies({ url, comment }: { url: string; comment: VideoComment }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<VideoCommentsPage | null>(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const cursors = useRef(new Map<number, number>());
  useEffect(() => {
    if (!open || !window.shengban) return;
    let active = true;
    setLoading(true); setError(''); setResult(null);
    void readComments({ url, root: comment.id, page, sort: 'hot', cursor: cursors.current.get(page) || 0, refresh: revision > 0 })
      .then(value => {
        if (!active) return;
        if (value.nextCursor !== undefined) cursors.current.set(page + 1, value.nextCursor);
        setResult(value);
      })
      .catch(error => { if (active) setError(errorText(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url, comment.id, open, page, revision]);
  const replies = open ? result?.items || [] : comment.replies;
  if (!comment.replyCount && !replies.length) return null;
  return <div className="comment-replies">
    {replies.map(reply => <Comment key={reply.id} comment={reply} />)}
    {loading && <span className="comment-reply-status" role="status"><LoaderCircle size={14} className="spin" />加载回复中</span>}
    {error && <div className="comment-reply-status" role="alert"><span>{error}</span><button className="comment-link" onClick={() => setRevision(value => value + 1)}>重试</button></div>}
    {open && result && !result.items.length && <span className="comment-reply-status">暂无回复</span>}
    {open && result && (page > 1 || result.hasMore) && <div className="comment-pagination">
      <button className="icon-button" aria-label="上一页回复" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}><ChevronLeft size={15} /></button>
      <span>第 {page} 页</span>
      <button className="icon-button" aria-label="下一页回复" disabled={!result.hasMore || loading} onClick={() => setPage(value => value + 1)}><ChevronRight size={15} /></button>
    </div>}
    <button className="comment-link" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? '收起回复' : `查看全部 ${compact(comment.replyCount)} 条回复`}<ChevronDown size={13} className={open ? 'expanded' : ''} />
    </button>
  </div>;
}

export const CommentsPanel = memo(function CommentsPanel({ url, title, onClose }: { url: string; title: string; onClose(): void }) {
  const provider = neteaseSongId(url) ? '网易云' : 'B站';
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const cursors = useRef(new Map<string, number>());
  const [sort, setSort] = useState<'hot' | 'new'>('hot');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<VideoCommentsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // Menu teardown also restores focus; take it after that teardown has completed.
    const frame = requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true }));
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', escape);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', escape); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [onClose]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setResult(null);
    list.current?.scrollTo(0, 0);
    if (!window.shengban) { setLoading(false); setError(`请在桌面版中查看${provider}评论`); return; }
    void readComments({ url, sort, page, cursor: cursors.current.get(`${sort}:${page}`) || 0, refresh: revision > 0 })
      .then(value => {
        if (!active) return;
        if (value.nextCursor !== undefined) cursors.current.set(`${sort}:${page + 1}`, value.nextCursor);
        setResult(value);
      })
      .catch(error => { if (active) setError(errorText(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url, sort, page, revision]);
  return <aside className="comments-panel" id="song-comments" aria-label={`${provider}评论`} ref={panel}>
    <header className="queue-heading"><div><h2>{provider === '网易云' ? '网易云评论' : '评论'} {result && <span>{compact(result.total)}</span>}</h2></div>
      <div className="comments-header-actions">
        <button className="icon-button" aria-label="刷新评论" title="刷新评论" disabled={loading} onClick={refresh}><RefreshCcw size={15} /></button>
        <button className="icon-button" aria-label="关闭评论" title="关闭评论" onClick={onClose}><X size={18} /></button>
      </div>
    </header>
    <div className="comments-context"><strong title={title}>{title}</strong><div className="comments-sort" role="group" aria-label="评论排序">
      {(['hot', 'new'] as const).map(value => <button key={value} aria-pressed={sort === value} className={sort === value ? 'active' : ''}
        onClick={() => { setSort(value); setPage(1); }}>{value === 'hot' ? '热门' : '最新'}</button>)}
    </div></div>
    <div className="comments-list" ref={list} aria-busy={loading}>
      {loading ? <div className="comments-empty" role="status"><LoaderCircle size={24} className="spin" /><span>加载评论中</span></div>
        : error ? <div className="comments-empty" role="alert"><MessageCircle size={28} strokeWidth={1.4} /><span>{error}</span><button className="comment-link" onClick={refresh}>重新加载</button></div>
        : !result?.items.length ? <div className="comments-empty"><MessageCircle size={28} strokeWidth={1.4} /><span>暂无评论</span></div>
        : result.items.map(comment => <Comment key={`${sort}:${page}:${revision}:${comment.id}`} comment={comment}><Replies url={url} comment={comment} /></Comment>)}
    </div>
    {(page > 1 || result?.hasMore) && <nav className="comment-pagination comments-footer" aria-label="评论分页">
      <button className="icon-button" aria-label="上一页评论" title="上一页评论" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}><ChevronLeft size={17} /></button>
      <span>第 {page} 页</span>
      <button className="icon-button" aria-label="下一页评论" title="下一页评论" disabled={!result?.hasMore || loading || Boolean(error)} onClick={() => setPage(value => value + 1)}><ChevronRight size={17} /></button>
    </nav>}
  </aside>;
});
