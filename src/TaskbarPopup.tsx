import { applyTheme } from './theme';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, GripHorizontal, ListMusic, ListPlus, MicVocal, Music2, Pause, Pin, PinOff, Play, Power, SkipBack, SkipForward, SquareMinus, Volume2, VolumeX } from 'lucide-react';
import { useEventCallback } from './useEventCallback';
import { SeekBar } from './SeekBar';
import { OptionSelect } from './OptionSelect';
import { PlaybackModeSelect } from './PlaybackModeSelect';
import { TaskbarSpectrum } from './TaskbarSpectrum';
import { CoverWash, glowStyle } from './CoverWash';
import { defaultGlowStrength } from '../shared/cover-glow.mjs';
import { stepVolume, useRangeWheel } from './useRangeWheel';
import { resolveFont } from '../shared/fonts.mjs';
import { applyPopupFont } from './page-fonts';
import { activeLyricIndex, prepareLyrics } from '../shared/lyrics.mjs';
import { qqMusicPlaylistId } from '../shared/qqmusic.mjs';
import type { TaskbarPopupState, TaskbarPopupWidget, TaskbarRequest } from './types';
import './taskbar-popup.css';

const bridge = window.kilikiliTaskbar!;
const controls = 'button,input,.progress-row,.taskbar-popup-volume,.option-select,.taskbar-popup-widget';
const widgets = [
  { value: 'visualizer', label: '音乐动效', icon: AudioLines },
  { value: 'playlists', label: '歌单切换', icon: ListMusic },
  { value: 'lyrics', label: '歌词显示', icon: MicVocal },
  { value: 'none', label: '隐藏组件', icon: SquareMinus },
] as const;
const initial: TaskbarPopupState = { title: '', playing: false, available: false, canPrevious: false, canNext: false,
  locked: true, theme: 'light', accent: 'bilibili', wheelControls: true, coverGlow: true, coverGlowStrength: defaultGlowStrength,
  detached: false, widget: 'visualizer', visible: false,
  volume: 0.75, muted: false, time: 0, duration: 0, audioReady: false, sourceKey: '' };

