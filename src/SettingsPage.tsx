import { defaultMusicMotionStrength, maxMusicMotionStrength, progressMotions } from '../shared/progress-motion.mjs';
import { ProgressLine, motionLabels } from './ProgressLine';
import { FieldSelect } from './FieldSelect';
import { neteaseQualities, neteaseQuality, qqMusicQualities, qqMusicQuality, qualityLabels } from '../shared/music-quality.mjs';
import { WheelInput } from './WheelInput';
import { accents } from '../shared/accent.mjs';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, HardDrive, LayoutGrid, List, ListMusic, Maximize, Monitor, Moon, PanelTop, RectangleHorizontal, RefreshCw, RotateCcw, Search, Sun, Trash2, X, ZoomIn } from 'lucide-react';
import { playlistSectionOrder, type PlaylistSections } from '../shared/playlist-sections.mjs';
import type { AudioCacheStats, AudioOutputs, EqualizerDeviceProfile, TaskbarPlaylist } from './types';
import type { Preferences } from './usePreferences';
import { coverGlowPages, defaultGlowStrength, maxGlowStrength, type CoverGlow } from '../shared/cover-glow.mjs';
import { lyricLayouts, normalizeLyricLayout } from '../shared/lyric-display.mjs';
import { glowStyle } from './CoverWash';
import { useEventCallback } from './useEventCallback';
import { NeteaseLocalSettings } from './NeteaseLocalSettings';
import { DownloadSettings } from './DownloadSettings';
import { TaskbarPopupSettings } from './TaskbarPopupSettings';
import { SettingsGroup, SettingsRow, SettingsSearchContext } from './SettingsSearch';
import { SettingsNavigation } from './SettingsNavigation';
import { BottomBarSettings } from './BottomBarSettings';
import { AccountSettings } from './AccountSettings';
import { NeteaseRefreshSettings } from './NeteaseRefreshSettings';
import { PageFontSettings } from './FontSettings';
import { GlobalShortcutSettings } from './GlobalShortcutSettings';
import { normalizePageScale, pageScaleMin, pageScaleMax, pageScaleStep, type PageShortcutBindings } from '../shared/page-shortcuts.mjs';
import { LibrarySyncSettings } from './LibrarySyncSettings';
import { AppUpdateSettings } from './AppUpdateSettings';
import { LoginStartupSettings } from './LoginStartupSettings';
import { EqualizerSettings } from './EqualizerSettings';
import { normalizeEqualizer, type EqualizerSettings as EqualizerValue } from '../shared/equalizer.mjs';
import { studyLanguages } from '../shared/study-voices.mjs';
import { StudyVoiceSelect, useSystemStudyVoices } from './StudyVoiceSelect';
import { WallpaperSettings } from './WallpaperSettings';
import type { WallpaperEngineTheme } from './useWallpaperEngine';


const glowLabels = {
  playlist: '我的歌单', history: '历史播放', netease: '网易云歌单', qqmusic: 'QQ 音乐歌单',
  lyrics: '歌词页', study: '学唱模式', inspiration: '灵感模式', popup: '悬浮窗',
};

// These groups own their loading and editing state. Avoid rebuilding them on
// every unrelated preference change, especially the full taskbar playlist list.
const Accounts = memo(AccountSettings);
const Popup = memo(TaskbarPopupSettings);
const Shortcuts = memo(GlobalShortcutSettings);
const Sync = memo(LibrarySyncSettings);
const Updates = memo(AppUpdateSettings);
const Refresh = memo(NeteaseRefreshSettings);
const LocalFiles = memo(NeteaseLocalSettings);

function GlowStrength({ value, change }: { value: number; change: Preferences['change'] }) {
  const [draft, setDraft] = useState<number | null>(null);
  const strength = draft ?? value;
  const commit = useEventCallback(() => {
    if (draft === null) return;
    setDraft(null);
    void change('coverGlowStrength', draft);
  });
  // Keep the preview local while dragging. Also handle assistive input and leaving settings.
  useEffect(() => {
    if (draft === null) return;
    const timer = window.setTimeout(commit, 250);
    return () => window.clearTimeout(timer);
  }, [draft, commit]);
  useEffect(() => () => commit(), [commit]);
  return <div className="settings-strength settings-glow-strength" style={glowStyle(strength)}>
    <span className="settings-glow-sleeve" aria-hidden="true"><span className="background-wordmark" /></span>
    <label htmlFor="glow-strength">光晕强度</label>
    <WheelInput id="glow-strength" type="range" min={0} max={maxGlowStrength} step={1}
      value={strength} aria-valuetext={`${strength}%`} onValueChange={setDraft}
      onPointerUp={commit} onPointerCancel={commit} onKeyUp={commit} onBlur={commit} />
    <output htmlFor="glow-strength">{strength}%</output>
    <button type="button" className="icon-button" disabled={strength === defaultGlowStrength}
      title={`恢复默认强度（${defaultGlowStrength}%）`} aria-label="恢复默认光晕强度"
      onClick={() => change('coverGlowStrength', defaultGlowStrength)}><RotateCcw size={14} /></button>
  </div>;
}

