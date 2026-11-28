import { useEffect, useRef, useState } from 'react';
import { Check, ListX, LoaderCircle, RefreshCcw, Trash2, X } from 'lucide-react';
import { isBilibiliTrack } from '../shared/library.mjs';
import type { LibraryDialog } from './MusicLibrary';
import type { VideoAvailability } from './types';

type Reason = VideoAvailability['reason'] | 'netease-unavailable';
interface CheckResult { url: string; title: string; status: VideoAvailability['status']; reason: Reason; }
const reasons: Record<Reason, string> = {
  available: '有效', 'not-found': '视频不存在', 'missing-part': '分P不存在',
  network: '网络异常', restricted: '访问受限', unverified: '暂无法确认', 'rate-limited': '请求受限',
  'netease-unavailable': '网易云版权受限或已下架',
};
const formatError = (value: unknown, fallback: string) => value instanceof Error
  ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : fallback;

export function PlaylistCleanupDialog({ target, onClose, onLocalRemove, onNotice }: {
  target: Extract<LibraryDialog, { type: 'cleanup' | 'cloud-cleanup' }>;
  onClose(): void;
  onLocalRemove(id: string, urls: string[]): void;
  onNotice(message: string): void;
}) {
  const [results, setResults] = useState<CheckResult[]>([]);
  const [checking, setChecking] = useState(true);
  const [paused, setPaused] = useState(false);
  const [total, setTotal] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);
  const [confirmFailed, setConfirmFailed] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const cloud = target.type === 'cloud-cleanup';
  const name = cloud ? target.name : target.playlist.name;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); if (!savePending.current) onClose(); }
      if (event.key !== 'Tab') return;
      const controls = [...panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []];
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); if (before?.isConnected) before.focus(); };
  }, [onClose]);
  useEffect(() => {
    let active = true;
    setChecking(true); setPaused(false); setResults([]); setError(''); setConfirmFailed(false); setTotal(0);
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      const desktop = window.shengban;
      if (!desktop) throw new Error('清理失效歌曲需要 Windows 桌面版');
      const localTracks = target.type === 'cleanup' ? target.playlist.tracks : [];
      const videoTracks = localTracks.filter(isBilibiliTrack);
      const neteaseTracks = target.type === 'cloud-cleanup'
        ? (await desktop.neteaseCleanupPlaylist({ account: target.account, id: target.id })).map(url => ({ url }))
        : localTracks.filter(track => track.kind === 'netease');
      if (!active) return;
      const titles = new Map(localTracks.map(track => [track.url, track.title]));
      setTotal(neteaseTracks.length + videoTracks.length);
      setSkipped(localTracks.length - neteaseTracks.length - videoTracks.length);
      const collected: CheckResult[] = [];
      for (let offset = 0; offset < neteaseTracks.length; offset += 200) {
        const batch = await desktop.checkNeteaseTracks(neteaseTracks.slice(offset, offset + 200));
        if (!active) return;
        for (const item of batch) collected.push({ ...item,
          title: titles.get(item.url) ?? item.track?.title ?? `网易云歌曲 ${item.url.split(':').at(-1)}` });
        setResults([...collected]);
      }
      let networkFailures = 0;
      for (const track of videoTracks) {
        if (!active) return;
        const result: VideoAvailability = await desktop.checkVideo(track.url)
          .catch(() => ({ status: 'unknown', reason: 'network' }));
        if (!active) return;
        collected.push({ ...result, url: track.url, title: track.title });
        setResults([...collected]);
        networkFailures = result.reason === 'network' ? networkFailures + 1 : 0;
        if (result.reason === 'rate-limited' || networkFailures >= 3) {
          setPaused(true);
          break;
        }
      }
    })().catch(value => {
      if (!active) return;
      setPaused(true);
      setError(formatError(value, '暂时无法检查歌曲，请稍后重试'));
    }).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
    // A dialog checks its opening snapshot; confirmation is applied to the latest library.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, attempt]);
  const invalid = results.filter(result => result.status === 'invalid');
  const uncertain = results.filter(result => result.status === 'unknown');
  const valid = results.length - invalid.length - uncertain.length;
  const unverified = uncertain.length + (checking ? 0 : total - results.length);
  const issues = results.filter(result => result.status !== 'valid');
  async function confirm() {
    if (savePending.current || checking || !invalid.length) return;
    savePending.current = true;
    setSaving(true); setError('');
    const urls = invalid.map(result => result.url);
    let removed = 0;
    try {
      if (target.type === 'cleanup') onLocalRemove(target.playlist.id, urls);
      else {
        for (let offset = 0; offset < urls.length; offset += 500) {
          const batch = urls.slice(offset, offset + 500);
          const result = await window.shengban!.neteaseChangeTracks({ account: target.account, id: target.id, operation: 'del', urls: batch });
          removed += result.count;
        }
        onNotice(`已从网易云歌单移除 ${removed} 首失效歌曲`);
      }
      onClose();
    } catch (value) {
      if (cloud) setConfirmFailed(true);
      const message = formatError(value, '清理失败，请稍后重试');
      setError(removed ? `已确认移除 ${removed} 首。剩余歌曲请重新检查。 ${message}` : message);
    } finally { savePending.current = false; setSaving(false); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !savePending.current) onClose(); }}>
    <section className="modal library-modal cleanup-modal" ref={panel} role="dialog" aria-modal="true" aria-labelledby="cleanup-title">
      <div className="modal-heading"><h2 id="cleanup-title">清除失效歌曲</h2>
        <button className="icon-button" title="关闭" aria-label="关闭失效歌曲检查" disabled={saving} onClick={onClose}><X size={18} /></button></div>
      <div className="library-form">
        <p className="cleanup-playlist" title={name}>{name}</p>
        <div className="cleanup-progress" role="status">
          {checking ? <LoaderCircle size={18} className="spin" /> : <ListX size={18} />}
          <span>{checking ? '正在检查' : paused ? '检查已暂停' : '检查完成'} · {results.length} / {total}</span>
          <progress aria-label="歌曲有效性检查进度" max={total || 1} value={results.length} />
        </div>
        <div className="cleanup-counts"><span><Check size={13} />有效 {valid}</span><span className="danger-text">失效 {invalid.length}</span>
          <span>待确认 {unverified}</span>{skipped > 0 && <span>本地文件 {skipped}</span>}</div>
        {issues.length > 0 && <ul className="cleanup-results" aria-label="歌曲检查结果">
          {issues.map(result => <li key={result.url}><span title={result.title}>{result.title}</span>
            <small className={result.status === 'invalid' ? 'danger-text' : ''}>{reasons[result.reason]}</small></li>)}
        </ul>}
        {!checking && !confirmFailed && <p>{invalid.length ? cloud ? `从网易云歌单移除 ${invalid.length} 首失效歌曲？`
          : `将 ${invalid.length} 首失效歌曲移入回收站？` : paused ? '暂未发现明确失效的歌曲。' : '未发现失效歌曲。'}
          {unverified > 0 && ` ${unverified} 首暂未确认的歌曲将保留。`}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions">
          {!checking && (unverified > 0 || paused || confirmFailed) && <button className="command" disabled={saving} onClick={() => setAttempt(value => value + 1)}><RefreshCcw size={14} />重新检查</button>}
          <button className="command" disabled={saving} onClick={onClose}>{checking ? '取消检查' : '关闭'}</button>
          <button className="command danger" disabled={checking || saving || confirmFailed || !invalid.length} onClick={() => void confirm()}>
            <Trash2 size={15} />{saving ? '正在移除' : cloud ? '从网易云移除' : '移入回收站'}</button>
        </div>
      </div>
    </section>
  </div>;
}