function TaskbarLyrics({ sourceKey, songId, time, visible }: { sourceKey: string; songId: string; time: number; visible: boolean }) {
  const [lyrics, setLyrics] = useState<(ReturnType<typeof prepareLyrics> & { instrumental: boolean }) | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!visible || !sourceKey || !songId || lyrics) return;
    let active = true;
    setFailed(false);
    void bridge.loadLyrics(sourceKey, songId).then(value => {
      if (active) setLyrics({ ...prepareLyrics(value), instrumental: value.instrumental });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [visible, sourceKey, songId, lyrics]);

  let previous = '', current = '', translation = '', next = '', status = '';
  let line = -1;
  if (!songId || !sourceKey) status = sourceKey ? '暂无歌词' : '未选择歌曲';
  else if (failed) status = '歌词加载失败';
  else if (!lyrics) status = '正在加载歌词…';
  else if (lyrics.instrumental) status = '纯音乐';
  else if (lyrics.lines.length) {
    const index = activeLyricIndex(lyrics.lines, time);
    line = index;
    previous = lyrics.lines[index - 1]?.text || '';
    current = lyrics.lines[index]?.text || '';
    translation = lyrics.lines[index]?.translation || '';
    next = lyrics.lines[index + 1]?.text || '';
  } else if (lyrics.plain) current = lyrics.plain;
  else status = '暂无歌词';

  return <section className="taskbar-popup-widget taskbar-popup-lyrics" aria-label="歌词显示">
    {!status && <div key={line} className="taskbar-popup-lines">
      {previous && <p className="taskbar-popup-lyric-previous" title={previous}>{previous}</p>}
      {current && <p className="taskbar-popup-lyric-current" title={current}>{current}</p>}
      {translation && <p className="taskbar-popup-translation" title={translation}>{translation}</p>}
      {next && <p className="taskbar-popup-lyric-next" title={next}>{next}</p>}
    </div>}
    {status && <p className="taskbar-popup-lyric-status">{status}</p>}
  </section>;
}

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
    const offTime = bridge.onTime((sourceKey, time) => {
      if (active) setState(previous => previous.sourceKey === sourceKey ? { ...previous, time } : previous);
    });
    return () => { active = false; off(); offTime(); bridge.interacting(false); };
  }, []);
  useEffect(() => {
    const cancel = () => { volumeDragging.current = false; setVolumePreview(null); bridge.interacting(false); };
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) bridge.hide(); };
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', keydown);
    return () => { window.removeEventListener('blur', cancel); window.removeEventListener('keydown', keydown); };
  }, []);
  useLayoutEffect(() => applyTheme(state.theme, state.accent), [state.theme, state.accent]);
  const { fontFamily, fontScale, fontWeight, popupFont } = state;
  useEffect(() => applyPopupFont(resolveFont({ fontFamily, fontScale, fontWeight, pageFonts: { popup: popupFont } }, 'popup')),
    [fontFamily, fontScale, fontWeight, popupFont]);
  useEffect(() => { setArtFailed(false); }, [state.cover]);
  useEffect(() => {
    // Intermediate snapshots can arrive after another wheel step has already been submitted.
    if (!volumeDragging.current) {
      const applied = state.muted ? 0 : state.volume ?? 0.75;
      setVolumePreview(current => current === applied ? null : current);
    }
  }, [state.volume, state.muted]);
  useEffect(() => {
    if (volumePreview === null) return;
    const timer = setTimeout(() => setVolumePreview(null), 1500);
    return () => clearTimeout(timer);
  }, [volumePreview]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(''), 2500);
    return () => clearTimeout(timer);
  }, [error]);
  const request = useEventCallback(async (action: TaskbarRequest['action'], value?: TaskbarRequest['value']) => {
    try {
      const success = await bridge.request({ action, value, sourceKey: state.sourceKey });
      if (!success) setError('操作未完成');
      return success;
    } catch { setError('操作未完成'); return false; }
  });
  async function changePopup(apply: () => Promise<boolean>) {
    try {
      if (!await apply()) setError('操作未完成');
    } catch { setError('操作未完成'); }
  }
  async function changeVolume(value: number) {
    const id = ++volumeRequest.current;
    setVolumePreview(value);
    const success = await request('volume', value);
    if (!success && id === volumeRequest.current) setVolumePreview(null);
  }
  function release() { bridge.interacting(false); }
  const volume = volumePreview ?? (state.muted ? 0 : state.volume ?? 0.75);
  const volumeRange = useRangeWheel(state.wheelControls && Boolean(state.audioReady), direction => {
    if (volumeDragging.current) return;
    const next = stepVolume(volume, direction);
    if (next !== volume) void changeVolume(next);
  });
  const widget = state.widget ?? initial.widget;
  const playlistWidget = useMemo(() => widget === 'playlists' && <section className="taskbar-popup-widget taskbar-popup-playlists" aria-label="歌单切换">
      {state.playlists?.length ? state.playlists.map(list => {
        const active = list.id === state.playlistId;
        const qqMusic = Boolean(qqMusicPlaylistId(list.id));
        const provider = list.id.startsWith('netease:') ? '网易云' : qqMusic ? 'QQ 音乐' : '';
        const canPlay = list.count === undefined ? qqMusic : list.count > 0;
        return <button key={list.id} type="button" aria-pressed={active} title={provider ? `${provider} · ${list.name}` : list.name} disabled={!canPlay || state.locked && !state.loading}
          onClick={() => { if (!active || !state.available) void request('playlist', list.id); }}>
          {active ? <AudioLines size={14} aria-hidden="true" /> : <ListMusic size={14} aria-hidden="true" />}
          <span>{list.name}</span><small>{provider && <em>{provider}</em>}{list.count ?? '—'}</small>
        </button>;
      }) : <p>{state.playMode ? '没有可切换的歌单' : '切换到听歌模式后可使用歌单'}</p>}
    </section>,
    [widget, state.playlists, state.playlistId, state.playMode, state.available, state.loading, state.locked, request]);
  const pinLabel = state.detached ? '返回任务栏悬浮窗' : '脱离任务栏并置顶';
  return <main className="taskbar-popup" data-detached={state.detached} data-widget={widget}
    aria-label="任务栏播放控制" tabIndex={0}
    onPointerDown={event => {
      bridge.interacting(true);
      blankPress.current = event.button === 0 && !(event.target as Element).closest(controls)
        ? { x: event.clientX, y: event.clientY } : null;
    }}
    onPointerUp={release} onPointerCancel={() => { blankPress.current = null; release(); }}
    onClick={event => {
      const start = blankPress.current;
      blankPress.current = null;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5 &&
          !(event.target as Element).closest(controls)) bridge.openMain();
    }}
    onKeyDown={event => {
      if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) { event.preventDefault(); bridge.openMain(); }
    }}>
    {state.coverGlow && state.coverGlowStrength > 0 && state.cover && !artFailed &&
      <div className="taskbar-popup-ambient" aria-hidden="true" style={glowStyle(state.coverGlowStrength)}>
      <CoverWash cover={state.cover} />
    </div>}
    <div className="taskbar-popup-content" data-edge={state.visible && !state.detached ? state.motionEdge : undefined}
      data-leaving={state.fadingOut}>
    <header className="taskbar-popup-heading">
      <span className="taskbar-popup-brand">{state.detached && <GripHorizontal size={14} aria-hidden="true" />}<span className="taskbar-popup-wordmark" role="img" aria-label="kilikili" /></span>
      <div className="taskbar-popup-heading-actions">
        {state.playMode && <PlaybackModeSelect value={state.playMode} onChange={value => void request('playMode', value)} />}
        <OptionSelect<TaskbarPopupWidget> className="taskbar-popup-widget-select" label="显示组件" value={widget}
          options={widgets} iconOnly onChange={value => void changePopup(() => bridge.setWidget(value))} />
        <button className="icon-button" aria-label={pinLabel} title={pinLabel} aria-pressed={state.detached}
          onClick={() => void changePopup(() => bridge.setDetached(!state.detached))}>
          {state.detached ? <PinOff size={15} /> : <Pin size={15} />}
        </button>
        <button className="icon-button taskbar-popup-exit" aria-label="退出应用" title="退出 kilikili" onClick={() => bridge.closeApp()}>
          <Power size={14} />
        </button>
      </div>
    </header>
    <section className="taskbar-popup-track">
      <div className="taskbar-popup-art" key={state.cover}>
        {state.cover && !artFailed
          ? <img src={state.cover} alt="" referrerPolicy="no-referrer" onError={() => setArtFailed(true)} />
          : <Music2 size={28} strokeWidth={1.4} />}
      </div>
      <div className="taskbar-popup-metadata">
        <strong title={state.title}>{state.title || (state.loading ? '正在切换歌曲…' : '未选择歌曲')}</strong>
        <span title={state.artist}>{state.artist || (state.available ? state.playing ? '正在播放' : '已暂停' : 'kilikili')}</span>
      </div>
      <button className="icon-button taskbar-popup-collect" aria-label="加入歌单" title="加入歌单"
        disabled={!state.canCollect || state.locked} onClick={() => void request('collect')}><ListPlus size={17} /></button>
    </section>
    {(widget === 'visualizer' || state.progressSpectrum) && <TaskbarSpectrum start={bridge.startSpectrum}
      sourceKey={state.spectrumSourceKey} visible={state.visible && widget === 'visualizer'}
      widget={widget === 'visualizer'} publish={state.progressSpectrum ? bridge.publishLevels : undefined} />}
    {widget === 'lyrics' && (state.loading ? <div className="taskbar-popup-widget" />
      : <TaskbarLyrics key={JSON.stringify([state.sourceKey, state.lyricSongId])}
        sourceKey={state.sourceKey || ''} songId={state.lyricSongId || ''} time={(state.time ?? 0) + (state.lyricTimeOffset ?? 0)} visible={state.visible} />)}
    <SeekBar key={state.sourceKey || ''} time={state.time || 0} duration={state.duration || 0} displayDuration={state.duration || 0}
      disabled={!state.available || !state.duration || state.locked}
      wheelEnabled={state.wheelControls} onSeek={value => request('seek', value)} />
    <footer className="taskbar-popup-controls">
      <div className="taskbar-popup-transport">
        <button className="icon-button" aria-label="上一首" title="上一首" disabled={!state.canPrevious}
          onClick={() => void request('previous')}><SkipBack size={17} /></button>
        <button className="play-button" aria-label={state.playing ? '暂停' : '播放'} title={state.playing ? '暂停' : '播放'}
          disabled={!state.available || state.locked} onClick={() => void request('toggle')}>
          {state.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
        </button>
        <button className="icon-button" aria-label="下一首" title="下一首" disabled={!state.canNext}
          onClick={() => void request('next')}><SkipForward size={17} /></button>
      </div>
      <div className="taskbar-popup-volume">
        <button className="icon-button" aria-label={state.muted ? '取消静音' : '静音'} title={state.muted ? '取消静音' : '静音'}
          disabled={!state.audioReady} onClick={() => void request('mute', !state.muted)}>
          {state.muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
        <input ref={volumeRange} aria-label="音量" type="range" min="0" max="1" step="0.01" value={volume} disabled={!state.audioReady}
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
    {playlistWidget}
    </div>
    {error && <span className="taskbar-popup-error" role="status">{error}</span>}
  </main>;
}
