import { usePageWheel } from './useRangeWheel';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, MessageCircle, RefreshCcw, ThumbsUp, UserRound, X } from 'lucide-react';
import type { CommentCursor, DouyinCommentsRequest, VideoComment, VideoCommentsPage } from './types';
import { TabIndicator } from './TabIndicator';
import { TrackThumbnail } from './PlaylistPresentation';
import { canonicalDouyinUrl } from '../shared/douyin.mjs';
import { neteaseSongId } from '../shared/netease.mjs';
import { qqMusicSongId } from '../shared/qqmusic.mjs';

const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '评论加载失败，请重试';
const compact = (value: number) => value >= 10000 ? `${(value / 10000).toFixed(1)}万` : String(value);
const date = (value: number) => value ? new Date(value * 1000).toLocaleDateString('zh-CN') : '';
function requestComments({ sort, ...input }: DouyinCommentsRequest) {
  const bridge = window.shengban!;
  if (canonicalDouyinUrl(input.url)) return bridge.douyinComments({ ...input, sort });
  const request = { ...input, sort: sort === 'likes' ? 'hot' as const : sort };
  if (qqMusicSongId(input.url)) return bridge.qqMusicComments(request);
  if (neteaseSongId(input.url)) return bridge.neteaseComments(request);
  return bridge.videoComments(request);
}

const firstPages = new Map<string, Promise<VideoCommentsPage>>();
function readComments(input: DouyinCommentsRequest) {
  if (input.page !== 1 || input.sort !== 'hot' || input.root || input.refresh) return requestComments(input);
  const pending = firstPages.get(input.url);
  if (pending) return pending;
  const request = requestComments(input).finally(() => { firstPages.delete(input.url); });
  firstPages.set(input.url, request);
  return request;
}

