import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, AudioLines, Clock3, Info, LoaderCircle,
  Maximize, Minus, Music2, PanelTop, Pause, Play, Plus,
  RectangleHorizontal, RefreshCcw, Repeat1, RotateCcw, Search,
  SkipBack, Volume2, VolumeX, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { KaraokeAudio } from './audio';
import { SingingRecorder } from './recorder.mjs';
import { RecordingPanel } from './RecordingPanel';
import { formatTime, isBilibiliUrl, songQuery } from '../shared/bilibili.mjs';
import type { Presentation, RecentTrack, SourceState } from './types';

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
  const recorder = useMemo(() => new SingingRecorder(), []);
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingOverlay, setRecordingOverlay] = useState(false);
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<SourceState>({ available: false });
  const [sourceOpen, setSourceOpen] = useState(false);
  const [recent, setRecent] = useState<RecentTrack[]>(() => bridge ? [] : readRecent());
  const [recentReady, setRecentReady] = useState(!bridge);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [time, setTime] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(0.75);
  const [muted, setMuted] = useState(false);
  const [audioSettingsReady, setAudioSettingsReady] = useState(!bridge);
  const [repeat, setRepeat] = useState(false);
  const [presentation, setPresentation] = useState<Presentation>('page');
  const [displayBusy, setDisplayBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<'about' | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const actionId = useRef(0);
  const duration = source.duration || 0;
  const title = source.title || '未选择视频';
  const displayTitle = source.title ? songQuery(title) || title : title;

  const inform = useCallback((message: string) => setNotice(message), []);
  const fail = (error: unknown) => inform(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败，请重试');

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.loadAudioSettings().then((settings) => {
      if (!active) return;
      setVolume(settings.volume);
      setMuted(settings.muted);
      setAudioSettingsReady(true);
    }).catch((error) => {
      if (active) fail(error);
    });
    return () => { active = false; };
  }, [inform]);

  useEffect(() => {
    if (audioSettingsReady && bridge) {
      void bridge.saveAudioSettings({ volume, muted }).catch(fail);
    }
  }, [volume, muted, audioSettingsReady]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.loadRecent().then((stored) => {
      if (!active) return;
      setRecent(stored ?? readRecent());
      setRecentReady(true);
    }).catch((error) => {
      if (!active) return;
      fail(error);
    });
    return () => { active = false; };
  }, [inform]);

  useEffect(() => {
    if (!recentReady) return;
    if (bridge) void bridge.saveRecent(recent).catch(fail);
    else {
      try { localStorage.setItem('shengban:recent', JSON.stringify(recent)); }
      catch { /* Browser preview history is optional. */ }
    }
  }, [recent, recentReady]);

  useEffect(() => {
    engine.onError = (message) => { void recorder.stop(); setProcessing(false); setPlaying(false); inform(message); };
    const off = bridge?.onState((state) => {
      setSource(state);
      setTime(state.time || 0);
      setPlaying(Boolean(state.available && !state.paused));
      engine.setRate(state.rate || 1);
      if (state.error) inform(state.error);
    });
    const offReset = bridge?.onReset(() => {
      actionId.current++;
      void recorder.stop();
      engine.stop();
      setProcessing(false);
      setPlaying(false);
      setBusy(false);
      setSource({ available: false });
      setPresentation('page');
    });
    const offPresentation = bridge?.onPresentation(setPresentation);
    return () => { off?.(); offReset?.(); offPresentation?.(); engine.stop(); };
  }, [engine, recorder, inform]);

  useEffect(() => {
    engine.setPitch(pitch);
  }, [engine, pitch]);

  useEffect(() => {
    engine.setVolume(muted ? 0 : volume);
  }, [engine, volume, muted]);

  useEffect(() => {
    if (audioSettingsReady && source.available) {
      void bridge?.control('volume', processing ? 1 : muted ? 0 : volume).catch(fail);
    }
    // Reapply the saved output level after navigation or a processing reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioSettingsReady, source.available, source.url, processing, volume, muted]);

  useEffect(() => {
    if (source.available) void bridge?.control('loop', repeat).catch(fail);
    // Source replacement needs the current repeat setting, not each timeline update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.available, source.url, repeat]);

  useEffect(() => {
    if (!recentReady || !source.available || !source.title || !source.url || !isBilibiliUrl(source.url)) return;
    const item = { title: source.title, url: source.url };
    setRecent((previous) => {
      const items = [item, ...previous.filter((r) => r.url !== item.url)].slice(0, 12);
      return items;
    });
  }, [source.available, source.title, source.url, recentReady]);

  useEffect(() => {
    if (!bridge || !stageRef.current) return;
    const update = () => {
      const rect = stageRef.current!.getBoundingClientRect();
      bridge.layout({ x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        sourceOpen && !modal && !recordingOverlay);
    };
    const observer = new ResizeObserver(update);
    observer.observe(stageRef.current);
    window.addEventListener('resize', update);
    update();
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [sourceOpen, modal, recordingOverlay, source.loaded, opening]);

  async function changePresentation(next: Presentation) {
    if (displayBusy) return;
    setDisplayBusy(true);
    try {
      if (bridge) setPresentation(await bridge.presentation(next));
    } catch (error) { fail(error); }
    finally { setDisplayBusy(false); }
  }

  async function openSource(text: string) {
    if (recordingActive) { inform('请先结束录音再切换歌曲'); return; }
    if (!bridge) { inform('B站播放和音频接入需要 Windows 桌面版'); return; }
    if (!text.trim()) { document.querySelector<HTMLInputElement>('#song-search')?.focus(); return; }
    actionId.current++;
    engine.stop();
    setProcessing(false); setPlaying(false); setTime(0);
    setSourceOpen(true);
    setSource({ available: false }); setOpening(true); setBusy(false);
    try { await bridge.open(text, true); }
    catch (error) { fail(error); }
    finally { setOpening(false); }
  }

  async function togglePlayback() {
    if (busy || recordingActive) return;
    if (!source.available) { inform('请先在 B站画面里选择一个伴奏视频'); return; }
    try { if (!await bridge!.control('toggle')) inform('播放未成功，请在 B站画面中点击播放'); }
    catch (error) { fail(error); }
  }

  async function toggleProcessing() {
    if (busy || recordingActive || !source.available) return;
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

  async function ensureRecordingBacking() {
    if (engine.processor) return;
    const id = ++actionId.current;
    setBusy(true);
    try {
      await engine.capture();
      if (id !== actionId.current) {
        engine.stop();
        throw new Error('伴奏页面已切换，请重新开始录音');
      }
      await bridge!.control('volume', 1);
      setProcessing(true);
    } catch (error) {
      engine.stop();
      setProcessing(false);
      throw error;
    } finally { setBusy(false); }
  }

  function changePitch(value: number) {
    setPitch(value);
    if (value !== 0 && source.available && !processing && !busy) void toggleProcessing();
  }

  async function seek(value: number) {
    if (recordingActive) return;
    try { await bridge?.control('seek', value); } catch (error) { fail(error); }
  }

  function changeVolume(next: number, nextMuted = false) {
    setVolume(next); setMuted(nextMuted);
  }

  const pitchLabel = pitch === 0 ? '原调' : `${pitch > 0 ? '+' : ''}${pitch}`;
  return <div className="app">
    <aside className="sidebar" aria-label="操作区">
      <div className="brand-row">
        <a className="brand" href="#" onClick={(e) => { e.preventDefault(); }}>
          <AudioLines size={29} strokeWidth={2.2} /><span>声伴</span>
        </a>
        <IconButton icon={Info} label="关于声伴" onClick={() => setModal('about')} />
      </div>
      <div className="sidebar-scroll">
        <form className="search-bar" onSubmit={(e) => { e.preventDefault(); void openSource(query); }}>
          <input id="song-search" aria-label="搜索B站伴奏" placeholder="歌名 / B站链接" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={500} />
          <button type="submit" className="search-submit" disabled={opening || recordingActive} aria-label="搜索" title="搜索">
            {opening ? <LoaderCircle size={18} className="spin" /> : <Search size={18} />}
          </button>
        </form>
        <section className="pitch-section" aria-label="升降调">
          <div className="section-heading"><h2>升降调</h2><IconButton icon={RotateCcw} label="恢复原调" disabled={pitch === 0} onClick={() => changePitch(0)} /></div>
          <div className="pitch-stepper">
            <IconButton icon={Minus} label="降低一个半音" disabled={pitch <= -12} onClick={() => changePitch(pitch - 1)} />
            <output className={`pitch-readout ${pitch === 0 ? 'original' : ''}`} aria-live="polite">{pitchLabel}</output>
            <IconButton icon={Plus} label="升高一个半音" disabled={pitch >= 12} onClick={() => changePitch(pitch + 1)} />
          </div>
          <input className="pitch-range" aria-label="伴奏半音" type="range" min="-12" max="12" step="1" value={pitch} onChange={(e) => changePitch(Number(e.target.value))} />
          <div className="range-labels"><span>-12</span><span>半音</span><span>+12</span></div>
          <div className="preset-row" role="group" aria-label="常用调号">{[-2, -1, 0, 1, 2].map((value) =>
            <button key={value} aria-pressed={pitch === value} onClick={() => changePitch(value)}>{value === 0 ? '原调' : `${value > 0 ? '+' : ''}${value}`}</button>)}</div>
          <div className="processing-row"><span>{busy ? '连接中' : '变调'}</span>
            <button className="toggle" role="switch" aria-label="变调处理" aria-checked={processing}
              disabled={busy || recordingActive || !source.available} onClick={() => void toggleProcessing()}><span /></button>
          </div>
        </section>

        <RecordingPanel engine={engine} recorder={recorder} source={source} title={displayTitle}
          busy={busy || opening || !audioSettingsReady} ensureBacking={ensureRecordingBacking}
          onActiveChange={setRecordingActive} onOverlayChange={setRecordingOverlay} inform={inform} />

        <section className="history-section" aria-label="最近播放">
          <div className="section-heading"><h2><Clock3 size={14} />最近</h2>
            {recent.length > 0 && <IconButton icon={X} label="清空播放记录" onClick={() => {
              setRecent([]);
              if (!bridge) try { localStorage.removeItem('shengban:recent'); } catch { /* Browser preview history is optional. */ }
            }} />}
          </div>
          <div className="recent-list">
            {recent.map((track) => <button className="recent-track" key={track.url} title={track.title} disabled={recordingActive} onClick={() => void openSource(track.url)}>
              <Music2 size={15} /><span>{songQuery(track.title) || track.title}</span><Play size={12} />
            </button>)}
            {!recent.length && <span className="history-empty">暂无记录</span>}
          </div>
        </section>
      </div>
      <div className="source-tools">
        <IconButton icon={ArrowLeft} label="B站返回上一页" disabled={!sourceOpen || recordingActive} onClick={() => void bridge?.back().catch(fail)} />
        <IconButton icon={RefreshCcw} label="刷新B站页面" disabled={!sourceOpen || recordingActive} onClick={() => void bridge?.reload().catch(fail)} />
        <span className="connection-dot" data-active={processing} title={processing ? '变调已连接' : '原声'} />
      </div>
    </aside>

    <main className="video-workspace" aria-label="视频区">
      <div className="stage" ref={stageRef}>
        <div className="empty-stage">
          {opening ? <LoaderCircle className="spin" size={32} /> : <AudioLines size={58} strokeWidth={1.2} />}
        </div>
      </div>
    </main>

    <footer className="transport">
      <div className="now-playing"><span className={`track-art ${playing ? 'is-playing' : ''}`}><Music2 size={20} /></span>
        <strong title={title}>{displayTitle}</strong>
      </div>
      <div className="playback-buttons">
        <IconButton icon={Repeat1} label={repeat ? '关闭单曲循环' : '单曲循环'} active={repeat} aria-pressed={repeat} disabled={recordingActive} onClick={() => setRepeat(!repeat)} />
        <IconButton icon={SkipBack} label="从头播放" disabled={!duration || recordingActive} onClick={() => void seek(0)} />
        <button className="play-button" title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'} disabled={busy || recordingActive || !source.available} onClick={() => void togglePlayback()}>
          {busy ? <LoaderCircle size={21} className="spin" /> : playing ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
        </button>
        <IconButton icon={RotateCcw} label="后退10秒" disabled={!duration || recordingActive} onClick={() => void seek(Math.max(0, time - 10))} />
      </div>
      <div className="progress-row"><time>{formatTime(time)}</time><input aria-label="播放进度" type="range" min="0" max={duration || 1} step="0.1" value={Math.min(time, duration || 1)} disabled={!duration || recordingActive}
        style={{ '--progress': `${duration ? time / duration * 100 : 0}%` } as React.CSSProperties}
        onChange={(e) => void seek(Number(e.target.value))} /><time>{formatTime(duration)}</time></div>
      <div className="volume-controls"><IconButton icon={muted ? VolumeX : Volume2} label={muted ? '取消静音' : '静音'} disabled={!audioSettingsReady} onClick={() => changeVolume(volume, !muted)} />
        <input aria-label="音量" type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} disabled={!audioSettingsReady} onChange={(e) => changeVolume(Number(e.target.value))} />
      </div>
      <div className="display-modes" role="group" aria-label="显示模式">
        <IconButton icon={PanelTop} label="网页模式" active={presentation === 'page'} aria-pressed={presentation === 'page'} disabled={displayBusy || !sourceOpen} onClick={() => void changePresentation('page')} />
        <IconButton icon={RectangleHorizontal} label="视频铺满（保留操作区）" active={presentation === 'stage'} aria-pressed={presentation === 'stage'} disabled={displayBusy || !source.available} onClick={() => void changePresentation('stage')} />
        <IconButton icon={Maximize} label="屏幕全屏" active={presentation === 'screen'} aria-pressed={presentation === 'screen'} disabled={displayBusy || !source.available} onClick={() => void changePresentation('screen')} />
      </div>
    </footer>

    {notice && <div className="toast" role="status"><span>{notice}</span><IconButton icon={X} label="关闭提示" onClick={() => setNotice('')} /></div>}
    {modal && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setModal(null); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading"><h2 id="modal-title">关于声伴</h2><IconButton icon={X} label="关闭" onClick={() => setModal(null)} /></div>
        <div className="about-content">
          <dl><dt>版本</dt><dd>0.1.0 · Windows</dd><dt>播放</dt><dd>B站官方网站</dd><dt>音频</dt><dd>SoundTouch · 本机处理</dd></dl>
          <p>不下载视频、不采集系统声音。搜索词发送至 B站，播放权限以平台为准。</p>
        </div>
      </section>
    </div>}
  </div>;
}
