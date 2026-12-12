import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { PlaybackClock } from '../shared/playback-clock';
import { AlignCenter, AlignLeft, ArrowLeft, CaseSensitive, Check, ChevronDown, ChevronUp, Copy, Heart, Languages,
  Image, ListPlus, LoaderCircle, LocateFixed, MessageCircle, MoreHorizontal, Music2, PanelLeft, Disc3, BookOpen, Type, Play, RefreshCcw, Search, X } from 'lucide-react';
import type { VideoTrack } from '../shared/library.mjs';
import type { NeteaseLyrics, Presentation } from './types';
import { activeLyricIndex, prepareLyrics } from '../shared/lyrics.mjs';
import { findLyricMatches, lyricCopyText, lyricStyles, normalizeLyricDisplay } from '../shared/lyric-display.mjs';
import { formatTime } from '../shared/bilibili.mjs';
import { useEventCallback } from './useEventCallback';
import './lyrics.css';

function readDisplay() {
  try { return normalizeLyricDisplay(JSON.parse(localStorage.getItem('kilikili:lyric-display') || 'null')); }
  catch { return normalizeLyricDisplay(null); }
}

const styleIcons = [PanelLeft, Image, Disc3, Type, BookOpen];

const LyricLines = memo(function LyricLines({ lines, current, canSeek, romanized, translation, matchSet, selectedMatch, onSeek }: {
  lines: ReturnType<typeof prepareLyrics>['lines']; current: number; canSeek: boolean;
  romanized: boolean; translation: boolean; matchSet: Set<number>; selectedMatch: number; onSeek(time: number): void;
}) {
  return <div className="lyrics-lines">{lines.map((line, index) =>
    <button key={index} className={`lyric-line ${current === index ? 'current' : ''} ${matchSet.has(index) ? 'search-match' : ''} ${selectedMatch === index ? 'selected-match' : ''}`}
      data-lyric-index={index} aria-current={current === index ? 'true' : undefined}
      aria-label={`跳转到 ${formatTime(line.time)}：${line.text || '间奏'}`} disabled={!canSeek}
      onClick={() => onSeek(line.time)}>
      <span>{line.text || '· · ·'}</span>
      {romanized && line.romanized && line.romanized !== line.text && <small className="lyric-romanized">{line.romanized}</small>}
      {translation && line.translation && line.translation !== line.text && <small>{line.translation}</small>}
      {canSeek && <span className="lyric-line-timeline" aria-hidden="true"><span className="lyric-line-rule" />
        <span className="lyric-line-time"><Play size={11} fill="currentColor" />{formatTime(line.time)}</span></span>}
    </button>)}</div>;
});