function CoverGlowSettings({ values: { coverGlow, coverGlowStrength }, change }: Preferences) {
  function setAll(enabled: boolean) {
    const next: CoverGlow = { ...coverGlow };
    for (const page of coverGlowPages) next[page] = enabled;
    void change('coverGlow', next);
  }
  return <SettingsRow className="settings-cover-glow"
    searchText={`封面光晕强度 背景光晕 歌词光晕 背景颜色 晕染 渐变 取色 浓度 亮度 透明度 任务栏悬浮窗 浮窗 本地歌单 QQ音乐 ${Object.values(glowLabels).join('光晕 ')}光晕`}>
    <div className="settings-label">
      <strong>封面光晕</strong>
      <div className="settings-glow-all">
        {[true, false].map(enabled => <button key={String(enabled)} type="button"
          disabled={coverGlowPages.every(page => coverGlow[page] === enabled)}
          onClick={() => setAll(enabled)}>{enabled ? '全部开启' : '全部关闭'}</button>)}
      </div>
    </div>
    <div className="settings-glow-controls">
      <GlowStrength value={coverGlowStrength} change={change} />
      <div className="settings-glow-pages" role="group" aria-label="封面光晕">
        {coverGlowPages.map(page => <label key={page}>
          <input type="checkbox" checked={coverGlow[page]}
            onChange={event => change('coverGlow', { ...coverGlow, [page]: event.target.checked })} />
          {glowLabels[page]}
        </label>)}
      </div>
    </div>
  </SettingsRow>;
}

function PlaylistSectionSettings({ sections, change }: { sections: PlaylistSections; change: Preferences['change'] }) {
  const order = playlistSectionOrder(sections);
  return <SettingsRow className="settings-playlist-sections"
    searchText="在线歌单区域 左侧栏 侧边栏 网易云音乐歌单 QQ音乐歌单 QQ 音乐歌单 显示 隐藏 排序 顺序 上移 下移">
    <div className="settings-label">
      <strong>在线歌单区域</strong><span>调整左侧栏的显示顺序。隐藏区域会保留账号和歌单。</span>
    </div>
    <div className="playlist-section-order" role="group" aria-label="在线歌单区域">
      {order.map((provider, index) => {
        const name = provider === 'netease' ? '网易云歌单' : 'QQ 音乐歌单';
        const move = (index ? '上移' : '下移') + name + '区域';
        const Icon = index ? ArrowUp : ArrowDown;
        return <div key={provider}>
          <span>{name}</span>
          <button type="button" className="icon-button" aria-label={move} title={move}
            onClick={() => change('playlistSections', { ...sections, first: order[1] })}><Icon size={15} /></button>
          <button type="button" role="switch" className={`toggle ${sections[provider] ? 'on' : ''}`}
            aria-label={`显示${name}区域`} aria-checked={sections[provider]}
            onClick={() => change('playlistSections', { ...sections, [provider]: !sections[provider] })}><span /></button>
        </div>;
      })}
    </div>
  </SettingsRow>;
}

function StudyVoiceSettings({ values: { studyVoices }, change }: Preferences) {
  const systemVoices = useSystemStudyVoices();
  return <SettingsRow className="settings-study-voices" searchText="学唱模式 点读人声 朗读 发音 日语 英语 在线音色 本机系统语音">
    <div className="settings-label"><strong>学唱点读人声</strong><span>列表也会显示 Windows 已安装的同语种人声。</span></div>
    <div className="study-voice-selects">
      {studyLanguages.map(language => {
        const name = language === 'ja' ? '日语' : '英语';
        return <label key={language}>{name}<StudyVoiceSelect label={`${name}点读人声`} language={language}
          value={studyVoices[language]} systemVoices={systemVoices}
          onChange={value => void change('studyVoices', { ...studyVoices, [language]: value })} /></label>;
      })}
    </div>
  </SettingsRow>;
}

interface Props {
  preferences: Preferences;
  wallpaper: WallpaperEngineTheme;
  searchTarget: HTMLDivElement | null;
  volumeLeveling: boolean;
  levelingDisabled: boolean;
  onVolumeLevelingChange(enabled: boolean): void;
  equalizer: EqualizerValue;
  onEqualizerChange(value: EqualizerValue): void;
  equalizerOutputs: AudioOutputs | null;
  equalizerDevices: EqualizerDeviceProfile[];
  equalizerDevicesReady: boolean;
  onDeviceEqualizerChange(id: string, value: EqualizerValue | null): void;
  pauseOnLeaveVideo: boolean;
  playbackSettingsDisabled: boolean;
  onPauseOnLeaveVideoChange(enabled: boolean): void;
  cache: AudioCacheStats | null;
  cacheBusy: boolean;
  onRefreshCache(): void;
  onClearCache(): void;
  onSaveCacheLimit(limitMb: number): Promise<boolean>;
  onOpenDownloads(): void;
  taskbarPlaylists: TaskbarPlaylist[];
  onTaskbarSettingsActive(active: boolean): void;
}

