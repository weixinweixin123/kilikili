import { useEffect, useRef, useState } from 'react';
import { ListPlus, Music2, Pause, Play, Power, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { SeekBar } from './SeekBar';
import { fontStack } from '../shared/fonts.mjs';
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
  const blankPress = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    let active = true, received = false;
    const off = bridge.onState(next => { received = true; if (active) setState(next); });
    void bridge.snapshot().then(next => { if (active && !received) setState(next); }).catch(() => {});
    return () => { active = false; off(); bridge.interacting(false); };
  }, []);
  useEffect(() => {
    const cancel = () => { volumeDragging.current = false; setVolumePreview(null); bridge.interacting(false); };
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') bridge.hide(); };
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', keydown);
    return () => { window.removeEventListener('blur', cancel); window.removeEventListener('keydown', keydown); };
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = state.theme; }, [state.theme]);
  useEffect(() => { document.documentElement.style.setProperty('--app-font-family', fontStack(state.fontFamily)); }, [state.fontFamily]);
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
  return <main className="taskbar-popup" aria-label="任务栏播放控制" tabIndex={0}
    onPointerDown={event => {
      bridge.interacting(true);
      blankPress.current = event.button === 0 && !(event.target as Element).closest('button,input,.progress-row,.taskbar-popup-volume')
        ? { x: event.clientX, y: event.clientY } : null;
    }}
    onPointerUp={release} onPointerCancel={() => { blankPress.current = null; release(); }}
    onClick={event => {
      const start = blankPress.current;
      blankPress.current = null;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5 &&
          !(event.target as Element).closest('button,input,.progress-row,.taskbar-popup-volume')) bridge.openMain();
    }}
    onKeyDown={event => {
      if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); bridge.openMain(); }
    }}>
    <header className="taskbar-popup-heading">
      <span className="taskbar-popup-brand">kilikili</span>
      <div className="taskbar-popup-heading-actions">
      <button className="command taskbar-popup-collect" aria-label="加入歌单" title="加入歌单"
        disabled={!state.canCollect || state.locked} onClick={() => void request('collect')}>
        <ListPlus size={14} />加入歌单
      </button>
      <button className="icon-button taskbar-popup-exit" aria-label="退出应用" title="退出 kilikili" onClick={() => bridge.closeApp()}>
        <Power size={14} />
      </button>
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
