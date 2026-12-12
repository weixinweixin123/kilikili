import { useEffect, useRef, useState } from 'react';
import { Check, ListX, LoaderCircle, RefreshCcw, Trash2, X } from 'lucide-react';
import { isDouyinTrack, isWebVideoTrack } from '../shared/library.mjs';
import type { LibraryDialog } from './MusicLibrary';
import type { QQMusicTrackAvailability, VideoAvailability } from './types';

type Reason = VideoAvailability['reason'] | QQMusicTrackAvailability['reason'] | 'netease-unavailable';
interface CheckResult { url: string; title: string; status: VideoAvailability['status']; reason: Reason; }
const reasons: Record<Reason, string> = {
  available: '有效', 'not-found': '视频不存在', 'missing-part': '分P不存在',
  network: '网络异常', restricted: '访问受限', unverified: '暂无法确认', 'rate-limited': '请求受限',
  'netease-unavailable': '网易云版权受限或已下架',
  'qqmusic-restricted': '当前 QQ 音乐账号无法完整播放', 'qqmusic-not-found': 'QQ 音乐歌曲已不存在',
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
  const [pausedVideoProviders, setPausedVideoProviders] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);
  const [confirmFailed, setConfirmFailed] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const cloud = target.type === 'cloud-cleanup';
  const qqCloud = cloud && target.provider === 'qqmusic';
  const platform = qqCloud ? 'QQ 音乐' : '网易云';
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
    setChecking(true); setPaused(false); setPausedVideoProviders([]); setResults([]); setError(''); setConfirmFailed(false); setTotal(0);
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      const desktop = window.shengban;
      if (!desktop) throw new Error('清理失效歌曲需要 Windows 桌面版');
      const localTracks = target.type === 'cleanup' ? target.playlist.tracks : [];
      const videoTracks = localTracks.filter(isWebVideoTrack);
      const neteaseTracks = cloud && !qqCloud
        ? (await desktop.neteaseCleanupPlaylist({ account: target.account, id: target.id })).map(url => ({ url }))
        : localTracks.filter(track => track.kind === 'netease');
      let qqTracks = localTracks.filter(track => track.kind === 'qqmusic');
      if (qqCloud) {
        const playlist = await desktop.qqMusicAccountPlaylist(target.account, target.id, true);
        if (playlist.id !== `qqmusic-${target.id}` || playlist.partial) throw new Error('QQ 音乐歌单未完整读取，请重新检查');
        qqTracks = playlist.tracks;
      }
      if (!active) return;
      const titles = new Map((qqCloud ? qqTracks : localTracks).map(track => [track.url, track.title]));
      setTotal(neteaseTracks.length + videoTracks.length + qqTracks.length);
      setSkipped(cloud ? 0 : localTracks.length - neteaseTracks.length - videoTracks.length - qqTracks.length);
      const collected: CheckResult[] = [];
      for (let offset = 0; offset < neteaseTracks.length; offset += 200) {
        const batch = await desktop.checkNeteaseTracks(neteaseTracks.slice(offset, offset + 200));
        if (!active) return;
        for (const item of batch) collected.push({ ...item,
          title: titles.get(item.url) ?? item.track?.title ?? `网易云歌曲 ${item.url.split(':').at(-1)}` });
        setResults([...collected]);
      }
      for (let offset = 0; offset < qqTracks.length; offset += 50) {
        const batch = await desktop.qqMusicCheckTracks(qqTracks.slice(offset, offset + 50));
        if (!active) return;
        for (const item of batch) collected.push({ ...item, title: titles.get(item.url) ?? 'QQ 音乐歌曲' });
        setResults([...collected]);
      }
      const networkFailures = { 'B站': 0, '抖音': 0 };
      const pausedProviders = new Set<keyof typeof networkFailures>();
      for (const track of videoTracks) {
        if (!active) return;
        const provider = isDouyinTrack(track) ? '抖音' : 'B站';
        if (pausedProviders.has(provider)) continue;
        const result: VideoAvailability = await desktop.checkVideo(track.url)
          .catch(() => ({ status: 'unknown', reason: 'network' }));
        if (!active) return;
        collected.push({ ...result, url: track.url, title: track.title });
        setResults([...collected]);
        networkFailures[provider] = result.reason === 'network' ? networkFailures[provider] + 1 : 0;
        if (result.reason === 'rate-limited' || networkFailures[provider] >= 3) {
          pausedProviders.add(provider);
          setPausedVideoProviders([...pausedProviders]);
          setPaused(true);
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
        const size = qqCloud ? 50 : 500;
        for (let offset = 0; offset < urls.length; offset += size) {
          const input = { account: target.account, id: target.id, urls: urls.slice(offset, offset + size) };
          if (qqCloud) {
            const result = await window.shengban!.qqMusicCleanupTracks(input);
            if (result.warning || result.count !== input.urls.length) throw new Error(result.warning ?? 'QQ 音乐尚未确认全部歌曲已移除');
            removed += result.count;
          } else {
            const result = await window.shengban!.neteaseChangeTracks({ ...input, operation: 'del' });
            removed += result.count;
          }
        }
        onNotice(`已从${platform}歌单移除 ${removed} 首失效歌曲`);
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
      <div className="modal-heading"><h2 id="cleanup-title"><ListX size={18} aria-hidden="true" />清除失效歌曲</h2>
        <button className="icon-button" title="关闭" aria-label="关闭失效歌曲检查" disabled={saving} onClick={onClose}><X size={18} /></button></div>
      <div className="library-form">
        <p className="cleanup-playlist" title={name}>{name}</p>
        <div className="cleanup-progress" role="status">
          {checking ? <LoaderCircle size={18} className="spin" /> : <ListX size={18} />}
          <span>{checking ? '正在检查' : paused ? '检查已暂停' : '检查完成'} · {results.length} / {total}</span>
          <progress aria-label="歌曲有效性检查进度" max={total || 1} value={results.length} />
        </div>
        {pausedVideoProviders.length > 0 && <p>{pausedVideoProviders.join('、')}检查已暂停，待确认的歌曲会保留。</p>}
        <div className="cleanup-counts"><span><Check size={13} />有效 {valid}</span><span className="danger-text">失效 {invalid.length}</span>
          <span>待确认 {unverified}</span>{skipped > 0 && <span>本地文件 {skipped}</span>}</div>
        {issues.length > 0 && <ul className="cleanup-results" aria-label="歌曲检查结果">
          {issues.map(result => <li key={result.url}><span title={result.title}>{result.title}</span>
            <small className={result.status === 'invalid' ? 'danger-text' : ''}>{reasons[result.reason]}</small></li>)}
        </ul>}
        {!checking && !confirmFailed && <p>{invalid.length ? cloud ? `从${platform}歌单移除 ${invalid.length} 首失效歌曲？`
          : `将 ${invalid.length} 首失效歌曲移入回收站？` : paused ? '暂未发现明确失效的歌曲。' : '未发现失效歌曲。'}
          {unverified > 0 && ` ${unverified} 首暂未确认的歌曲将保留。`}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions">
          {!checking && (unverified > 0 || paused || confirmFailed) && <button className="command" disabled={saving} onClick={() => setAttempt(value => value + 1)}><RefreshCcw size={14} />重新检查</button>}
          <button className="command" disabled={saving} onClick={onClose}>{checking ? '取消检查' : '关闭'}</button>
          <button className="command danger" disabled={checking || saving || confirmFailed || !invalid.length} onClick={() => void confirm()}>
            <Trash2 size={15} />{saving ? '正在移除' : cloud ? `从${platform}移除` : '移入回收站'}</button>
        </div>
      </div>
    </section>
  </div>;
}
