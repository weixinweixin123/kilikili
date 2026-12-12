import { useEffect, useRef, useState } from 'react';
import { AudioLines, Headphones, LoaderCircle, Mic, RefreshCcw, Search, Square, X } from 'lucide-react';
import { captureRecognition, recognitionError } from './recognition-capture.mjs';
import type { VideoTrack } from '../shared/library.mjs';
import { searchProviders, type SearchProvider } from './SearchProviderSelect';

export function SongRecognition({ onClose, onSearch }: {
  onClose(): void; onSearch(query: string, provider: SearchProvider): void;
}) {
  const [mode, setMode] = useState<'system' | 'microphone'>('system');
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'listening' | 'matching' | 'done' | 'error'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const [results, setResults] = useState<VideoTrack[]>([]);
  const task = useRef<{ controller: AbortController; id?: string } | null>(null);
  const panel = useRef<HTMLElement>(null);
  const busy = ['preparing', 'listening', 'matching'].includes(phase);
  function cancel() {
    const current = task.current;
    task.current = null;
    current?.controller.abort();
    if (current?.id) void window.shengban?.cancelRecognition(current.id).catch(() => {});
  }
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
      if (event.key !== 'Tab') return;
      const controls = [...panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []];
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key, true);
    return () => { cancel(); document.removeEventListener('keydown', key, true); if (before?.isConnected) before.focus(); };
  }, [onClose]);
  async function start() {
    if (task.current) return;
    const bridge = window.shengban;
    if (!bridge) { setError('请在桌面应用中使用听歌识曲'); setPhase('error'); return; }
    const current = { controller: new AbortController(), id: undefined as string | undefined };
    task.current = current;
    setSeconds(0); setError(''); setResults([]); setPhase('preparing');
    const timeout = setTimeout(() => {
      if (task.current !== current) return;
      cancel(); setError('识曲超时，请检查音频权限和网络后重试'); setPhase('error');
    }, 40000);
    try {
      current.id = await bridge.beginRecognition(mode);
      if (task.current !== current) { await bridge.cancelRecognition(current.id); return; }
      const samples = await captureRecognition({
        mode, signal: current.controller.signal,
        workletUrl: new URL('./recognition-worklet.js?no-inline', import.meta.url).href,
        onListening: () => { if (task.current === current) setPhase('listening'); },
        onProgress: (value: number) => {
          if (task.current === current) { setPhase('listening'); setSeconds(value); }
        },
      });
      if (task.current !== current) return;
      setSeconds(8); setPhase('matching');
      const matches = await bridge.recognizeSong(current.id, samples as ArrayBuffer);
      if (task.current === current) { setResults(matches); setPhase('done'); }
    } catch (value) {
      if (task.current === current) { setError(recognitionError(value)); setPhase('error'); }
    } finally {
      clearTimeout(timeout);
      if (current.id) void bridge.cancelRecognition(current.id).catch(() => {});
      if (task.current === current) task.current = null;
    }
  }
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal recognition-modal" ref={panel} role="dialog" aria-modal="true" aria-labelledby="recognition-title">
      <div className="modal-heading"><h2 id="recognition-title"><AudioLines size={18} aria-hidden="true" />听歌识曲</h2>
        <button className="icon-button" title="关闭听歌识曲" aria-label="关闭听歌识曲" onClick={onClose}><X size={18} /></button></div>
      <div className="recognition-body">
        <div className="recognition-sources" role="group" aria-label="识曲音源">
          <button aria-pressed={mode === 'system'} disabled={busy} onClick={() => setMode('system')}><Headphones size={16} />系统声音</button>
          <button aria-pressed={mode === 'microphone'} disabled={busy} onClick={() => setMode('microphone')}><Mic size={16} />麦克风</button>
        </div>
        <div className={`recognition-status ${phase === 'listening' ? 'is-listening' : ''}`} role="status" aria-live="polite">
          {phase === 'matching' ? <LoaderCircle size={32} className="spin" /> : <AudioLines size={40} strokeWidth={1.5} />}
          <strong>{phase === 'preparing' ? '正在连接音源…' : phase === 'listening' ? '正在聆听…' :
            phase === 'matching' ? '正在匹配歌曲…' : phase === 'done' ? results.length ? '找到了这些歌曲' : '暂未识别到歌曲' :
              phase === 'error' ? '未能完成识曲' : '识别正在播放的歌曲'}</strong>
          <span>{phase === 'listening' ? `${Math.floor(seconds)} / 8 秒` : phase === 'preparing' ? '正在等待音频权限和声音' :
            phase === 'matching' ? '音频采集已结束' : phase === 'done' && !results.length ? '试试声音更清晰、带有人声的片段' :
              phase === 'done' ? '匹配结果来自网易云音乐' :
              mode === 'system' ? '采集电脑正在播放的声音，约 8 秒' : '使用麦克风收听周围的音乐，约 8 秒'}</span>
          {busy && <progress aria-label="识曲采集进度" max={8} value={phase === 'matching' ? 8 : seconds} />}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {results.length > 0 && <ul className="recognition-results" aria-label="识曲结果">{results.map(track =>
          <li key={track.url}>
            {track.cover ? <img src={track.cover} alt="" /> : <AudioLines size={32} />}
            <div className="recognition-track"><strong title={track.title}>{track.title}</strong><span title={track.artist}>{track.artist || '未知歌手'}</span>
              <div className="recognition-searches">
                {searchProviders.map(({ value, label }) => <button className="command" key={value}
                  onClick={() => onSearch(`${track.title} ${track.artist || ''}`.trim().slice(0, 200), value)}>
                  <Search size={13} />{label}
                </button>)}
              </div>
            </div>
          </li>)}</ul>}
        <p className="recognition-privacy">仅在开始后采集，不保存录音。音频指纹在本地生成，发送至网易云匹配。</p>
        <div className="form-actions">
          {busy ? <button className="command" onClick={() => { cancel(); setPhase('idle'); setSeconds(0); }}><Square size={14} />取消识别</button>
            : <button className="command primary" onClick={() => void start()}>{phase === 'idle' ? <AudioLines size={16} /> : <RefreshCcw size={15} />}{phase === 'idle' ? '开始识别' : '重新识别'}</button>}
        </div>
      </div>
    </section>
  </div>;
}
