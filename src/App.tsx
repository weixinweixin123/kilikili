import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowUpRight, AudioLines, Check, ChevronRight, Clock3, Headphones,
  Library, LoaderCircle, Maximize2, Mic2, Minus, Music2, Pause, Play,
  Plus, Radio, RefreshCcw, Repeat1, RotateCcw, Search, Settings2,
  SkipBack, SlidersHorizontal, Volume2, VolumeX, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { KaraokeAudio } from './audio';
import { createLyrics, demoLyrics } from './lyrics';
import { Waveform } from './Waveform';
import { formatTime, isBilibiliUrl, rankLyrics, songQuery } from '../shared/bilibili.mjs';
import type { LyricRecord, RecentTrack, SourceState } from './types';

const bridge = window.shengban;
const readRecent = (): RecentTrack[] => {
  try {
    const value = JSON.parse(localStorage.getItem('shengban:recent') || '[]');
    return Array.isArray(value) ? value.filter((r) => r && typeof r.title === 'string' && isBilibiliUrl(r.url) && new URL(r.url).pathname.startsWith('/video/')).slice(0, 12) : [];
  } catch { return []; }
};

function IconButton({ icon: Icon, label, active, className = '', ...props }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; active?: boolean }) {
  return <button type="button" className={`icon-button ${active ? 'active' : ''} ${className}`}
    title={label} aria-label={label} {...props}><Icon size={18} strokeWidth={1.7} /></button>;
}

