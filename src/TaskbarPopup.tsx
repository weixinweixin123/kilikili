import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Music2, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { SeekBar } from './SeekBar';
import type { TaskbarPopupState, TaskbarRequest } from './types';
import './taskbar-popup.css';

const bridge = window.kilikiliTaskbar!;
const initial: TaskbarPopupState = { title: '', playing: false, available: false, canPrevious: false, canNext: false,
  locked: true, theme: 'light', volume: 0.75, muted: false, time: 0, duration: 0, audioReady: false, sourceKey: '' };

export function TaskbarPopup() {
  const [state, setState] = useState(initial);
  const [volumePreview, setVolumePreview] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [artFailed, setArtFailed] = useState(false);
  const volumeDragging = useRef(false);
  const volumeRequest = useRef(0);
  useEffect(() => {
    let active = true, received = false;
    const off = bridge.onState(next => { received = true; if (active) setState(next); });
    void bridge.snapshot().then(next => { if (active && !received) setState(next); }).catch(() => {});
    return () => { active = false; off(); bridge.interacting(false); };
  }, []);
  useEffect(() => {
    const cancel = () => { volumeDragging.current = false; setVolumePreview(null); bridge.interacting(false); };
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = state.theme; }, [state.theme]);
  useEffect(() => { setArtFailed(false); }, [state.cover]);
  useEffect(() => {
    if (!volumeDragging.current) setVolumePreview(null);
  }, [state.volume, state.muted]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(''), 2500);
    return () => clearTimeout(timer);
  }, [error]);
  async function request(action: TaskbarRequest['action'], value?: number | boolean) {
    try {
      const success = await bridge.request({ action, value, sourceKey: state.sourceKey });
      if (!success) setError('操作未完成');
      return success;
    } catch { setError('操作未完成'); return false; }
  }
  async function changeVolume(value: number) {
    const id = ++volumeRequest.current;
    setVolumePreview(value);
    const success = await request('volume', value);
    if (!success && id === volumeRequest.current) setVolumePreview(null);
  }
  function release() { bridge.interacting(false); }
  const volume = volumePreview ?? (state.muted ? 0 : state.volume ?? 0.75);
  return <main className="taskbar-popup" aria-label="任务栏播放控制"
    onPointerDown={() => bridge.interacting(true)} onPointerUp={release} onPointerCancel={release}
    onKeyDown={event => { if (event.key === 'Escape') bridge.hide(); }}>
    <header className="taskbar-popup-heading">
      <span className="taskbar-popup-brand">kilikili</span>
      <div>
        <button className="icon-button" aria-label="打开主窗口" title="打开主窗口" onClick={() => bridge.openMain()}><ArrowUpRight size={15} /></button>
        <button className="icon-button" aria-label="关闭悬浮窗" title="关闭悬浮窗" onClick={() => bridge.hide()}><X size={15} /></button>
      </div>
    </header>
    <section className="taskbar-popup-track">
      <div className="taskbar-popup-art">
        {state.cover && !artFailed
          ? <img src={state.cover} alt="" referrerPolicy="no-referrer" onError={() => setArtFailed(true)} />
          : <Music2 size={28} strokeWidth={1.4} />}
      </div>
      <div className="taskbar-popup-metadata">
        <strong title={state.title}>{state.title || '未选择歌曲'}</strong>
        <span title={state.artist}>{state.artist || (state.available ? state.playing ? '正在播放' : '已暂停' : 'kilikili')}</span>
      </div>
    </section>
    <SeekBar key={state.sourceKey || ''} time={state.time || 0} duration={state.duration || 0} displayDuration={state.duration || 0}
      disabled={!state.available || !state.duration || state.locked} onSeek={value => request('seek', value)} />
    <footer className="taskbar-popup-controls">
      <div className="taskbar-popup-transport">
        <button className="icon-button" aria-label="上一首" title="上一首" disabled={!state.canPrevious || state.locked}
          onClick={() => void request('previous')}><SkipBack size={17} /></button>
        <button className="play-button" aria-label={state.playing ? '暂停' : '播放'} title={state.playing ? '暂停' : '播放'}
          disabled={!state.available || state.locked} onClick={() => void request('toggle')}>
          {state.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
        </button>
        <button className="icon-button" aria-label="下一首" title="下一首" disabled={!state.canNext || state.locked}
          onClick={() => void request('next')}><SkipForward size={17} /></button>
      </div>
      <div className="taskbar-popup-volume">
        <button className="icon-button" aria-label={state.muted ? '取消静音' : '静音'} title={state.muted ? '取消静音' : '静音'}
          disabled={!state.audioReady} onClick={() => void request('mute', !state.muted)}>
          {state.muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
        <input aria-label="音量" type="range" min="0" max="1" step="0.01" value={volume} disabled={!state.audioReady}
          onPointerDown={event => {
            if (event.button !== 0) return;
            volumeDragging.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onChange={event => void changeVolume(Number(event.target.value))}
          onPointerUp={() => { volumeDragging.current = false; }}
          onPointerCancel={() => { volumeDragging.current = false; setVolumePreview(null); }}
          onLostPointerCapture={() => { volumeDragging.current = false; }}
          onBlur={() => { volumeDragging.current = false; setVolumePreview(null); }}
          style={{ '--progress': `${volume * 100}%` } as React.CSSProperties} />
        <output aria-label="音量百分比">{Math.round(volume * 100)}%</output>
      </div>
    </footer>
    {error && <span className="taskbar-popup-error" role="status">{error}</span>}
  </main>;
}
