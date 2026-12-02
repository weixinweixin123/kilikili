import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft, AudioLines, ChartNoAxesColumn, Clock3, Download, Check, HardDrive, Headphones, Heart, House, ListPlus, LoaderCircle, ListMusic, MoreHorizontal, Trash2,
  Copy, Maximize, MessageCircle, Mic2, Minus, Music2, PanelTop, Pause, Play, Plus, Settings, Square,
  RectangleHorizontal, RefreshCcw, Repeat1, RotateCcw, Scissors, Search, Video,
  SkipBack, SkipForward, Sparkles, Volume2, VolumeX, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { KaraokeAudio } from './audio';
import { SingingRecorder } from './recorder.mjs';
import { RecordingPanel } from './RecordingPanel';
import { PlaylistDialog, PlaylistIconButtons, PlaylistSidebar, PlaylistView, TrashView, type LibraryDialog, type TrackReveal } from './MusicLibrary';
import { PlaylistBindingsDialog } from './PlaylistBindingsDialog';
import { PlaylistCleanupDialog } from './PlaylistCleanupDialog';
import { MultiPlaylistDialog, type PlaylistChoice } from './MultiPlaylistDialog';
import { useMusicLibrary } from './useMusicLibrary';
import { useEventCallback } from './useEventCallback';
import { useListeningQueue } from './useListeningQueue';
import { PlaybackQueue } from './PlaybackQueue';
import { CommentsPanel } from './CommentsPanel';
import { neteaseSongId } from '../shared/netease.mjs';
import { usePlaylistTrackOrder } from './usePlaylistTrackOrder';
import { ActionMenu } from './ActionMenu';
import type { AudioSettings, StartupSettings, SyncedSettings, TrackHoverStyle } from './types';
import { PlaybackSeekBar } from './SeekBar';
import { createPlaybackSource } from './playback-source';
import { TaskbarPlaybackSync } from './TaskbarPlaybackSync';
import { stepVolume, useRangeWheel } from './useRangeWheel';
import { NeteasePage, type NeteaseMixDirectory, type NeteasePlayablePlaylist, type NeteasePlaylistAccess } from './NeteasePage';
import { isPlayMode, PlaybackModeSelect } from './PlaybackModeSelect';
import { PlaybackRateControl } from './PlaybackRateControl';
import { SongTrimDialog } from './SongTrimDialog';
import { songTrimRange, type SongTrim } from '../shared/song-trim.mjs';
import { SearchProviderSelect } from './SearchProviderSelect';
import { applyTheme } from './theme';
import { fontStack } from '../shared/fonts.mjs';
import { formatTime, isBilibiliUrl, songQuery } from '../shared/bilibili.mjs';
import { canonicalVideoUrl, findTrackInPlaylists, isBilibiliTrack, normalizeTrack, trackIdentity, videoCover, TRASH_PLAYLIST_ID } from '../shared/library.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import { mergePlaylistsForPlayback, normalizePlaylistOrigin, normalizeWorkspace, PLAYBACK_HISTORY_ID, recordPlaylistPlay, sortRecentlyPlayedPlaylists } from '../shared/listening.mjs';
import type { PlaylistOrigin, PlaylistOrigins } from '../shared/listening.mjs';
import type { AudioCacheStats, AudioDownloadProgress, BrowserState, GlobalShortcutAction, NeteaseCollection, PlaylistDisplay, Presentation, RecentTrack, Theme, WebTheme, TaskbarAction, TaskbarRequest, TaskbarState, TrackIndicators, WorkspaceState } from './types';

const SettingsPage = lazy(() => import('./SettingsPage').then(module => ({ default: module.SettingsPage })));
const LyricsPage = lazy(() => import('./LyricsPage').then(module => ({ default: module.LyricsPage })));
const InspirationView = lazy(() => import('./InspirationView').then(module => ({ default: module.InspirationView })));
const SongRecognition = lazy(() => import('./SongRecognition').then(module => ({ default: module.SongRecognition })));
const ListeningStatsPage = lazy(() => import('./ListeningStatsPage').then(module => ({ default: module.ListeningStatsPage })));

type AppMode = 'karaoke' | 'listen';
type ListenPage = WorkspaceState['listenPage'];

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

