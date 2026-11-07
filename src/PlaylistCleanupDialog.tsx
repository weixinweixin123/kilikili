import { useEffect, useRef, useState } from 'react';
import { Check, ListX, LoaderCircle, RefreshCcw, Trash2, X } from 'lucide-react';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import { isBilibiliTrack } from '../shared/library.mjs';
import type { VideoAvailability } from './types';

interface CheckResult extends VideoAvailability { track: VideoTrack; }
const reasons: Record<VideoAvailability['reason'], string> = {
  available: '有效', 'not-found': '视频不存在', 'missing-part': '分P不存在',
  network: '网络异常', restricted: '访问受限', unverified: '暂无法确认', 'rate-limited': '请求受限',
};

export function PlaylistCleanupDialog({ playlist, onClose, onConfirm }: {
  playlist: Playlist; onClose(): void; onConfirm(id: string, urls: string[]): void;
}) {
  const [results, setResults] = useState<CheckResult[]>([]);
  const [checking, setChecking] = useState(true);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const tracks = playlist.tracks.filter(isBilibiliTrack);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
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
    setChecking(true); setPaused(false); setResults([]); setError('');
    void (async () => {
      await Promise.resolve();
      const collected: CheckResult[] = [];
      let networkFailures = 0;
      for (const track of tracks) {
        if (!active) return;
        const result: VideoAvailability = await window.shengban?.checkVideo(track.url)
          .catch(() => ({ status: 'unknown' as const, reason: 'network' as const }))
          || { status: 'unknown', reason: 'unverified' };
        if (!active) return;
        collected.push({ ...result, track });
        setResults([...collected]);
        networkFailures = result.reason === 'network' ? networkFailures + 1 : 0;
        if (result.reason === 'rate-limited' || networkFailures >= 3 || !window.shengban) {
          setPaused(true);
          break;
        }
      }
      if (active) setChecking(false);
    })();
    return () => { active = false; };
    // A dialog checks its opening snapshot; confirmation is applied to the latest library.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist, attempt]);
  const invalid = results.filter(result => result.status === 'invalid');
  const uncertain = results.filter(result => result.status === 'unknown');
  const valid = results.length - invalid.length - uncertain.length;
  const unverified = uncertain.length + (checking ? 0 : tracks.length - results.length);
  const issues = results.filter(result => result.status !== 'valid');
  function confirm() {
    try { onConfirm(playlist.id, invalid.map(result => result.track.url)); onClose(); }
    catch (value) { setError(value instanceof Error ? value.message : '清理失败，歌曲已保留'); }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal library-modal cleanup-modal" ref={panel} role="dialog" aria-modal="true" aria-labelledby="cleanup-title">
      <div className="modal-heading"><h2 id="cleanup-title">清除失效视频歌曲</h2>
        <button className="icon-button" title="关闭" aria-label="关闭失效歌曲检查" onClick={onClose}><X size={18} /></button></div>
      <div className="library-form">
        <p className="cleanup-playlist" title={playlist.name}>{playlist.name}</p>
        <div className="cleanup-progress" role="status">
          {checking ? <LoaderCircle size={18} className="spin" /> : <ListX size={18} />}
          <span>{checking ? '正在检查' : paused ? '检查已暂停' : '检查完成'} · {results.length} / {tracks.length}</span>
          <progress aria-label="视频有效性检查进度" max={tracks.length || 1} value={results.length} />
        </div>
        <div className="cleanup-counts"><span><Check size={13} />有效 {valid}</span><span className="danger-text">失效 {invalid.length}</span>
          <span>待确认 {unverified}</span>{playlist.tracks.length > tracks.length && <span>本地跳过 {playlist.tracks.length - tracks.length}</span>}</div>
        {issues.length > 0 && <ul className="cleanup-results" aria-label="视频检查结果">
          {issues.map(result => <li key={result.track.url}><span title={result.track.title}>{result.track.title}</span>
            <small className={result.status === 'invalid' ? 'danger-text' : ''}>{reasons[result.reason]}</small></li>)}
        </ul>}
        {!checking && <p>{invalid.length ? `将 ${invalid.length} 首失效歌曲移入回收站？` : paused ? '暂未发现明确失效的歌曲。' : '未发现失效视频歌曲。'}
          {unverified > 0 && ` ${unverified} 首暂未确认的歌曲将保留。`}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions">
          {!checking && (unverified > 0 || paused) && <button className="command" onClick={() => setAttempt(value => value + 1)}><RefreshCcw size={14} />重新检查</button>}
          <button className="command" onClick={onClose}>{checking ? '取消检查' : '关闭'}</button>
          <button className="command danger" disabled={checking || !invalid.length} onClick={confirm}><Trash2 size={15} />移入回收站</button>
        </div>
      </div>
    </section>
  </div>;
}
