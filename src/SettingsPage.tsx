import { useEffect, useRef, useState } from 'react';
import { Check, Cloud, Download, HardDrive, Keyboard, LayoutGrid, List, ListMusic, Monitor, Moon, PanelBottom, Play, RefreshCw, Search, Sun, Trash2, Type, UserRound, X, ZoomIn } from 'lucide-react';
import type { AudioCacheStats, AudioOutputs, EqualizerDeviceProfile, PlaylistDisplay, PlaylistScrollbar, TaskbarPlaylist, Theme, TrackHoverStyle, TrackIndicators, WebTheme } from './types';
import type { ShufflePrevious } from '../shared/listening.mjs';
import { NeteaseLocalSettings } from './NeteaseLocalSettings';
import { DownloadSettings } from './DownloadSettings';
import { TaskbarPopupSettings } from './TaskbarPopupSettings';
import { SettingsCategoryContext, SettingsGroup, SettingsRow, SettingsSearchContext } from './SettingsSearch';
import { AccountSettings } from './AccountSettings';
import { NeteaseRefreshSettings } from './NeteaseRefreshSettings';
import { FontSettings } from './FontSettings';
import { GlobalShortcutSettings } from './GlobalShortcutSettings';
import { LibrarySyncSettings } from './LibrarySyncSettings';
import { AppUpdateSettings } from './AppUpdateSettings';
import { LoginStartupSettings } from './LoginStartupSettings';
import { EqualizerSettings } from './EqualizerSettings';
import type { EqualizerSettings as EqualizerValue } from '../shared/equalizer.mjs';

const categories = [
  { label: '外观', icon: Sun, groups: ['settings-appearance-title'] },
  { label: '常规', icon: Monitor, groups: ['settings-general-title'] },
  { label: '播放', icon: Play, groups: ['settings-playback-title'] },
  { label: '歌单与歌曲', icon: ListMusic, groups: ['settings-playlist-display-title', 'settings-track-indicators-title', 'settings-netease-refresh-title'] },
  { label: '任务栏悬浮窗', icon: PanelBottom, groups: ['settings-taskbar-popup-title'] },
  { label: '快捷键', icon: Keyboard, groups: ['settings-global-shortcuts-title'] },
  { label: '账号', icon: UserRound, groups: ['settings-accounts-title'] },
  { label: '跨设备同步', icon: Cloud, groups: ['settings-library-sync-title'] },
  { label: '下载与缓存', icon: HardDrive, groups: ['settings-download-title', 'settings-local-music-title', 'settings-cache-title'] },
  { label: '应用更新', icon: Download, groups: ['settings-app-update-title'] },
] as const;