export function App() {
  const engine = useMemo(() => new KaraokeAudio(), []);
  const [mode, setMode] = useState<'demo' | 'bilibili'>('bilibili');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<SourceState>({ available: false });
  const [sourceOpen, setSourceOpen] = useState(false);
  const [view, setView] = useState<'lyrics' | 'video'>('video');
  const [recent, setRecent] = useState<RecentTrack[]>(readRecent);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [time, setTime] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(0.75);
  const [muted, setMuted] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [offset, setOffset] = useState(0);
  const [focus, setFocus] = useState(false);
  const [notice, setNotice] = useState('');
  const [lyricText, setLyricText] = useState('');
  const [lyricLabel, setLyricLabel] = useState('');
  const [lyricStatus, setLyricStatus] = useState('等待选择视频');
  const [lyricQuery, setLyricQuery] = useState('');
  const [lyricResults, setLyricResults] = useState<LyricRecord[]>([]);
  const [lyricsBusy, setLyricsBusy] = useState(false);
  const [modal, setModal] = useState<'lyrics' | 'about' | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const lyricsRef = useRef<HTMLDivElement>(null);
  const actionId = useRef(0);
  const lyricsRequest = useRef(0);
  const repeatRef = useRef(repeat);
  repeatRef.current = repeat;
  const duration = mode === 'demo' ? 64 : source.duration || 0;
  const title = mode === 'demo' ? '晚风来信' : source.title || '选择一首 B站伴奏';
  const lyrics = useMemo(() => createLyrics(lyricText), [lyricText]);
  lyrics.runner.timeUpdate(Math.max(0, time + offset));
  const activeLine = lyrics.runner.curIndex();

  const inform = useCallback((message: string) => setNotice(message), []);
  const fail = (error: unknown) => inform(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败，请重试');

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    engine.onStop = () => {
      setPlaying(false);
      setTime(64);
      if (repeatRef.current && modeRef.current === 'demo') {
        void engine.playDemo(0).then(() => { setTime(0); setPlaying(true); }).catch((e) => inform(String(e)));
      }
    };
    engine.onError = (message) => { setProcessing(false); setPlaying(false); inform(message); };
    const timer = setInterval(() => {
      if (modeRef.current === 'demo') setTime(engine.time);
    }, 80);
    const off = bridge?.onState((state) => {
      setSource(state);
      if (modeRef.current === 'bilibili') {
        setTime(state.time || 0);
        setPlaying(Boolean(state.available && !state.paused));
        engine.setRate(state.rate || 1);
        if (state.error) inform(state.error);
      }
    });
    const offReset = bridge?.onReset(() => {
      actionId.current++;
      engine.stop();
      setProcessing(false);
      setPlaying(false);
      setBusy(false);
      setSource({ available: false });
    });
    return () => { clearInterval(timer); off?.(); offReset?.(); engine.stop(); };
  }, [engine, inform]);

  useEffect(() => {
    engine.setPitch(pitch);
  }, [engine, pitch]);

  useEffect(() => {
    engine.setVolume(muted ? 0 : volume);
  }, [engine, volume, muted]);

  useEffect(() => {
    if (mode === 'bilibili' && source.available) void bridge?.control('loop', repeat).catch(fail);
    // Source replacement needs the current repeat setting, not each timeline update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, source.available, source.url, repeat]);

  useEffect(() => {
    if (mode !== 'bilibili' || !source.available || !source.title || !source.url || !isBilibiliUrl(source.url)) return;
    const item = { title: source.title, url: source.url };
    setRecent((previous) => {
      const items = [item, ...previous.filter((r) => r.url !== item.url)].slice(0, 12);
      try { localStorage.setItem('shengban:recent', JSON.stringify(items)); } catch { /* Browsing history is optional. */ }
      return items;
    });
  }, [mode, source.available, source.title, source.url]);

  useEffect(() => {
    if (!bridge || !stageRef.current) return;
    const update = () => {
      const rect = stageRef.current!.getBoundingClientRect();
      bridge.layout({ x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        mode === 'bilibili' && view === 'video' && sourceOpen && !modal);
    };
    const observer = new ResizeObserver(update);
    observer.observe(stageRef.current);
    window.addEventListener('resize', update);
    update();
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [mode, view, sourceOpen, modal, focus, source.loaded, opening]);

  useEffect(() => {
    if (activeLine < 0 || view !== 'lyrics') return;
    const container = lyricsRef.current;
    const line = container?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
    if (container && line) container.scrollTo({
      top: line.offsetTop - container.clientHeight / 2 + line.clientHeight / 2,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [activeLine, view, lyricText]);

  const selectLyrics = (record: LyricRecord) => {
    setLyricText(record.syncedLyrics);
    setLyricLabel(`${record.trackName} · ${record.artistName}`);
    setLyricStatus('已匹配');
    setOffset(0);
    setModal(null);
    setView('lyrics');
  };

  const findLyrics = useCallback(async (text: string, seconds: number, automatic = false) => {
    const id = ++lyricsRequest.current;
    setLyricsBusy(true);
    setLyricStatus('匹配中');
    try {
      let records: LyricRecord[];
      if (bridge) records = await bridge.searchLyrics(text, seconds);
      else {
        const response = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ q: text.slice(0, 100) })}`, { signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error('歌词服务暂时不可用');
        records = rankLyrics(await response.json(), text, seconds);
      }
      if (id !== lyricsRequest.current) return;
      setLyricResults(records);
      if (automatic && records[0]?.confident) {
        setLyricText(records[0].syncedLyrics);
        setLyricLabel(`${records[0].trackName} · ${records[0].artistName}`);
        setLyricStatus('已匹配');
      } else setLyricStatus(records.length ? '待选版本' : '未找到同步歌词');
    } catch {
      if (id === lyricsRequest.current) {
        setLyricStatus('歌词服务不可用');
        setLyricResults([]);
        if (!automatic) inform('歌词服务连接失败，可以继续使用 B站视频中的歌词');
      }
    } finally {
      if (id === lyricsRequest.current) setLyricsBusy(false);
    }
  }, [inform]);

  useEffect(() => {
    if (mode !== 'bilibili' || !source.available || !source.title) return;
    const text = songQuery(source.title);
    setLyricQuery(text);
    setLyricText('');
    setLyricLabel('');
    setOffset(0);
    const timer = setTimeout(() => { if (text) void findLyrics(text, source.duration || 0, true); }, 1000);
    return () => { clearTimeout(timer); lyricsRequest.current++; setLyricsBusy(false); };
  }, [mode, source.title, source.duration, source.available, findLyrics]);

  async function openSource(text: string) {
    if (!bridge) { inform('B站内置播放和音频接入需要 Windows 桌面版；当前是浏览器试听'); return; }
    if (!text.trim()) { document.querySelector<HTMLInputElement>('#song-search')?.focus(); return; }
    actionId.current++;
    lyricsRequest.current++;
    engine.stop();
    setProcessing(false); setPlaying(false); setTime(0); setOffset(0);
    setMode('bilibili'); setView('video'); setSourceOpen(true);
    setLyricText(''); setLyricResults([]); setLyricStatus('等待选择视频');
    setSource({ available: false }); setOpening(true); setBusy(false);
    try { await bridge.open(text, true); }
    catch (error) { fail(error); }
    finally { setOpening(false); }
  }

  function chooseDemo() {
    actionId.current++;
    lyricsRequest.current++;
    engine.stop(); engine.seekDemo(0);
    if (mode === 'bilibili' && source.available && source.paused === false) void bridge?.control('toggle').catch(() => {});
    setMode('demo'); setView('lyrics'); setPlaying(false); setProcessing(false);
    setTime(0); setOffset(0); setLyricText(demoLyrics); setLyricLabel('原创试听歌词'); setLyricStatus('已同步');
    setPitch(0);
  }

  async function togglePlayback() {
    if (busy) return;
    if (mode === 'bilibili') {
      if (!source.available) { inform('请先在 B站画面里选择一个伴奏视频'); return; }
      try { if (!await bridge!.control('toggle')) inform('播放未成功，请在 B站画面中点击播放'); }
      catch (error) { fail(error); }
      return;
    }
    if (playing) { engine.pauseDemo(); setPlaying(false); return; }
    setBusy(true);
    const id = ++actionId.current;
    try {
      await engine.playDemo(time >= 64 ? 0 : time);
      if (id !== actionId.current) { engine.stop(); return; }
      setPlaying(true);
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  async function toggleProcessing() {
    if (busy || mode === 'demo') return;
    setBusy(true);
    const id = ++actionId.current;
    try {
      if (processing) {
        await bridge!.control('volume', muted ? 0 : volume);
        engine.stop(); setProcessing(false);
      } else {
        await engine.capture();
        if (id !== actionId.current) { engine.stop(); return; }
        await bridge!.control('volume', 1);
        setProcessing(true);
      }
    } catch (error) { engine.stop(); setProcessing(false); fail(error); }
    finally { setBusy(false); }
  }

  function changePitch(value: number) {
    setPitch(value);
    if (value !== 0 && mode === 'bilibili' && source.available && !processing && !busy) void toggleProcessing();
  }

  async function seek(value: number) {
    if (mode === 'demo') {
      if (playing) {
        try { await engine.playDemo(Math.min(63.99, value)); } catch (error) { fail(error); }
      } else engine.seekDemo(value);
      setTime(value);
    } else {
      try { await bridge?.control('seek', value); } catch (error) { fail(error); }
    }
  }

  function changeVolume(next: number, nextMuted = false) {
    setVolume(next); setMuted(nextMuted);
    if (mode === 'bilibili' && !processing) void bridge?.control('volume', nextMuted ? 0 : next).catch(fail);
  }

  const signalActive = playing && (mode === 'demo' || processing);
  const pitchLabel = pitch === 0 ? '原调' : `${pitch > 0 ? '+' : ''}${pitch}`;
  const currentStatus = mode === 'demo' ? '原创试听' : processing ? '变调已连接' : source.available ? 'B站原声' : opening ? '正在打开 B站' : '等待选择伴奏';

  return <div className={`app ${focus ? 'focus-mode' : ''}`}>
    <header className="header">
      <a className="brand" href="#" onClick={(e) => { e.preventDefault(); setFocus(false); }}>
        <span className="brand-mark"><AudioLines size={26} strokeWidth={2} /></span>
        <span>声伴<span className="brand-caption">BILIBILI KARAOKE</span></span>
      </a>
      <form className="search-bar" onSubmit={(e) => { e.preventDefault(); void openSource(query); }}>
        <Search size={19} />
        <input id="song-search" aria-label="搜索B站伴奏" placeholder="搜歌名、歌手，或粘贴 B站视频链接" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={500} />
        <button type="submit" className="search-submit" disabled={opening} aria-label="搜索" title="搜索">
          {opening ? <LoaderCircle size={18} className="spin" /> : <ArrowUpRight size={19} />}
        </button>
      </form>
      <div className="header-actions"><span className="source-badge"><Radio size={14} /> B站伴奏</span>
        <IconButton icon={Settings2} label="关于声伴" onClick={() => setModal('about')} />
      </div>
    </header>

    <div className="workspace">
      <aside className="sidebar">
        <div className="section-label">我的练歌台</div>
        <button className={`nav-item ${mode === 'bilibili' ? 'selected' : ''}`} onClick={() => void openSource(query || '伴奏 动态歌词')}>
          <Library size={18} /><span>B站伴奏</span><ChevronRight size={15} />
        </button>
        <button className={`nav-item ${mode === 'demo' ? 'selected' : ''}`} onClick={chooseDemo}>
          <Headphones size={18} /><span>原创试听</span><span className="tiny-label">DEMO</span>
        </button>
        <div className="sidebar-divider" />
        <div className="section-label recent-label"><Clock3 size={14} /> 最近播放
          {recent.length > 0 && <button title="清空播放记录" aria-label="清空播放记录" className="clear-history" onClick={() => { setRecent([]); try { localStorage.removeItem('shengban:recent'); } catch { /* Optional history. */ } }}><X size={13} /></button>}
        </div>
        <div className="recent-list">
          {recent.map((track) => <button className="recent-track" key={track.url} title={track.title} onClick={() => void openSource(track.url)}>
            <span className="track-icon"><Music2 size={16} /></span><span>{track.title}</span><Play size={12} />
          </button>)}
          {!recent.length && <div className="history-empty"><Music2 size={24} strokeWidth={1.1} /><span>还没有练唱记录</span></div>}
        </div>
        <div className="sidebar-bottom"><span className="privacy-dot" /> 本机音频处理 <span>v0.1</span></div>
      </aside>

      <main className="main">
        <div className="stage-heading">
          <div className="eyebrow"><span className={`status-dot ${playing ? 'live' : ''}`} /> {currentStatus}</div>
          <h1 title={title}>{mode === 'demo' ? title : songQuery(title) || title}</h1>
          <div className="track-subtitle">{mode === 'demo' ? '声伴 · 原创钢琴试听' : source.available ? source.artist || 'BILIBILI · 在线伴奏' : 'BILIBILI · 在线伴奏'}</div>
        </div>
        <div className="stage-toolbar">
          <div className="view-tabs" role="tablist" aria-label="练唱视图">
            <button role="tab" aria-selected={view === 'lyrics'} onClick={() => setView('lyrics')}><Mic2 size={15} /> 同步歌词</button>
            <button role="tab" aria-selected={view === 'video'} onClick={() => setView('video')}><Radio size={15} /> B站画面</button>
          </div>
          <div className="stage-tools">
            {view === 'video' && mode === 'bilibili' && <><IconButton icon={ArrowLeft} label="B站返回上一页" onClick={() => void bridge?.back().catch(fail)} /><IconButton icon={RefreshCcw} label="刷新B站页面" onClick={() => void bridge?.reload().catch(fail)} /></>}
            <IconButton icon={Maximize2} active={focus} label={focus ? '退出专注模式' : '专注模式'} onClick={() => setFocus(!focus)} />
          </div>
        </div>

        <div className={`stage ${view === 'video' ? 'video-stage' : ''}`} ref={stageRef}>
          {view === 'lyrics' ? <>
            {lyrics.lines.length ? <div className="lyrics-scroller" ref={lyricsRef}>
              <div className="lyrics-spacer" />
              {lyrics.lines.map((line, index) => <button key={`${index}:${line.timestamp}`} data-line={index}
                className={`lyric-line ${index === activeLine ? 'current' : index < activeLine ? 'past' : ''}`}
                onClick={() => void seek(Math.max(0, line.timestamp - offset))}
                title={`跳至 ${formatTime(Math.max(0, line.timestamp - offset))}`}>
                {index === activeLine && <span className="lyric-indicator" />}{line.content}
              </button>)}
              <div className="lyrics-spacer" />
            </div> : <div className="empty-stage">
              <AudioLines size={52} strokeWidth={1} />
              <h2>{lyricsBusy ? '正在匹配歌词' : '暂未匹配到同步歌词'}</h2>
              <span className="empty-status">{lyricStatus}</span>
              <div className="empty-actions">
                <button className="primary-button" onClick={() => setView('video')}><Radio size={16} /> 查看 B站画面</button>
                <button className="text-button" onClick={() => { setLyricQuery(songQuery(title)); setModal('lyrics'); }}>选择歌词版本 <ChevronRight size={15} /></button>
              </div>
            </div>}
            <div className="lyric-footer"><span><span className="small-dot" /> {lyricStatus}</span>
              <button className="text-button" onClick={() => { setLyricQuery(mode === 'demo' ? '晚风来信' : songQuery(title)); setModal('lyrics'); }}><SlidersHorizontal size={13} /> 歌词匹配</button>
            </div>
          </> : <div className="empty-stage">
            <Radio size={48} strokeWidth={1} />
            <h2>{opening ? '正在打开 B站' : mode === 'bilibili' && bridge ? 'B站播放页面' : '找一首想唱的歌'}</h2>
            {opening ? <LoaderCircle className="spin" size={20} /> : <button className="primary-button" onClick={() => void openSource(query || '伴奏 动态歌词')}><Search size={16} /> 搜索 B站伴奏</button>}
          </div>}
        </div>
        <div className="stage-bottom"><span><Headphones size={14} /> {mode === 'demo' ? '本机试听' : 'B站在线播放'}</span>
          <span>{lyricLabel || (source.available ? '视频歌词可在 B站画面查看' : '等待播放')}</span>
        </div>
      </main>

      <aside className="inspector">
        <div className="inspector-heading"><SlidersHorizontal size={17} /><h2>调音台</h2></div>
        <section className="pitch-section">
          <div className="control-heading"><span>伴奏升降调</span><IconButton icon={RotateCcw} label="恢复原调" disabled={pitch === 0} onClick={() => changePitch(0)} /></div>
          <div className="pitch-readout"><span className={pitch === 0 ? 'original' : ''}>{pitchLabel}</span><span>半音</span></div>
          <div className="pitch-stepper">
            <IconButton icon={Minus} label="降低一个半音" disabled={pitch <= -12} onClick={() => changePitch(pitch - 1)} />
            <div className="pitch-ticks">{Array.from({ length: 13 }, (_, i) => <i key={i} className={(pitch === 0 && i === 6) || (pitch < 0 && i < 6 && i >= 6 + pitch / 2) || (pitch > 0 && i > 6 && i <= 6 + pitch / 2) ? 'lit' : ''} />)}</div>
            <IconButton icon={Plus} label="升高一个半音" disabled={pitch >= 12} onClick={() => changePitch(pitch + 1)} />
          </div>
          <input className="pitch-range" aria-label="伴奏半音" type="range" min="-12" max="12" step="1" value={pitch} onChange={(e) => changePitch(Number(e.target.value))} />
          <div className="range-labels"><span>−12</span><span>原调</span><span>+12</span></div>
          <div className="preset-row">{[-2, -1, 0, 1, 2].map((value) => <button key={value} aria-pressed={pitch === value} onClick={() => changePitch(value)}>{value === 0 ? '原调' : `${value > 0 ? '+' : ''}${value}`}</button>)}</div>
          <div className="processing-row"><span><span className={`small-dot ${processing || mode === 'demo' ? 'mint' : ''}`} /> 变调处理</span>
            <button className="toggle" role="switch" aria-label="变调处理" aria-checked={processing || mode === 'demo'}
              disabled={mode === 'demo' || busy || !source.available} onClick={() => void toggleProcessing()}><span /></button>
          </div>
          <div className="processing-state">{mode === 'demo' ? '试听已就绪' : busy ? '正在连接音频' : processing ? '已接入 B站音频' : '未接入 · 正在播放原声'}</div>
        </section>
        <section className="sync-section">
          <div className="control-heading"><span>歌词时间校准</span><IconButton icon={RotateCcw} label="重置歌词校准" disabled={offset === 0} onClick={() => setOffset(0)} /></div>
          <div className="offset-stepper">
            <IconButton icon={Minus} label="歌词延后0.5秒" disabled={offset <= -30} onClick={() => setOffset(Math.max(-30, Math.round((offset - 0.5) * 10) / 10))} />
            <span>{offset > 0 ? '+' : ''}{offset.toFixed(1)} <small>s</small></span>
            <IconButton icon={Plus} label="歌词提前0.5秒" disabled={offset >= 30} onClick={() => setOffset(Math.min(30, Math.round((offset + 0.5) * 10) / 10))} />
          </div>
          <div className="range-labels"><span>延后</span><span>提前</span></div>
        </section>
        <section className="signal-section"><div className="control-heading"><span>音频信号</span><span className={`signal-tag ${signalActive ? 'on' : ''}`}>{signalActive ? 'LIVE' : 'IDLE'}</span></div>
          <Waveform engine={engine} active={signalActive} />
          <div className="signal-caption"><span>STEREO</span><span>{engine.context ? `${engine.context.sampleRate / 1000} kHz` : '— kHz'}</span></div>
        </section>
        <div className="inspector-bottom"><Check size={13} /> 音频不上传</div>
      </aside>
    </div>

    <footer className="transport">
      <div className="now-playing">
        <div className={`track-art ${playing ? 'is-playing' : ''}`}><AudioLines size={24} strokeWidth={1.5} /></div>
        <div><strong title={title}>{mode === 'demo' ? title : songQuery(title) || title}</strong><span>{mode === 'demo' ? '声伴 · 原创试听' : 'B站伴奏'}</span></div>
      </div>
      <div className="playback">
        <div className="playback-buttons">
          <IconButton icon={Repeat1} label={repeat ? '关闭单曲循环' : '单曲循环'} active={repeat} onClick={() => setRepeat(!repeat)} />
          <IconButton icon={SkipBack} label="从头播放" disabled={!duration} onClick={() => void seek(0)} />
          <button className="play-button" title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'} disabled={busy || (mode === 'bilibili' && !source.available)} onClick={() => void togglePlayback()}>
            {busy ? <LoaderCircle size={22} className="spin" /> : playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
          </button>
          <IconButton icon={RotateCcw} label="后退10秒" disabled={!duration} onClick={() => void seek(Math.max(0, time - 10))} />
          <span className="pitch-chip">{pitch === 0 ? '原调' : `${pitch > 0 ? '+' : ''}${pitch} 调`}</span>
        </div>
        <div className="progress-row"><time>{formatTime(time)}</time><input aria-label="播放进度" type="range" min="0" max={duration || 1} step="0.1" value={Math.min(time, duration || 1)} disabled={!duration}
          style={{ '--progress': `${duration ? time / duration * 100 : 0}%` } as React.CSSProperties}
          onChange={(e) => void seek(Number(e.target.value))} /><time>{formatTime(duration)}</time></div>
      </div>
      <div className="volume-controls"><IconButton icon={muted ? VolumeX : Volume2} label={muted ? '取消静音' : '静音'} onClick={() => changeVolume(volume, !muted)} />
        <input aria-label="音量" type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} onChange={(e) => changeVolume(Number(e.target.value))} />
        <span>{Math.round((muted ? 0 : volume) * 100)}%</span>
      </div>
    </footer>

    {notice && <div className="toast" role="status"><span>{notice}</span><IconButton icon={X} label="关闭提示" onClick={() => setNotice('')} /></div>}
    {modal && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setModal(null); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading"><h2 id="modal-title">{modal === 'lyrics' ? '选择同步歌词' : '关于声伴'}</h2><IconButton icon={X} label="关闭" onClick={() => setModal(null)} /></div>
        {modal === 'lyrics' ? <>
          <form className="lyrics-search" onSubmit={(e) => { e.preventDefault(); if (lyricQuery.trim()) void findLyrics(lyricQuery.trim(), duration); }}>
            <Search size={17} /><input autoFocus aria-label="歌词歌名或歌手" value={lyricQuery} placeholder="歌名或歌手" onChange={(e) => setLyricQuery(e.target.value)} maxLength={100} />
            <button className="icon-button" title="搜索歌词" aria-label="搜索歌词" disabled={lyricsBusy} type="submit">{lyricsBusy ? <LoaderCircle size={18} className="spin" /> : <ArrowUpRight size={18} />}</button>
          </form>
          <div className="lyric-results">
            {mode === 'demo' && <button className="lyric-result" onClick={() => { setLyricText(demoLyrics); setLyricLabel('原创试听歌词'); setLyricStatus('已同步'); setOffset(0); setModal(null); }}><Music2 size={18} /><span><strong>晚风来信</strong><small>声伴 · 原创试听歌词</small></span><Check size={17} /></button>}
            {lyricResults.map((record) => <button className="lyric-result" key={record.id} onClick={() => selectLyrics(record)}>
              <Music2 size={18} /><span><strong>{record.trackName}</strong><small>{record.artistName} · {record.albumName}</small></span><time>{formatTime(record.duration)}</time><ChevronRight size={15} />
            </button>)}
            {!lyricResults.length && mode !== 'demo' && <div className="results-empty">{lyricsBusy ? '正在查询' : lyricStatus === '待选版本' ? '请输入歌名查询' : lyricStatus}</div>}
          </div>
          <div className="modal-footer">歌词来源：LRCLIB <span>{lyricResults.length} 个同步版本</span></div>
        </> : <div className="about-content"><div className="about-brand"><AudioLines size={30} /><strong>声伴</strong><span>0.1.0 · Windows</span></div>
          <dl><dt>播放来源</dt><dd>B站官方网站</dd><dt>同步歌词</dt><dd>LRCLIB / 视频内嵌歌词</dd><dt>音频处理</dt><dd>SoundTouch · 本机实时处理</dd><dt>音频接入</dt><dd>仅应用内 B站页面，不采集系统声音</dd></dl>
          <p>B站内容的登录、地区和播放权限以平台为准。不下载视频，不绕过付费或登录限制。搜索词会发送至 B站；歌词查询会发送歌名至 LRCLIB。</p>
          <p>当前版本不包含 AI 去人声、麦克风录音或演唱评分。</p>
        </div>}
      </section>
    </div>}
  </div>;
}
