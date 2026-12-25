import { WheelInput } from './WheelInput';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type RefObject } from 'react';
import type { PlaybackClock } from '../shared/playback-clock';
import { AlignCenter, AlignLeft, ArrowLeft, CaseSensitive, Check, ChevronDown, ChevronUp, Copy, EyeOff, Heart, Languages,
  Image, ImagePlus, ListPlus, LoaderCircle, LocateFixed, MessageCircle, Music2, PanelLeft, Disc3, Type, Play, RefreshCcw, Search, X } from 'lucide-react';
import type { VideoTrack } from '../shared/library.mjs';
import { trackIdentity } from '../shared/library.mjs';
import { isInkTool, type StudyTool } from './InkToolbar';
import { stripPhraseMarks, studyLineRange } from '../shared/study-phrasing.mjs';
import type { NeteaseLyrics, Presentation, StudyRange } from './types';
import { activeLyricIndex, prepareLyrics } from '../shared/lyrics.mjs';
import { findLyricMatches, lyricCopyText, lyricLayouts, lyricStyles, normalizeLyricDisplay, type LyricLayout, type LyricStyle } from '../shared/lyric-display.mjs';
import type { LyricAppearance } from '../shared/lyric-appearance.mjs';
import { formatTime } from '../shared/bilibili.mjs';
import { useEventCallback } from './useEventCallback';
import './lyrics.css';
import { VinylPicker, VinylWaves } from './VinylEffects';
import { minVinylThickness, maxVinylThickness, type VinylEffect } from '../shared/vinyl-effects.mjs';
import { LyricStudyEditor, LyricStudyLines, type JapaneseReading, type StudyEntries, type StudyLine } from './LyricStudy';
import { useStudyPage } from './useStudyPage';
import { studyPrefix } from '../shared/study-sync.mjs';
import type { StudyLanguage, StudyVoice, StudyVoices } from '../shared/study-voices.mjs';
import { StudyWordLookup, type StudyWordSelection } from './StudyWordLookup';
import type { StudyEditMode, WordTarget } from './StudyAnnotations';
import { StudyPaper } from './StudyPaper';
import type { BottomBarAction, LyricBottomBarActions } from './bottom-bar-actions';
import { LyricBackdrop } from './PlaylistPresentation';
import { LyricBackgroundControls } from './LyricBackgroundControls';

function readDisplay() {
  try { return normalizeLyricDisplay(JSON.parse(localStorage.getItem('kilikili:lyric-display') || 'null')); }
  catch { return normalizeLyricDisplay(null); }
}

const styleIcons = { classic: PanelLeft, immersive: Image, vinyl: Disc3, focus: Type, custom: ImagePlus };
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
type BackgroundAdjustments = Pick<LyricAppearance, 'blur' | 'brightness' | 'shade'>;

interface LyricDisplayProps {
  canSeek: boolean;
  romanized: boolean;
  translation: boolean;
  onSeek(time: number): void;
}

const LyricLine = memo(function LyricLine({ line, index, active, matched, selected, canSeek, romanized, translation, onSeek }: LyricDisplayProps & {
  line: ReturnType<typeof prepareLyrics>['lines'][number]; index: number;
  active: boolean; matched: boolean; selected: boolean;
}) {
  const reading = romanized && line.romanized !== line.text ? line.romanized : '';
  const translated = translation && line.translation !== line.text ? line.translation : '';
  return <button className={`lyric-line ${active ? 'current' : ''} ${matched ? 'search-match' : ''} ${selected ? 'selected-match' : ''}`}
      data-lyric-index={index} aria-current={active ? 'true' : undefined}
      aria-label={`跳转到 ${formatTime(line.time)}：${line.text || '间奏'}`} disabled={!canSeek}
      onClick={() => onSeek(line.time)}>
      <span className="lyric-text">
        <span className="lyric-original">{line.text || '· · ·'}</span>
        {(reading || translated) && <span className="lyric-secondary">
          {reading && <small className="lyric-romanized">{reading}</small>}
          {translated && <small>{translated}</small>}
        </span>}
      </span>
      {canSeek && <span className="lyric-line-timeline" aria-hidden="true"><span className="lyric-line-rule" />
        <span className="lyric-line-time"><Play size={11} fill="currentColor" />{formatTime(line.time)}</span></span>}
    </button>;
});