export function SettingsPage({ preferences, wallpaper, searchTarget,
  volumeLeveling, levelingDisabled, onVolumeLevelingChange, pauseOnLeaveVideo, playbackSettingsDisabled, onPauseOnLeaveVideoChange,
  equalizer, onEqualizerChange, equalizerOutputs, equalizerDevices, equalizerDevicesReady, onDeviceEqualizerChange,
  cache, cacheBusy, onRefreshCache, onClearCache, onSaveCacheLimit, onOpenDownloads,
  taskbarPlaylists, onTaskbarSettingsActive }: Props) {
  const { values, change } = preferences;
  const changePageShortcuts = useEventCallback((bindings: PageShortcutBindings) => change('pageShortcuts', bindings));
  const { theme, pageScale, webTheme, playlistDisplay, trackIndicators,
    playlistIconButtons, neteaseFullPlaylist, shufflePlaylistTracks, selectOnTrackLocate, reorderAnimation,
    trackHoverStyle, trackDividers, playlistScrollbar, recentPlaylistsFirst, skipUnavailable, shufflePrevious, wheelControls } = values;
  const [clearing, setClearing] = useState(false);
  const [cacheLimitDraft, setCacheLimitDraft] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = content.current?.querySelector('#settings-taskbar-playlists');
    if (!row) return;
    const observer = new IntersectionObserver(([entry]) => onTaskbarSettingsActive(entry.isIntersecting),
      { root: content.current, rootMargin: '200px 0px' });
    observer.observe(row);
    return () => { observer.disconnect(); onTaskbarSettingsActive(false); };
  }, [onTaskbarSettingsActive]);
  const [pageScaleDraft, setPageScaleDraft] = useState(pageScale);
  const pageScaleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageScaleDraftRef = useRef(pageScale);
  const pageScalePointerDown = useRef(false);
  function commitPageScale(value = pageScaleDraftRef.current) {
    if (pageScaleTimer.current) { clearTimeout(pageScaleTimer.current); pageScaleTimer.current = null; }
    const normalized = normalizePageScale(value);
    pageScaleDraftRef.current = normalized;
    setPageScaleDraft(normalized);
    void change('pageScale', normalized);
  }
  function schedulePageScale(value: number) {
    const normalized = normalizePageScale(value);
    pageScaleDraftRef.current = normalized;
    setPageScaleDraft(normalized);
    if (pageScaleTimer.current) clearTimeout(pageScaleTimer.current);
    if (pageScalePointerDown.current) return;
    pageScaleTimer.current = setTimeout(() => {
      pageScaleTimer.current = null;
      commitPageScale(normalized);
    }, 140);
  }
  useEffect(() => () => {
    if (pageScaleTimer.current) clearTimeout(pageScaleTimer.current);
  }, []);
  useEffect(() => {
    if (pageScalePointerDown.current) return;
    if (pageScaleTimer.current) { clearTimeout(pageScaleTimer.current); pageScaleTimer.current = null; }
    pageScaleDraftRef.current = pageScale;
    setPageScaleDraft(pageScale);
  }, [pageScale]);
  async function clear() {
    setClearing(true);
    try { await onClearCache(); }
    finally { setClearing(false); }
  }
  const limitMb = cache ? cache.limitBytes / 1048576 : null;
  const cacheLimitInput = cacheLimitDraft ?? (limitMb === null ? '' : String(limitMb));
  const nextLimitMb = Number(cacheLimitInput);
  const maxLimitMb = 100 * 1024;
  const canSaveCacheLimit = cache && !cacheBusy && !clearing && Number.isInteger(nextLimitMb)
    && nextLimitMb >= 1 && nextLimitMb <= maxLimitMb && nextLimitMb !== limitMb;
  const cacheSize = cache && limitMb !== null
    ? `${(cache.bytes / 1048576).toFixed(1)} MB / ${limitMb % 1024 === 0 ? `${limitMb / 1024} GB` : `${limitMb} MB`}` : '读取中';
  return <main className="settings-workspace" aria-label="设置">
    <section className="settings-page">
      {searchTarget && createPortal(
        <div className="settings-search">
          <Search size={16} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="搜索设置" placeholder="搜索设置" value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); }
            }} />
          {query && <button className="icon-button" title="清空搜索" aria-label="清空设置搜索"
            onClick={() => { setQuery(''); searchInput.current?.focus(); }}><X size={15} /></button>}
        </div>, searchTarget)}
      <header className="settings-heading">
        <div className="settings-column">
          <h1>设置</h1>
          <SettingsNavigation content={content} query={query} clearSearch={() => setQuery('')} />
        </div>
      </header>
      <div className="settings-content" ref={content}>
      <SettingsSearchContext.Provider value={query}>
      <div className="settings-column settings-groups">
      <Accounts />
      <LoginStartupSettings onReset={async () => {
        if (pageScaleTimer.current) { clearTimeout(pageScaleTimer.current); pageScaleTimer.current = null; }
        await preferences.reset();
        if (!window.shengban) {
          onVolumeLevelingChange(false);
          onPauseOnLeaveVideoChange(false);
          onEqualizerChange(normalizeEqualizer(null));
        }
      }} />
      <SettingsGroup id="settings-appearance-title" title="外观">
        <PageFontSettings {...preferences} />
        <SettingsRow searchText="页面缩放 整体大小 比例 zoom">
          <div className="settings-label"><strong>页面缩放</strong></div>
          <div className="settings-font-size">
            <ZoomIn size={15} aria-hidden="true" />
            <WheelInput aria-label="页面缩放" type="range" min={pageScaleMin} max={pageScaleMax} step={pageScaleStep} value={pageScaleDraft}
              onValueChange={schedulePageScale}
              onPointerDown={() => { pageScalePointerDown.current = true; }}
              onPointerUp={() => { pageScalePointerDown.current = false; commitPageScale(); }}
              onPointerCancel={() => { pageScalePointerDown.current = false; commitPageScale(); }}
              onBlur={() => {
                if (pageScalePointerDown.current) pageScalePointerDown.current = false;
                commitPageScale();
              }} />
            <output>{Math.round(pageScaleDraft * 100)}%</output>
          </div>
        </SettingsRow>
        <SettingsRow searchText="颜色主题 选择 kilikili 的显示外观 浅色 深色 黑色 白色 暗色 夜间模式">
          <div className="settings-label"><strong>颜色主题</strong><span>选择 kilikili 的显示外观</span></div>
          <div className="settings-segmented" role="group" aria-label="颜色主题">
            <button aria-pressed={theme === 'light'} className={theme === 'light' ? 'active' : ''} onClick={() => change('theme', 'light')}>
              <Sun size={15} />浅色{theme === 'light' && <Check size={13} />}
            </button>
            <button aria-pressed={theme === 'dark'} className={theme === 'dark' ? 'active' : ''} onClick={() => change('theme', 'dark')}>
              <Moon size={15} />深色{theme === 'dark' && <Check size={13} />}
            </button>
          </div>
        </SettingsRow>
        <WallpaperSettings wallpaper={wallpaper} />
        <SettingsRow className="accent-row" searchText="主题色 主题颜色 强调色 配色 图标 B站 哔哩哔哩 网易云音乐 QQ音乐 抖音 粉色 红色 绿色 青色">
          <div className="settings-label"><strong>主题色</strong></div>
          <div className="accent-options" role="group" aria-label="主题色">
            {accents.map(accent => <button key={accent} type="button" data-swatch={accent}
              aria-pressed={values.accent === accent} onClick={() => change('accent', accent)}>
              <span aria-hidden="true">{values.accent === accent && <Check size={13} strokeWidth={3} />}</span>
              {{ bilibili: 'B 站', netease: '网易云', qqmusic: 'QQ 音乐', douyin: '抖音' }[accent]}
            </button>)}
          </div>
        </SettingsRow>
        <CoverGlowSettings {...preferences} />
        <SettingsRow searchText={`歌词排版 歌词布局 原文 翻译 罗马音 行距 ${lyricLayouts.map(layout => layout.name).join(' ')}`}>
          <label className="settings-label" htmlFor="lyric-layout"><strong>歌词排版</strong></label>
          <FieldSelect id="lyric-layout" className="settings-lyric-layout" value={values.lyricLayout}
            onChange={event => void change('lyricLayout', normalizeLyricLayout(event.target.value))}>
            {lyricLayouts.map(layout => <option key={layout.id} value={layout.id}>{layout.name}</option>)}
          </FieldSelect>
        </SettingsRow>
        <SettingsRow searchText="列表滚动条 歌单滚动条 侧栏 侧边栏 歌曲列表 评论 播放队列 始终显示 仅滚动时显示 自动隐藏 始终隐藏 不显示">
          <div className="settings-label"><strong>列表滚动条</strong><span>适用于歌单侧栏、歌曲列表、评论和播放队列</span></div>
          <div className="settings-segmented" role="group" aria-label="列表滚动条">
            {([
              { value: 'always', label: '始终显示' },
              { value: 'auto', label: '仅滚动时显示' },
              { value: 'hidden', label: '始终隐藏' },
            ] as const).map(({ value, label }) => <button key={value} type="button"
              className={playlistScrollbar === value ? 'active' : ''} aria-pressed={playlistScrollbar === value}
              onClick={() => change('playlistScrollbar', value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="视频网页外观 B站 哔哩哔哩 bilibili 抖音 douyin 跟随应用 浅色 深色 黑色 白色 暗色 夜间模式">
          <div className="settings-label"><strong>视频网页外观</strong></div>
          <div className="settings-segmented settings-web-theme" role="group" aria-label="视频网页外观">
            {([{ value: 'app', label: '跟随应用', icon: Monitor }, { value: 'light', label: '浅色', icon: Sun },
              { value: 'dark', label: '深色', icon: Moon }] as const).map(({ value, label, icon: Icon }) =>
              <button key={value} aria-pressed={webTheme === value}
                className={webTheme === value ? 'active' : ''} onClick={() => change('webTheme', value)}>
                <Icon size={15} />{label}
              </button>)}
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup id="settings-playback-title" title="播放">
        {([['lyrics', '点击封面打开歌词'], ['video', '点击封面打开视频']] as const).map(([kind, label]) =>
          <SettingsRow key={kind} searchText={label + ' 歌曲封面 默认显示面积 显示范围 显示模式 普通 网页 铺满 窗口 全屏'}>
            <div className="settings-label"><strong>{label}</strong></div>
            <div className="settings-segmented" role="group" aria-label={label}>
              {([
                { value: 'page', label: kind === 'lyrics' ? '普通' : '网页', icon: PanelTop },
                { value: 'stage', label: '铺满', icon: RectangleHorizontal },
                { value: 'screen', label: '全屏', icon: Maximize },
              ] as const).map(({ value, label, icon: Icon }) =>
                <button key={value} type="button" aria-pressed={values.coverPresentation[kind] === value}
                  title={value === 'stage' ? '铺满并保留操作区' : value === 'screen' ? '占满整个屏幕' : label}
                  className={values.coverPresentation[kind] === value ? 'active' : ''}
                  onClick={() => change('coverPresentation', { ...values.coverPresentation, [kind]: value })}>
                  <Icon size={15} />{label}
                </button>)}
            </div>
          </SettingsRow>)}
        <SettingsRow searchText="随机播放时的上一首 回到上一首已播歌曲 播放历史 再随机选一首 切歌" className="settings-shuffle-previous">
          <div className="settings-label"><strong>随机播放时的上一首</strong></div>
          <div className="settings-segmented" role="group" aria-label="随机播放时的上一首">
            {([{ value: 'history', label: '回到上一首已播歌曲' }, { value: 'random', label: '再随机选一首' }] as const)
              .map(({ value, label }) => <button key={value} aria-pressed={shufflePrevious === value}
                className={shufflePrevious === value ? 'active' : ''}
                onClick={() => change('shufflePrevious', value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="自动跳过失效歌曲 网易云 QQ 音乐 抖音 版权 下架 试听 无法播放">
          <div className="settings-label"><strong>自动跳过无法播放的歌曲</strong><span>平台确认歌曲受限、仅可试听或视频已失效时，继续播放下一首。</span></div>
          <button className={`toggle ${skipUnavailable ? 'on' : ''}`} role="switch" aria-label="自动跳过无法播放的歌曲"
            aria-checked={skipUnavailable}
            onClick={() => change('skipUnavailable', !skipUnavailable)}><span /></button>
        </SettingsRow>
        <SettingsRow className="settings-music-motion" searchText="音乐联动强度 语音 人声 音频 频谱 灵敏度 节奏 歌词 律动 进度条 波浪 极光 任务栏 悬浮窗 音乐动效">
          <div className="settings-label">
            <strong><label htmlFor="music-motion-strength">音乐联动强度</label></strong>
            <span>同时调节歌词律动、进度条波浪与极光、悬浮窗音乐动效</span>
          </div>
          <div className="settings-strength" style={{ '--strength-fill': (values.musicMotionStrength / maxMusicMotionStrength * 100) + '%' } as CSSProperties}>
            <WheelInput id="music-motion-strength" type="range" min={0} max={maxMusicMotionStrength} step={1} wheelStep={5}
              value={values.musicMotionStrength} aria-valuetext={values.musicMotionStrength + '%'}
              onValueChange={value => void change('musicMotionStrength', value)} />
            <output htmlFor="music-motion-strength">{values.musicMotionStrength}%</output>
            <button type="button" className="icon-button" disabled={values.musicMotionStrength === defaultMusicMotionStrength}
              title="恢复默认强度（100%）" aria-label="恢复默认音乐联动强度"
              onClick={() => change('musicMotionStrength', defaultMusicMotionStrength)}><RotateCcw size={14} /></button>
          </div>
        </SettingsRow>
        <SettingsRow className="settings-progress-motion" searchText="播放条 播放进度条动效 底栏 动画 静态 关闭 流光 呼吸 波浪 极光">
          <div className="settings-label"><strong>进度条动效</strong><span>波浪和极光会跟随音乐变化</span></div>
          <div className="settings-segmented motion-options" role="group" aria-label="进度条动效">
            {progressMotions.map(motion => <button type="button" key={motion}
              className={values.progressMotion === motion ? 'active' : ''} aria-pressed={values.progressMotion === motion}
              onClick={() => change('progressMotion', motion)}>
              <ProgressLine motion={motion} progress={72} />
              {motionLabels[motion]}
            </button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="鼠标滚轮调节 播放控件 音量 进度 倍速 滑块 数值框 翻页 快进 快退 任务栏">
          <div className="settings-label"><strong>鼠标滚轮调节</strong><span>悬停在滑块、数值框或倍速按钮上滚动调节，也可在页码处滚动翻页</span></div>
          <button className={`toggle ${wheelControls ? 'on' : ''}`} role="switch" aria-label="鼠标滚轮调节"
            aria-checked={wheelControls}
            onClick={() => change('wheelControls', !wheelControls)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="离开视频页时暂停播放 退出视频 B站">
          <div className="settings-label"><strong>离开视频页时暂停播放</strong></div>
          <button className={`toggle ${pauseOnLeaveVideo ? 'on' : ''}`} role="switch" aria-label="离开视频页时暂停播放"
            aria-checked={pauseOnLeaveVideo} disabled={playbackSettingsDisabled}
            onClick={() => onPauseOnLeaveVideoChange(!pauseOnLeaveVideo)}><span /></button>
        </SettingsRow>
        <SettingsRow className="settings-music-quality" searchText="在线播放音质 网易云音乐 QQ音乐 QQ 音乐 标准 极高 高品质 无损 FLAC 320 kbps Hi-Res 超清母带">
          <div className="settings-label">
            <strong>在线播放音质</strong>
            <span>下次加载歌曲时生效。实际音质取决于音源和会员权限，所选音质不可用时自动回退。优先播放匹配的本地文件。</span>
          </div>
          <div className="music-quality-selects">
            <label>网易云音乐
              <FieldSelect aria-label="网易云音乐播放音质" value={values.neteaseQuality}
                onChange={event => change('neteaseQuality', neteaseQuality(event.target.value))}>
                {neteaseQualities.map(level => <option key={level} value={level}>{qualityLabels[level]}</option>)}
              </FieldSelect>
            </label>
            <label>QQ 音乐
              <FieldSelect aria-label="QQ 音乐播放音质" value={values.qqMusicQuality}
                onChange={event => change('qqMusicQuality', qqMusicQuality(event.target.value))}>
                {qqMusicQualities.map(level => <option key={level} value={level}>{qualityLabels[level]}</option>)}
              </FieldSelect>
            </label>
          </div>
        </SettingsRow>
        <StudyVoiceSettings {...preferences} />
        <SettingsRow searchText="音量平衡 减小歌曲之间的音量差异 响度 均衡">
          <div className="settings-label"><strong>音量平衡</strong><span>减小歌曲之间的音量差异</span></div>
          <button className={`toggle ${volumeLeveling ? 'on' : ''}`} role="switch" aria-label="音量平衡"
            aria-checked={volumeLeveling} disabled={levelingDisabled}
            onClick={() => onVolumeLevelingChange(!volumeLeveling)}><span /></button>
        </SettingsRow>
        <SettingsRow className="settings-equalizer-row" searchText="均衡器 平衡器 EQ 频段 增益 音效 低音 高音 人声 预设 输出设备 绑定 耳机 扬声器">
          <EqualizerSettings value={equalizer} disabled={playbackSettingsDisabled} onChange={onEqualizerChange}
            outputs={equalizerOutputs} profiles={equalizerDevices} profilesReady={equalizerDevicesReady}
            onDeviceChange={onDeviceEqualizerChange} />
        </SettingsRow>
      </SettingsGroup>

      <BottomBarSettings value={values.bottomBarButtons} onChange={value => void change('bottomBarButtons', value)} />

      <SettingsGroup id="settings-playlist-display-title" title="歌单展示">
        <PlaylistSectionSettings sections={values.playlistSections} change={change} />
        <SettingsRow searchText="进入歌单时打乱歌曲 歌单 随机展示 歌曲顺序 洗牌">
          <div className="settings-label"><strong>进入歌单时打乱歌曲</strong><span>适用于我的歌单、网易云和 QQ 音乐歌单。关闭后恢复原顺序。</span></div>
          <button className={`toggle ${shufflePlaylistTracks ? 'on' : ''}`} role="switch" aria-label="进入歌单时打乱歌曲"
            aria-checked={shufflePlaylistTracks}
            onClick={() => change('shufflePlaylistTracks', !shufflePlaylistTracks)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="歌单操作按钮 风格 显示 默认 极简 图标 文字 工具栏">
          <div className="settings-label"><strong>歌单操作按钮</strong></div>
          <div className="settings-segmented" role="group" aria-label="歌单操作按钮">
            <button aria-pressed={!playlistIconButtons} className={!playlistIconButtons ? 'active' : ''}
              onClick={() => change('playlistIconButtons', false)}>默认</button>
            <button aria-pressed={playlistIconButtons} className={playlistIconButtons ? 'active' : ''}
              onClick={() => change('playlistIconButtons', true)}>极简</button>
          </div>
        </SettingsRow>
        <SettingsRow searchText="本地 原生 我的歌单 历史播放 网易云 QQ 音乐 在线歌曲列表 分页 页码 整张歌单 不分页 50 首 连续滚动" className="settings-playlist-display">
          <div className="settings-label"><strong>歌单分页</strong><span>适用于我的歌单、网易云和 QQ 音乐歌单</span></div>
          <div className="settings-segmented" role="group" aria-label="歌单分页">
            <button aria-pressed={!neteaseFullPlaylist} className={!neteaseFullPlaylist ? 'active' : ''}
              onClick={() => change('neteaseFullPlaylist', false)}>每页 50 首</button>
            <button aria-pressed={neteaseFullPlaylist} className={neteaseFullPlaylist ? 'active' : ''}
              onClick={() => change('neteaseFullPlaylist', true)}>整张歌单</button>
          </div>
        </SettingsRow>
        <SettingsRow searchText="最近播放的歌单置顶 歌单排序 按播放时间 自动排序 最近使用">
          <div className="settings-label"><strong>最近播放的歌单置顶</strong><span>播放后将歌单移到列表顶部，关闭后恢复手动顺序。</span></div>
          <button className={`toggle ${recentPlaylistsFirst ? 'on' : ''}`} role="switch" aria-label="最近播放的歌单置顶"
            aria-checked={recentPlaylistsFirst}
            onClick={() => change('recentPlaylistsFirst', !recentPlaylistsFirst)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="歌曲分隔线 歌曲分割线 歌曲之间的分割线 列表 行间 横线 显示 隐藏 本地 在线">
          <div className="settings-label"><strong>歌曲分隔线</strong><span>在歌单的相邻歌曲之间显示细线</span></div>
          <button className={`toggle ${trackDividers ? 'on' : ''}`} role="switch" aria-label="歌曲分隔线"
            aria-checked={trackDividers}
            onClick={() => change('trackDividers', !trackDividers)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="歌曲悬停样式 歌单 鼠标 高亮 轻移 掠光 轻跳 跳跃 动效 动画 关闭" className="settings-playlist-display">
          <div className="settings-label"><strong>歌曲悬停样式</strong></div>
          <div className="settings-segmented settings-hover-styles" role="group" aria-label="歌曲悬停样式">
            {([
              { value: 'highlight', label: '高亮' },
              { value: 'glide', label: '轻移' },
              { value: 'sweep', label: '掠光' },
              { value: 'bounce', label: '轻跳' },
              { value: 'off', label: '关闭' },
            ] as const).map(({ value, label }) => <button key={value} className={trackHoverStyle === value ? 'active' : ''}
              type="button" aria-pressed={trackHoverStyle === value}
              onClick={() => change('trackHoverStyle', value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="拖动排序动效 歌单 歌曲 移动 避让 动画 排列 拖拽">
          <div className="settings-label"><strong>拖动排序动效</strong></div>
          <button className={`toggle ${reorderAnimation ? 'on' : ''}`} role="switch" aria-label="拖动排序动效"
            aria-checked={reorderAnimation}
            onClick={() => change('reorderAnimation', !reorderAnimation)}><span /></button>
        </SettingsRow>
        {([{ key: 'local', label: '本地歌单' }, { key: 'netease', label: '在线歌单' }] as const).map(({ key, label }) =>
          <SettingsRow searchText={`${label} ${key === 'local' ? '普通歌单 我的歌单' : ''} 展示方式 封面列表 封面平铺 极简列表 无封面 视图 排列`} className="settings-playlist-display" key={key}>
            <div className="settings-label"><strong>{label}</strong></div>
            <div className="settings-segmented" role="group" aria-label={`${label}展示方式`}>
              {([{ value: 'list', label: '封面列表', icon: ListMusic }, { value: 'tile', label: '封面平铺', icon: LayoutGrid },
                { value: 'minimal', label: '极简列表', icon: List }] as const)
                .map(({ value, label: modeLabel, icon: Icon }) => <button key={value} aria-pressed={playlistDisplay[key] === value}
                  className={playlistDisplay[key] === value ? 'active' : ''}
                  onClick={() => change('playlistDisplay', { ...playlistDisplay, [key]: value })}><Icon size={15} />{modeLabel}</button>)}
            </div>
          </SettingsRow>)}
        <SettingsRow searchText="定位歌曲时选中 点击底栏歌名 跳转 高亮 选择 自动选中 正在播放">
          <div className="settings-label"><strong>定位歌曲时选中</strong></div>
          <button className={`toggle ${selectOnTrackLocate ? 'on' : ''}`} role="switch" aria-label="定位歌曲时选中"
            aria-checked={selectOnTrackLocate}
            onClick={() => change('selectOnTrackLocate', !selectOnTrackLocate)}><span /></button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup id="settings-track-indicators-title" title="歌曲标志">
        {([{ key: 'source', label: '歌曲来源标志', name: '显示歌曲来源标志' },
          { key: 'download', label: '已下载标志', name: '显示已下载标志' }] as const).map(({ key, label, name }) =>
          <SettingsRow searchText={`${label} ${name} 图标 ${key === 'source' ? 'B站 网易云 本地 来源' : '下载状态'}`} key={key}>
            <div className="settings-label"><strong>{label}</strong></div>
            <button className={`toggle ${trackIndicators[key] ? 'on' : ''}`} role="switch" aria-label={name}
              aria-checked={trackIndicators[key]}
              onClick={() => change('trackIndicators', { ...trackIndicators, [key]: !trackIndicators[key] })}><span /></button>
          </SettingsRow>)}
      </SettingsGroup>

      <Refresh />
      <Popup playlists={taskbarPlaylists} taskbarLyrics={values.taskbarLyrics}
        onTaskbarLyricsChange={value => void change('taskbarLyrics', value)} desktopLyrics={values.desktopLyrics}
        onDesktopLyricsChange={value => void change('desktopLyrics', value)} desktopLyricsScale={values.desktopLyricsScale}
        onDesktopLyricsScaleChange={value => void change('desktopLyricsScale', value)} desktopLyricsLocked={values.desktopLyricsLocked}
        onDesktopLyricsLockedChange={value => void change('desktopLyricsLocked', value)} desktopLyricsLines={values.desktopLyricsLines}
        onDesktopLyricsLinesChange={value => void change('desktopLyricsLines', value)} desktopLyricsColor={values.desktopLyricsColor}
        onDesktopLyricsColorChange={value => void change('desktopLyricsColor', value)} desktopLyricsOpacity={values.desktopLyricsOpacity}
        onDesktopLyricsOpacityChange={value => void change('desktopLyricsOpacity', value)} />
      <Shortcuts pageShortcuts={values.pageShortcuts} onPageShortcutsChange={changePageShortcuts} />
      <Sync />

      <DownloadSettings format={values.downloadFormat} onFormat={format => change('downloadFormat', format)} onOpen={onOpenDownloads} />

      <LocalFiles />

      <SettingsGroup id="settings-cache-title" title="播放缓存">
        <SettingsRow className="settings-cache-row" searchText="缓存容量上限 自定义大小 最大空间 限制 MB GB 播放缓存">
          <div className="settings-label"><strong>缓存容量上限</strong><span>超出上限时，优先清理最久未使用的缓存。</span></div>
          <form className="settings-cache-limit" onSubmit={event => {
            event.preventDefault();
            if (canSaveCacheLimit) void onSaveCacheLimit(nextLimitMb).then(saved => { if (saved) setCacheLimitDraft(null); });
          }}>
            <label className="settings-number-control">
              <WheelInput type="number" min={1} max={maxLimitMb} step={1} aria-label="缓存容量上限（MB）"
                wheelStep={64} onValueChange={value => setCacheLimitDraft(String(value))}
                value={cacheLimitInput} disabled={!cache || cacheBusy || clearing} onChange={event => setCacheLimitDraft(event.target.value)} />
              <span>MB</span>
            </label>
            <button className="command" type="submit" disabled={!canSaveCacheLimit}>应用</button>
          </form>
        </SettingsRow>
        <SettingsRow className="settings-cache-row" searchText="临时音频缓存 自动管理的缓存可清理 已下载歌曲和本地文件不会受影响 刷新缓存用量 清空缓存 清理 存储 空间">
          <div className="settings-label"><strong>临时音频缓存</strong><span>自动管理的缓存可清理；已下载歌曲和本地文件不会受影响</span></div>
          <div className="settings-cache-actions">
            <output aria-live="polite">{cacheSize}</output>
            <button className="icon-button" title="刷新缓存用量" aria-label="刷新缓存用量" disabled={cacheBusy} onClick={onRefreshCache}><RefreshCw size={15} /></button>
            <button className="command danger" disabled={!cache || cacheBusy || clearing} onClick={() => void clear()}>
              <Trash2 size={14} />{clearing ? '正在清理' : '清空缓存'}
            </button>
          </div>
        </SettingsRow>
        {cache?.active && <p className="settings-cache-status"><HardDrive size={13} />后台缓存任务正在运行，清理时会一并停止。</p>}
      </SettingsGroup>
      <Updates />
      <div className="settings-search-empty" role="status"><Search size={28} /><p>没有找到匹配的设置</p></div>
      </div>
      </SettingsSearchContext.Provider>
      </div>
    </section>
  </main>;
}
