import { useEffect, useRef, useState } from 'react';
import { Check, HardDrive, LayoutGrid, List, ListMusic, Monitor, Moon, RefreshCw, Search, Sun, Trash2, Type, X, ZoomIn } from 'lucide-react';
import type { AudioCacheStats, PlaylistDisplay, Theme, TrackIndicators, WebTheme } from './types';
import { NeteaseLocalSettings } from './NeteaseLocalSettings';
import { DownloadSettings } from './DownloadSettings';
import { TaskbarPopupSettings } from './TaskbarPopupSettings';
import { SettingsGroup, SettingsRow, SettingsSearchContext } from './SettingsSearch';
import { AccountSettings } from './AccountSettings';
import { NeteaseRefreshSettings } from './NeteaseRefreshSettings';
import { FontSettings } from './FontSettings';
import { GlobalShortcutSettings } from './GlobalShortcutSettings';
import { LibrarySyncSettings } from './LibrarySyncSettings';
import { AppUpdateSettings } from './AppUpdateSettings';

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
  trackIndicators: TrackIndicators;
  trackIndicatorsSaving: boolean;
  onTrackIndicatorsChange(value: TrackIndicators): void;
  selectOnTrackLocate: boolean;
  trackLocateSelectionSaving: boolean;
  onTrackLocateSelectionChange(value: boolean): void;
  reorderAnimation: boolean;
  reorderAnimationSaving: boolean;
  onReorderAnimationChange(value: boolean): void;
  volumeLeveling: boolean;
  levelingDisabled: boolean;
  onVolumeLevelingChange(enabled: boolean): void;
  pauseOnLeaveVideo: boolean;
  playbackSettingsDisabled: boolean;
  onPauseOnLeaveVideoChange(enabled: boolean): void;
  webTheme: WebTheme;
  webThemeSaving: boolean;
  onWebThemeChange(theme: WebTheme): void;
  cache: AudioCacheStats | null;
  cacheBusy: boolean;
  onRefreshCache(): void;
  onClearCache(): void;
  onOpenDownloads(): void;
}

export function SettingsPage({ theme, onThemeChange, fontScale, onFontScaleChange, pageScale, onPageScaleChange,
  fontFamily, fontFamilySaving, onFontFamilyChange,
  playlistDisplay, playlistDisplaySaving, onPlaylistDisplayChange, trackIndicators, trackIndicatorsSaving, onTrackIndicatorsChange,
  selectOnTrackLocate, trackLocateSelectionSaving, onTrackLocateSelectionChange,
  reorderAnimation, reorderAnimationSaving, onReorderAnimationChange,
  volumeLeveling, levelingDisabled, onVolumeLevelingChange, pauseOnLeaveVideo, playbackSettingsDisabled, onPauseOnLeaveVideoChange, webTheme, webThemeSaving, onWebThemeChange, cache, cacheBusy, onRefreshCache, onClearCache, onOpenDownloads }: Props) {
  const [clearing, setClearing] = useState(false);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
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
  const cacheSize = cache ? `${(cache.bytes / 1048576).toFixed(1)} MB / ${cache.limitBytes / 1073741824} GB` : '读取中';
  return <main className="settings-workspace" aria-label="设置">
    <section className="settings-page">
      <header className="settings-heading">
        <h1>设置</h1>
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
      </header>
      <SettingsSearchContext.Provider value={query}>
      <div className="settings-groups">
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
        <SettingsRow searchText="B站网页外观 哔哩哔哩 bilibili 跟随应用 浅色 深色 黑色 白色 暗色 夜间模式">
          <div className="settings-label"><strong>B站网页外观</strong></div>
          <div className="settings-segmented settings-web-theme" role="group" aria-label="B站网页外观">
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
        <SettingsRow searchText="拖动排序动效 歌单 歌曲 移动 避让 动画 排列 拖拽">
          <div className="settings-label"><strong>拖动排序动效</strong></div>
          <button className={`toggle ${reorderAnimation ? 'on' : ''}`} role="switch" aria-label="拖动排序动效"
            aria-checked={reorderAnimation} disabled={reorderAnimationSaving}
            onClick={() => onReorderAnimationChange(!reorderAnimation)}><span /></button>
        </SettingsRow>
        {([{ key: 'local', label: '本地歌单' }, { key: 'netease', label: '网易云歌单' }] as const).map(({ key, label }) =>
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
      </SettingsGroup>

      <TaskbarPopupSettings />
      <GlobalShortcutSettings />
      <NeteaseRefreshSettings />
      <LibrarySyncSettings />
      <AppUpdateSettings />

      <DownloadSettings onOpen={onOpenDownloads} />

      <NeteaseLocalSettings />

      <SettingsGroup id="settings-cache-title" title="播放缓存">
        <SettingsRow searchText="临时音频缓存 自动管理的缓存可清理 已下载歌曲和本地文件不会受影响 刷新缓存用量 清空缓存 清理 存储 空间">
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
    </section>
  </main>;
}