export function useCommentTotal(url: string | undefined, panelOpen: boolean) {
  const [result, setResult] = useState<{ url: string; total: number }>();
  const total = result?.url === url ? result?.total : undefined;
  const updateTotal = useCallback((value: number) => {
    if (url) setResult({ url, total: value });
  }, [url]);
  useEffect(() => {
    if (!url || panelOpen || total !== undefined || !window.shengban) return;
    let active = true;
    // Let quick skips settle before fetching comments for the current track.
    const timer = window.setTimeout(() => {
      void readComments({ url, page: 1, sort: 'hot', cursor: 0 })
        .then(value => { if (active) updateTotal(value.total); })
        .catch(() => {});
    }, 1000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [url, panelOpen, total, updateTotal]);
  return { total, updateTotal };
}

function commentBadge(total = 0) {
  if (total >= 1_000_000) return '100w+';
  if (total >= 100_000) return '10w+';
  if (total >= 10_000) return '1w+';
  if (total >= 1_000) return '1k+';
  if (total >= 100) return '100+';
  return '';
}

export function CommentButton({ label, total, expanded, onClick }: {
  label: string; total: number | undefined; expanded: boolean; onClick(): void;
}) {
  const description = total === undefined ? undefined : `${total.toLocaleString('zh-CN')} 条评论`;
  const badge = commentBadge(total);
  return <button type="button" className={`icon-button comment-count-button ${expanded ? 'active' : ''}`}
    aria-label={label} title={description ? `${label} · ${description}` : label} aria-description={description}
    aria-expanded={expanded} aria-controls="song-comments" onClick={onClick}>
    <MessageCircle size={21} strokeWidth={1.7} aria-hidden="true">
      <path d="M8 10h4m-4 4h8" />
    </MessageCircle>
    {badge && <span className="comment-count" data-wide={badge.length > 4 || undefined} aria-hidden="true">{badge}</span>}
  </button>;
}
function Message({ comment }: { comment: VideoComment }) {
  const emotes = new Map(comment.emotes.map(item => [item.text, item.url]));
  const parts = comment.message.split(/(\[[^\]\n]{1,48}\])/g);
  return <p className="comment-message">{parts.map((part, index) => emotes.has(part)
    ? <img key={index} className="comment-emote" src={emotes.get(part)} alt={part} title={part} loading="lazy" referrerPolicy="no-referrer" />
    : part)}</p>;
}
function Comment({ comment, children }: { comment: VideoComment; children?: React.ReactNode }) {
  const [failedAvatar, setFailedAvatar] = useState('');
  return <article className="comment" data-comment-id={comment.id}>
    <span className="comment-avatar" aria-hidden="true">{comment.avatar && comment.avatar !== failedAvatar
      ? <img src={comment.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedAvatar(comment.avatar)} />
      : comment.author.trim() ? Array.from(comment.author.trim())[0] : <UserRound size={17} />}</span>
    <div className="comment-content">
      <div className="comment-author">
        {comment.pinned && <span className="comment-pinned">置顶</span>}
        <strong title={comment.author}>{comment.author}</strong>
        <time>{date(comment.created)}</time>
        <span className="comment-likes" aria-label={`${comment.likes}个赞`}><ThumbsUp size={12} />{compact(comment.likes)}</span>
      </div>
      {comment.message && <Message comment={comment} />}
      {Boolean(comment.pictures?.length) && <div className="comment-pictures">
        {comment.pictures?.map(url => <img key={url} src={url} alt="评论图片" loading="lazy" referrerPolicy="no-referrer" />)}
      </div>}
      {children}
    </div>
  </article>;
}
function Replies({ url, comment, parentPage, parentCursor, onWebsite }: { url: string; comment: VideoComment;
  parentPage?: number; parentCursor?: CommentCursor; onWebsite?: () => void }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<VideoCommentsPage | null>(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pageWheel = usePageWheel(page, Boolean(result?.hasMore), loading, setPage);
  const cursors = useRef(new Map<number, CommentCursor>());
  useEffect(() => {
    if (!open || !window.shengban) return;
    let active = true;
    setLoading(true); setError(''); setResult(null);
    void readComments({ url, root: comment.id, page, sort: 'hot', cursor: cursors.current.get(page) || 0, refresh: revision > 0,
      ...(parentPage === undefined ? {} : { parentPage, parentCursor }) })
      .then(value => {
        if (!active) return;
        if (value.nextCursor !== undefined) cursors.current.set(page + 1, value.nextCursor);
        setResult(value);
      })
      .catch(error => { if (active) setError(errorText(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url, comment.id, open, page, revision, parentPage, parentCursor]);
  const replies = open ? result?.items ?? (onWebsite ? comment.replies : []) : comment.replies;
  if (!comment.replyCount && !replies.length) return null;
  return <div className="comment-replies">
    {replies.map(reply => <Comment key={reply.id} comment={reply} />)}
    {loading && <span className="comment-reply-status" role="status"><LoaderCircle size={14} className="spin" />加载回复中</span>}
    {error && <div className="comment-reply-status" role="alert"><span>{error}</span><button className="comment-link" onClick={() => setRevision(value => value + 1)}>重试</button>
      {onWebsite && <button className="comment-link" onClick={onWebsite}>在抖音查看</button>}
    </div>}
    {open && result && !result.items.length && <span className="comment-reply-status">暂无回复</span>}
    {open && result && (page > 1 || result.hasMore) && <div ref={pageWheel} className="comment-pagination">
      <button className="icon-button" aria-label="上一页回复" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}><ChevronLeft size={15} /></button>
      <span>第 {page} 页</span>
      <button className="icon-button" aria-label="下一页回复" disabled={!result.hasMore || loading} onClick={() => setPage(value => value + 1)}><ChevronRight size={15} /></button>
    </div>}
    <button className="comment-link" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? '收起回复' : `查看全部 ${compact(comment.replyCount)} 条回复`}<ChevronDown size={13} className={open ? 'expanded' : ''} />
    </button>
  </div>;
}

export const CommentsPanel = memo(function CommentsPanel({ url, title, artist, cover, onClose, onTotal }: {
  url: string; title: string; artist?: string; cover?: string; onClose(): void; onTotal?(total: number): void;
}) {
  const douyin = Boolean(canonicalDouyinUrl(url));
  const provider = douyin ? '抖音' : neteaseSongId(url) ? '网易云' : qqMusicSongId(url) ? 'QQ 音乐' : 'B站';
  const sorts = douyin ? [['hot', '默认'], ['likes', '热门'], ['new', '最新']] as const
    : [['hot', '热门'], ['new', '最新']] as const;
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const cursors = useRef(new Map<string, CommentCursor>());
  const refreshedRevision = useRef(0);
  const [sort, setSort] = useState<DouyinCommentsRequest['sort']>('hot');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<VideoCommentsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const pageWheel = usePageWheel(page, Boolean(result?.hasMore && !error), loading, setPage);
  useEffect(() => {
    if (result) onTotal?.(result.total);
  }, [result, onTotal]);
  const refresh = useCallback(() => {
    if (douyin) {
      cursors.current.clear();
      setPage(1);
    }
    setRevision(value => value + 1);
  }, [douyin]);
  const openDouyin = useCallback(() => {
    void window.shengban?.openDouyinComments(url).catch(error => setError(errorText(error)));
  }, [url]);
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
    const reload = douyin ? page === 1 && revision > refreshedRevision.current : revision > 0;
    if (reload && douyin) refreshedRevision.current = revision;
    void readComments({ url, sort, page, cursor: cursors.current.get(`${sort}:${page}`) || 0, refresh: reload })
      .then(value => {
        if (!active) return;
        if (value.nextCursor !== undefined) cursors.current.set(`${sort}:${page + 1}`, value.nextCursor);
        setResult(value);
      })
      .catch(error => { if (active) setError(errorText(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url, sort, page, revision, douyin, provider]);
  return <aside className="comments-panel" id="song-comments" aria-label={`${provider}评论`} ref={panel}>
    <header className="queue-heading"><div><h2>{provider === 'B站' ? '评论' : `${provider}评论`} {result && <span>{compact(result.total)}</span>}</h2></div>
      <div className="comments-header-actions">
        {douyin && <button className="icon-button" aria-label="在抖音查看" title="在抖音查看" onClick={openDouyin}><ArrowUpRight size={17} /></button>}
        <button className="icon-button" aria-label="刷新评论" title="刷新评论" disabled={loading} onClick={refresh}><RefreshCcw size={15} /></button>
        <button className="icon-button" aria-label="关闭评论" title="关闭评论" onClick={onClose}><X size={18} /></button>
      </div>
    </header>
    <div className="comments-context">
      <TrackThumbnail cover={cover} />
      <strong title={title}>{title}</strong>
      {artist && <small title={artist}>{artist}</small>}
      <div className="comments-sort" role="group" aria-label="评论排序">
        {sorts.map(([value, label]) => <button key={value} aria-pressed={sort === value} className={sort === value ? 'active' : ''}
          onClick={() => { setSort(value); setPage(1); }}>{label}</button>)}
        <TabIndicator active={sort} />
      </div>
      {result?.collectedCount !== undefined && <p className="comments-coverage" role="status">
        已读取 {compact(result.collectedCount)} 条公开评论，{sort === 'likes' ? '按点赞数排序' : '按时间排序'}
      </p>}
    </div>
    <div className="comments-list" ref={list} aria-busy={loading}>
      {loading ? <div className="comments-empty" role="status"><LoaderCircle size={24} className="spin" /><span>加载评论中</span></div>
        : error ? <div className="comments-empty" role="alert"><MessageCircle size={28} strokeWidth={1.4} /><span>{error}</span><button className="comment-link" onClick={refresh}>重新加载</button></div>
        : !result?.items.length ? <div className="comments-empty"><MessageCircle size={28} strokeWidth={1.4} /><span>暂无评论</span></div>
        : result.items.map(comment => <Comment key={`${sort}:${page}:${revision}:${comment.id}`} comment={comment}>
          <Replies url={url} comment={comment} {...(douyin ? {
            parentPage: comment.parentPage ?? page, parentCursor: comment.parentCursor ?? cursors.current.get(`${sort}:${page}`) ?? 0,
            onWebsite: openDouyin,
          } : {})} />
        </Comment>)}
    </div>
    {(page > 1 || result?.hasMore) && <nav ref={pageWheel} className="comment-pagination comments-footer" aria-label="评论分页">
      <button className="icon-button" aria-label="上一页评论" title="上一页评论" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}><ChevronLeft size={17} /></button>
      <span>第 {page} 页</span>
      <button className="icon-button" aria-label="下一页评论" title="下一页评论" disabled={!result?.hasMore || loading || Boolean(error)} onClick={() => setPage(value => value + 1)}><ChevronRight size={17} /></button>
    </nav>}
  </aside>;
});
