import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, HardDrive, LayoutGrid, List, ListMusic, Monitor, Moon, RefreshCw, Search, Sun, Trash2, Type, X, ZoomIn } from 'lucide-react';
import type { AudioCacheStats, AudioOutputs, EqualizerDeviceProfile, TaskbarPlaylist } from './types';
import type { Preferences } from './usePreferences';
import { coverGlowPages, type CoverGlow } from '../shared/cover-glow.mjs';
import { NeteaseLocalSettings } from './NeteaseLocalSettings';
import { DownloadSettings } from './DownloadSettings';
import { TaskbarPopupSettings } from './TaskbarPopupSettings';
import { SettingsGroup, SettingsRow, SettingsSearchContext } from './SettingsSearch';
import { SettingsNavigation } from './SettingsNavigation';
import { AccountSettings } from './AccountSettings';
import { NeteaseRefreshSettings } from './NeteaseRefreshSettings';
import { FontSettings } from './FontSettings';
import { GlobalShortcutSettings } from './GlobalShortcutSettings';
import { LibrarySyncSettings } from './LibrarySyncSettings';
import { AppUpdateSettings } from './AppUpdateSettings';
import { LoginStartupSettings } from './LoginStartupSettings';
import { EqualizerSettings } from './EqualizerSettings';
import type { EqualizerSettings as EqualizerValue } from '../shared/equalizer.mjs';


const glowLabels = {
  playlist: '我的歌单', history: '历史播放', netease: '网易云歌单', qqmusic: 'QQ 音乐歌单',
  lyrics: '歌词页', study: '学唱模式', inspiration: '灵感模式', popup: '悬浮窗',
};

function CoverGlowSettings({ values: { coverGlow }, saving, change }: Preferences) {
  function setAll(enabled: boolean) {
    const next: CoverGlow = { ...coverGlow };
    for (const page of coverGlowPages) next[page] = enabled;
    void change('coverGlow', next);
  }
  return <SettingsRow className="settings-cover-glow"
    searchText={`封面光晕 背景光晕 歌词光晕 背景颜色 晕染 渐变 取色 任务栏悬浮窗 浮窗 本地歌单 QQ音乐 ${Object.values(glowLabels).join('光晕 ')}光晕`}>
    <div className="settings-label">
      <strong>封面光晕</strong>
      <div className="settings-glow-all">
        {[true, false].map(enabled => <button key={String(enabled)} type="button"
          disabled={saving.coverGlow || coverGlowPages.every(page => coverGlow[page] === enabled)}
          onClick={() => setAll(enabled)}>{enabled ? '全部开启' : '全部关闭'}</button>)}
      </div>
    </div>
    <div className="settings-glow-pages" role="group" aria-label="封面光晕">
      {coverGlowPages.map(page => <label key={page}>
        <input type="checkbox" checked={coverGlow[page]} disabled={saving.coverGlow}
          onChange={event => change('coverGlow', { ...coverGlow, [page]: event.target.checked })} />
        {glowLabels[page]}
      </label>)}
    </div>
  </SettingsRow>;
}