interface Props {
  theme: Theme;
  onThemeChange(theme: Theme): void;
  fontScale: number;
  onFontScaleChange(scale: number): void;
  fontFamily: string;
  fontFamilySaving: boolean;
  onFontFamilyChange(family: string): Promise<void>;
  pageScale: number;
  onPageScaleChange(scale: number): void;
  playlistDisplay: PlaylistDisplay;
  playlistDisplaySaving: boolean;
  onPlaylistDisplayChange(value: PlaylistDisplay): void;
  playlistIconButtons: boolean;
  playlistIconButtonsSaving: boolean;
  onPlaylistIconButtonsChange(value: boolean): void;
  neteaseFullPlaylist: boolean;
  neteaseFullPlaylistSaving: boolean;
  shufflePlaylistTracks: boolean;
  shufflePlaylistTracksSaving: boolean;
  onShufflePlaylistTracksChange(value: boolean): void;
  onNeteaseFullPlaylistChange(value: boolean): void;
  trackIndicators: TrackIndicators;
  trackIndicatorsSaving: boolean;
  onTrackIndicatorsChange(value: TrackIndicators): void;
  selectOnTrackLocate: boolean;
  trackLocateSelectionSaving: boolean;
  onTrackLocateSelectionChange(value: boolean): void;
  reorderAnimation: boolean;
  reorderAnimationSaving: boolean;
  onReorderAnimationChange(value: boolean): void;
  trackHoverStyle: TrackHoverStyle;
  playlistScrollbar: PlaylistScrollbar;
  scrollbarSaving: boolean;
  onPlaylistScrollbarChange(value: PlaylistScrollbar): void;
  trackHoverStyleSaving: boolean;
  onTrackHoverStyleChange(value: TrackHoverStyle): void;
  recentPlaylistsFirst: boolean;
  recentPlaylistsFirstSaving: boolean;
  onRecentPlaylistsFirstChange(value: boolean): void;
  skipUnavailable: boolean;
  skipUnavailableSaving: boolean;
  onSkipUnavailableChange(value: boolean): void;
  shufflePrevious: ShufflePrevious;
  shufflePreviousSaving: boolean;
  onShufflePreviousChange(value: ShufflePrevious): void;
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
  wheelControls: boolean;
  wheelControlsSaving: boolean;
  onWheelControlsChange(enabled: boolean): void;
  webTheme: WebTheme;
  webThemeSaving: boolean;
  onWebThemeChange(theme: WebTheme): void;
  cache: AudioCacheStats | null;
  cacheBusy: boolean;
  onRefreshCache(): void;
  onClearCache(): void;
  onSaveCacheLimit(limitMb: number): Promise<boolean>;
  onOpenDownloads(): void;
  taskbarPlaylists: TaskbarPlaylist[];
  onTaskbarSettingsActive(active: boolean): void;
}