export function App({ initialSettings, initialNotice = '' }: { initialSettings: StartupSettings; initialNotice?: string }) {
  const [theme, setTheme] = useState(initialSettings.theme);
  const [fontScale, setFontScale] = useState(initialSettings.fontScale);
  const [fontFamily, setFontFamily] = useState(initialSettings.fontFamily);
  const [fontFamilySaving, setFontFamilySaving] = useState(false);
  const [pageScale, setPageScale] = useState(initialSettings.pageScale);
  const [webTheme, setWebTheme] = useState(initialSettings.webTheme);
  const [webThemeSaving, setWebThemeSaving] = useState(false);
  const [playlistDisplay, setPlaylistDisplay] = useState(initialSettings.playlistDisplay);
  const [playlistDisplaySaving, setPlaylistDisplaySaving] = useState(false);
  const [playlistIconButtons, setPlaylistIconButtons] = useState(initialSettings.playlistIconButtons);
  const [playlistIconButtonsSaving, setPlaylistIconButtonsSaving] = useState(false);
  const [neteaseFullPlaylist, setNeteaseFullPlaylist] = useState(initialSettings.neteaseFullPlaylist);
  const [neteaseFullPlaylistSaving, setNeteaseFullPlaylistSaving] = useState(false);
  const [shufflePlaylistTracks, setShufflePlaylistTracks] = useState(initialSettings.shufflePlaylistTracks);
  const [shufflePlaylistTracksSaving, setShufflePlaylistTracksSaving] = useState(false);
  const [localPlaylistVisit, setLocalPlaylistVisit] = useState(0);
  const [trackIndicators, setTrackIndicators] = useState(initialSettings.trackIndicators);
  const [trackIndicatorsSaving, setTrackIndicatorsSaving] = useState(false);
  const [selectOnTrackLocate, setSelectOnTrackLocate] = useState(initialSettings.selectOnTrackLocate);
  const [trackLocateSelectionSaving, setTrackLocateSelectionSaving] = useState(false);
  const [reorderAnimation, setReorderAnimation] = useState(initialSettings.reorderAnimation);
  const [reorderAnimationSaving, setReorderAnimationSaving] = useState(false);
  const [trackHoverStyle, setTrackHoverStyle] = useState(initialSettings.trackHoverStyle);
  const [trackHoverStyleSaving, setTrackHoverStyleSaving] = useState(false);
  const [recentPlaylistsFirst, setRecentPlaylistsFirst] = useState(initialSettings.recentPlaylistsFirst);
  const [recentPlaylistsFirstSaving, setRecentPlaylistsFirstSaving] = useState(false);
  const [recentPlaylistIds, setRecentPlaylistIds] = useState<string[]>([]);
  const [skipUnavailable, setSkipUnavailable] = useState(initialSettings.skipUnavailable);
  const [skipUnavailableSaving, setSkipUnavailableSaving] = useState(false);
  const [wheelControls, setWheelControls] = useState(initialSettings.wheelControls);
  const [wheelControlsSaving, setWheelControlsSaving] = useState(false);
  const [themeSaving, setThemeSaving] = useState(false);
  const engine = useMemo(() => new KaraokeAudio(), []);
  const recorder = useMemo(() => new SingingRecorder(), []);
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingOverlay, setRecordingOverlay] = useState(false);
  const [query, setQuery] = useState('');
  const [searchProvider, setSearchProvider] = useState<'bilibili' | 'netease'>('bilibili');
  const [searchMenuOpen, setSearchMenuOpen] = useState(false);
  const [playModeMenuOpen, setPlayModeMenuOpen] = useState(false);
  const [playbackRateMenuOpen, setPlaybackRateMenuOpen] = useState(false);
  const [recognitionOpen, setRecognitionOpen] = useState(false);
  const closeRecognition = useCallback(() => setRecognitionOpen(false), []);
  const [neteaseSearch, setNeteaseSearch] = useState<{ query: string; revision: number } | null>(null);
  const [playback] = useState(createPlaybackSource);
  const source = useSyncExternalStore(playback.subscribe, playback.read);
  const { playing } = source;
  const [preferredPlaybackRate, setPreferredPlaybackRate] = useState<number>();
  const [sourceOpen, setSourceOpen] = useState(false);
  const [browser, setBrowser] = useState<BrowserState>({ active: false });
  const [recent, setRecent] = useState<RecentTrack[]>(() => bridge ? [] : readRecent());
  const [recentReady, setRecentReady] = useState(!bridge);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(0.75);
  const [muted, setMuted] = useState(false);
  const [volumeLeveling, setVolumeLeveling] = useState(false);
  const [pauseOnLeaveVideo, setPauseOnLeaveVideo] = useState(false);
  const [audioConnected, setAudioConnected] = useState(false);
  const [audioSettingsReady, setAudioSettingsReady] = useState(!bridge);
  const volumeRange = useRangeWheel(wheelControls && audioSettingsReady, direction => {
    const current = muted ? 0 : volume;
    const next = stepVolume(current, direction);
    if (next !== current) changeVolume(next);
  });
  const savedAudioSettings = useRef<AudioSettings | null>(null);
  const [repeat, setRepeat] = useState(false);
  const [presentation, setPresentation] = useState<Presentation>('page');
  const [displayBusy, setDisplayBusy] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appMode, setAppMode] = useState<AppMode>('karaoke');
  const [listeningMounted, setListeningMounted] = useState(false);
  useEffect(() => { if (appMode === 'listen') setListeningMounted(true); }, [appMode]);
  const [listenPage, setListenPage] = useState<ListenPage>('playlist');
  const [neteaseMounted, setNeteaseMounted] = useState(false);
  const [neteasePlaylist, setNeteasePlaylist] = useState<NeteasePlayablePlaylist | null>(null);
  const [neteaseTaskbarCollections, setNeteaseTaskbarCollections] = useState<NeteaseCollection[]>([]);
  const [neteaseMixDirectory, setNeteaseMixDirectory] = useState<NeteaseMixDirectory>({ account: '', items: [], loading: true, error: '' });
  const [taskbarPlaylistWidget, setTaskbarPlaylistWidget] = useState(false);
  const [taskbarSettingsActive, setTaskbarSettingsActive] = useState(false);
  const taskbarPlaylistSettingsOpen = settingsOpen && taskbarSettingsActive;
  const neteasePlaylists = useRef<NeteasePlaylistAccess>(null);
  const playlistPlayRevision = useRef(0);
  const [neteaseSidebar, setNeteaseSidebar] = useState<HTMLDivElement | null>(null);
  useEffect(() => { if (appMode === 'listen') setNeteaseMounted(true); }, [appMode]);
  const [trackReveal, setTrackReveal] = useState<TrackReveal | null>(null);
  const [libraryDialog, setLibraryDialog] = useState<LibraryDialog | { type: 'multi-playlist' } | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [keepMixedQueue, setKeepMixedQueue] = useState(() => {
    try { return localStorage.getItem('kilikili:mixed-queue-pick') !== 'switch'; }
    catch { return true; }
  });
  const [commentsTarget, setCommentsTarget] = useState<VideoTrack | 'current' | null>(null);
  const [lyricsTarget, setLyricsTarget] = useState<VideoTrack | 'current' | null>(null);
  const [lyricsPresentation, setLyricsPresentation] = useState<Presentation>('page');
  const [lyricsDisplayBusy, setLyricsDisplayBusy] = useState(false);
  const [inspiration, setInspiration] = useState(false);
  const inspirationTrigger = useRef<HTMLButtonElement>(null);
  const [audioDownload, setAudioDownload] = useState<(AudioDownloadProgress & { title: string; canceling?: boolean; queue?: { index: number; total: number } }) | null>(null);
  const downloadId = useRef('');
  const downloadCanceled = useRef(false);
  const [downloadedUrls, setDownloadedUrls] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!bridge) return;
    let active = true, revision = 0;
    const refresh = () => {
      const request = ++revision;
      void bridge.listDownloadedAudio().then(urls => {
        if (active && request === revision) setDownloadedUrls(new Set(urls));
      }).catch(() => { if (active) setNotice('下载记录读取失败，请检查下载文件夹'); });
    };
    const off = bridge.onDownloadedAudioChanged(refresh);
    window.addEventListener('focus', refresh);
    refresh();
    return () => { active = false; off(); window.removeEventListener('focus', refresh); };
  }, []);
  useEffect(() => {
    const off = bridge?.onAudioDownloadProgress(progress => {
      setAudioDownload(current => current?.id === progress.id ? { ...current, ...progress } : current);
    });
    return () => {
      off?.(); downloadCanceled.current = true;
      if (downloadId.current) void bridge?.cancelAudioDownload(downloadId.current);
    };
  }, []);
  const [footerMenu, setFooterMenu] = useState<{ x: number; y: number } | null>(null);
  const [songTrims, setSongTrims] = useState<Record<string, SongTrim>>();
  const [trimTarget, setTrimTarget] = useState<{ track: VideoTrack; alias?: string; originalDuration: number } | null>(null);
  useEffect(() => {
    let active = true;
    let received = false;
    const off = bridge?.onSongTrimsChanged?.(value => { received = true; setSongTrims(value); });
    void bridge?.loadSongTrims?.().then(value => { if (active && !received) setSongTrims(value); }).catch(() => {});
    return () => { active = false; off?.(); };
  }, []);
  const [cacheStats, setCacheStats] = useState<AudioCacheStats | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [pausedPlayback, setPausedPlayback] = useState<WorkspaceState['playback']>(null);
  const karaokeResume = useRef<{ token: string; time: number; inFlight: boolean } | null>(null);
  const sourceOpenRequest = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const listenStageRef = useRef<HTMLDivElement>(null);
  const layoutState = useRef({ appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu, settingsOpen, inspiration, recognitionOpen });
  layoutState.current = { appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu, settingsOpen, inspiration, recognitionOpen };
  const preferVideo = useRef(true);
  const actionId = useRef(0);
  const duration = source.duration || 0;
  const title = source.title || '未选择视频';
  const displayTitle = source.title ? songQuery(title) || title : title;

  const inform = useCallback((message: string) => setNotice(message), []);
  const closeLibraryDialog = useCallback(() => setLibraryDialog(null), []);
  const closeFooterMenu = useCallback(() => setFooterMenu(null), []);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const closeComments = useCallback(() => setCommentsTarget(null), []);
  const closeLyrics = useCallback(() => { setLyricsTarget(null); setLyricsPresentation('page'); }, []);
  const openLyrics = useCallback((track: VideoTrack | 'current') => {
    if (track !== 'current' && track.kind !== 'netease') return;
    setSettingsOpen(false); setInspiration(false); setQueueOpen(false); setFooterMenu(null); setCommentsTarget(null);
    setLyricsTarget(track);
    setLyricsPresentation('page');
    setPresentation('page');
    void bridge?.presentation('page').catch(fail);
  }, []);
  const finishTrackReveal = useCallback(() => setTrackReveal(null), []);
  const openSettings = useCallback(async () => {
    setFooterMenu(null);
    setQueueOpen(false);
    setCommentsTarget(null);
    setLyricsTarget(null);
    setInspiration(false);
    setSettingsOpen(true);
    try { setCacheStats(await bridge?.audioCacheStats() || null); } catch (error) { fail(error); }
  }, []);
  const library = useMusicLibrary(source, inform);
  const [startupWorkspace, setStartupWorkspace] = useState<{ state: WorkspaceState } | { error: unknown }>();
  useEffect(() => {
    let active = true;
    const load = bridge ? bridge.loadWorkspace() : Promise.resolve().then(() =>
      normalizeWorkspace(JSON.parse(localStorage.getItem('shengban:workspace') || 'null')) as WorkspaceState);
    void load.then(state => { if (active) setStartupWorkspace({ state }); }, error => {
      if (active) setStartupWorkspace({ error });
    });
    return () => { active = false; };
  }, []);
  const [playlistPlayCounts, setPlaylistPlayCounts] = useState<ReadonlyMap<string, number>>();
  useEffect(() => {
    if (!bridge?.loadPlaylistPlayCounts) return;
    let active = true;
    const off = bridge.onPlaylistPlay((id, plays) => {
      if (active) setPlaylistPlayCounts(current => new Map(current).set(id, plays));
    });
    void bridge.loadPlaylistPlayCounts().then(entries => {
      if (!active || !Array.isArray(entries)) return;
      setPlaylistPlayCounts(current => {
        const counts = new Map(entries);
        // A playback event may have arrived after the main process took this snapshot.
        for (const [id, plays] of current ?? []) counts.set(id, Math.max(counts.get(id) ?? 0, plays));
        return counts;
      });
    }).catch(error => console.error('无法读取歌单播放次数', error));
    return () => { active = false; off(); };
  }, []);
  const [historyTracks, setHistoryTracks] = useState<VideoTrack[]>([]);
  const [historyReady, setHistoryReady] = useState(!bridge);
  const [historyError, setHistoryError] = useState('');
  const historySelected = library.selectedId === PLAYBACK_HISTORY_ID;
  const [historyRequested, setHistoryRequested] = useState(false);
  useEffect(() => {
    if (!bridge?.loadPlaybackHistory || !workspaceLoaded || historyRequested) return;
    if (historySelected) { setHistoryRequested(true); return; }
    if (window.requestIdleCallback) {
      const idle = window.requestIdleCallback(() => setHistoryRequested(true), { timeout: 1000 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(() => setHistoryRequested(true), 0);
    return () => window.clearTimeout(timer);
  }, [workspaceLoaded, historySelected, historyRequested]);
  useEffect(() => {
    if (!historyRequested || !bridge?.loadPlaybackHistory) return;
    let active = true;
    let received = false;
    const accept = (tracks: VideoTrack[]) => {
      if (!active) return;
      setHistoryTracks(Array.isArray(tracks) ? tracks : []);
      setHistoryReady(true);
      setHistoryError('');
    };
    const off = bridge.onPlaybackHistoryChanged(tracks => { received = true; accept(tracks); });
    void bridge.loadPlaybackHistory().then(tracks => {
      if (!received) accept(tracks);
    }).catch(() => {
      if (active && !received) setHistoryError('无法读取播放历史');
    });
    return () => { active = false; off(); };
  }, [historyRequested]);
  const historyPlaylist = useMemo<Playlist>(() => ({ id: PLAYBACK_HISTORY_ID, name: '历史播放', tracks: historyTracks }), [historyTracks]);
  const displayedPlaylist = historySelected ? historyPlaylist : library.selected;
  const inspirationPlaylist = listenPage === 'netease' ? neteasePlaylist
    : displayedPlaylist.id !== TRASH_PLAYLIST_ID ? displayedPlaylist : null;
  const inspirationTracks = useMemo(() => inspiration ? (inspirationPlaylist?.tracks || []).map((track, index) => ({ track, index })) : [],
    [inspiration, inspirationPlaylist?.tracks]);
  const closeInspiration = useCallback(() => {
    setInspiration(false);
    requestAnimationFrame(() => inspirationTrigger.current?.focus({ preventScroll: true }));
  }, []);
  useEffect(() => {
    setInspiration(false);
  }, [appMode, displayedPlaylist.id, listenPage === 'netease' ? neteasePlaylist?.id : null]);
  useEffect(() => {
    if (listenPage === 'video') setInspiration(false);
  }, [listenPage]);
  useEffect(() => {
    if (!inspiration) return;
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>('.inspiration-workspace')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [inspiration]);
  useEffect(() => {
    if (!inspiration && !settingsOpen) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !libraryDialog && !footerMenu) {
        if (settingsOpen) { event.preventDefault(); setSettingsOpen(false); return; }
        if (!inspiration) return;
        event.preventDefault();
        closeInspiration();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [inspiration, closeInspiration, libraryDialog, footerMenu, settingsOpen]);
  const [sourceArtwork, setSourceArtwork] = useState<{ url: string; cover: string } | null>(null);
  const sourceVideoUrl = canonicalVideoUrl(source.url);
  const storedCover = useMemo(() => {
    for (const playlist of library.library.playlists) {
      const cover = playlist.tracks.find(track => track.url === sourceVideoUrl && track.cover)?.cover;
      if (cover) return cover;
    }
  }, [library.library.playlists, sourceVideoUrl]);
  const sourceCover = videoCover(source.cover) || storedCover || (sourceArtwork?.url === sourceVideoUrl ? sourceArtwork.cover : '') || '';
  useEffect(() => {
    if (!bridge || !source.available || !sourceVideoUrl || sourceCover) return;
    let active = true;
    void bridge.videoMetadata(sourceVideoUrl).then(metadata => {
      if (active && metadata?.cover) setSourceArtwork({ url: sourceVideoUrl, cover: metadata.cover });
    }).catch(() => {});
    return () => { active = false; };
  }, [source.available, sourceVideoUrl, sourceCover]);
  useEffect(() => { void bridge?.setMode(appMode).catch(error => inform(error instanceof Error ? error.message : '模式切换失败')); }, [appMode, inform]);
  const fail = (error: unknown) => inform(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败，请重试');

  async function selectTheme(next: Theme) {
    if (themeSaving) return;
    if (next === theme) return;
    setThemeSaving(true);
    setTheme(next);
    applyTheme(next);
    try {
      if (bridge) await bridge.saveTheme(next);
      else localStorage.setItem('kilikili:theme', next);
    } catch (error) {
      setTheme(theme);
      applyTheme(theme);
      fail(error);
    } finally { setThemeSaving(false); }
  }

  function changeFontScale(next: number) {
    const normalized = Math.round(Math.max(0.8, Math.min(1.3, next)) * 100) / 100;
    setFontScale(normalized);
    document.documentElement.style.setProperty('--font-scale', String(normalized));
    if (bridge) void bridge.saveFontScale(normalized).catch(fail);
    else try { localStorage.setItem('kilikili:font-scale', String(normalized)); } catch { /* Browser preview settings are optional. */ }
  }

  async function changeFontFamily(next: string) {
    if (fontFamilySaving || next === fontFamily) return;
    setFontFamilySaving(true);
    setFontFamily(next);
    document.documentElement.style.setProperty('--app-font-family', fontStack(next));
    try {
      if (bridge) await bridge.saveFontFamily(next);
      else localStorage.setItem('kilikili:font-family', next);
    } catch (error) {
      setFontFamily(fontFamily);
      document.documentElement.style.setProperty('--app-font-family', fontStack(fontFamily));
      fail(error);
      throw error;
    } finally { setFontFamilySaving(false); }
  }

  function changePageScale(next: number) {
    const normalized = Math.round(Math.max(0.75, Math.min(1.5, next)) * 100) / 100;
    setPageScale(normalized);
    if (bridge) void bridge.savePageScale(normalized).catch(fail);
    else {
      document.documentElement.style.zoom = String(normalized);
      document.documentElement.style.setProperty('--page-scale', String(normalized));
      try { localStorage.setItem('kilikili:page-scale', String(normalized)); } catch { /* Browser preview settings are optional. */ }
    }
  }

  async function selectWebTheme(next: WebTheme) {
    if (webThemeSaving || next === webTheme) return;
    setWebThemeSaving(true);
    setWebTheme(next);
    try {
      if (bridge) await bridge.saveWebTheme(next);
      else localStorage.setItem('kilikili:web-theme', next);
    } catch (error) { setWebTheme(webTheme); fail(error); }
    finally { setWebThemeSaving(false); }
  }

  async function selectPlaylistDisplay(next: PlaylistDisplay) {
    if (playlistDisplaySaving || next.local === playlistDisplay.local && next.netease === playlistDisplay.netease) return;
    setPlaylistDisplaySaving(true);
    setPlaylistDisplay(next);
    try {
      if (bridge) await bridge.savePlaylistDisplay(next, playlistDisplay);
      else localStorage.setItem('kilikili:playlist-display', JSON.stringify(next));
    } catch (error) { setPlaylistDisplay(playlistDisplay); fail(error); }
    finally { setPlaylistDisplaySaving(false); }
  }

  async function selectTrackIndicators(next: TrackIndicators) {
    if (trackIndicatorsSaving || next.source === trackIndicators.source && next.download === trackIndicators.download) return;
    setTrackIndicatorsSaving(true);
    setTrackIndicators(next);
    try {
      if (bridge) await bridge.saveTrackIndicators(next, trackIndicators);
      else localStorage.setItem('kilikili:track-indicators', JSON.stringify(next));
    } catch (error) { setTrackIndicators(trackIndicators); fail(error); }
    finally { setTrackIndicatorsSaving(false); }
  }
  async function selectPlaylistIconButtons(next: boolean) {
    if (playlistIconButtonsSaving || next === playlistIconButtons) return;
    setPlaylistIconButtonsSaving(true);
    try {
      if (bridge) await bridge.savePlaylistIconButtons(next);
      else localStorage.setItem('kilikili:playlist-icon-buttons', String(next));
      setPlaylistIconButtons(next);
    } catch (error) { fail(error); }
    finally { setPlaylistIconButtonsSaving(false); }
  }
  async function selectNeteaseFullPlaylist(next: boolean) {
    if (neteaseFullPlaylistSaving || next === neteaseFullPlaylist) return;
    setNeteaseFullPlaylistSaving(true);
    try {
      if (bridge) await bridge.saveNeteaseFullPlaylist(next);
      else localStorage.setItem('kilikili:netease-full-playlist', String(next));
      setNeteaseFullPlaylist(next);
    } catch (error) { fail(error); }
    finally { setNeteaseFullPlaylistSaving(false); }
  }
  async function selectShufflePlaylistTracks(next: boolean) {
    if (shufflePlaylistTracksSaving || next === shufflePlaylistTracks) return;
    setShufflePlaylistTracksSaving(true);
    try {
      if (bridge) await bridge.saveShufflePlaylistTracks(next);
      else localStorage.setItem('kilikili:shuffle-playlist-tracks', String(next));
      setShufflePlaylistTracks(next);
    } catch (error) { fail(error); }
    finally { setShufflePlaylistTracksSaving(false); }
  }
  async function selectTrackLocateSelection(next: boolean) {
    if (trackLocateSelectionSaving || next === selectOnTrackLocate) return;
    setTrackLocateSelectionSaving(true);
    setSelectOnTrackLocate(next);
    try {
      if (bridge) await bridge.saveTrackLocateSelection(next);
      else localStorage.setItem('kilikili:select-on-track-locate', String(next));
    } catch (error) { setSelectOnTrackLocate(selectOnTrackLocate); fail(error); }
    finally { setTrackLocateSelectionSaving(false); }
  }
  async function selectReorderAnimation(next: boolean) {
    if (reorderAnimationSaving || next === reorderAnimation) return;
    setReorderAnimationSaving(true);
    setReorderAnimation(next);
    try {
      if (bridge) await bridge.saveReorderAnimation(next);
      else localStorage.setItem('kilikili:reorder-animation', String(next));
    } catch (error) { setReorderAnimation(reorderAnimation); fail(error); }
    finally { setReorderAnimationSaving(false); }
  }
  async function selectTrackHoverStyle(next: TrackHoverStyle) {
    if (trackHoverStyleSaving || next === trackHoverStyle) return;
    setTrackHoverStyleSaving(true);
    try {
      if (bridge) await bridge.saveTrackHoverStyle(next);
      else localStorage.setItem('kilikili:track-hover-style', next);
      setTrackHoverStyle(next);
    } catch (error) { fail(error); }
    finally { setTrackHoverStyleSaving(false); }
  }
  async function selectRecentPlaylistsFirst(next: boolean) {
    if (recentPlaylistsFirstSaving) return;
    setRecentPlaylistsFirstSaving(true);
    try {
      if (bridge) await bridge.saveRecentPlaylistsFirst(next);
      else localStorage.setItem('kilikili:recent-playlists-first', String(next));
      setRecentPlaylistsFirst(next);
    } catch (error) { fail(error); }
    finally { setRecentPlaylistsFirstSaving(false); }
  }
  async function selectSkipUnavailable(next: boolean) {
    if (skipUnavailableSaving) return;
    setSkipUnavailableSaving(true);
    try {
      if (bridge) await bridge.saveSkipUnavailable(next);
      else localStorage.setItem('kilikili:skip-unavailable', String(next));
      setSkipUnavailable(next);
    } catch (error) { fail(error); }
    finally { setSkipUnavailableSaving(false); }
  }
  async function selectWheelControls(next: boolean) {
    setWheelControlsSaving(true);
    try {
      if (bridge) await bridge.saveWheelControls(next);
      else localStorage.setItem('kilikili:wheel-controls', String(next));
      setWheelControls(next);
    } catch (error) { fail(error); }
    finally { setWheelControlsSaving(false); }
  }

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.isWindowMaximized().then(maximized => {
      if (active) setWindowMaximized(maximized);
    }).catch(fail);
    const off = bridge.onWindowState(setWindowMaximized);
    return () => { active = false; off(); };
  }, []);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.loadAudioSettings().then((settings) => {
      if (!active) return;
      savedAudioSettings.current = settings;
      setVolume(settings.volume);
      setMuted(settings.muted);
      setVolumeLeveling(settings.volumeLeveling === true);
      setPauseOnLeaveVideo(settings.pauseOnLeaveVideo === true);
      setAudioSettingsReady(true);
    }).catch((error) => {
      if (active) fail(error);
    });
    return () => { active = false; };
  }, [inform]);

  useEffect(() => {
    if (audioSettingsReady && bridge) {
      const next = { volume, muted, volumeLeveling, pauseOnLeaveVideo };
      const previous = savedAudioSettings.current;
      const patch = Object.fromEntries((Object.keys(next) as (keyof AudioSettings)[])
        .filter(key => !previous || previous[key] !== next[key]).map(key => [key, next[key]]));
      savedAudioSettings.current = next;
      if (Object.keys(patch).length) void bridge.saveAudioSettings(patch).catch(fail);
    }
  }, [volume, muted, volumeLeveling, pauseOnLeaveVideo, audioSettingsReady]);

  useEffect(() => {
    if (!bridge?.onSyncedSettingsChanged) return;
    let active = true, received = false;
    const accept = (settings: SyncedSettings) => {
      if (!active) return;
      setTheme(settings.theme); applyTheme(settings.theme);
      setFontScale(settings.fontScale);
      document.documentElement.style.setProperty('--font-scale', String(settings.fontScale));
      setFontFamily(settings.fontFamily);
      document.documentElement.style.setProperty('--app-font-family', fontStack(settings.fontFamily));
      setPageScale(settings.pageScale); setWebTheme(settings.webTheme);
      setPlaylistDisplay(settings.playlistDisplay); setTrackIndicators(settings.trackIndicators);
      setSelectOnTrackLocate(settings.selectOnTrackLocate); setReorderAnimation(settings.reorderAnimation);
      if (savedAudioSettings.current) savedAudioSettings.current = { ...savedAudioSettings.current,
        volumeLeveling: settings.volumeLeveling, pauseOnLeaveVideo: settings.pauseOnLeaveVideo };
      setVolumeLeveling(settings.volumeLeveling); setPauseOnLeaveVideo(settings.pauseOnLeaveVideo);
    };
    const off = bridge.onSyncedSettingsChanged(settings => { received = true; accept(settings); });
    void bridge.loadSyncedSettings().then(settings => { if (!received) accept(settings); }).catch(fail);
    return () => { active = false; off(); };
  }, []);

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

  const listening = useListeningQueue({
    active: appMode === 'listen',
    source,
    skipUnavailable,
    onPlaylistPlayed: id => {
      if (/^netease:[0-9]{1,30}$/.test(id) || library.library.playlists.some(list => list.id === id)) {
        setRecentPlaylistIds(previous => recordPlaylistPlay(previous, id));
      }
    },
    open: async (track, requestId, resume, origin) => {
      if (!bridge) return false;
      actionId.current++;
      const id = ++sourceOpenRequest.current;
      if (!resume) setPausedPlayback(null);
      engine.stop();
      setProcessing(false);
      setSourceOpen(true); setOpening(true); setBusy(false);
      playback.reset();
      try {
        const playlist = origin && { id: origin.id, name: library.library.playlists.find(list => list.id === origin.id)?.name ?? origin.name };
        return track.kind === 'local'
          ? await bridge.openLocal(track.localPath!, track.title, track.url, requestId, playlist)
          : track.kind === 'netease' ? await bridge.openNetease(track, requestId, playlist)
          : await bridge.openListening(track, requestId, layoutState.current.listenPage === 'video', playlist);
      }
      finally { if (sourceOpenRequest.current === id) setOpening(false); }
    },
    showVideo: () => { setLyricsTarget(null); setListenPage('video'); },
    inform,
  });
  useEffect(() => {
    if (library.ready) listening.syncEdits(library.library);
  }, [library.ready, library.library, listening.queue, listening.syncEdits]);
  useEffect(() => {
    if (!startupWorkspace || (!library.ready && !library.loadError)) return;
    if ('error' in startupWorkspace) {
      const { error } = startupWorkspace;
      inform('工作状态读取失败，原文件已保留：' + (error instanceof Error ? error.message : '请稍后重试'));
    } else {
      const { state } = startupWorkspace;
      setAppMode(state.mode);
      setListenPage(state.listenPage);
      if (state.listenPage === 'netease') setSearchProvider('netease');
      const id = state.selectedPlaylistId;
      library.select(id === TRASH_PLAYLIST_ID || id === PLAYBACK_HISTORY_ID || library.library.playlists.some(item => item.id === id) ? id : 'favorites');
      const playback = state.playback;
      let queue = state.queue;
      if (queue && !queue.playlistOrigin) {
        const id = queue.playlistId;
        const playlist = library.library.playlists.find(list => list.id === id);
        const origin = normalizePlaylistOrigin(playlist ?? (/^netease:[0-9]+$/.test(id)
          ? { id, name: `网易云歌单 ${id.slice('netease:'.length)}` } : null));
        if (origin) queue = { ...queue, playlistOrigin: origin };
      }
      if (state.mode === 'listen' && playback) {
        const index = queue?.tracks.findIndex(track => track.url === playback.track.url) ?? -1;
        queue = queue && index >= 0 ? { ...queue, index }
          : { playlistId: 'queue', tracks: [playback.track], index: 0, past: [] };
      }
      const track = queue?.tracks[queue.index];
      listening.restore(queue);
      setPausedPlayback(playback || (state.mode === 'listen' && track ? { track, time: 0 } : null));
      listening.setPlayMode(state.playMode);
      setRecentPlaylistIds(state.recentPlaylistIds ?? []);
      setWorkspaceReady(true);
    }
    setWorkspaceLoaded(true);
    setStartupWorkspace(undefined);
    // Resolve the saved playlist against the initial library once both reads finish.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startupWorkspace, library.ready, library.loadError, inform]);
  useEffect(() => {
    if (!workspaceReady || !library.ready) return;
    const state: WorkspaceState = { version: 1, mode: appMode, listenPage, selectedPlaylistId: displayedPlaylist.id,
      playMode: listening.playMode, queue: listening.queue, recentPlaylistIds, playback: pausedPlayback };
    if (bridge) void bridge.saveWorkspace(state).catch(() => inform('工作状态保存失败，请检查磁盘空间'));
    else try { localStorage.setItem('shengban:workspace', JSON.stringify(state)); } catch { inform('工作状态保存失败'); }
  }, [workspaceReady, library.ready, appMode, listenPage, displayedPlaylist.id, listening.playMode, listening.queue, recentPlaylistIds, pausedPlayback, inform]);
  const restoredPlayback = !source.available && (appMode !== 'listen' || pausedPlayback?.track.url === listening.queue?.tracks[listening.queue.index]?.url)
    ? pausedPlayback : null;
  const playbackDuration = restoredPlayback?.track.duration || duration;
  const restoredTrim = appMode === 'listen' && restoredPlayback
    ? songTrimRange(songTrims?.[restoredPlayback.track.url] ??
      restoredPlayback.track.aliases?.map(url => songTrims?.[url]).find(Boolean), playbackDuration) : null;
  const trimStart = appMode === 'listen' ? restoredTrim?.start ?? source.trimStart ?? 0 : 0;
  const trimEnd = appMode === 'listen' ? restoredTrim?.end ?? source.trimEnd ?? playbackDuration : playbackDuration;
  const transportDuration = Math.max(0, trimEnd - trimStart);
  useEffect(() => {
    if (source.available && pausedPlayback && !opening && !listening.loading && !karaokeResume.current) setPausedPlayback(null);
  }, [source.available, pausedPlayback, opening, listening.loading]);
  useEffect(() => {
    const resume = karaokeResume.current;
    if (!resume || resume.inFlight || !bridge || source.requestId !== resume.token || !(source.available || source.error)) return;
    if (!source.available) { karaokeResume.current = null; setOpening(false); return; }
    resume.inFlight = true;
    const latestPosition = Math.max(0, (source.duration || 0) - 0.1);
    void bridge.control('seek', Math.min(resume.time, latestPosition), resume.token).then(sought =>
      sought && karaokeResume.current === resume && bridge.control('play', undefined, resume.token)
    ).catch(() => false).then(played => {
      if (karaokeResume.current !== resume) return;
      karaokeResume.current = null;
      if (!played) inform('继续播放失败，请重试');
      setOpening(false);
    });
  }, [source, inform]);
  const playlistRecency = useMemo(() => recentPlaylistsFirst ? new Set(recentPlaylistIds) : new Set<string>(), [recentPlaylistsFirst, recentPlaylistIds]);
  const sidebarPlaylists = useMemo(() => recentPlaylistsFirst
    ? sortRecentlyPlayedPlaylists(library.library.playlists, recentPlaylistIds) : library.library.playlists,
  [library.library.playlists, recentPlaylistsFirst, recentPlaylistIds]);
  const sidebarWithHistory = useMemo(() => [historyPlaylist, ...sidebarPlaylists], [historyPlaylist, sidebarPlaylists]);
  const recentNeteaseIds = useMemo(() => recentPlaylistsFirst
    ? recentPlaylistIds.filter(id => id.startsWith('netease:')).map(id => id.slice('netease:'.length)) : [],
  [recentPlaylistIds, recentPlaylistsFirst]);
  const activePlaylist = listening.queue?.playlistId === PLAYBACK_HISTORY_ID ? historyPlaylist
    : library.library.playlists.find(playlist => playlist.id === listening.queue?.playlistId) || displayedPlaylist;
  const selectBrowsedVideo = useRef<(url: string) => void>(() => {});
  selectBrowsedVideo.current = url => {
    const track = normalizeTrack({ url });
    if (appMode !== 'listen' || !track || recordingActive) return;
    setSourceOpen(true);
    setLyricsTarget(null);
    setListenPage('video');
    playPlaylist({ id: 'browser', name: 'B站视频', tracks: [track] });
  };
  useEffect(() => {
    const offBrowser = bridge?.onBrowserState(state => {
      setBrowser(state);
      if (state.error) inform(state.error);
    });
    const offSelected = bridge?.onVideoSelected(url => selectBrowsedVideo.current(url));
    return () => { offBrowser?.(); offSelected?.(); };
  }, [inform]);
  const queueTrack = listening.queue?.tracks[listening.queue.index];
  const currentUrl = queueTrack?.url || canonicalVideoUrl(source.url || '');
  const matchedTrack = useMemo(() => {
    const active = activePlaylist.tracks.find(track => track.url === currentUrl);
    if (active) return active;
    for (const playlist of library.library.playlists) {
      const track = playlist.tracks.find(track => track.url === currentUrl);
      if (track) return track;
    }
  }, [activePlaylist, library.library.playlists, currentUrl]);
  const liveTrack = trackIdentity(source.url) === currentUrl ? source : undefined;
  const listeningTrack = useMemo(() => normalizeTrack({ ...queueTrack, ...matchedTrack, url: currentUrl,
    title: matchedTrack?.customTitle ? matchedTrack.title : liveTrack?.title || queueTrack?.title || matchedTrack?.title,
    artist: matchedTrack?.customArtist ? matchedTrack.artist : liveTrack?.artist || queueTrack?.artist || matchedTrack?.artist,
    duration: liveTrack?.duration || queueTrack?.duration || matchedTrack?.duration,
    cover: liveTrack?.cover || queueTrack?.cover || matchedTrack?.cover }),
  [queueTrack, matchedTrack, currentUrl, liveTrack?.title, liveTrack?.artist, liveTrack?.duration, liveTrack?.cover]);
  const listeningTitle = listeningTrack?.title || '未选择视频';
  async function locatePlayingTrack() {
    if (!library.ready || !listeningTrack) return;
    const location = findTrackInPlaylists([...library.library.playlists, historyPlaylist], listeningTrack, listening.queue?.playlistId);
    if (!location) { inform('当前歌曲不在任何歌单中，无法定位'); return; }
    if (presentation !== 'page') {
      try { await bridge?.presentation('page'); setPresentation('page'); }
      catch (error) { fail(error); return; }
    }
    setSettingsOpen(false);
    setInspiration(false);
    setQueueOpen(false);
    setCommentsTarget(null);
    setLyricsTarget(null);
    setFooterMenu(null);
    library.select(location.playlist.id);
    setListenPage('playlist');
    setTrackReveal({ playlistId: location.playlist.id, url: location.track.url, select: selectOnTrackLocate });
  }
  const currentCommentTrack = appMode === 'listen' ? isBilibiliTrack(listeningTrack) || listeningTrack?.kind === 'netease' ? listeningTrack : null
    : normalizeTrack({ url: sourceVideoUrl, title: displayTitle });
  const lyricsTrack = appMode === 'listen' ? lyricsTarget === 'current'
    ? listeningTrack?.kind === 'netease' ? listeningTrack : null : lyricsTarget : null;
  const lyricsOpen = Boolean(lyricsTrack);
  const effectiveLyricsPresentation = lyricsOpen ? lyricsPresentation : 'page';
  useEffect(() => {
    if (!lyricsOpen) setLyricsPresentation('page');
    if (!bridge) return;
    let active = true;
    setLyricsDisplayBusy(true);
    void bridge.lyricsPresentation(effectiveLyricsPresentation)
      .then(mode => { if (active) setLyricsPresentation(mode); })
      .catch(error => { if (active) { setLyricsPresentation('page'); fail(error); } })
      .finally(() => { if (active) setLyricsDisplayBusy(false); });
    return () => { active = false; };
  }, [lyricsOpen, effectiveLyricsPresentation]);
  useEffect(() => bridge?.onLyricsPresentation(setLyricsPresentation), []);
  const commentsTrack = commentsTarget === 'current' ? currentCommentTrack : commentsTarget;
  const commentsOpen = Boolean(commentsTrack);
  const openComments = useCallback((track: VideoTrack | 'current') => {
    setFooterMenu(null);
    setQueueOpen(false);
    setInspiration(false);
    setCommentsTarget(track);
  }, []);
  useEffect(() => {
    if (!bridge || appMode !== 'listen' || listenPage !== 'video' || browser.active || !(source.cached || source.downloaded) || listening.loading) return;
    void bridge.ensureVideo().catch(fail);
  }, [appMode, listenPage, browser.active, source.cached, source.downloaded, source.requestId, listening.loading]);
  const favorite = Boolean(listeningTrack && library.library.playlists.find(item => item.id === 'favorites')?.tracks.some(track => track.url === listeningTrack.url));
  const switchingTrack = opening || (appMode === 'listen' && listening.loading) || Boolean(karaokeResume.current && !source.available);
  const taskbarTitle = appMode === 'listen' && (source.available || switchingTrack || restoredPlayback)
    ? listeningTrack?.title || '' : source.available ? displayTitle : restoredPlayback?.track.title || '';
  const taskbarCover = source.available ? appMode === 'listen' ? sourceCover || listeningTrack?.cover || '' : sourceCover
    : appMode === 'listen' && switchingTrack ? listeningTrack?.cover : restoredPlayback?.track.cover;
  const taskbarAvailable = source.available || Boolean(restoredPlayback);
  const taskbarLocked = busy || switchingTrack || recordingActive;
  const taskbarCanSkip = appMode === 'listen' && Boolean(listening.queue?.tracks.length);
  const taskbarPlayMode = appMode === 'listen' ? listening.playMode : null;
  const taskbarPlaylists = useMemo(() => library.ready
    ? sortRecentlyPlayedPlaylists([
      ...library.library.playlists.map(list => ({ id: list.id, name: list.name, count: list.tracks.length })),
      ...neteaseTaskbarCollections.map(list => ({ id: `netease:${list.id}`, name: list.name, count: list.count })),
    ], recentPlaylistsFirst ? recentPlaylistIds : []) : [],
  [library.ready, library.library.playlists, neteaseTaskbarCollections, recentPlaylistsFirst, recentPlaylistIds]);
  const taskbarPlaylistId = listening.queue?.playlistId || '';
  const taskbarAction = useRef<(action: TaskbarAction) => void>(() => {});
  const taskbarRequest = useRef<(request: TaskbarRequest) => Promise<boolean>>(async () => false);
  const taskbarSourceKey = source.available ? `${source.requestId || source.url || ''}:${source.navigation || 0}`
    : restoredPlayback ? `paused:${restoredPlayback.track.url}` : '';
  const taskbarLyricSongId = neteaseSongId(source.available ? source.url : restoredPlayback?.track.url);
  const taskbarArtist = source.available ? source.artist || listeningTrack?.artist : restoredPlayback?.track.artist || (switchingTrack ? listeningTrack?.artist : '');
  const taskbarCollectTrack = appMode === 'listen' ? listeningTrack
    : normalizeTrack({ url: sourceVideoUrl, title: displayTitle, artist: source.artist, cover: sourceCover, duration });
  const taskbarCanCollect = Boolean(library.ready && source.available && taskbarCollectTrack);

  useEffect(() => {
    taskbarAction.current = action => {
      if (taskbarLocked) return;
      if (action === 'toggle') {
        if (taskbarAvailable) void togglePlayback();
      } else if (taskbarCanSkip) playQueueNext(action === 'previous' ? -1 : 1);
    };
  });
  useEffect(() => bridge?.onTaskbarAction(action => taskbarAction.current(action)), []);
  const globalShortcutAction = useEventCallback((action: GlobalShortcutAction) => {
    if (action === 'toggle' || action === 'previous' || action === 'next') {
      taskbarAction.current(action);
    } else if (audioSettingsReady) {
      if (action === 'mute') changeVolume(volume, !muted);
      else changeVolume(Math.round(Math.max(0, Math.min(1, volume + (action === 'volumeUp' ? .05 : -.05))) * 100) / 100);
    }
  });
  useEffect(() => bridge?.onGlobalShortcutAction(globalShortcutAction), [globalShortcutAction]);
  useEffect(() => bridge?.onTaskbarPlaylistWidget?.(setTaskbarPlaylistWidget), []);
  const commitTaskbarPlaylist = useEventCallback((playlist: Playlist, revision: number) => {
    if (revision !== playlistPlayRevision.current || taskbarLocked || appMode !== 'listen' || !library.ready) return false;
    playPlaylist(playlist);
    return true;
  });
  useEffect(() => {
    taskbarRequest.current = async request => {
      if (request.action === 'volume') {
        if (!audioSettingsReady || typeof request.value !== 'number' || !Number.isFinite(request.value)) return false;
        changeVolume(Math.max(0, Math.min(1, request.value)));
        return true;
      }
      if (request.action === 'mute') {
        if (!audioSettingsReady || typeof request.value !== 'boolean') return false;
        changeVolume(volume, request.value);
        return true;
      }
      if (request.action === 'playMode') {
        if (taskbarPlayMode === null || !isPlayMode(request.value)) return false;
        listening.setPlayMode(request.value);
        return true;
      }
      if (request.action === 'playlist') {
        if (taskbarLocked || appMode !== 'listen' || !library.ready) return false;
        if (typeof request.value === 'string' && /^netease:[0-9]+$/.test(request.value)) {
          const revision = ++playlistPlayRevision.current;
          const deadline = performance.now() + 29000;
          try {
            return await neteasePlaylists.current?.playFromTaskbar(request.value.slice('netease:'.length), playlist =>
              performance.now() < deadline && commitTaskbarPlaylist(playlist, revision)) ?? false;
          } catch (error) {
            if (revision === playlistPlayRevision.current) fail(error);
            return false;
          }
        }
        const playlist = library.library.playlists.find(list => list.id === request.value);
        if (!playlist?.tracks.length) return false;
        onPlaylistSelect(playlist.id);
        playPlaylist(playlist);
        return true;
      }
      if (taskbarLocked || !taskbarSourceKey || request.sourceKey !== taskbarSourceKey) return false;
      if (request.action === 'collect') {
        if (!taskbarCanCollect || !taskbarCollectTrack) return false;
        setLibraryDialog({ type: 'collect', track: taskbarCollectTrack, selectedId: library.selected.id });
        return true;
      }
      if (request.action === 'seek') {
        return taskbarAvailable && typeof request.value === 'number' && Number.isFinite(request.value)
          ? seekTransport(request.value) : false;
      }
      if (request.action === 'toggle' && taskbarAvailable ||
          (request.action === 'previous' || request.action === 'next') && taskbarCanSkip) {
        taskbarAction.current(request.action);
        return true;
      }
      return false;
    };
  });
  useEffect(() => bridge?.onTaskbarRequest(request => taskbarRequest.current(request)), []);
  const taskbarState = useMemo<TaskbarState>(() => ({
    title: taskbarTitle, cover: taskbarCover, playing, available: taskbarAvailable,
    canPrevious: taskbarCanSkip, canNext: taskbarCanSkip, canCollect: taskbarCanCollect, locked: taskbarLocked,
    artist: taskbarArtist, duration: transportDuration, volume, muted, loading: switchingTrack,
    ...(trimStart > 0 ? { lyricTimeOffset: trimStart } : {}),
    audioReady: audioSettingsReady, sourceKey: taskbarSourceKey, playMode: taskbarPlayMode,
    lyricSongId: taskbarLyricSongId,
    playlists: appMode === 'listen' ? taskbarPlaylists : [], playlistId: taskbarPlaylistId,
  }), [taskbarTitle, taskbarCover, playing, taskbarAvailable, taskbarCanSkip, taskbarCanCollect, taskbarLocked,
    taskbarArtist, transportDuration, trimStart, volume, muted, audioSettingsReady, taskbarSourceKey, taskbarPlayMode, switchingTrack,
    appMode, taskbarPlaylists, taskbarPlaylistId, taskbarLyricSongId]);

  useEffect(() => {
    engine.onConnectionChange = setAudioConnected;
    engine.onError = (message) => { void recorder.stop(); setProcessing(false); setVolumeLeveling(false); playback.stopPlaying(); inform(message); };
    const off = bridge?.onState((state) => {
      playback.receive(state);
      // Captured media already includes the browser's pitch correction when enabled.
      engine.setRate(state.preservesPitch === false ? state.rate || 1 : 1);
      if (state.error) inform(state.error);
    });
    const offReset = bridge?.onReset(() => {
      actionId.current++;
      void recorder.stop();
      engine.stop();
      setProcessing(false);
      setBusy(false);
      setPresentation('page');
      playback.reset();
    });
    const offPresentation = bridge?.onPresentation(setPresentation);
    return () => { off?.(); offReset?.(); offPresentation?.(); engine.stop(); };
  }, [engine, recorder, playback, inform]);

  useEffect(() => {
    engine.setPitch(processing ? pitch : 0);
  }, [engine, pitch, processing]);

  useEffect(() => { engine.setLeveling(volumeLeveling); }, [engine, volumeLeveling]);

  // A newly muted source may not have a native audio stream yet. Keep existing
  // capture alive when muted, but defer a new leveling-only connection until audible.
  const captureNeeded = audioSettingsReady && source.available &&
    (processing || volumeLeveling && (audioConnected || !muted && volume > 0));
  useEffect(() => {
    if (!bridge || !captureNeeded) { engine.stop(); setBusy(false); return; }
    let active = true;
    setBusy(true);
    void engine.capture().catch(error => {
      if (!active || error instanceof DOMException && error.name === 'AbortError') return;
      setProcessing(false);
      setVolumeLeveling(false);
      inform('音频处理连接失败，已恢复原声：' + (error instanceof Error ? error.message : '请重试'));
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [engine, captureNeeded, taskbarSourceKey, inform]);

  useEffect(() => {
    engine.setVolume(muted ? 0 : volume);
  }, [engine, volume, muted]);

  useEffect(() => {
    if (audioSettingsReady && source.available) {
      void bridge?.control('volume', audioConnected ? 1 : muted ? 0 : volume).catch(fail);
    }
    // Reapply the saved output level after navigation or a processing reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioSettingsReady, source.available, source.url, audioConnected, volume, muted]);

  useEffect(() => {
    if (source.available && appMode === 'karaoke') void bridge?.control('loop', repeat).catch(fail);
    // Source replacement needs the current repeat setting, not each timeline update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.available, source.url, repeat, appMode]);

  useEffect(() => {
    if (source.available && appMode === 'listen') {
      void bridge?.control('loop', listening.playMode === 'single').catch(fail);
    }
  }, [source.available, source.url, appMode, listening.playMode]);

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
      const { appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu, settingsOpen, inspiration, recognitionOpen } = layoutState.current;
      const stage = appMode === 'listen' ? listenPage === 'video' ? listenStageRef.current : null : stageRef.current;
      const rect = stage?.getBoundingClientRect() || new DOMRect();
      bridge.layout({ x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        sourceOpen && !recognitionOpen && !searchMenuOpen && !settingsOpen && !inspiration && !lyricsOpen && !recordingOverlay && !libraryDialog && !footerMenu && !trimTarget && (appMode === 'karaoke' || listenPage === 'video'),
        playModeMenuOpen || playbackRateMenuOpen);
    };
    const observer = new ResizeObserver(update);
    observer.observe(stageRef.current);
    if (listenStageRef.current) observer.observe(listenStageRef.current);
    window.addEventListener('resize', update);
    update();
    const frame = requestAnimationFrame(update);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', update); };
  }, [sourceOpen, recognitionOpen, searchMenuOpen, playModeMenuOpen, playbackRateMenuOpen, recordingOverlay, libraryDialog, footerMenu, trimTarget, settingsOpen, queueOpen, commentsOpen, source.loaded, opening, appMode, listenPage, browser.active, inspiration, lyricsOpen, pageScale]);

  useEffect(() => {
    if (!bridge || lyricsOpen || browser.active || source.cached || source.downloaded || !isBilibiliTrack(source.url) || !preferVideo.current || !sourceOpen || !source.available ||
        (appMode === 'listen' && listenPage !== 'video')) return;
    let active = true;
    void bridge.presentation('stage').then(mode => { if (active) setPresentation(mode); }).catch(fail);
    return () => { active = false; };
  }, [sourceOpen, source.available, source.url, source.cached, source.downloaded, appMode, listenPage, browser.active, lyricsOpen]);

  async function changePresentation(next: Presentation) {
    if (displayBusy) return;
    setInspiration(false);
    setLyricsTarget(null);
    preferVideo.current = next !== 'page';
    setDisplayBusy(true);
    try {
      if (appMode === 'listen' && listenPage !== 'video') {
        setListenPage('video');
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      }
      if (bridge) setPresentation(await bridge.presentation(next, true));
    } catch (error) { fail(error); }
    finally { setDisplayBusy(false); }
  }

  async function openSource(text: string, accompaniment = true, resumeAt?: number) {
    if (recordingActive) { inform('请先结束录音再切换歌曲'); return; }
    if (!bridge) { inform('B站播放和音频接入需要 Windows 桌面版'); return; }
    if (!text.trim()) { document.querySelector<HTMLInputElement>('#song-search')?.focus(); return; }
    if (appMode === 'listen') {
      setSourceOpen(true);
      try { await bridge.browse(text); } catch (error) { fail(error); }
      return;
    }
    actionId.current++;
    const request = ++sourceOpenRequest.current;
    const resume = resumeAt === undefined ? null : { token: crypto.randomUUID(), time: resumeAt, inFlight: false };
    karaokeResume.current = resume;
    if (!resume) setPausedPlayback(null);
    engine.stop();
    setProcessing(false);
    setSourceOpen(true);
    setOpening(true); setBusy(false);
    playback.reset();
    try {
      if (await bridge.open(text, accompaniment, resume?.token) && resume && karaokeResume.current === resume) {
        // The source may signal readiness after its page has loaded.
        setTimeout(() => {
          if (karaokeResume.current !== resume) return;
          karaokeResume.current = null;
          setOpening(false);
          inform('歌曲加载超时，请重试');
        }, 30000);
        return;
      }
    }
    catch (error) { fail(error); }
    if (resume && karaokeResume.current === resume) karaokeResume.current = null;
    if (sourceOpenRequest.current === request && (!resume || karaokeResume.current === null)) setOpening(false);
  }

  function switchMode(next: AppMode) {
    if (next === appMode) return;
    if (recordingActive) { inform('请先结束录音再切换页面'); return; }
    if (karaokeResume.current) setOpening(false);
    karaokeResume.current = null;
    setPausedPlayback(null);
    if (presentation !== 'page') void bridge?.presentation('page').catch(fail);
    if (next === 'listen') {
      setProcessing(false);
      if (!volumeLeveling) engine.stop();
    } else {
      playlistPlayRevision.current++;
      listening.suspend();
      if (source.available) void bridge?.control('pause').catch(fail);
    }
    setFooterMenu(null);
    setQueueOpen(false);
    setCommentsTarget(null);
    setLyricsTarget(null);
    setPresentation('page');
    setAppMode(next);
  }

  function playPlaylist(playlist: Playlist & { origins?: PlaylistOrigins }, index?: number, neteasePartial = false) {
    if (recordingActive || !library.ready) return;
    playlistPlayRevision.current++;
    if (engine.processor) engine.stop();
    setProcessing(false);
    listening.play(playlist, index, neteasePartial, keepMixedQueue);
  }

  function playQueueNext(direction: 1 | -1) {
    if (layoutState.current.libraryDialog?.type === 'multi-playlist') playlistPlayRevision.current++;
    if (direction < 0) listening.previous(); else listening.next();
  }

  async function togglePlayback() {
    if (busy || opening || recordingActive || listening.loading) return;
    if (appMode === 'listen' && listening.queue && !listening.ownsSource) { listening.resume(restoredPlayback?.time); return; }
    if (restoredPlayback) { await openSource(restoredPlayback.track.url, false, restoredPlayback.time); return; }
    if (!source.available) { inform('请先在 B站画面里选择一个伴奏视频'); return; }
    try { if (!await bridge!.control('toggle')) inform('播放未成功，请在 B站画面中点击播放'); }
    catch (error) { fail(error); }
  }

  async function toggleProcessing() {
    if (busy || recordingActive || !source.available) return;
    setProcessing(value => !value);
  }

  async function ensureRecordingBacking() {
    if (engine.processor) { setProcessing(true); engine.setPitch(pitch); return; }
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
    if (recordingActive) return false;
    if (restoredPlayback && !switchingTrack) {
      setPausedPlayback({ ...restoredPlayback, time: Math.max(trimStart, Math.min(trimEnd, value)) });
      return true;
    }
    try { return Boolean(await bridge?.control('seek', value, source.requestId)); }
    catch (error) { fail(error); return false; }
  }

  function seekTransport(value: number) {
    return seek(trimStart + Math.max(0, Math.min(transportDuration, value)));
  }

  function changeVolume(next: number, nextMuted = false) {
    setVolume(next); setMuted(nextMuted);
  }
  function changePlaybackRate(rate: number) {
    if (!bridge || recordingActive) return;
    setPreferredPlaybackRate(rate);
    void bridge.control('rate', rate).catch(fail);
  }
  function collectCurrent() {
    if (listeningTrack) setLibraryDialog({ type: 'collect', track: listeningTrack, selectedId: library.selected.id });
  }
  function playNext(track: VideoTrack, origin?: PlaylistOrigin | null) { listening.addNext(track, origin); }
  async function importLocalSongs() {
    if (!bridge || !library.ready) return;
    const playlistId = library.selected.id;
    try {
      const tracks = await bridge.importAudio();
      if (tracks.length) await library.addMany(playlistId, tracks);
    } catch (error) { fail(error); }
  }
  async function downloadSongs(tracks: VideoTrack[]) {
    if (!bridge) { inform('下载音频需要 Windows 桌面版'); return; }
    if (downloadId.current) return;
    const pending = tracks.filter(track => isBilibiliTrack(track) && !downloadedUrls.has(track.url));
    if (!pending.length) { inform('所选歌曲均已下载'); return; }
    downloadCanceled.current = false;
    let completed = 0, failed = 0, canceled = false;
    for (let index = 0; index < pending.length; index++) {
      if (downloadCanceled.current) { canceled = true; break; }
      const track = pending[index];
      const id = crypto.randomUUID();
      downloadId.current = id;
      setAudioDownload({ id, title: track.title, phase: 'resolving', received: 0, total: 0,
        ...(pending.length > 1 ? { queue: { index: index + 1, total: pending.length } } : {}) });
      try {
        const result = await bridge.downloadAudio({ id, url: track.url, title: track.title });
        if (result.canceled) { canceled = true; break; }
        completed++;
        setDownloadedUrls(previous => new Set(previous).add(track.url));
      } catch (error) {
        failed++;
        fail(error);
      } finally {
        if (downloadId.current === id) { downloadId.current = ''; setAudioDownload(null); }
      }
    }
    if (pending.length > 1) {
      inform(canceled ? `批量下载已取消，已完成 ${completed} 首${failed ? `，失败 ${failed} 首` : ''}`
        : `批量下载完成，成功 ${completed} 首${failed ? `，失败 ${failed} 首` : ''}`);
    } else if (canceled) inform('歌曲下载已取消');
    else if (completed) inform('歌曲已下载');
  }
  function downloadSong(track: VideoTrack) {
    void downloadSongs([track]);
  }
  function cancelAudioDownload() {
    if (!downloadId.current) return;
    downloadCanceled.current = true;
    setAudioDownload(current => current ? { ...current, canceling: true } : current);
    void bridge?.cancelAudioDownload(downloadId.current).catch(fail);
  }
  async function revealPlayback() {
    if (!source.available || listening.loading) return;
    setQueueOpen(false);
    await changePresentation(preferVideo.current ? 'stage' : 'page');
  }
  async function refreshCacheStats() {
    if (!bridge || cacheBusy) return;
    setCacheBusy(true);
    try { setCacheStats(await bridge.audioCacheStats()); }
    catch (error) { fail(error); }
    finally { setCacheBusy(false); }
  }
  async function clearCache() {
    if (!bridge) return;
    setCacheBusy(true);
    try {
      const stats = await bridge.clearAudioCache();
      setCacheStats(stats);
      inform(stats.count ? '已清理其他缓存，当前播放的缓存将在切歌后清除' : '音频缓存已清空');
    } catch (error) { fail(error); }
    finally { setCacheBusy(false); }
  }

  async function setCacheLimit(limitMb: number) {
    if (!bridge || cacheBusy) return false;
    setCacheBusy(true);
    try {
      const stats = await bridge.setAudioCacheLimit(limitMb);
      setCacheStats(stats);
      inform(stats.bytes > stats.limitBytes ? '缓存上限已保存，当前歌曲的缓存将在切歌后清理' : '缓存上限已保存');
      return true;
    } catch (error) {
      const stats = await bridge.audioCacheStats().catch(() => null);
      if (stats) setCacheStats(stats);
      fail(error);
      return false;
    } finally { setCacheBusy(false); }
  }

  const onPlaylistPlay = useEventCallback((index?: number) => playPlaylist(displayedPlaylist, index));
  const commitMultiPlaylist = useEventCallback((playlist: Playlist & { origins: PlaylistOrigins }, revision: number, choices: PlaylistChoice[]) => {
    if (revision !== playlistPlayRevision.current || appMode !== 'listen' || recordingActive || !library.ready ||
        layoutState.current.libraryDialog?.type !== 'multi-playlist') throw new Error('播放操作已变更，请重新开始多歌单播放');
    if (choices.some(choice => choice.source === 'netease' && !neteasePlaylists.current?.contains(choice.account, choice.id))) {
      throw new Error('所选网易云歌单已不可用，请重新选择');
    }
    playPlaylist(playlist);
  });
  const onMultiPlaylistPlay = useEventCallback(async (choices: PlaylistChoice[], signal: AbortSignal, onProgress: (current: number) => void) => {
    const revision = ++playlistPlayRevision.current;
    const playlists: Playlist[] = [];
    for (const [index, choice] of choices.entries()) {
      if (signal.aborted) return;
      if (revision !== playlistPlayRevision.current) throw new Error('播放操作已变更，请重新开始多歌单播放');
      onProgress(index + 1);
      if (choice.source === 'local') {
        const list = library.library.playlists.find(item => item.id === choice.id);
        if (!list) throw new Error('所选本地歌单已不可用，请重新选择');
        playlists.push(list);
        continue;
      }
      try {
        const list = await neteasePlaylists.current?.read(choice.account, choice.id);
        if (!list) throw new Error('网易云歌单已不可用，请重新选择');
        playlists.push(list);
      } catch (value) {
        if (signal.aborted) return;
        const name = neteaseMixDirectory.items.find(item => item.id === choice.id)?.name || '网易云歌单';
        const detail = value instanceof Error ? value.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '请重试';
        throw new Error(`读取「${name}」失败。${detail}`);
      }
    }
    if (!signal.aborted) commitMultiPlaylist(mergePlaylistsForPlayback(playlists), revision, choices);
  });
  const retryMixDirectory = useEventCallback(() => neteasePlaylists.current?.retryDirectory());
  const openMultiPlaylist = useCallback(() => {
    setNeteaseMixDirectory({ account: '', items: [], loading: Boolean(bridge), error: '' });
    setLibraryDialog({ type: 'multi-playlist' });
  }, []);
  const changeMixedQueuePick = useCallback((keep: boolean) => {
    setKeepMixedQueue(keep);
    try { localStorage.setItem('kilikili:mixed-queue-pick', keep ? 'keep' : 'switch'); } catch { /* Optional playback preference. */ }
  }, []);
  const onPlaylistImport = useEventCallback(() => { void importLocalSongs(); });
  const onTrackDownload = useEventCallback(downloadSong);
  const onTracksDownload = useEventCallback((tracks: VideoTrack[]) => { void downloadSongs(tracks); });
  const onTracksRemove = useEventCallback((urls: string[]) => {
    try { library.removeTracks(library.selected.id, urls); } catch (error) { fail(error); }
  });
  const onTrackMove = useEventCallback((index: number, direction: number) => library.moveTrack(library.selected.id, index, direction));
  const onTrackReorder = useEventCallback((from: string, target: string, after: boolean) => library.reorder(library.selected.id, from, target, after));
  const onTrackNext = useEventCallback((track: VideoTrack) => playNext(track, normalizePlaylistOrigin(displayedPlaylist)));
  const onNeteaseNext = useEventCallback((track: VideoTrack, playlist: Playlist) => {
    const id = playlist.id.replace(/^netease-playlist-([0-9]+)$/, 'netease:$1');
    playNext(track, normalizePlaylistOrigin({ id, name: playlist.name }));
  });
  const onQueuePlay = useEventCallback(listening.playAt);
  const onQueueNext = useEventCallback((index: number) => {
    const track = listening.queue?.tracks[index]; if (track) playNext(track);
  });
  const onQueueRemove = useEventCallback(listening.remove);
  const onQueueReorder = useEventCallback(listening.reorder);
  const onNeteasePlay = useEventCallback((playlist: NeteasePlayablePlaylist, index?: number) => {
    const id = playlist.id.replace(/^netease-playlist-([0-9]+)$/, 'netease:$1');
    playPlaylist({ ...playlist, id }, index, playlist.partial);
  });
  const onNeteaseImport = useEventCallback(library.importCollection);
  const onNeteaseOpen = useEventCallback(() => {
    setLyricsTarget(null); setCommentsTarget(null); setSettingsOpen(false); setInspiration(false); setQueueOpen(false);
    setListenPage('netease'); setSearchProvider('netease');
  });
  const onPlaylistReorder = useEventCallback(library.reorderLists);
  const onPlaylistAdd = useEventCallback((id: string, tracks: VideoTrack[]) => library.addMany(id, tracks).catch(fail));
  const onPlaylistTrash = useEventCallback((id: string, urls: string[]) => {
    try { library.removeTracks(id, urls); } catch (error) { fail(error); }
  });
  const onPlaylistSelect = useEventCallback((id: string) => {
    if (shufflePlaylistTracks) setLocalPlaylistVisit(visit => visit + 1);
    setLyricsTarget(null); library.select(id); setListenPage('playlist');
  });
  const shuffleLocalView = shufflePlaylistTracks && !historySelected && appMode === 'listen' && listenPage === 'playlist';
  const localPlaylistKey = `${library.selected.id}:${localPlaylistVisit}`;
  const localDisplayTracks = usePlaylistTrackOrder(library.selected.tracks, shuffleLocalView, localPlaylistKey);
  const onPlaylistCreate = useEventCallback(() => setLibraryDialog({ type: 'create' }));
  const onTrashEmpty = useEventCallback(() => setLibraryDialog({ type: 'empty-trash', entries: [...library.library.trash] }));
  const onTrashRestore = useEventCallback((ids: string[]) => {
    try { library.restore(ids); } catch (error) { fail(error); }
  });
  const pitchLabel = pitch === 0 ? '原调' : `${pitch > 0 ? '+' : ''}${pitch}`;
  return <div className={`app ${appMode === 'listen' ? 'listen-mode' : ''} ${queueOpen && appMode === 'listen' ? 'queue-open' : ''} ${commentsOpen ? 'comments-open' : ''} ${lyricsOpen ? 'lyrics-open' : ''} ${effectiveLyricsPresentation !== 'page' ? 'lyrics-expanded' : ''} ${inspiration ? 'inspiration-mode' : ''} ${settingsOpen ? 'settings-open' : ''}`}
    data-track-hover={trackHoverStyle}>
    {bridge && <TaskbarPlaybackSync state={taskbarState} clock={playback.clock} restoredTime={restoredPlayback?.time} />}
    <aside className="sidebar" aria-label="操作区">
      <div className="sidebar-scroll">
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
    </aside>

    <aside className="listen-sidebar" aria-label="听歌导航">
      <div className="sidebar-scroll listen-sidebar-scroll">
        <div className="listen-view-switch" role="group" aria-label="听歌视图" data-view={listenPage}>
          <button className={listenPage === 'playlist' ? 'active' : ''} aria-pressed={listenPage === 'playlist'} onClick={() => onPlaylistSelect(displayedPlaylist.id)}><ListMusic size={15} />歌单</button>
          <button className={listenPage === 'video' ? 'active' : ''} aria-pressed={listenPage === 'video'} onClick={() => { setLyricsTarget(null); setListenPage('video'); setSearchProvider('bilibili'); }}><Video size={15} />视频</button>
          <button className={listenPage === 'stats' ? 'active' : ''} aria-label="听歌统计" title="听歌统计" aria-pressed={listenPage === 'stats'}
            onClick={() => { setLyricsTarget(null); setCommentsTarget(null); setQueueOpen(false); setListenPage('stats'); }}><ChartNoAxesColumn size={15} />统计</button>
        </div>
        <PlaylistSidebar playlists={sidebarWithHistory} pinnedIds={playlistRecency} selectedId={displayedPlaylist.id} ready={library.ready} trashCount={library.library.trash.length}
          active={listenPage === 'playlist'}
          displayMode={playlistDisplay.local}
          playCounts={playlistPlayCounts}
          reorderAnimation={reorderAnimation}
          onReorder={onPlaylistReorder} onAddTracks={onPlaylistAdd} onTrashTracks={onPlaylistTrash}
          onSelect={onPlaylistSelect} onCreate={onPlaylistCreate} />
        <div ref={setNeteaseSidebar} />
      </div>
    </aside>

    <header className={`workspace-toolbar ${appMode === 'listen' && searchProvider === 'netease' ? 'netease-toolbar' : ''}`} aria-label="音乐导航">
      <div className="toolbar-identity">
        <div className="toolbar-brand" title="kilikili">
          <img src={`${import.meta.env.BASE_URL}assets/kilikili-wordmark.svg`} alt="kilikili" />
        </div>
        <div className="mode-switch" role="group" aria-label="应用模式" data-mode={appMode}>
          <button className={appMode === 'karaoke' ? 'active' : ''} disabled={!workspaceLoaded} aria-pressed={appMode === 'karaoke'} onClick={() => switchMode('karaoke')}><MicModeIcon />K歌</button>
          <button className={appMode === 'listen' ? 'active' : ''} disabled={!workspaceLoaded} aria-pressed={appMode === 'listen'} onClick={() => switchMode('listen')}><Headphones size={15} />听歌</button>
        </div>
      </div>
      <div className="source-tools">
        <IconButton icon={ArrowLeft} label="B站返回上一页" disabled={!sourceOpen || recordingActive} onClick={() => {
          setLyricsTarget(null);
          if (appMode === 'listen') setListenPage('video');
          void bridge?.back().catch(fail);
        }} />
        <IconButton icon={RefreshCcw} label="刷新B站页面" disabled={!sourceOpen || recordingActive} onClick={() => {
          setLyricsTarget(null);
          if (appMode === 'listen') setListenPage('video');
          void bridge?.reload().catch(fail);
        }} />
        <IconButton icon={House} label="B站首页" disabled={!workspaceLoaded || opening || recordingActive} onClick={() => {
          setLyricsTarget(null);
          if (appMode === 'listen') setListenPage('video');
          setQuery('');
          void openSource('https://www.bilibili.com/', false);
        }} />
      </div>
      <form className="search-bar" onSubmit={event => {
        event.preventDefault();
        setLyricsTarget(null);
        if (appMode === 'listen' && searchProvider === 'netease') {
          if (!query.trim()) return;
          setSettingsOpen(false); setInspiration(false); setListenPage('netease');
          setNeteaseSearch({ query: query.trim(), revision: Date.now() });
          return;
        }
        if (appMode === 'listen') setListenPage('video');
        void openSource(query, appMode === 'karaoke');
      }}>
        {appMode === 'listen' && <SearchProviderSelect value={searchProvider} onChange={setSearchProvider} onOpenChange={setSearchMenuOpen} />}
        <input id="song-search" aria-label={appMode === 'listen' ? searchProvider === 'netease' ? '搜索网易云音乐' : '搜索B站视频' : '搜索B站伴奏'}
          placeholder={appMode === 'listen' ? searchProvider === 'netease' ? '歌曲 / 歌手' : '搜索视频 / B站链接' : '搜索伴奏 / B站链接'} value={query} onChange={event => setQuery(event.target.value)} maxLength={appMode === 'listen' && searchProvider === 'netease' ? 200 : 500} />
        <button type="button" className="search-submit" disabled={recordingActive} aria-label="听歌识曲" title="听歌识曲"
          onClick={() => setRecognitionOpen(true)}><AudioLines size={18} /></button>
        <button type="submit" className="search-submit" disabled={opening || recordingActive} aria-label="搜索" title="搜索">
          {opening ? <LoaderCircle size={18} className="spin" /> : <Search size={18} />}
        </button>
      </form>
      <span className="connection-dot" data-active={playing} title={playing ? '正在播放' : '未播放'} />
      <div className="window-controls" role="group" aria-label="窗口控制">
        <IconButton className="settings-toggle" icon={settingsOpen ? ArrowLeft : Settings}
          label={settingsOpen ? '返回主页面' : '设置'} active={settingsOpen}
          onClick={() => settingsOpen ? setSettingsOpen(false) : void openSettings()} />
        <button type="button" aria-label="最小化" title="最小化" onClick={() => void bridge?.minimizeWindow().catch(fail)}><Minus size={15} strokeWidth={1.6} /></button>
        <button type="button" aria-label={windowMaximized ? '还原' : '最大化'} title={windowMaximized ? '还原' : '最大化'} onClick={() => void bridge?.toggleMaximizeWindow().catch(fail)}>
          {windowMaximized ? <Copy size={13} strokeWidth={1.6} /> : <Square size={14} strokeWidth={1.6} />}
        </button>
        <button type="button" className="window-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => void bridge?.closeWindow().catch(fail)}><X size={17} strokeWidth={1.6} /></button>
      </div>
    </header>

    {settingsOpen && <Suspense fallback={null}><SettingsPage theme={theme} onThemeChange={next => void selectTheme(next)}
    fontScale={fontScale} onFontScaleChange={changeFontScale}
    fontFamily={fontFamily} fontFamilySaving={fontFamilySaving} onFontFamilyChange={changeFontFamily}
    pageScale={pageScale} onPageScaleChange={changePageScale}
    playlistDisplay={playlistDisplay} playlistDisplaySaving={playlistDisplaySaving} onPlaylistDisplayChange={next => void selectPlaylistDisplay(next)}
    playlistIconButtons={playlistIconButtons} playlistIconButtonsSaving={playlistIconButtonsSaving}
    onPlaylistIconButtonsChange={next => void selectPlaylistIconButtons(next)}
    neteaseFullPlaylist={neteaseFullPlaylist} neteaseFullPlaylistSaving={neteaseFullPlaylistSaving}
    shufflePlaylistTracks={shufflePlaylistTracks} shufflePlaylistTracksSaving={shufflePlaylistTracksSaving}
    onShufflePlaylistTracksChange={selectShufflePlaylistTracks}
    onNeteaseFullPlaylistChange={next => void selectNeteaseFullPlaylist(next)}
    trackIndicators={trackIndicators} trackIndicatorsSaving={trackIndicatorsSaving} onTrackIndicatorsChange={next => void selectTrackIndicators(next)}
    selectOnTrackLocate={selectOnTrackLocate} trackLocateSelectionSaving={trackLocateSelectionSaving}
    onTrackLocateSelectionChange={next => void selectTrackLocateSelection(next)}
    reorderAnimation={reorderAnimation} reorderAnimationSaving={reorderAnimationSaving}
    onReorderAnimationChange={next => void selectReorderAnimation(next)}
    trackHoverStyle={trackHoverStyle} trackHoverStyleSaving={trackHoverStyleSaving} onTrackHoverStyleChange={selectTrackHoverStyle}
    recentPlaylistsFirst={recentPlaylistsFirst} recentPlaylistsFirstSaving={recentPlaylistsFirstSaving}
    onRecentPlaylistsFirstChange={next => void selectRecentPlaylistsFirst(next)}
    skipUnavailable={skipUnavailable} skipUnavailableSaving={skipUnavailableSaving}
    onSkipUnavailableChange={next => void selectSkipUnavailable(next)}
    volumeLeveling={volumeLeveling} onVolumeLevelingChange={setVolumeLeveling}
    levelingDisabled={!audioSettingsReady || recordingActive || busy}
    pauseOnLeaveVideo={pauseOnLeaveVideo} onPauseOnLeaveVideoChange={setPauseOnLeaveVideo}
    playbackSettingsDisabled={!audioSettingsReady}
    wheelControls={wheelControls} wheelControlsSaving={wheelControlsSaving}
    onWheelControlsChange={next => void selectWheelControls(next)}
    webTheme={webTheme} webThemeSaving={webThemeSaving} onWebThemeChange={next => void selectWebTheme(next)}
    cache={cacheStats} cacheBusy={cacheBusy} onRefreshCache={() => void refreshCacheStats()}
    onSaveCacheLimit={setCacheLimit}
    onClearCache={() => clearCache()} onOpenDownloads={() => void bridge?.openDownloadsFolder().catch(fail)}
    taskbarPlaylists={taskbarPlaylists} onTaskbarSettingsActive={setTaskbarSettingsActive} /></Suspense>}

    <main className="video-workspace" aria-label="视频区">
      <div className="stage" ref={stageRef}>
        <div className="empty-stage">
          {opening ? <LoaderCircle className="spin" size={32} /> : <AudioLines size={58} strokeWidth={1.2} />}
        </div>
      </div>
    </main>
    {inspiration && inspirationPlaylist && <main className="inspiration-workspace" aria-label="灵感模式" tabIndex={-1}>
      <Suspense fallback={null}>
        <InspirationView key={inspirationPlaylist.id} tracks={inspirationTracks} activeUrl={listeningTrack?.url || ''} playing={playing}
          disabled={!library.ready} onPlay={index => listenPage === 'netease' ? onNeteasePlay(inspirationPlaylist, index) : playPlaylist(inspirationPlaylist, index)} onExit={closeInspiration} />
      </Suspense>
    </main>}

    <PlaylistIconButtons.Provider value={playlistIconButtons}>
    <main className="listen-workspace" aria-label="听歌区">
      {(appMode === 'listen' || neteaseMounted || taskbarPlaylistSettingsOpen) && <NeteasePage search={neteaseSearch} active={appMode === 'listen' && listenPage === 'netease'} activeUrl={listeningTrack?.url || ''} ready={library.ready}
          enabled={appMode === 'listen' || taskbarPlaylistSettingsOpen} sidebarTarget={neteaseSidebar}
          onOpen={onNeteaseOpen}
          displayMode={playlistDisplay.netease}
          playCounts={playlistPlayCounts}
          fullPlaylist={neteaseFullPlaylist}
          shufflePlaylistTracks={shufflePlaylistTracks}
          recentPlaylistIds={recentNeteaseIds} shuffle={listening.playMode === 'shuffle'}
          reorderAnimation={reorderAnimation}
          playing={playing} indicators={trackIndicators} downloadedUrls={downloadedUrls}
          onPlay={onNeteasePlay} onPlaylistChange={setNeteasePlaylist} onNext={onNeteaseNext}
          playlistAccess={neteasePlaylists} loadTaskbarDirectory={taskbarPlaylistWidget || taskbarPlaylistSettingsOpen} onTaskbarCollections={setNeteaseTaskbarCollections}
          loadMixDirectory={libraryDialog?.type === 'multi-playlist'} onMixDirectory={setNeteaseMixDirectory}
          onLyrics={openLyrics} onComments={openComments}
          onDialog={setLibraryDialog}
          onImport={onNeteaseImport} />}
      {appMode === 'listen' && listenPage === 'stats' && !settingsOpen && !lyricsOpen &&
        <Suspense fallback={null}><ListeningStatsPage playlists={library.library.playlists} /></Suspense>}
      {(appMode === 'listen' || listeningMounted) && (listenPage === 'playlist'
        ? displayedPlaylist.id === TRASH_PLAYLIST_ID
          ? <TrashView entries={library.library.trash} playlists={library.library.playlists} ready={library.ready} loadError={library.loadError}
            indicators={trackIndicators} downloadedUrls={downloadedUrls}
            onEmpty={onTrashEmpty} onRestore={onTrashRestore} />
          : <PlaylistView key={shuffleLocalView ? localPlaylistKey : undefined} playlist={displayedPlaylist}
          playCount={playlistPlayCounts && !historySelected ? playlistPlayCounts.get(displayedPlaylist.id) ?? 0 : undefined}
          displayTracks={shuffleLocalView ? localDisplayTracks : undefined}
          ready={library.ready && (!historySelected || historyReady)} loadError={historySelected ? historyError : library.loadError} activeUrl={listeningTrack?.url || ''}
          reveal={trackReveal} onRevealComplete={finishTrackReveal}
          reorderAnimation={reorderAnimation}
          playing={playing} onPlay={onPlaylistPlay}
          onImport={onPlaylistImport}
          onDownload={onTrackDownload} onDownloadMany={onTracksDownload}
          onComments={openComments}
          onLyrics={openLyrics}
          downloading={Boolean(audioDownload)} downloadedUrls={downloadedUrls}
          indicators={trackIndicators}
          onDialog={setLibraryDialog} onRemove={onTracksRemove}
          onMove={onTrackMove}
          onPlayNext={onTrackNext}
          onReorder={onTrackReorder} />
        : listenPage === 'video' && <section className="listen-video-page"><div className="stage" ref={listenStageRef}>
            <div className="empty-stage">{opening ? <LoaderCircle className="spin" size={32} /> : <AudioLines size={58} strokeWidth={1.2} />}</div>
          </div>
        </section>)}
      {lyricsTrack && <Suspense fallback={null}><LyricsPage key={lyricsTrack.url} track={lyricsTrack} clock={playback.clock}
        canSeek={source.available && source.url === lyricsTrack.url && !listening.loading}
        favorite={Boolean(library.library.playlists.find(item => item.id === 'favorites')?.tracks.some(track => track.url === lyricsTrack.url))}
        actionsDisabled={!library.ready} onFavorite={() => library.toggleFavorite(lyricsTrack)}
        onCollect={() => setLibraryDialog({ type: 'collect', track: lyricsTrack, selectedId: library.selected.id })}
        presentation={lyricsPresentation} onPresentationChange={setLyricsPresentation}
        onSeek={seek} onClose={closeLyrics} onComments={openComments} /></Suspense>}
    </main>
    </PlaylistIconButtons.Provider>
    {queueOpen && appMode === 'listen' && <PlaybackQueue queue={listening.queue} playing={playing} disabled={false}
      reorderAnimation={reorderAnimation}
      indicators={trackIndicators} downloadedUrls={downloadedUrls}
      canMix={library.ready && !recordingActive} onMix={openMultiPlaylist}
      keepMixedQueue={keepMixedQueue} onKeepMixedQueueChange={changeMixedQueuePick}
      onPlay={onQueuePlay} onNext={onQueueNext}
      onRemove={onQueueRemove} onReorder={onQueueReorder} onClose={closeQueue} />}
    {commentsTrack && <CommentsPanel key={commentsTrack.url} url={commentsTrack.url} title={commentsTrack.title} onClose={closeComments} />}

    <footer className="transport">
      <div className="now-playing">
        {appMode === 'listen' ? <button className={`track-art ${playing ? 'is-playing' : ''}`}
          aria-label={listeningTrack?.kind === 'netease' ? lyricsOpen ? '返回歌曲列表' : '查看当前歌曲歌词' : listenPage === 'video' ? '返回歌单' : '返回正在播放的视频'}
          title={listeningTrack?.kind === 'netease' ? lyricsOpen ? '返回歌曲列表' : '查看当前歌曲歌词' : listenPage === 'video' ? '返回歌单' : '返回正在播放的视频'}
          disabled={listening.loading || displayBusy || (!isBilibiliTrack(listeningTrack) && listeningTrack?.kind !== 'netease') || (listenPage !== 'video' && !source.available)} onClick={() => {
            if (listeningTrack?.kind === 'netease') { if (lyricsOpen) closeLyrics(); else openLyrics('current'); return; }
            setLyricsTarget(null);
            setInspiration(false);
            if (listenPage === 'video') { setQueueOpen(false); setListenPage('playlist'); }
            else void revealPlayback();
          }}>
          {listeningTrack?.cover ? <img src={listeningTrack.cover} alt="" referrerPolicy="no-referrer" /> : <Music2 size={20} />}
        </button> : <span className={`track-art ${playing ? 'is-playing' : ''}`}>
          {taskbarCover ? <img src={taskbarCover} alt="当前视频封面" referrerPolicy="no-referrer" /> : <Music2 size={20} />}
        </span>}
        <div className="now-playing-text">{appMode === 'listen'
          ? <button type="button" className="now-playing-title" aria-label="定位正在播放的歌曲" title={`定位正在播放的歌曲：${listeningTitle}`}
            disabled={!listeningTrack || !library.ready} onClick={() => void locatePlayingTrack()}>{listeningTitle}</button>
          : <strong title={restoredPlayback?.track.title || title}>{restoredPlayback?.track.title || displayTitle}</strong>}
          {appMode === 'listen' && (listeningTrack?.artist || source.cached || source.downloaded || source.localFile) && <small title={listeningTrack?.artist}>
            {listeningTrack?.artist}{source.downloaded
              ? trackIndicators.download && <span className="cache-indicator" role="img" aria-label="已下载歌曲播放" title="已下载歌曲播放"><Check size={12} /></span>
              : source.localFile ? <span className="cache-indicator" role="img" aria-label="网易云本地文件播放" title="网易云本地文件播放"><HardDrive size={12} /></span>
              : source.cached && <span className="cache-indicator" role="img" aria-label="本地缓存播放" title="本地缓存播放"><HardDrive size={12} /></span>}
          </small>}</div>
        {appMode === 'listen' && <>
          <IconButton icon={Heart} label={favorite ? '取消喜欢' : '收藏当前视频'} active={favorite} aria-pressed={favorite} className="collect-current"
            disabled={!listeningTrack || !library.ready} onClick={() => { if (listeningTrack) library.toggleFavorite(listeningTrack); }} />
          <IconButton icon={MoreHorizontal} label="当前歌曲更多操作" aria-haspopup="menu" aria-expanded={Boolean(footerMenu)} disabled={!listeningTrack || !library.ready} onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect(); setFooterMenu({ x: rect.left, y: rect.top - 5 });
          }} />
        </>}
      </div>
      <div className="playback-buttons">
        {appMode === 'listen' ? <>
          <PlaybackModeSelect value={listening.playMode} onChange={listening.setPlayMode} onOpenChange={setPlayModeMenuOpen} />
          <IconButton icon={SkipBack} label="上一首" disabled={!listening.queue || listening.loading} onClick={() => playQueueNext(-1)} />
        </> : <>
          <IconButton icon={Repeat1} label={repeat ? '关闭单曲循环' : '单曲循环'} active={repeat} aria-pressed={repeat} disabled={recordingActive} onClick={() => setRepeat(!repeat)} />
          <IconButton icon={SkipBack} label="从头播放" disabled={!playbackDuration || switchingTrack || recordingActive} onClick={() => void seek(0)} />
        </>}
        <button className="play-button" title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'} disabled={busy || switchingTrack || recordingActive || (!taskbarAvailable && !(appMode === 'listen' && listening.queue))} onClick={() => void togglePlayback()}>
          {busy || (appMode === 'listen' && listening.loading) ? <LoaderCircle size={21} className="spin" /> : playing ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
        </button>
        {appMode === 'listen'
          ? <IconButton icon={SkipForward} label="下一首" disabled={!listening.queue || listening.loading} onClick={() => playQueueNext(1)} />
          : <IconButton icon={RotateCcw} label="后退10秒" disabled={!playbackDuration || switchingTrack || recordingActive}
            onClick={() => void seek(Math.max(0, (restoredPlayback?.time ?? playback.clock.read()) - 10))} />}
        <PlaybackRateControl rate={preferredPlaybackRate ?? source.rate ?? 1} disabled={!bridge || recordingActive} wheelEnabled={wheelControls}
          onChange={changePlaybackRate} onOpenChange={setPlaybackRateMenuOpen} />
      </div>
      <PlaybackSeekBar key={taskbarSourceKey} clock={playback.clock} restoredTime={restoredPlayback?.time}
        timeOffset={trimStart} duration={transportDuration}
        displayDuration={transportDuration || (appMode === 'listen' ? listeningTrack?.duration : 0) || 0}
        disabled={!transportDuration || switchingTrack || recordingActive} wheelEnabled={wheelControls} onSeek={seekTransport} />
      <div className="transport-tools">
        <div className="volume-controls"><IconButton icon={muted ? VolumeX : Volume2} label={muted ? '取消静音' : '静音'} disabled={!audioSettingsReady} onClick={() => changeVolume(volume, !muted)} />
          <input ref={volumeRange} aria-label="音量" type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} disabled={!audioSettingsReady} onChange={(e) => changeVolume(Number(e.target.value))} />
        </div>
        <div className={`display-modes ${settingsOpen ? 'settings-hidden' : ''}`} role="group" aria-label="显示模式">
          {currentCommentTrack && <IconButton icon={MessageCircle} label={currentCommentTrack.kind === 'netease' ? '网易云评论' : 'B站评论'} active={commentsOpen}
            aria-expanded={commentsOpen} aria-controls="song-comments" onClick={() => commentsOpen ? closeComments() : openComments('current')} />}
          {appMode === 'listen' && <>
            <button ref={inspirationTrigger} className="icon-button" title="灵感模式" aria-label="灵感模式"
              disabled={!library.ready || !inspirationPlaylist?.tracks.length}
              onClick={() => { setLyricsTarget(null); setFooterMenu(null); setQueueOpen(false); setCommentsTarget(null);
                if (listenPage !== 'netease') setListenPage('playlist');
                setInspiration(true); }}>
                <Sparkles size={18} strokeWidth={1.7} />
              </button>
            <IconButton icon={ListMusic} label="播放队列" active={queueOpen} aria-pressed={queueOpen} aria-expanded={queueOpen}
              onClick={() => { setLyricsTarget(null); setInspiration(false); setCommentsTarget(null); setQueueOpen(!queueOpen); }} />
          </>}
          {!inspiration && <>
          <IconButton icon={PanelTop} label={lyricsOpen ? '普通歌词模式' : '网页模式'} active={(lyricsOpen ? lyricsPresentation : presentation) === 'page'}
            aria-pressed={(lyricsOpen ? lyricsPresentation : presentation) === 'page'}
            disabled={lyricsOpen ? lyricsDisplayBusy : displayBusy || !sourceOpen || listeningTrack?.kind === 'netease'}
            onClick={() => lyricsOpen ? setLyricsPresentation('page') : void changePresentation('page')} />
          <IconButton icon={RectangleHorizontal} label={lyricsOpen ? '歌词铺满（保留操作区）' : '视频铺满（保留操作区）'}
            active={(lyricsOpen ? lyricsPresentation : presentation) === 'stage'} aria-pressed={(lyricsOpen ? lyricsPresentation : presentation) === 'stage'}
            disabled={lyricsOpen ? lyricsDisplayBusy : displayBusy || !source.available || !isBilibiliTrack(source.url)}
            onClick={() => lyricsOpen ? setLyricsPresentation('stage') : void changePresentation('stage')} />
          <IconButton icon={Maximize} label={lyricsOpen ? '歌词屏幕全屏' : '屏幕全屏'}
            active={(lyricsOpen ? lyricsPresentation : presentation) === 'screen'} aria-pressed={(lyricsOpen ? lyricsPresentation : presentation) === 'screen'}
            disabled={lyricsOpen ? lyricsDisplayBusy : displayBusy || !source.available || !isBilibiliTrack(source.url)}
            onClick={() => lyricsOpen ? setLyricsPresentation('screen') : void changePresentation('screen')} />
          </>}
        </div>
      </div>
    </footer>

    {audioDownload && <div className="audio-export-status" role="status">
      <Download size={16} />
      <div className="audio-export-detail">
        <strong title={audioDownload.title}>{audioDownload.title}</strong>
        <span>{audioDownload.queue ? `${audioDownload.queue.index}/${audioDownload.queue.total} · ` : ''}{audioDownload.canceling ? '正在取消' : audioDownload.phase === 'resolving' ? '正在获取音轨' :
          audioDownload.phase === 'saving' ? '正在保存' : `正在下载 · ${audioDownload.total > 0 ? `${Math.min(100, Math.floor(audioDownload.received / audioDownload.total * 100))}% · ` : ''}${(audioDownload.received / 1048576).toFixed(1)} MB`}</span>
        <progress aria-label="音频下载进度" max={audioDownload.total || 1} value={audioDownload.total ? audioDownload.received : undefined} />
      </div>
      <button className="icon-button" title="取消歌曲下载" aria-label="取消歌曲下载" disabled={audioDownload.canceling} onClick={cancelAudioDownload}><X size={16} /></button>
    </div>}
    {recognitionOpen && <Suspense fallback={null}><SongRecognition onClose={closeRecognition} onSearch={(recognized, provider) => {
      setRecognitionOpen(false); setQuery(recognized); setSearchProvider(provider);
      setLyricsTarget(null); setSettingsOpen(false); setInspiration(false);
      if (provider === 'netease') {
        setAppMode('listen'); setListenPage('netease');
        setNeteaseSearch({ query: recognized, revision: Date.now() });
      } else {
        if (appMode === 'listen') setListenPage('video');
        void openSource(recognized, appMode === 'karaoke');
      }
    }} /></Suspense>}
    {notice && <div className="toast" role="status"><span>{notice}</span><IconButton icon={X} label="关闭提示" onClick={() => setNotice('')} /></div>}
    {libraryDialog && (libraryDialog.type === 'cleanup' || libraryDialog.type === 'cloud-cleanup'
      ? <PlaylistCleanupDialog target={libraryDialog} onClose={closeLibraryDialog} onLocalRemove={library.removeTracks} onNotice={inform} />
      : libraryDialog.type === 'bindings' ? <PlaylistBindingsDialog playlist={libraryDialog.playlist} onClose={closeLibraryDialog} />
      : libraryDialog.type === 'multi-playlist' ? <MultiPlaylistDialog playlists={sidebarPlaylists} cloud={neteaseMixDirectory}
        onRetry={retryMixDirectory} onPlay={onMultiPlaylistPlay} onClose={closeLibraryDialog} />
      : <PlaylistDialog dialog={libraryDialog} playlists={library.library.playlists} onClose={closeLibraryDialog}
        onCreate={library.create} onRename={library.rename} onRenameTrack={library.renameTrack} onRenameArtist={library.renameArtist} onDelete={library.remove} onEmptyTrash={library.emptyTrash} onAdd={library.add} onAddMany={library.addMany} onNotice={setNotice} />)}
    {footerMenu && listeningTrack && <ActionMenu position={{ ...footerMenu, above: true }} onClose={closeFooterMenu} actions={[
      { label: '加入其他歌单', icon: ListPlus, run: collectCurrent },
      { label: '裁剪歌曲', icon: Scissors, disabled: !songTrims || switchingTrack || !(playbackDuration >= 1),
        run: () => setTrimTarget({ track: listeningTrack, originalDuration: playbackDuration,
          alias: source.requestedUrl !== listeningTrack.url && source.resolvedUrl === listeningTrack.url
            ? source.requestedUrl : listeningTrack.aliases?.find(url => Boolean(songTrims?.[url])) }) },
      ...(listeningTrack.kind === 'netease' ? [
        { label: '查看歌词', icon: Music2, run: () => openLyrics('current') },
        { label: '查看网易云评论', icon: MessageCircle, run: () => openComments('current') },
      ] : []),
      ...(isBilibiliTrack(listeningTrack) ? [
        { label: '查看B站评论', icon: MessageCircle, run: () => openComments('current') },
        { label: downloadedUrls.has(listeningTrack.url) ? '已下载' : '下载歌曲', icon: Download,
          disabled: Boolean(audioDownload) || downloadedUrls.has(listeningTrack.url), run: () => void downloadSong(listeningTrack) },
        { label: '返回正在播放的视频', icon: Video, disabled: !source.available, run: () => void revealPlayback() },
      ] : []),
    ]} />}
    {trimTarget && <SongTrimDialog title={trimTarget.track.title} duration={trimTarget.originalDuration}
      initial={songTrims?.[trimTarget.track.url] ?? (trimTarget.alias ? songTrims?.[trimTarget.alias] : undefined)}
      onClose={() => setTrimTarget(null)} onSave={async trim => {
        const trims = await bridge!.saveSongTrim({ url: trimTarget.track.url, alias: trimTarget.alias,
          duration: trimTarget.originalDuration, trim });
        setSongTrims(trims);
        inform(trim ? '已保存歌曲裁剪' : '已恢复完整播放');
      }} />}
  </div>;
}

function MicModeIcon() { return <Mic2 size={15} strokeWidth={1.8} />; }