export function LyricsPage({ track, clock, canSeek, onSeek, onClose, onComments, favorite, actionsDisabled,
  onFavorite, onCollect, presentation, onPresentationChange }: {
  track: VideoTrack; clock: PlaybackClock; canSeek: boolean; onSeek(time: number): Promise<unknown>;
  onClose(): void; onComments(track: VideoTrack): void; favorite: boolean; actionsDisabled: boolean;
  onFavorite(): void; onCollect(): void; presentation: Presentation; onPresentationChange(value: Presentation): void;
}) {
  const [lyrics, setLyrics] = useState<NeteaseLyrics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [display, setDisplay] = useState(readDisplay);
  const [following, setFollowing] = useState(true);
  const [seeking, setSeeking] = useState(false);
  const [seekError, setSeekError] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matchPosition, setMatchPosition] = useState(0);
  const [copyState, setCopyState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [failedCover, setFailedCover] = useState('');
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const optionsTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const followingRef = useRef(following);
  followingRef.current = following;
  const interaction = useRef({ presentation, onPresentationChange, searchOpen, optionsOpen });
  interaction.current = { presentation, onPresentationChange, searchOpen, optionsOpen };
  const parsed = useMemo(() => prepareLyrics(lyrics || { original: '', translation: '', romanized: '' }), [lyrics]);
  const current = useSyncExternalStore(clock.subscribe, () => canSeek ? activeLyricIndex(parsed.lines, clock.read()) : -1);
  const matches = useMemo(() => findLyricMatches(parsed.lines, query), [parsed, query]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const selectedMatch = matches.length ? matches[matchPosition % matches.length] : -1;
  const hasTranslation = useMemo(() => parsed.lines.some(line => line.translation), [parsed]);
  const hasRomanized = useMemo(() => parsed.lines.some(line => line.romanized), [parsed]);
  const copyText = useMemo(() => lyricCopyText(parsed, display), [parsed, display]);
  const seekLine = useEventCallback(async (value: number) => {
    if (!canSeek || seeking) return;
    setSeeking(true); setSeekError('');
    try {
      if (await onSeek(value) === false) throw new Error('Seek was not accepted');
      followingRef.current = true;
      setFollowing(true); setSearchOpen(false); setQuery('');
      scrollToLine(activeLyricIndex(parsed.lines, value));
    } catch {
      setSeekError('跳转失败，请重试');
    } finally { setSeeking(false); }
  });
  function browse() {
    if (followingRef.current) list.current?.scrollTo({ top: list.current.scrollTop, behavior: 'instant' });
    followingRef.current = false;
    setFollowing(false);
  }
  useEffect(() => {
    try { localStorage.setItem('kilikili:lyric-display', JSON.stringify(display)); } catch { /* Optional visual preference. */ }
  }, [display]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }));
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('.comments-panel, .action-menu, .modal')) return;
      event.preventDefault();
      const state = interaction.current;
      if (state.optionsOpen) { setOptionsOpen(false); optionsTrigger.current?.focus(); }
      else if (state.searchOpen) { setSearchOpen(false); setQuery(''); }
      else if (state.presentation !== 'page') state.onPresentationChange(state.presentation === 'screen' ? 'stage' : 'page');
      else onClose();
    };
    window.addEventListener('keydown', escape);
    return () => {
      cancelAnimationFrame(frame); window.removeEventListener('keydown', escape);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [onClose]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    const bridge = window.shengban;
    if (!bridge) { setLoading(false); setError('请在桌面版中查看歌词'); return; }
    void (track.kind === 'qqmusic' ? bridge.qqMusicLyrics(track.url, revision > 0) : bridge.neteaseLyrics(track.url, revision > 0))
      .then(value => { if (active) setLyrics(value); })
      .catch(value => {
        if (active) setError(value instanceof Error
          ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '歌词加载失败，请重试');
      }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [track.url, track.kind, revision]);
  useEffect(() => {
    if (!optionsOpen) return;
    options.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (!options.current?.contains(event.target as Node) && !optionsTrigger.current?.contains(event.target as Node)) setOptionsOpen(false);
    };
    window.addEventListener('pointerdown', dismiss);
    return () => window.removeEventListener('pointerdown', dismiss);
  }, [optionsOpen]);
  useEffect(() => { if (searchOpen) searchInput.current?.focus({ preventScroll: true }); }, [searchOpen]);
  useEffect(() => {
    if (copyState === 'idle' || copyState === 'busy') return;
    const timer = setTimeout(() => setCopyState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [copyState]);
  function scrollToLine(index: number) {
    const container = list.current, row = container?.querySelector<HTMLElement>(`[data-lyric-index="${index}"]`);
    if (!container || !row) return;
    container.scrollTo({ top: container.scrollTop + row.getBoundingClientRect().top - container.getBoundingClientRect().top
      - Math.max(0, (container.clientHeight - row.offsetHeight) / 2), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  useEffect(() => {
    if (following && current >= 0 && !loading) scrollToLine(current);
  }, [current, following, loading, display, presentation]);
  useEffect(() => {
    if (searchOpen && query.trim() && selectedMatch >= 0) scrollToLine(selectedMatch);
  }, [selectedMatch, query, searchOpen]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (following && current >= 0) scrollToLine(current);
    });
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, [following, current]);
  function navigateMatch(direction: number) {
    if (matches.length) setMatchPosition(value => (value + direction + matches.length) % matches.length);
  }
  async function copy() {
    if (!copyText || copyState === 'busy') return;
    setCopyState('busy');
    try {
      if (window.shengban) await window.shengban.copyLyrics(copyText);
      else await navigator.clipboard.writeText(copyText);
      setCopyState('done');
    } catch { setCopyState('error'); }
  }
  const hasCover = Boolean(track.cover && failedCover !== track.cover);
  const hasTimedLyrics = Boolean(parsed.lines.length && !lyrics?.instrumental && !loading && !error);
  const artwork = hasCover
    ? <img src={track.cover} alt={`${track.title} 封面`} draggable={false} referrerPolicy="no-referrer" onError={() => setFailedCover(track.cover || '')} />
    : <Music2 size={64} strokeWidth={1} />;
  const songActions = <>
    <button className={`lyrics-song-action ${favorite ? 'active' : ''}`} aria-label={favorite ? '歌词页取消喜欢' : '歌词页喜欢歌曲'}
      aria-pressed={favorite} disabled={actionsDisabled} onClick={onFavorite} title={favorite ? '取消喜欢' : '喜欢歌曲'}>
      <Heart size={18} fill={favorite ? 'currentColor' : 'none'} /><span>{favorite ? '已喜欢' : '喜欢'}</span>
    </button>
    <button className="lyrics-song-action" aria-label="歌词页加入歌单" title="加入歌单" disabled={actionsDisabled} onClick={onCollect}><ListPlus size={18} /><span>加入歌单</span></button>
    {(track.kind === 'netease' || track.kind === 'qqmusic') && <button className="lyrics-song-action"
      aria-label={track.kind === 'netease' ? '查看网易云评论' : '查看 QQ 音乐评论'}
      title={track.kind === 'netease' ? '网易云评论' : 'QQ 音乐评论'} onClick={() => onComments(track)}><MessageCircle size={18} /><span>评论</span></button>}
  </>;
  const lyricsLabel = track.kind === 'qqmusic' ? 'QQ 音乐歌词' : '网易云歌词';
  return <section className="lyrics-page" data-style={display.style} data-presentation={presentation} aria-label={lyricsLabel} ref={panel}
    style={{ '--lyric-size': `${display.size / 16}rem` } as CSSProperties}>
    {display.style === 'immersive' && hasCover && <div className="lyrics-ambient" aria-hidden="true">
      <img src={track.cover} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setFailedCover(track.cover || '')} />
    </div>}
    <header className="lyrics-heading">
      <button className="icon-button" title="返回歌曲列表" aria-label="关闭歌词" onClick={onClose}><ArrowLeft size={18} /></button>
      <div className="lyrics-title"><h1 title={track.title}>{track.title}</h1><p title={track.artist}>{track.artist || '网易云音乐'}</p></div>
      <div className="lyrics-actions">
        <button ref={optionsTrigger} className={`icon-button ${optionsOpen ? 'active' : ''}`} title="歌词选项"
          aria-label="歌词选项" aria-expanded={optionsOpen} aria-controls="lyric-display-options" aria-haspopup="dialog"
          onClick={() => { setOptionsOpen(value => !value); setSearchOpen(false); setQuery(''); }}><MoreHorizontal size={20} /></button>
      </div>
    </header>
    {optionsOpen && <div ref={options} className="lyrics-display-options" id="lyric-display-options" role="dialog" aria-label="歌词选项"
      onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const controls = [...options.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
        const next = controls.indexOf(document.activeElement as HTMLElement) + (event.shiftKey ? -1 : 1);
        if (next < 0 || next >= controls.length) { event.preventDefault(); setOptionsOpen(false); optionsTrigger.current?.focus(); }
      }}>
      <div className="lyrics-options-heading"><strong>歌词选项</strong>
        <button className="icon-button" aria-label="关闭歌词选项" title="关闭" onClick={() => { setOptionsOpen(false); optionsTrigger.current?.focus(); }}><X size={16} /></button>
      </div>
      <div className="lyrics-style-control">
        <span>选择风格</span>
        <div className="lyrics-style-grid" role="group" aria-label="歌词风格">
          {lyricStyles.map((style, index) => {
            const Icon = styleIcons[index];
            return <button key={style.id} className={`lyrics-style-card ${display.style === style.id ? 'active' : ''}`}
              data-swatch={style.id} aria-label={`${style.name}歌词风格`} title={style.detail}
              aria-pressed={display.style === style.id} onClick={() => setDisplay(value => ({ ...value, style: style.id }))}>
              <span className="lyrics-style-swatch"><Icon size={20} />{display.style === style.id && <Check size={12} />}</span>
              <span>{style.name}</span>
            </button>;
          })}
        </div>
      </div>
      <div className="lyrics-language-controls" role="group" aria-label="歌词语言">
        <button className={`lyrics-option-command ${display.translation ? 'active' : ''}`} title="翻译" aria-label="显示歌词翻译"
          disabled={!hasTranslation} aria-pressed={display.translation}
          onClick={() => setDisplay(value => ({ ...value, translation: !value.translation }))}><Languages size={17} /><span>翻译</span>{display.translation && <Check size={15} />}</button>
        <button className={`lyrics-option-command ${display.romanized ? 'active' : ''}`} title="罗马音" aria-label="显示歌词罗马音"
          disabled={!hasRomanized} aria-pressed={display.romanized}
          onClick={() => setDisplay(value => ({ ...value, romanized: !value.romanized }))}><CaseSensitive size={19} /><span>罗马音</span>{display.romanized && <Check size={15} />}</button>
      </div>
      <label className="lyrics-size-control"><span>字号</span><input type="range" aria-label="歌词字号" min="18" max="36" step="2"
        value={display.size} onChange={event => setDisplay(value => ({ ...value, size: Number(event.target.value) }))} /><output>{display.size}</output></label>
      <div className="lyrics-alignment-control"><span>对齐</span><div className="settings-segmented" role="group" aria-label="歌词对齐方式">
        <button title="左对齐" aria-label="歌词左对齐" aria-pressed={display.alignment === 'left'} className={display.alignment === 'left' ? 'active' : ''}
          onClick={() => setDisplay(value => ({ ...value, alignment: 'left' }))}><AlignLeft size={17} /></button>
        <button title="居中" aria-label="歌词居中" aria-pressed={display.alignment === 'center'} className={display.alignment === 'center' ? 'active' : ''}
          onClick={() => setDisplay(value => ({ ...value, alignment: 'center' }))}><AlignCenter size={17} /></button>
      </div></div>
      <div className="lyrics-option-tools">
        <button className="lyrics-option-command" aria-label="搜索歌词" disabled={!parsed.lines.length || loading || Boolean(error)}
          onClick={() => { setSearchOpen(true); setQuery(''); setOptionsOpen(false); }}><Search size={17} /><span>搜索歌词</span></button>
        <button className="lyrics-option-command" aria-label="复制歌词" disabled={loading || Boolean(error) || !copyText || copyState === 'busy'}
          onClick={() => void copy()}>{copyState === 'done' ? <Check size={17} /> : <Copy size={17} />}
          <span>{copyState === 'done' ? '已复制' : copyState === 'error' ? '复制失败，重试' : '复制歌词'}</span></button>
        <button className="lyrics-option-command" aria-label={`刷新${lyricsLabel}`} disabled={loading}
          onClick={() => { setOptionsOpen(false); setRevision(value => value + 1); }}><RefreshCcw size={17} /><span>刷新歌词</span></button>
      </div>
    </div>}
    <div className="lyrics-body">
      <aside className="lyrics-artwork" aria-label="歌曲封面">
        <div className="lyrics-album-image">{artwork}</div>
        <div className="lyrics-artwork-caption"><strong>{track.title}</strong><p>{track.artist || '网易云音乐'}</p></div>
      </aside>
      <div className="lyrics-reader">
        {searchOpen && <div className="lyrics-searchbar">
          <Search size={15} />
          <input ref={searchInput} type="search" aria-label="搜索歌词文字" placeholder="搜索歌词" maxLength={100} value={query}
            onChange={event => { setQuery(event.target.value); setMatchPosition(0); if (event.target.value.trim()) browse(); }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); navigateMatch(event.shiftKey ? -1 : 1); } }} />
          <output aria-live="polite">{query.trim() ? matches.length ? `${matchPosition % matches.length + 1}/${matches.length}` : '无匹配' : ''}</output>
          <button className="icon-button" aria-label="上一处歌词匹配" title="上一处" disabled={!matches.length} onClick={() => navigateMatch(-1)}><ChevronUp size={16} /></button>
          <button className="icon-button" aria-label="下一处歌词匹配" title="下一处" disabled={!matches.length} onClick={() => navigateMatch(1)}><ChevronDown size={16} /></button>
          <button className="icon-button" aria-label="关闭歌词搜索" title="关闭搜索"
            onClick={() => { setSearchOpen(false); setQuery(''); }}><X size={16} /></button>
        </div>}
        <div className="lyrics-viewport">
        <div className="lyrics-scroll" ref={list} aria-busy={loading} tabIndex={0} aria-label="歌词正文"
          data-alignment={display.alignment} onWheel={browse} onTouchStart={browse}
          onPointerDown={event => { if (event.target === event.currentTarget) browse(); }}
          onKeyDown={event => { if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'Tab'].includes(event.key)) browse(); }}>
          {loading ? <div className="lyrics-empty" role="status"><LoaderCircle size={28} className="spin" /><p>正在读取歌词</p></div>
            : error ? <div className="lyrics-empty" role="alert"><Music2 size={32} /><p>{error}</p>
              <button className="command" onClick={() => setRevision(value => value + 1)}><RefreshCcw size={15} />重试</button></div>
            : lyrics?.instrumental ? <div className="lyrics-empty"><Music2 size={36} /><p>纯音乐，请欣赏</p></div>
            : parsed.lines.length ? <LyricLines lines={parsed.lines} current={current} canSeek={canSeek}
              romanized={display.romanized} translation={display.translation} matchSet={matchSet}
              selectedMatch={selectedMatch} onSeek={seekLine} />
            : parsed.plain ? <div className="lyrics-plain">{parsed.plain}</div>
            : <div className="lyrics-empty"><Music2 size={36} /><p>暂无歌词</p></div>}
        </div>
        </div>
        <div className="lyrics-reader-footer">
          <div className="lyrics-song-actions">{songActions}</div>
          {!following && canSeek && hasTimedLyrics && current >= 0 && <button className="icon-button lyrics-follow" title="定位当前歌词" aria-label="定位当前歌词"
            onClick={() => { followingRef.current = true; setFollowing(true); setSeekError(''); setSearchOpen(false); setQuery(''); scrollToLine(current); }}><LocateFixed size={17} /></button>}
        </div>
        {seekError && <button className="lyrics-seek-error" role="alert" onClick={() => setSeekError('')}>{seekError}</button>}
        {copyState === 'done' || copyState === 'error' ? <div className="lyrics-copy-status" role="status">
          {copyState === 'done' ? '歌词已复制' : '复制失败，请重试'}</div> : null}
      </div>
    </div>
  </section>;
}
