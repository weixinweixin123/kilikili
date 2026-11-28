import React from 'react';
import ReactDOM from 'react-dom/client';
import { applyTheme } from './theme';
import { fontStack, normalizeFontFamily } from '../shared/fonts.mjs';
import type { PlaylistDisplay, TrackHoverStyle, TrackIndicators, WebTheme } from './types';
import './styles.css';

async function mount() {
  if (window.kilikiliTaskbar) {
    const { TaskbarPopup } = await import('./TaskbarPopup');
    ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><TaskbarPopup /></React.StrictMode>);
    return;
  }
  const appModule = import('./App');
  let initialNotice = '';
  let initialFontScale = 1;
  let initialFontFamily = '';
  let initialPageScale = 1;
  let initialWebTheme: WebTheme = 'app';
  let initialPlaylistDisplay: PlaylistDisplay = { local: 'list', netease: 'tile' };
  let initialPlaylistIconButtons = false;
  let initialNeteaseFullPlaylist = false;
  let initialShufflePlaylistTracks = false;
  let initialTrackIndicators: TrackIndicators = { source: true, download: true };
  let initialSelectOnTrackLocate = false;
  let initialReorderAnimation = true;
  let initialTrackHoverStyle: TrackHoverStyle = 'highlight';
  let initialWheelControls = true;
  let initialRecentPlaylistsFirst = false;
  let initialSkipUnavailable = false;
  if (window.shengban) {
    try { applyTheme(await window.shengban.loadTheme()); }
    catch { initialNotice = '外观设置加载失败，请重试切换主题'; }
    try { initialFontScale = await window.shengban.loadFontScale(); }
    catch { initialNotice ||= '字体大小设置加载失败，将使用默认大小'; }
    try { initialFontFamily = await window.shengban.loadFontFamily(); }
    catch { initialNotice ||= '字体设置加载失败，将使用系统字体'; }
    try { initialPageScale = await window.shengban.loadPageScale(); }
    catch { initialNotice ||= '页面缩放设置加载失败，将使用默认比例'; }
    try { initialWebTheme = await window.shengban.loadWebTheme(); }
    catch { initialNotice ||= 'B站网页外观加载失败，将跟随应用'; }
    try { initialPlaylistDisplay = await window.shengban.loadPlaylistDisplay(); }
    catch { initialNotice ||= '歌单展示设置加载失败，将使用默认视图'; }
    try { initialPlaylistIconButtons = await window.shengban.loadPlaylistIconButtons(); }
    catch { initialNotice ||= '歌单操作按钮设置加载失败'; }
    try { initialNeteaseFullPlaylist = await window.shengban.loadNeteaseFullPlaylist(); }
    catch { initialNotice ||= '网易云歌曲列表设置加载失败'; }
    try { initialShufflePlaylistTracks = await window.shengban.loadShufflePlaylistTracks(); }
    catch { initialNotice ||= '歌单歌曲顺序设置加载失败'; }
    try { initialTrackIndicators = await window.shengban.loadTrackIndicators(); }
    catch { initialNotice ||= '歌曲标志设置加载失败，将使用默认设置'; }
    try { initialSelectOnTrackLocate = await window.shengban.loadTrackLocateSelection(); }
    catch { initialNotice ||= '歌曲定位设置加载失败，定位时将不选中歌曲'; }
    try { initialReorderAnimation = await window.shengban.loadReorderAnimation(); }
    catch { initialNotice ||= '拖动排序动效设置加载失败，将使用默认设置'; }
    try { initialTrackHoverStyle = await window.shengban.loadTrackHoverStyle(); }
    catch { initialNotice ||= '歌曲悬停样式加载失败，将使用高亮'; }
    try { initialRecentPlaylistsFirst = await window.shengban.loadRecentPlaylistsFirst(); }
    catch { initialNotice ||= '最近播放歌单的排序设置加载失败'; }
    try { initialSkipUnavailable = await window.shengban.loadSkipUnavailable(); }
    catch { initialNotice ||= '自动跳过失效歌曲设置加载失败'; }
    try { initialWheelControls = await window.shengban.loadWheelControls(); }
    catch { initialNotice ||= '滚轮控制设置加载失败，将使用默认设置'; }
  } else {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
    try {
      const value = Number(localStorage.getItem('kilikili:font-scale'));
      if (Number.isFinite(value) && value >= 0.8 && value <= 1.3) initialFontScale = value;
      initialFontFamily = normalizeFontFamily(localStorage.getItem('kilikili:font-family'));
      const pageScale = Number(localStorage.getItem('kilikili:page-scale'));
      if (Number.isFinite(pageScale) && pageScale >= 0.75 && pageScale <= 1.5) initialPageScale = pageScale;
      const webTheme = localStorage.getItem('kilikili:web-theme');
      if (webTheme === 'light' || webTheme === 'dark') initialWebTheme = webTheme;
      const display = JSON.parse(localStorage.getItem('kilikili:playlist-display') || 'null');
      initialPlaylistDisplay = { local: display?.local === 'minimal' ? 'minimal' : display?.local === 'tile' ? 'tile' : 'list',
        netease: display?.netease === 'minimal' ? 'minimal' : display?.netease === 'list' ? 'list' : 'tile' };
      initialPlaylistIconButtons = localStorage.getItem('kilikili:playlist-icon-buttons') === 'true';
      initialNeteaseFullPlaylist = localStorage.getItem('kilikili:netease-full-playlist') === 'true';
      initialShufflePlaylistTracks = localStorage.getItem('kilikili:shuffle-playlist-tracks') === 'true';
      const indicators = JSON.parse(localStorage.getItem('kilikili:track-indicators') || 'null');
      initialTrackIndicators = { source: typeof indicators?.source === 'boolean' ? indicators.source : true,
        download: typeof indicators?.download === 'boolean' ? indicators.download : true };
      initialSelectOnTrackLocate = localStorage.getItem('kilikili:select-on-track-locate') === 'true';
      initialReorderAnimation = localStorage.getItem('kilikili:reorder-animation') !== 'false';
      const hover = localStorage.getItem('kilikili:track-hover-style');
      if (hover === 'glide' || hover === 'sweep' || hover === 'bounce' || hover === 'off') initialTrackHoverStyle = hover;
      initialWheelControls = localStorage.getItem('kilikili:wheel-controls') !== 'false';
      initialRecentPlaylistsFirst = localStorage.getItem('kilikili:recent-playlists-first') === 'true';
      initialSkipUnavailable = localStorage.getItem('kilikili:skip-unavailable') === 'true';
    } catch { /* Browser preview settings are optional. */ }
  }
  document.documentElement.style.setProperty('--font-scale', String(initialFontScale));
  document.documentElement.style.setProperty('--app-font-family', fontStack(initialFontFamily));
  if (!window.shengban) {
    document.documentElement.style.zoom = String(initialPageScale);
    document.documentElement.style.setProperty('--page-scale', String(initialPageScale));
  }
  const { App } = await appModule;
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><App initialNotice={initialNotice} initialFontScale={initialFontScale} initialFontFamily={initialFontFamily} initialPageScale={initialPageScale}
      initialWebTheme={initialWebTheme} initialPlaylistDisplay={initialPlaylistDisplay} initialTrackIndicators={initialTrackIndicators}
      initialPlaylistIconButtons={initialPlaylistIconButtons} initialNeteaseFullPlaylist={initialNeteaseFullPlaylist}
      initialShufflePlaylistTracks={initialShufflePlaylistTracks}
      initialSelectOnTrackLocate={initialSelectOnTrackLocate} initialReorderAnimation={initialReorderAnimation}
      initialTrackHoverStyle={initialTrackHoverStyle}
      initialWheelControls={initialWheelControls} initialRecentPlaylistsFirst={initialRecentPlaylistsFirst}
      initialSkipUnavailable={initialSkipUnavailable} /></React.StrictMode>,
  );
}

void mount();