const LyricLines = memo(function LyricLines({ lines, current, matchSet, selectedMatch, ...display }: LyricDisplayProps & {
  lines: ReturnType<typeof prepareLyrics>['lines']; current: number; matchSet: Set<number>; selectedMatch: number;
}) {
  return <div className="lyrics-lines">{lines.map((line, index) =>
    <LyricLine key={index} line={line} index={index} active={current === index} matched={matchSet.has(index)}
      selected={selectedMatch === index} {...display} />)}</div>;
});

export function LyricsPage({ track, clock, isCurrent, playing, vinylRotation, onVinylRotationChange,
  musicMotionStrength, onBottomBarActions, lyricOptionsButton, footerMenuButton, lyricLayout, onLyricLayoutChange, lyricAppearance, onLyricAppearanceChange, studyVoices, onStudyVoiceChange,
  vinylThickness, onVinylThicknessChange, vinylEffect, onVinylEffectChange, spectrumKey, onVinylSpectrum, canSeek, onSeek, onClose, onComments, favorite, actionsDisabled,
  onFavorite, onCollect, presentation, onPresentationChange, study, onStudyChange, onPlayLine, onStopLine, playingLine }: {
  musicMotionStrength: number;
  lyricLayout: LyricLayout; onLyricLayoutChange(value: LyricLayout): void;
  lyricAppearance: LyricAppearance; onLyricAppearanceChange(patch: Partial<LyricAppearance>): void;
  studyVoices: StudyVoices; onStudyVoiceChange(language: StudyLanguage, value: StudyVoice): void;
  onBottomBarActions(value: LyricBottomBarActions | null): void;
  lyricOptionsButton: RefObject<HTMLButtonElement | null>;
  footerMenuButton: RefObject<HTMLButtonElement | null>;
  vinylThickness: number; onVinylThicknessChange(thickness: number): void;
  vinylEffect: VinylEffect; onVinylEffectChange(effect: VinylEffect): void;
  spectrumKey: string; onVinylSpectrum(active: boolean): void;
  playing: boolean; vinylRotation: boolean; onVinylRotationChange(enabled: boolean): void;
  onPlayLine(range: StudyRange): Promise<boolean>; onStopLine(): void; playingLine?: number;
  study: boolean; onStudyChange(value: boolean): void;
  track: VideoTrack; clock: PlaybackClock; isCurrent: boolean; canSeek: boolean; onSeek(time: number): Promise<unknown>;
  onClose(): void; onComments(track: VideoTrack): void; favorite: boolean; actionsDisabled: boolean;
  onFavorite(): void; onCollect(): void; presentation: Presentation; onPresentationChange(value: Presentation): void;
}) {
  const [lyrics, setLyrics] = useState<NeteaseLyrics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [display, setDisplay] = useState(readDisplay);
  const [backgroundDraft, setBackgroundDraft] = useState<Partial<BackgroundAdjustments> | null>(null);
  const pendingBackground = useRef<Partial<BackgroundAdjustments> | null>(null);
  const setLyricBackdrop = useContext(LyricBackdrop);
  const lyricStyle = lyricAppearance.style ?? display.style;
  const activeStyle = lyricStyle === 'vinyl' && vinylEffect !== 'off' ? 'waves' : lyricStyle;
  const background = useMemo(() => ({ ...lyricAppearance, ...backgroundDraft }), [lyricAppearance, backgroundDraft]);
  useLayoutEffect(() => {
    if (activeStyle !== 'custom' || !setLyricBackdrop) return;
    setLyricBackdrop(background);
    return () => setLyricBackdrop(null);
  }, [activeStyle, background, setLyricBackdrop]);
  const changeAppearance = useEventCallback((patch: Partial<LyricAppearance>) => {
    const next = { ...pendingBackground.current, ...patch };
    if (pendingBackground.current) {
      pendingBackground.current = null;
      setBackgroundDraft(null);
    }
    onLyricAppearanceChange(next);
  });
  const commitBackground = useEventCallback(() => { if (pendingBackground.current) changeAppearance({}); });
  useEffect(() => {
    if (!backgroundDraft) return;
    const timer = setTimeout(commitBackground, 260);
    return () => clearTimeout(timer);
  }, [backgroundDraft, commitBackground]);
  useEffect(() => () => commitBackground(), [commitBackground]);
  function adjustBackground(key: keyof BackgroundAdjustments, value: number) {
    pendingBackground.current = { ...pendingBackground.current, [key]: value };
    setBackgroundDraft(pendingBackground.current);
  }
  function selectStyle(style: LyricStyle) {
    if (style === 'vinyl') onVinylEffectChange('off');
    changeAppearance({ style });
  }
  const [following, setFollowing] = useState(true);
  const [seeking, setSeeking] = useState(false);
  const [seekError, setSeekError] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matchPosition, setMatchPosition] = useState(0);
  const [copyState, setCopyState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [failedCover, setFailedCover] = useState('');
  const studyKey = studyPrefix + (trackIdentity(track) || track.url);
  const [tool, setTool] = useState<StudyTool>('read');
  const drawing = isInkTool(tool);
  const lineSequence = useRef(0);
  const [inkHidden, setInkHidden] = useState(false);
  const inkTools = useRef<HTMLDivElement>(null);
  const studyPage = useStudyPage(studyKey);
  const studyEntries = studyPage.entries;
  const studyReady = studyPage.status === 'ready' || studyPage.status === 'saveError';
  const [editing, setEditing] = useState<{ index: number; target?: WordTarget; mode?: StudyEditMode } | null>(null);
  const [readingRequested, setReadingRequested] = useState(false);
  const [readings, setReadings] = useState<JapaneseReading[]>([]);
  const lastReadingSource = useRef<string[]>([]);
  const [readingStatus, setReadingStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [wordSelection, setWordSelection] = useState<(StudyWordSelection & { sequence: number }) | null>(null);
  const wordSequence = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const followingRef = useRef(following);
  followingRef.current = following;
  const closeOptions = useCallback(() => {
    commitBackground();
    setOptionsOpen(false);
    (lyricOptionsButton.current ?? footerMenuButton.current)?.focus({ preventScroll: true });
  }, [commitBackground, lyricOptionsButton, footerMenuButton]);
  const interaction = useRef({ presentation, onPresentationChange, searchOpen, optionsOpen, tool, editing });
  interaction.current = { presentation, onPresentationChange, searchOpen, optionsOpen, tool, editing };
  const parsed = useMemo(() => prepareLyrics(lyrics || { original: '', translation: '', romanized: '' }), [lyrics]);
  const studyLines = useMemo<StudyLine[]>(() => {
    if (!study) return [];
    if (parsed.lines.length) return parsed.lines.map(line => ({
      ...line, id: JSON.stringify([Math.round(line.time * 1000), line.text]),
    }));
    const occurrences = new Map<string, number>();
    return parsed.plain.split('\n').map(line => line.trim()).filter(Boolean).map(text => {
      const occurrence = (occurrences.get(text) ?? 0) + 1;
      occurrences.set(text, occurrence);
      return { id: JSON.stringify([null, text, occurrence]), time: null, text, translation: '', romanized: '' };
    });
  }, [parsed, study]);
  const canStudy = useMemo(() => parsed.lines.length ? parsed.lines.some(line => line.text) : Boolean(parsed.plain.trim()), [parsed]);
  const readingSource = useMemo(() => studyLines.map(line =>
    stripPhraseMarks(studyEntries[line.id]?.original ?? line.text)), [studyEntries, studyLines]);
  const hasKana = useMemo(() => readingSource.some(text => kana.test(text)), [readingSource]);
  const studyIsJapanese = readingRequested || hasKana;
  const editedLine = editing && studyLines[editing.index];
  const current = useSyncExternalStore(clock.subscribe, () => canSeek ? activeLyricIndex(parsed.lines, clock.read()) : -1);
  const matches = useMemo(() => findLyricMatches(study ? studyLines : parsed.lines, query), [parsed, query, study, studyLines]);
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
  const playLine = useEventCallback(async (index: number) => {
    const line = studyLineRange(studyLines, index);
    if (!line) return;
    const id = ++lineSequence.current;
    browse();
    setWordSelection(null);
    setSeekError('');
    try {
      if (await onPlayLine(line)) return;
    } catch { /* Show the same retry guidance for a rejected stream. */ }
    if (lineSequence.current === id) setSeekError('无法试听这一句，请检查裁剪范围或重试');
  });
  useEffect(() => {
    if (study) return () => { lineSequence.current++; onStopLine(); };
  }, [study, onStopLine]);
  const savedEdit = useRef(false);
  function finishEdit() {
    if (!editing) return true;
    const form = list.current?.querySelector<HTMLFormElement>('.lyric-study-editor form');
    if (!form) return true;
    savedEdit.current = false;
    form.requestSubmit();
    if (!savedEdit.current) form.scrollIntoView({ block: 'nearest' });
    return savedEdit.current;
  }
  function chooseTool(next: StudyTool) {
    if (!finishEdit()) return;
    browse();
    setWordSelection(null);
    if (next !== 'read') setInkHidden(false);
    setTool(next);
  }
  const editLine = useEventCallback((index: number, target?: WordTarget, mode?: StudyEditMode) => {
    if (!studyReady || !finishEdit()) return;
    if (editing?.index === index && editing.target?.key === target?.key && editing.mode === mode) return;
    browse();
    setTool('read');
    setWordSelection(null);
    setEditing({ index, target, mode });
  });
  const selectWord = useEventCallback((selection: StudyWordSelection) => {
    browse();
    setWordSelection({ ...selection, sequence: ++wordSequence.current });
  });
  const closeWord = useEventCallback((restoreFocus?: boolean) => {
    if (restoreFocus) wordSelection?.anchor.focus({ preventScroll: true });
    setWordSelection(null);
  });
  const toggleStudy = useEventCallback(() => {
    if (!finishEdit()) return;
    onStudyChange(!study);
    setInkHidden(false);
    setTool('read');
    setWordSelection(null);
    setOptionsOpen(false);
    setSearchOpen(false);
    setQuery('');
  });
  const saveStudy = useEventCallback((line: StudyLine, entry: StudyEntries[string]) => {
    if (!studyReady) throw new Error('批注尚未读取');
    const next = { ...studyEntries, [line.id]: entry };
    if (!Object.keys(entry).length) delete next[line.id];
    studyPage.change({ entries: next });
    savedEdit.current = true;
    setEditing(null);
  });
  useEffect(() => {
    setReadingStatus('idle');
    if (!study || !studyIsJapanese || !studyLines.length || loading || error) {
      lastReadingSource.current = [];
      setReadings([]);
      return;
    }
    const previous = lastReadingSource.current;
    if (previous.length === readingSource.length && previous.every((text, index) => text === readingSource[index])) return;
    lastReadingSource.current = [];
    setReadings([]);
    const generate = window.shengban?.japaneseReadings;
    if (!generate) return;
    let active = true;
    setReadingStatus('loading');
    void generate(readingSource).then(value => {
      if (active) { lastReadingSource.current = readingSource; setReadings(value); setReadingStatus('idle'); }
    }).catch(() => {
      if (active) setReadingStatus('error');
    });
    return () => { active = false; };
  }, [study, studyIsJapanese, studyLines, readingSource, loading, error]);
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
      if (state.optionsOpen) closeOptions();
      else if (state.searchOpen) { setSearchOpen(false); setQuery(''); }
      else if (state.editing) setEditing(null);
      else if (state.tool !== 'read') setTool('read');
      else if (state.presentation !== 'page') state.onPresentationChange(state.presentation === 'screen' ? 'stage' : 'page');
      else onClose();
    };
    window.addEventListener('keydown', escape);
    return () => {
      cancelAnimationFrame(frame); window.removeEventListener('keydown', escape);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [onClose, closeOptions]);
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
      const target = event.target as Node;
      if (!options.current?.contains(target) && !lyricOptionsButton.current?.contains(target)) {
        commitBackground(); setOptionsOpen(false);
      }
    };
    window.addEventListener('pointerdown', dismiss);
    return () => window.removeEventListener('pointerdown', dismiss);
  }, [optionsOpen, commitBackground, lyricOptionsButton]);
  useEffect(() => { if (searchOpen) searchInput.current?.focus({ preventScroll: true }); }, [searchOpen]);
  useEffect(() => {
    if (copyState === 'idle' || copyState === 'busy') return;
    const timer = setTimeout(() => setCopyState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [copyState]);
  function scrollToLine(index: number) {
    const container = list.current, row = container?.querySelector<HTMLElement>(`[data-lyric-index="${index}"]`);
    if (!container || !row) return;
    // Scroll in layout coordinates so the 3D projection does not change the target position.
    const rowTop = row.offsetParent === container ? row.offsetTop
      : container.scrollTop + row.getBoundingClientRect().top - container.getBoundingClientRect().top;
    const anchor = container.dataset.layout === 'depth' ? .42 : .5;
    container.scrollTo({ top: rowTop - Math.max(0, (container.clientHeight - row.offsetHeight) * anchor),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  const toggleOptions = useEventCallback(() => {
    if (optionsOpen) { closeOptions(); return; }
    setOptionsOpen(true);
    setWordSelection(null);
    setSearchOpen(false);
    setQuery('');
  });
  useEffect(() => {
    if (following && current >= 0 && !loading) scrollToLine(current);
  }, [current, following, loading, display, activeStyle, lyricLayout, presentation, study, readings]);
  useEffect(() => {
    if (searchOpen && query.trim() && selectedMatch >= 0) scrollToLine(selectedMatch);
  }, [selectedMatch, query, searchOpen, lyricLayout]);
  const recenter = useEventCallback(() => {
    if (following && current >= 0) scrollToLine(current);
  });
  useEffect(() => {
    const observer = new ResizeObserver(recenter);
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, [recenter]);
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
  const canToggleInk = study && studyReady && !loading && !error && !lyrics?.instrumental && studyLines.length > 0 && studyPage.marks.length > 0;
  const showStudyAction = study || (!loading && !error && !lyrics?.instrumental && canStudy);
  useLayoutEffect(() => {
    const actions: BottomBarAction[] = [{ id: 'lyricOptions', run: toggleOptions, expanded: optionsOpen, dialog: true }];
    if (showStudyAction) actions.push({ id: 'lyricStudy', label: study ? '退出学唱模式' : '学唱模式', run: toggleStudy, pressed: study });
    if (canToggleInk) actions.push({ id: 'lyricInk', label: inkHidden ? '显示自由批注' : '隐藏自由批注',
      icon: inkHidden ? undefined : EyeOff, pressed: inkHidden, run: () => { setTool('read'); setInkHidden(hidden => !hidden); } });
    onBottomBarActions({ url: track.url, actions });
  }, [onBottomBarActions, track.url, showStudyAction, study, canToggleInk, inkHidden, optionsOpen, toggleOptions, toggleStudy]);
  useLayoutEffect(() => () => onBottomBarActions(null), [onBottomBarActions]);
  const vinylPlaying = playing && isCurrent && canSeek && !study;
  const artwork = hasCover
    ? <img src={track.cover} alt={`${track.title} 封面`} draggable={false} referrerPolicy="no-referrer" onError={() => setFailedCover(track.cover || '')} />
    : <span className="background-wordmark" aria-hidden="true" />;
  const songActions = <div className="lyrics-song-actions" role="group" aria-label={`歌曲操作：${track.title}`}>
    <button className={`icon-button ${favorite ? 'active' : ''}`} aria-label={favorite ? '歌词页取消喜欢' : '歌词页喜欢歌曲'}
      aria-pressed={favorite} disabled={actionsDisabled} onClick={onFavorite} title={favorite ? '取消喜欢' : '喜欢歌曲'}>
      <Heart size={18} fill={favorite ? 'currentColor' : 'none'} />
    </button>
    <button className="icon-button" aria-label="歌词页加入歌单" title="加入歌单" disabled={actionsDisabled}
      onClick={() => { setOptionsOpen(false); onCollect(); }}><ListPlus size={18} /></button>
    {(track.kind === 'netease' || track.kind === 'qqmusic') && <button className="icon-button"
      aria-label={track.kind === 'netease' ? '查看网易云评论' : '查看 QQ 音乐评论'}
      title={track.kind === 'netease' ? '网易云评论' : 'QQ 音乐评论'}
      onClick={() => { setOptionsOpen(false); onComments(track); }}><MessageCircle size={18} /></button>}
  </div>;
  const lyricsLabel = track.kind === 'qqmusic' ? 'QQ 音乐歌词' : '网易云歌词';
  return <section className="lyrics-page" data-style={activeStyle} data-presentation={presentation} data-study={study} data-ink-hidden={inkHidden}
    data-background-image={activeStyle === 'custom' && background.image ? true : undefined} aria-label={lyricsLabel} ref={panel}
    style={{ '--lyric-size': `calc(${display.size}px * var(--font-scale, 1))`, '--lyric-background-shade': background.shade / 100 } as CSSProperties}>
    <header className="lyrics-heading">
      <button className="icon-button" title="返回歌曲列表" aria-label="关闭歌词" onClick={() => { if (finishEdit()) onClose(); }}><ArrowLeft size={18} /></button>
      <div className="lyrics-title"><h1 title={track.title}>{track.title}</h1><p title={track.artist}>{track.artist || '网易云音乐'}</p></div>
    </header>
    {optionsOpen && <div ref={options} className="lyrics-display-options" role="dialog" aria-label="歌词选项"
      onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const controls = [...options.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
        const next = controls.indexOf(document.activeElement as HTMLElement) + (event.shiftKey ? -1 : 1);
        if (next < 0 || next >= controls.length) { event.preventDefault(); closeOptions(); }
      }}>
      <div className="lyrics-options-heading"><strong>歌词选项</strong>
        {/* The transport targets the playing song, even while previewing another song's lyrics. */}
        {!isCurrent && songActions}
        <button className="icon-button" aria-label="关闭歌词选项" title="关闭" onClick={closeOptions}><X size={16} /></button>
      </div>
      {!study && <div className="lyrics-layout-control">
        <span id="lyrics-layout-label">歌词排版</span>
        <div className="lyrics-layout-grid" role="group" aria-labelledby="lyrics-layout-label">
          {lyricLayouts.map(layout => <button type="button" key={layout.id} className="lyrics-layout-card" data-layout={layout.id}
            title={layout.detail} aria-pressed={lyricLayout === layout.id} onClick={() => onLyricLayoutChange(layout.id)}>
            <span className="lyrics-layout-preview" aria-hidden="true">
              <span className="lyrics-layout-strokes"><span /><span /><span /><span /></span>
            </span>
            <span>{layout.name}</span>
          </button>)}
        </div>
      </div>}
      <div className="lyrics-style-control">
        <span>选择风格</span>
        <div className="lyrics-style-grid" role="group" aria-label="歌词风格">
          {lyricStyles.map(style => {
            const Icon = styleIcons[style.id];
            return <button key={style.id} className={`lyrics-style-card ${activeStyle === style.id ? 'active' : ''}`}
              data-swatch={style.id} aria-label={`${style.name}歌词风格`} title={style.detail}
              aria-pressed={activeStyle === style.id} onClick={() => selectStyle(style.id)}>
              <span className="lyrics-style-swatch">
                {style.id === 'custom' && background.image ? <img src={background.image} alt="" draggable={false} /> : <Icon size={20} />}
                {activeStyle === style.id && <Check size={12} className="lyrics-style-check" />}
              </span>
              <span>{style.name}</span>
            </button>;
          })}
        </div>
        {activeStyle === 'custom' && <LyricBackgroundControls value={background}
          onChange={changeAppearance} onAdjust={adjustBackground} onCommit={commitBackground} />}
        {!study && activeStyle !== 'custom' && <>
          <span className="vinyl-label">音乐律动</span>
          <VinylPicker effect={activeStyle === 'waves' ? vinylEffect : 'off'} onChange={effect => {
            onVinylEffectChange(effect);
            changeAppearance({ style: 'vinyl' });
          }} cover={hasCover ? track.cover : undefined} />
        </>}
        {activeStyle === 'vinyl' && !study && <>
          <div className="lyrics-vinyl-control">
            <span>黑胶旋转</span>
            <button type="button" className="toggle" role="switch" aria-label="黑胶旋转" aria-checked={vinylRotation}
              onClick={() => onVinylRotationChange(!vinylRotation)}><span /></button>
          </div>
          <label className="lyrics-size-control vinyl-thickness"><span>黑胶粗细</span>
            <WheelInput type="range" aria-label="黑胶粗细" min={minVinylThickness} max={maxVinylThickness}
              step="1" wheelStep={2} value={vinylThickness} aria-valuetext={vinylThickness + '%'} onValueChange={onVinylThicknessChange} />
            <output>{vinylThickness}%</output>
          </label>
        </>}
      </div>
      <div className="lyrics-language-controls" role="group" aria-label="歌词语言">
        {study && !studyIsJapanese && studyLines.length > 0 &&
          <button className="lyrics-option-command" disabled={drawing} onClick={() => { setReadingRequested(true); setOptionsOpen(false); }}>
            <Languages size={17} /><span>生成日语读音</span>
          </button>}
        <button className={`lyrics-option-command ${display.translation ? 'active' : ''}`} title="翻译" aria-label="显示歌词翻译"
          disabled={!hasTranslation} aria-pressed={display.translation}
          onClick={() => setDisplay(value => ({ ...value, translation: !value.translation }))}><Languages size={17} /><span>翻译</span>{display.translation && <Check size={15} />}</button>
        <button className={`lyrics-option-command ${display.romanized ? 'active' : ''}`} title="罗马音" aria-label="显示歌词罗马音"
          disabled={!hasRomanized} aria-pressed={display.romanized}
          onClick={() => setDisplay(value => ({ ...value, romanized: !value.romanized }))}><CaseSensitive size={19} /><span>罗马音</span>{display.romanized && <Check size={15} />}</button>
      </div>
      <label className="lyrics-size-control"><span>字号</span><WheelInput type="range" aria-label="歌词字号" min="18" max="36" step="2"
        value={display.size} onValueChange={size => setDisplay(value => ({ ...value, size }))} /><output>{display.size}</output></label>
      <div className="lyrics-alignment-control"><span>对齐</span><div className="settings-segmented" role="group" aria-label="歌词对齐方式">
        <button title="左对齐" aria-label="歌词左对齐" aria-pressed={display.alignment === 'left'} className={display.alignment === 'left' ? 'active' : ''}
          onClick={() => setDisplay(value => ({ ...value, alignment: 'left' }))}><AlignLeft size={17} /></button>
        <button title="居中" aria-label="歌词居中" aria-pressed={display.alignment === 'center'} className={display.alignment === 'center' ? 'active' : ''}
          onClick={() => setDisplay(value => ({ ...value, alignment: 'center' }))}><AlignCenter size={17} /></button>
      </div></div>
      <div className="lyrics-option-tools">
        <button className="lyrics-option-command" aria-label="搜索歌词" disabled={!(study ? studyLines : parsed.lines).length || loading || Boolean(error)}
          onClick={() => { setSearchOpen(true); setQuery(''); setOptionsOpen(false); }}><Search size={17} /><span>搜索歌词</span></button>
        <button className="lyrics-option-command" aria-label="复制歌词" disabled={loading || Boolean(error) || !copyText || copyState === 'busy'}
          onClick={() => void copy()}>{copyState === 'done' ? <Check size={17} /> : <Copy size={17} />}
          <span>{copyState === 'done' ? '已复制' : copyState === 'error' ? '复制失败，重试' : '复制歌词'}</span></button>
        <button className="lyrics-option-command" aria-label={`刷新${lyricsLabel}`} disabled={loading}
          onClick={() => { setOptionsOpen(false); setRevision(value => value + 1); }}><RefreshCcw size={17} /><span>刷新歌词</span></button>
      </div>
    </div>}
    <div className="lyrics-body">
      {activeStyle !== 'custom' && <aside className="lyrics-artwork" aria-label="歌曲封面">
        {activeStyle === 'waves' ? <div className="vinyl-stage" data-waves="true">
          <VinylWaves effect={vinylEffect} strength={musicMotionStrength}
            sourceKey={vinylPlaying && musicMotionStrength > 0 ? spectrumKey : undefined} onActive={onVinylSpectrum} />
          <div className="lyrics-album-image wave-cover">{artwork}</div>
        </div> : activeStyle === 'vinyl' ? <div className="vinyl-stage" data-playing={vinylPlaying}>
          <div className="lyrics-album-image vinyl-platter">
            <div className="lyrics-record" data-rotate={vinylRotation} data-playing={vinylPlaying}>
              <div className="vinyl-label-art" style={{ width: (100 - vinylThickness) + '%' }}>{artwork}</div>
            </div>
          </div>
          <div className="vinyl-tonearm" aria-hidden="true">
            <span className="vinyl-arm-tube" />
            <span className="vinyl-arm-head" />
          </div>
        </div> : <div className="lyrics-album-image">{artwork}</div>}
        <div className="lyrics-artwork-caption"><strong>{track.title}</strong><p>{track.artist || '网易云音乐'}</p></div>
      </aside>}
      <div className="lyrics-reader">
        <div ref={inkTools} className="study-ink-tools" />
        {study && (studyPage.status === 'loadError' || studyPage.status === 'saveError') &&
          <button className="study-ink-error" role="alert" onClick={studyPage.retry}>
            {studyPage.status === 'loadError' ? '批注读取失败，点击重试' : '批注保存失败，点击重试'}</button>}
        {study && readingStatus !== 'idle' &&
          <div className="study-reading-status" role="status">
            {readingStatus === 'loading' ? '正在生成日语读音' : '日语读音生成失败，可刷新歌词后重试'}
          </div>}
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
          <div className="lyrics-scroll-frame">
            <div className="lyrics-scroll" ref={list} aria-busy={loading} tabIndex={0} aria-label="歌词正文"
              data-alignment={display.alignment} data-layout={study ? undefined : lyricLayout} onWheel={browse} onTouchStart={browse}
              onPointerDown={event => { if (event.target === event.currentTarget) browse(); }}
              onKeyDown={event => { if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'Tab'].includes(event.key)) browse(); }}>
              {loading ? <div className="lyrics-empty" role="status"><LoaderCircle size={28} className="spin" /><p>正在读取歌词</p></div>
                : error ? <div className="lyrics-empty" role="alert"><Music2 size={32} /><p>{error}</p>
                  <button className="command" onClick={() => setRevision(value => value + 1)}><RefreshCcw size={15} />重试</button></div>
                : lyrics?.instrumental ? <div className="lyrics-empty"><Music2 size={36} /><p>纯音乐，请欣赏</p></div>
                : study && studyLines.length ? <StudyPaper key={studyKey} lines={studyLines}
                  marks={studyPage.marks} onChange={marks => studyPage.change({ marks })} remoteVersion={studyPage.remoteVersion}
                  tool={tool} ready={studyReady && readingStatus !== 'loading'} toolbar={inkTools} onTool={chooseTool} history={studyPage}>
                  <LyricStudyLines lines={studyLines} current={current} playingLine={playingLine}
                    readings={readings} entries={studyEntries} showJapanese={studyIsJapanese} matches={matchSet} selectedMatch={selectedMatch}
                    onPlay={playLine} onEdit={editLine} onWord={selectWord} tool={tool} ready={studyReady && readingStatus !== 'loading'}
                    onChange={saveStudy} editorIndex={editing?.index}
                    editor={editedLine && editing && <LyricStudyEditor key={JSON.stringify([editedLine.id, editing.target?.key, editing.mode])}
                      target={editing.target} mode={editing.mode} entry={studyEntries[editedLine.id]}
                      onClose={() => setEditing(null)} onSave={entry => saveStudy(editedLine, entry)} />} />
                </StudyPaper>
                : parsed.lines.length ? <LyricLines lines={parsed.lines} current={current} canSeek={canSeek}
                  romanized={display.romanized} translation={display.translation} matchSet={matchSet}
                  selectedMatch={selectedMatch} onSeek={seekLine} />
                : parsed.plain ? <div className="lyrics-plain">{parsed.plain}</div>
                : <div className="lyrics-empty"><Music2 size={36} /><p>暂无歌词</p></div>}
            </div>
          </div>
          {tool === 'read' && !following && canSeek && hasTimedLyrics && current >= 0 && <button className="icon-button lyrics-follow" title="定位当前歌词" aria-label="定位当前歌词"
            onClick={() => { followingRef.current = true; setFollowing(true); setSeekError(''); setSearchOpen(false); setQuery(''); scrollToLine(current); }}><LocateFixed size={17} /></button>}
        </div>
        {seekError && <button className="lyrics-seek-error" role="alert" onClick={() => setSeekError('')}>{seekError}</button>}
        {copyState === 'done' || copyState === 'error' ? <div className="lyrics-copy-status" role="status">
          {copyState === 'done' ? '歌词已复制' : '复制失败，请重试'}</div> : null}
      </div>
    </div>
    {study && !loading && wordSelection && <StudyWordLookup key={wordSelection.sequence}
      word={wordSelection.word} anchor={wordSelection.anchor} onClose={closeWord} voice={studyVoices[wordSelection.word.language]}
      onVoiceChange={value => onStudyVoiceChange(wordSelection.word.language, value)} />}
  </section>;
}