export function SettingsPage({ theme, onThemeChange, fontScale, onFontScaleChange, pageScale, onPageScaleChange,
  fontFamily, fontFamilySaving, onFontFamilyChange,
  playlistDisplay, playlistDisplaySaving, onPlaylistDisplayChange, trackIndicators, trackIndicatorsSaving, onTrackIndicatorsChange,
  playlistIconButtons, playlistIconButtonsSaving, onPlaylistIconButtonsChange,
  neteaseFullPlaylist, neteaseFullPlaylistSaving, onNeteaseFullPlaylistChange,
  shufflePlaylistTracks, shufflePlaylistTracksSaving, onShufflePlaylistTracksChange,
  selectOnTrackLocate, trackLocateSelectionSaving, onTrackLocateSelectionChange,
  reorderAnimation, reorderAnimationSaving, onReorderAnimationChange,
  trackHoverStyle, trackHoverStyleSaving, onTrackHoverStyleChange,
  playlistScrollbar, scrollbarSaving, onPlaylistScrollbarChange,
  recentPlaylistsFirst, recentPlaylistsFirstSaving, onRecentPlaylistsFirstChange,
  skipUnavailable, skipUnavailableSaving, onSkipUnavailableChange,
  shufflePrevious, shufflePreviousSaving, onShufflePreviousChange,
  wheelControls, wheelControlsSaving, onWheelControlsChange,
  volumeLeveling, levelingDisabled, onVolumeLevelingChange, pauseOnLeaveVideo, playbackSettingsDisabled, onPauseOnLeaveVideoChange,
  equalizer, onEqualizerChange, equalizerOutputs, equalizerDevices, equalizerDevicesReady, onDeviceEqualizerChange,
  webTheme, webThemeSaving, onWebThemeChange, cache, cacheBusy, onRefreshCache, onClearCache, onSaveCacheLimit, onOpenDownloads,
  taskbarPlaylists, onTaskbarSettingsActive }: Props) {
  const [clearing, setClearing] = useState(false);
  const [cacheLimitDraft, setCacheLimitDraft] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<(typeof categories)[number]>(categories[0]);
  const searchInput = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const searching = Boolean(query.trim());
  useEffect(() => {
    onTaskbarSettingsActive(Boolean(content.current?.querySelector('#settings-taskbar-playlists:not([hidden])')?.closest('.settings-group:not([hidden])')));
    return () => onTaskbarSettingsActive(false);
  }, [category, query, onTaskbarSettingsActive]);
  useEffect(() => { if (content.current) content.current.scrollTop = 0; }, [category, query]);
  const [pageScaleDraft, setPageScaleDraft] = useState(pageScale);
  const pageScaleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageScaleDraftRef = useRef(pageScale);
  const pageScalePointerDown = useRef(false);
  function commitPageScale(value = pageScaleDraftRef.current) {
    if (pageScaleTimer.current) { clearTimeout(pageScaleTimer.current); pageScaleTimer.current = null; }
    const normalized = Math.round(Math.max(0.75, Math.min(1.5, value)) * 100) / 100;
    pageScaleDraftRef.current = normalized;
    setPageScaleDraft(normalized);
    if (normalized !== pageScale) onPageScaleChange(normalized);
  }
  function schedulePageScale(value: number) {
    const normalized = Math.round(Math.max(0.75, Math.min(1.5, value)) * 100) / 100;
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
    if (!pageScaleTimer.current) {
      pageScaleDraftRef.current = pageScale;
      setPageScaleDraft(pageScale);
    }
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
      <header className="settings-heading">
        <h1>设置</h1>
        <div className="settings-heading-search">
          <div className="settings-column">
            <div className="settings-search">
              <Search size={16} aria-hidden="true" />
              <input ref={searchInput} type="search" aria-label="搜索设置" placeholder="搜索设置" value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); }
                }} />
              {query && <button className="icon-button" title="清空搜索" aria-label="清空设置搜索"
                onClick={() => { setQuery(''); searchInput.current?.focus(); }}><X size={15} /></button>}
            </div>
          </div>
        </div>
      </header>
      <nav className="settings-categories" aria-label="设置分类">
        {categories.map(item => <button key={item.label} type="button" aria-current={!searching && category === item ? 'true' : undefined}
          onClick={() => { setCategory(item); setQuery(''); }}>
          <item.icon size={16} aria-hidden="true" /><span>{item.label}</span>
        </button>)}
      </nav>
      <div className="settings-content" ref={content}>
      <SettingsCategoryContext.Provider value={category}>
      <SettingsSearchContext.Provider value={query}>
      <div className="settings-column settings-groups">
      <h2 className="settings-category-title">{searching ? '搜索结果' : category.label}</h2>
      <AccountSettings />
      <SettingsGroup id="settings-appearance-title" title="外观">
        <SettingsRow searchText={`应用字体 字体选择 字体样式 字形 font family 微软雅黑 宋体 楷体 黑体 系统字体 ${fontFamily}`}>
          <FontSettings value={fontFamily} saving={fontFamilySaving} onChange={onFontFamilyChange} />
        </SettingsRow>
        <SettingsRow searchText="页面缩放 整体大小 比例 zoom">
          <div className="settings-label"><strong>页面缩放</strong></div>
          <div className="settings-font-size">
            <ZoomIn size={15} aria-hidden="true" />
            <input aria-label="页面缩放" type="range" min="0.75" max="1.5" step="0.05" value={pageScaleDraft}
              onChange={event => schedulePageScale(Number(event.target.value))}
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
        <SettingsRow searchText="字体大小 调整界面文字尺寸 字号 文字缩放">
          <div className="settings-label"><strong>字体大小</strong><span>调整界面文字尺寸</span></div>
          <div className="settings-font-size">
            <Type size={15} aria-hidden="true" />
            <input aria-label="字体大小" type="range" min="0.8" max="1.3" step="0.05" value={fontScale}
              onChange={event => onFontScaleChange(Number(event.target.value))} />
            <output>{Math.round(fontScale * 100)}%</output>
          </div>
        </SettingsRow>
        <SettingsRow searchText="颜色主题 选择 kilikili 的显示外观 浅色 深色 黑色 白色 暗色 夜间模式">
          <div className="settings-label"><strong>颜色主题</strong><span>选择 kilikili 的显示外观</span></div>
          <div className="settings-segmented" role="group" aria-label="颜色主题">
            <button aria-pressed={theme === 'light'} className={theme === 'light' ? 'active' : ''} onClick={() => onThemeChange('light')}>
              <Sun size={15} />浅色{theme === 'light' && <Check size={13} />}
            </button>
            <button aria-pressed={theme === 'dark'} className={theme === 'dark' ? 'active' : ''} onClick={() => onThemeChange('dark')}>
              <Moon size={15} />深色{theme === 'dark' && <Check size={13} />}
            </button>
          </div>
        </SettingsRow>
        <SettingsRow searchText="歌单滚动条 侧栏 侧边栏 歌曲列表 始终显示 仅滚动时显示 自动隐藏 始终隐藏 不显示">
          <div className="settings-label"><strong>歌单滚动条</strong><span>适用于左侧歌单栏和歌曲列表</span></div>
          <div className="settings-segmented" role="group" aria-label="歌单滚动条">
            {([
              { value: 'always', label: '始终显示' },
              { value: 'auto', label: '仅滚动时显示' },
              { value: 'hidden', label: '始终隐藏' },
            ] as const).map(({ value, label }) => <button key={value} type="button"
              className={playlistScrollbar === value ? 'active' : ''} aria-pressed={playlistScrollbar === value}
              disabled={scrollbarSaving} onClick={() => onPlaylistScrollbarChange(value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="视频网页外观 B站 哔哩哔哩 bilibili 抖音 douyin 跟随应用 浅色 深色 黑色 白色 暗色 夜间模式">
          <div className="settings-label"><strong>视频网页外观</strong></div>
          <div className="settings-segmented settings-web-theme" role="group" aria-label="视频网页外观">
            {([{ value: 'app', label: '跟随应用', icon: Monitor }, { value: 'light', label: '浅色', icon: Sun },
              { value: 'dark', label: '深色', icon: Moon }] as const).map(({ value, label, icon: Icon }) =>
              <button key={value} aria-pressed={webTheme === value} disabled={webThemeSaving}
                className={webTheme === value ? 'active' : ''} onClick={() => onWebThemeChange(value)}>
                <Icon size={15} />{label}
              </button>)}
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup id="settings-playlist-display-title" title="歌单展示">
        <SettingsRow searchText="进入歌单时打乱歌曲 歌单 随机展示 歌曲顺序 洗牌">
          <div className="settings-label"><strong>进入歌单时打乱歌曲</strong><span>适用于我的歌单、网易云和 QQ 音乐歌单。关闭后恢复原顺序。</span></div>
          <button className={`toggle ${shufflePlaylistTracks ? 'on' : ''}`} role="switch" aria-label="进入歌单时打乱歌曲"
            aria-checked={shufflePlaylistTracks} disabled={shufflePlaylistTracksSaving}
            onClick={() => onShufflePlaylistTracksChange(!shufflePlaylistTracks)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="歌单操作按钮 风格 显示 默认 极简 图标 文字 工具栏">
          <div className="settings-label"><strong>歌单操作按钮</strong></div>
          <div className="settings-segmented" role="group" aria-label="歌单操作按钮">
            <button aria-pressed={!playlistIconButtons} className={!playlistIconButtons ? 'active' : ''}
              disabled={playlistIconButtonsSaving} onClick={() => onPlaylistIconButtonsChange(false)}>默认</button>
            <button aria-pressed={playlistIconButtons} className={playlistIconButtons ? 'active' : ''}
              disabled={playlistIconButtonsSaving} onClick={() => onPlaylistIconButtonsChange(true)}>极简</button>
          </div>
        </SettingsRow>
        <SettingsRow searchText="本地 原生 我的歌单 历史播放 网易云 QQ 音乐 在线歌曲列表 分页 页码 整张歌单 不分页 50 首 连续滚动" className="settings-playlist-display">
          <div className="settings-label"><strong>歌单分页</strong><span>适用于我的歌单、网易云和 QQ 音乐歌单</span></div>
          <div className="settings-segmented" role="group" aria-label="歌单分页">
            <button aria-pressed={!neteaseFullPlaylist} className={!neteaseFullPlaylist ? 'active' : ''}
              disabled={neteaseFullPlaylistSaving} onClick={() => onNeteaseFullPlaylistChange(false)}>每页 50 首</button>
            <button aria-pressed={neteaseFullPlaylist} className={neteaseFullPlaylist ? 'active' : ''}
              disabled={neteaseFullPlaylistSaving} onClick={() => onNeteaseFullPlaylistChange(true)}>整张歌单</button>
          </div>
        </SettingsRow>
        <SettingsRow searchText="最近播放的歌单置顶 歌单排序 按播放时间 自动排序 最近使用">
          <div className="settings-label"><strong>最近播放的歌单置顶</strong><span>播放后将歌单移到列表顶部，关闭后恢复手动顺序。</span></div>
          <button className={`toggle ${recentPlaylistsFirst ? 'on' : ''}`} role="switch" aria-label="最近播放的歌单置顶"
            aria-checked={recentPlaylistsFirst} disabled={recentPlaylistsFirstSaving}
            onClick={() => onRecentPlaylistsFirstChange(!recentPlaylistsFirst)}><span /></button>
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
              type="button" aria-pressed={trackHoverStyle === value} disabled={trackHoverStyleSaving}
              onClick={() => onTrackHoverStyleChange(value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="拖动排序动效 歌单 歌曲 移动 避让 动画 排列 拖拽">
          <div className="settings-label"><strong>拖动排序动效</strong></div>
          <button className={`toggle ${reorderAnimation ? 'on' : ''}`} role="switch" aria-label="拖动排序动效"
            aria-checked={reorderAnimation} disabled={reorderAnimationSaving}
            onClick={() => onReorderAnimationChange(!reorderAnimation)}><span /></button>
        </SettingsRow>
        {([{ key: 'local', label: '本地歌单' }, { key: 'netease', label: '在线歌单' }] as const).map(({ key, label }) =>
          <SettingsRow searchText={`${label} ${key === 'local' ? '普通歌单 我的歌单' : ''} 展示方式 封面列表 封面平铺 极简列表 无封面 视图 排列`} className="settings-playlist-display" key={key}>
            <div className="settings-label"><strong>{label}</strong></div>
            <div className="settings-segmented" role="group" aria-label={`${label}展示方式`}>
              {([{ value: 'list', label: '封面列表', icon: ListMusic }, { value: 'tile', label: '封面平铺', icon: LayoutGrid },
                { value: 'minimal', label: '极简列表', icon: List }] as const)
                .map(({ value, label: modeLabel, icon: Icon }) => <button key={value} aria-pressed={playlistDisplay[key] === value}
                  disabled={playlistDisplaySaving} className={playlistDisplay[key] === value ? 'active' : ''}
                  onClick={() => onPlaylistDisplayChange({ ...playlistDisplay, [key]: value })}><Icon size={15} />{modeLabel}</button>)}
            </div>
          </SettingsRow>)}
        <SettingsRow searchText="定位歌曲时选中 点击底栏歌名 跳转 高亮 选择 自动选中 正在播放">
          <div className="settings-label"><strong>定位歌曲时选中</strong></div>
          <button className={`toggle ${selectOnTrackLocate ? 'on' : ''}`} role="switch" aria-label="定位歌曲时选中"
            aria-checked={selectOnTrackLocate} disabled={trackLocateSelectionSaving}
            onClick={() => onTrackLocateSelectionChange(!selectOnTrackLocate)}><span /></button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup id="settings-track-indicators-title" title="歌曲标志">
        {([{ key: 'source', label: '歌曲来源标志', name: '显示歌曲来源标志' },
          { key: 'download', label: '已下载标志', name: '显示已下载标志' }] as const).map(({ key, label, name }) =>
          <SettingsRow searchText={`${label} ${name} 图标 ${key === 'source' ? 'B站 网易云 本地 来源' : '下载状态'}`} key={key}>
            <div className="settings-label"><strong>{label}</strong></div>
            <button className={`toggle ${trackIndicators[key] ? 'on' : ''}`} role="switch" aria-label={name}
              aria-checked={trackIndicators[key]} disabled={trackIndicatorsSaving}
              onClick={() => onTrackIndicatorsChange({ ...trackIndicators, [key]: !trackIndicators[key] })}><span /></button>
          </SettingsRow>)}
      </SettingsGroup>

      <SettingsGroup id="settings-playback-title" title="播放">
        <SettingsRow searchText="随机播放时的上一首 回到上一首已播歌曲 播放历史 再随机选一首 切歌" className="settings-shuffle-previous">
          <div className="settings-label"><strong>随机播放时的上一首</strong></div>
          <div className="settings-segmented" role="group" aria-label="随机播放时的上一首">
            {([{ value: 'history', label: '回到上一首已播歌曲' }, { value: 'random', label: '再随机选一首' }] as const)
              .map(({ value, label }) => <button key={value} aria-pressed={shufflePrevious === value}
                className={shufflePrevious === value ? 'active' : ''} disabled={shufflePreviousSaving}
                onClick={() => onShufflePreviousChange(value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="自动跳过失效歌曲 网易云 QQ 音乐 抖音 版权 下架 试听 无法播放">
          <div className="settings-label"><strong>自动跳过无法播放的歌曲</strong><span>平台确认歌曲受限、仅可试听或视频已失效时，继续播放下一首。</span></div>
          <button className={`toggle ${skipUnavailable ? 'on' : ''}`} role="switch" aria-label="自动跳过无法播放的歌曲"
            aria-checked={skipUnavailable} disabled={skipUnavailableSaving}
            onClick={() => onSkipUnavailableChange(!skipUnavailable)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="滚轮控制音量和进度 倍速 鼠标 滑条 快进 快退 任务栏">
          <div className="settings-label"><strong>播放控件滚轮调节</strong><span>悬停在音量条、进度条或倍速按钮和滑块上滚动鼠标滚轮</span></div>
          <button className={`toggle ${wheelControls ? 'on' : ''}`} role="switch" aria-label="播放控件滚轮调节"
            aria-checked={wheelControls} disabled={wheelControlsSaving}
            onClick={() => onWheelControlsChange(!wheelControls)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="离开视频页时暂停播放 退出视频 B站">
          <div className="settings-label"><strong>离开视频页时暂停播放</strong></div>
          <button className={`toggle ${pauseOnLeaveVideo ? 'on' : ''}`} role="switch" aria-label="离开视频页时暂停播放"
            aria-checked={pauseOnLeaveVideo} disabled={playbackSettingsDisabled}
            onClick={() => onPauseOnLeaveVideoChange(!pauseOnLeaveVideo)}><span /></button>
        </SettingsRow>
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

      <TaskbarPopupSettings playlists={taskbarPlaylists} />
      <GlobalShortcutSettings />
      <NeteaseRefreshSettings />
      <LibrarySyncSettings />
      <AppUpdateSettings />
      <LoginStartupSettings />

      <DownloadSettings onOpen={onOpenDownloads} />

      <NeteaseLocalSettings />

      <SettingsGroup id="settings-cache-title" title="播放缓存">
        <SettingsRow className="settings-cache-row" searchText="缓存容量上限 自定义大小 最大空间 限制 MB GB 播放缓存">
          <div className="settings-label"><strong>缓存容量上限</strong><span>超出上限时，优先清理最久未使用的缓存。</span></div>
          <form className="settings-cache-limit" onSubmit={event => {
            event.preventDefault();
            if (canSaveCacheLimit) void onSaveCacheLimit(nextLimitMb).then(saved => { if (saved) setCacheLimitDraft(null); });
          }}>
            <label className="settings-number-control">
              <input type="number" min={1} max={maxLimitMb} step={1} aria-label="缓存容量上限（MB）"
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
      <div className="settings-search-empty" role="status"><Search size={28} /><p>没有找到匹配的设置</p></div>
      </div>
      </SettingsSearchContext.Provider>
      </SettingsCategoryContext.Provider>
      </div>
    </section>
  </main>;
}