interface Props {
  preferences: Preferences;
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

export function SettingsPage({ preferences, searchTarget,
  volumeLeveling, levelingDisabled, onVolumeLevelingChange, pauseOnLeaveVideo, playbackSettingsDisabled, onPauseOnLeaveVideoChange,
  equalizer, onEqualizerChange, equalizerOutputs, equalizerDevices, equalizerDevicesReady, onDeviceEqualizerChange,
  cache, cacheBusy, onRefreshCache, onClearCache, onSaveCacheLimit, onOpenDownloads,
  taskbarPlaylists, onTaskbarSettingsActive }: Props) {
  const { values, saving, change } = preferences;
  const { theme, fontScale, pageScale, fontFamily, webTheme, playlistDisplay, trackIndicators,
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
    const normalized = Math.round(Math.max(0.75, Math.min(1.5, value)) * 100) / 100;
    pageScaleDraftRef.current = normalized;
    setPageScaleDraft(normalized);
    if (normalized !== pageScale) change('pageScale', normalized);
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
      <AccountSettings />
      <LoginStartupSettings />
      <SettingsGroup id="settings-appearance-title" title="外观">
        <SettingsRow searchText={`应用字体 字体选择 字体样式 字形 font family 微软雅黑 宋体 楷体 黑体 系统字体 ${fontFamily}`}>
          <FontSettings value={fontFamily} saving={Boolean(saving.fontFamily)} onChange={family => change('fontFamily', family)} />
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
              onChange={event => change('fontScale', Number(event.target.value))} />
            <output>{Math.round(fontScale * 100)}%</output>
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
        <CoverGlowSettings {...preferences} />
        <SettingsRow searchText="列表滚动条 歌单滚动条 侧栏 侧边栏 歌曲列表 评论 播放队列 始终显示 仅滚动时显示 自动隐藏 始终隐藏 不显示">
          <div className="settings-label"><strong>列表滚动条</strong><span>适用于歌单侧栏、歌曲列表、评论和播放队列</span></div>
          <div className="settings-segmented" role="group" aria-label="列表滚动条">
            {([
              { value: 'always', label: '始终显示' },
              { value: 'auto', label: '仅滚动时显示' },
              { value: 'hidden', label: '始终隐藏' },
            ] as const).map(({ value, label }) => <button key={value} type="button"
              className={playlistScrollbar === value ? 'active' : ''} aria-pressed={playlistScrollbar === value}
              disabled={saving.playlistScrollbar} onClick={() => change('playlistScrollbar', value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="视频网页外观 B站 哔哩哔哩 bilibili 抖音 douyin 跟随应用 浅色 深色 黑色 白色 暗色 夜间模式">
          <div className="settings-label"><strong>视频网页外观</strong></div>
          <div className="settings-segmented settings-web-theme" role="group" aria-label="视频网页外观">
            {([{ value: 'app', label: '跟随应用', icon: Monitor }, { value: 'light', label: '浅色', icon: Sun },
              { value: 'dark', label: '深色', icon: Moon }] as const).map(({ value, label, icon: Icon }) =>
              <button key={value} aria-pressed={webTheme === value} disabled={saving.webTheme}
                className={webTheme === value ? 'active' : ''} onClick={() => change('webTheme', value)}>
                <Icon size={15} />{label}
              </button>)}
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup id="settings-playback-title" title="播放">
        <SettingsRow searchText="随机播放时的上一首 回到上一首已播歌曲 播放历史 再随机选一首 切歌" className="settings-shuffle-previous">
          <div className="settings-label"><strong>随机播放时的上一首</strong></div>
          <div className="settings-segmented" role="group" aria-label="随机播放时的上一首">
            {([{ value: 'history', label: '回到上一首已播歌曲' }, { value: 'random', label: '再随机选一首' }] as const)
              .map(({ value, label }) => <button key={value} aria-pressed={shufflePrevious === value}
                className={shufflePrevious === value ? 'active' : ''} disabled={saving.shufflePrevious}
                onClick={() => change('shufflePrevious', value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="自动跳过失效歌曲 网易云 QQ 音乐 抖音 版权 下架 试听 无法播放">
          <div className="settings-label"><strong>自动跳过无法播放的歌曲</strong><span>平台确认歌曲受限、仅可试听或视频已失效时，继续播放下一首。</span></div>
          <button className={`toggle ${skipUnavailable ? 'on' : ''}`} role="switch" aria-label="自动跳过无法播放的歌曲"
            aria-checked={skipUnavailable} disabled={saving.skipUnavailable}
            onClick={() => change('skipUnavailable', !skipUnavailable)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="滚轮控制音量和进度 倍速 鼠标 滑条 快进 快退 任务栏">
          <div className="settings-label"><strong>播放控件滚轮调节</strong><span>悬停在音量条、进度条或倍速按钮和滑块上滚动鼠标滚轮</span></div>
          <button className={`toggle ${wheelControls ? 'on' : ''}`} role="switch" aria-label="播放控件滚轮调节"
            aria-checked={wheelControls} disabled={saving.wheelControls}
            onClick={() => change('wheelControls', !wheelControls)}><span /></button>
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

      <SettingsGroup id="settings-playlist-display-title" title="歌单展示">
        <SettingsRow searchText="进入歌单时打乱歌曲 歌单 随机展示 歌曲顺序 洗牌">
          <div className="settings-label"><strong>进入歌单时打乱歌曲</strong><span>适用于我的歌单、网易云和 QQ 音乐歌单。关闭后恢复原顺序。</span></div>
          <button className={`toggle ${shufflePlaylistTracks ? 'on' : ''}`} role="switch" aria-label="进入歌单时打乱歌曲"
            aria-checked={shufflePlaylistTracks} disabled={saving.shufflePlaylistTracks}
            onClick={() => change('shufflePlaylistTracks', !shufflePlaylistTracks)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="歌单操作按钮 风格 显示 默认 极简 图标 文字 工具栏">
          <div className="settings-label"><strong>歌单操作按钮</strong></div>
          <div className="settings-segmented" role="group" aria-label="歌单操作按钮">
            <button aria-pressed={!playlistIconButtons} className={!playlistIconButtons ? 'active' : ''}
              disabled={saving.playlistIconButtons} onClick={() => change('playlistIconButtons', false)}>默认</button>
            <button aria-pressed={playlistIconButtons} className={playlistIconButtons ? 'active' : ''}
              disabled={saving.playlistIconButtons} onClick={() => change('playlistIconButtons', true)}>极简</button>
          </div>
        </SettingsRow>
        <SettingsRow searchText="本地 原生 我的歌单 历史播放 网易云 QQ 音乐 在线歌曲列表 分页 页码 整张歌单 不分页 50 首 连续滚动" className="settings-playlist-display">
          <div className="settings-label"><strong>歌单分页</strong><span>适用于我的歌单、网易云和 QQ 音乐歌单</span></div>
          <div className="settings-segmented" role="group" aria-label="歌单分页">
            <button aria-pressed={!neteaseFullPlaylist} className={!neteaseFullPlaylist ? 'active' : ''}
              disabled={saving.neteaseFullPlaylist} onClick={() => change('neteaseFullPlaylist', false)}>每页 50 首</button>
            <button aria-pressed={neteaseFullPlaylist} className={neteaseFullPlaylist ? 'active' : ''}
              disabled={saving.neteaseFullPlaylist} onClick={() => change('neteaseFullPlaylist', true)}>整张歌单</button>
          </div>
        </SettingsRow>
        <SettingsRow searchText="最近播放的歌单置顶 歌单排序 按播放时间 自动排序 最近使用">
          <div className="settings-label"><strong>最近播放的歌单置顶</strong><span>播放后将歌单移到列表顶部，关闭后恢复手动顺序。</span></div>
          <button className={`toggle ${recentPlaylistsFirst ? 'on' : ''}`} role="switch" aria-label="最近播放的歌单置顶"
            aria-checked={recentPlaylistsFirst} disabled={saving.recentPlaylistsFirst}
            onClick={() => change('recentPlaylistsFirst', !recentPlaylistsFirst)}><span /></button>
        </SettingsRow>
        <SettingsRow searchText="歌曲分隔线 歌曲分割线 歌曲之间的分割线 列表 行间 横线 显示 隐藏 本地 在线">
          <div className="settings-label"><strong>歌曲分隔线</strong><span>在歌单的相邻歌曲之间显示细线</span></div>
          <button className={`toggle ${trackDividers ? 'on' : ''}`} role="switch" aria-label="歌曲分隔线"
            aria-checked={trackDividers} disabled={saving.trackDividers}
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
              type="button" aria-pressed={trackHoverStyle === value} disabled={saving.trackHoverStyle}
              onClick={() => change('trackHoverStyle', value)}>{label}</button>)}
          </div>
        </SettingsRow>
        <SettingsRow searchText="拖动排序动效 歌单 歌曲 移动 避让 动画 排列 拖拽">
          <div className="settings-label"><strong>拖动排序动效</strong></div>
          <button className={`toggle ${reorderAnimation ? 'on' : ''}`} role="switch" aria-label="拖动排序动效"
            aria-checked={reorderAnimation} disabled={saving.reorderAnimation}
            onClick={() => change('reorderAnimation', !reorderAnimation)}><span /></button>
        </SettingsRow>
        {([{ key: 'local', label: '本地歌单' }, { key: 'netease', label: '在线歌单' }] as const).map(({ key, label }) =>
          <SettingsRow searchText={`${label} ${key === 'local' ? '普通歌单 我的歌单' : ''} 展示方式 封面列表 封面平铺 极简列表 无封面 视图 排列`} className="settings-playlist-display" key={key}>
            <div className="settings-label"><strong>{label}</strong></div>
            <div className="settings-segmented" role="group" aria-label={`${label}展示方式`}>
              {([{ value: 'list', label: '封面列表', icon: ListMusic }, { value: 'tile', label: '封面平铺', icon: LayoutGrid },
                { value: 'minimal', label: '极简列表', icon: List }] as const)
                .map(({ value, label: modeLabel, icon: Icon }) => <button key={value} aria-pressed={playlistDisplay[key] === value}
                  disabled={saving.playlistDisplay} className={playlistDisplay[key] === value ? 'active' : ''}
                  onClick={() => change('playlistDisplay', { ...playlistDisplay, [key]: value })}><Icon size={15} />{modeLabel}</button>)}
            </div>
          </SettingsRow>)}
        <SettingsRow searchText="定位歌曲时选中 点击底栏歌名 跳转 高亮 选择 自动选中 正在播放">
          <div className="settings-label"><strong>定位歌曲时选中</strong></div>
          <button className={`toggle ${selectOnTrackLocate ? 'on' : ''}`} role="switch" aria-label="定位歌曲时选中"
            aria-checked={selectOnTrackLocate} disabled={saving.selectOnTrackLocate}
            onClick={() => change('selectOnTrackLocate', !selectOnTrackLocate)}><span /></button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup id="settings-track-indicators-title" title="歌曲标志">
        {([{ key: 'source', label: '歌曲来源标志', name: '显示歌曲来源标志' },
          { key: 'download', label: '已下载标志', name: '显示已下载标志' }] as const).map(({ key, label, name }) =>
          <SettingsRow searchText={`${label} ${name} 图标 ${key === 'source' ? 'B站 网易云 本地 来源' : '下载状态'}`} key={key}>
            <div className="settings-label"><strong>{label}</strong></div>
            <button className={`toggle ${trackIndicators[key] ? 'on' : ''}`} role="switch" aria-label={name}
              aria-checked={trackIndicators[key]} disabled={saving.trackIndicators}
              onClick={() => change('trackIndicators', { ...trackIndicators, [key]: !trackIndicators[key] })}><span /></button>
          </SettingsRow>)}
      </SettingsGroup>

      <NeteaseRefreshSettings />
      <TaskbarPopupSettings playlists={taskbarPlaylists} />
      <GlobalShortcutSettings />
      <LibrarySyncSettings />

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
      <AppUpdateSettings />
      <div className="settings-search-empty" role="status"><Search size={28} /><p>没有找到匹配的设置</p></div>
      </div>
      </SettingsSearchContext.Provider>
      </div>
    </section>
  </main>;
}
