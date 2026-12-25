import { WheelInput } from './WheelInput';
import { TrackMetadata, type QualityControl } from './TrackMetadata';
import { isNeteaseQuality, isQQMusicQuality } from '../shared/music-quality.mjs';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ChartNoAxesColumn, Clock3, Download, Check, HardDrive, House, Info, LoaderCircle, ListMusic, MicVocal, MoreHorizontal, Copy, Minus, Music2, Pause, Play, Plus, Settings, Square, RefreshCcw, Repeat1, RotateCcw, Search, Video, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { KaraokeAudio } from './audio';
import { SingingRecorder } from './recorder.mjs';
import { RecordingPanel } from './RecordingPanel';
import { ListeningSurface, PlaylistDialog, PlaylistIconButtons, PlaylistSidebar, PlaylistView, TrashView, type LibraryDialog, type TrackReveal } from './MusicLibrary';
import { useWallpaperEngine } from './useWallpaperEngine';
import { PlaylistBindingsDialog } from './PlaylistBindingsDialog';
import { PlaylistCleanupDialog } from './PlaylistCleanupDialog';
import { MultiPlaylistDialog, type PlaylistChoice } from './MultiPlaylistDialog';
import { PlaylistCustomization } from './PlaylistCustomization';
import { useMusicLibrary } from './useMusicLibrary';
import { useEventCallback } from './useEventCallback';
import { useListeningQueue } from './useListeningQueue';
import type { PlaylistPlaybackOptions } from './useListeningQueue';
import { PlaybackQueue } from './PlaybackQueue';
import { CommentButton, CommentsPanel, useCommentTotal } from './CommentsPanel';
import { NETEASE_PLAYLIST_PAGE_SIZE, neteaseSongId } from '../shared/netease.mjs';
import { usePlaylistTrackOrder } from './usePlaylistTrackOrder';
import { ActionMenu } from './ActionMenu';
import { bottomBarMenuAction, type BottomBarAction, type LyricBottomBarActions } from './bottom-bar-actions';
import type { StartupSettings, SyncedSettings } from './types';
import { PlaybackSeekBar } from './SeekBar';
import { createPlaybackSource } from './playback-source';
import { TaskbarPlaybackSync } from './TaskbarPlaybackSync';
import { stepVolume, useRangeWheel, useWheelTarget, WheelControls } from './useRangeWheel';
import { NeteasePage, type NeteaseMixDirectory, type NeteasePlayablePlaylist, type NeteasePlaylistAccess } from './NeteasePage';
import { QQMusicSidebar } from './QQMusicSidebar';
import { playlistSectionOrder } from '../shared/playlist-sections.mjs';
import { isPlayMode, PlaybackModeSelect } from './PlaybackModeSelect';
import { PlaybackRateControl } from './PlaybackRateControl';
import { SongTrimDialog } from './SongTrimDialog';
import { songTrimRange, type SongTrim } from '../shared/song-trim.mjs';
import { AccompanimentDialog } from './AccompanimentDialog';
import { trackAccompaniment, type Accompaniment } from '../shared/accompaniment.mjs';
import { isMusicProvider, type SearchProvider } from './SearchProviderSelect';
import { SongSearch } from './SongSearch';
import { douyinCover, douyinShareUrl, isDouyinUrl } from '../shared/douyin.mjs';
import { qqMusicLink, qqMusicPlaylistId, qqMusicPlaylistUrl, qqMusicSongId } from '../shared/qqmusic.mjs';
import { isBilibiliUrl, songQuery } from '../shared/bilibili.mjs';
import { applyTrackEdits, canonicalVideoUrl, canonicalWebVideoUrl, findTrackInPlaylists, hasTrackLyrics, isDouyinTrack, isWebVideoTrack, libraryTrackEdits, normalizeTrack, trackIdentity, videoCover, TRASH_PLAYLIST_ID } from '../shared/library.mjs';
import type { Playlist, VideoTrack } from '../shared/library.mjs';
import { mergePlaylistsForPlayback, normalizePlaylistOrigin, normalizeWorkspace, PLAYBACK_HISTORY_ID, queuePlaylistOrigin, recordPlaylistPlay, sortRecentlyPlayedPlaylists } from '../shared/listening.mjs';
import type { PlaylistOrigin, PlaylistOrigins } from '../shared/listening.mjs';
import type { BrowserState, GlobalShortcutAction, NeteaseCollection, PlayMode, Presentation, RecentTrack, TaskbarAction, TaskbarRequest, TaskbarState, WorkspaceState } from './types';

import { usePreferences } from './usePreferences';
import { usePlaybackHistory } from './usePlaybackHistory';
import { useDownloads, RevealAudio } from './useDownloads';
import { useAudioSettings } from './useAudioSettings';
import { TabIndicator } from './TabIndicator';
import { useQQMusic } from './useQQMusic';
import { QQMusicPage } from './QQMusicPage';

const SettingsPage = lazy(() => import('./SettingsPage').then(module => ({ default: module.SettingsPage })));
const LyricsPage = lazy(() => import('./LyricsPage').then(module => ({ default: module.LyricsPage })));
const InspirationView = lazy(() => import('./InspirationView').then(module => ({ default: module.InspirationView })));
const SongRecognition = lazy(() => import('./SongRecognition').then(module => ({ default: module.SongRecognition })));
const ListeningStatsPage = lazy(() => import('./ListeningStatsPage').then(module => ({ default: module.ListeningStatsPage })));

type AppMode = 'karaoke' | 'listen';
type ListenPage = WorkspaceState['listenPage'];
const studyModeKey = 'kilikili:lyric-study-mode';

function linkedVideoProvider(input: string) {
  if (douyinShareUrl(input)) return 'douyin';
  if (isBilibiliUrl(input.trim()) || canonicalVideoUrl(input)) return 'bilibili';
}

const bridge = window.shengban;
const readRecent = (): RecentTrack[] => {
  try {
    const value = JSON.parse(localStorage.getItem('shengban:recent') || '[]');
    return Array.isArray(value) ? value.filter((r) => r && typeof r.title === 'string' && isWebVideoTrack(r.url)).slice(0, 12) : [];
  } catch { return []; }
};

function IconButton({ icon: Icon, label, active, className = '', ...props }:
  React.ComponentPropsWithRef<'button'> & { icon: LucideIcon; label: string; active?: boolean }) {
  return <button type="button" className={`icon-button ${active ? 'active' : ''} ${className}`}
    title={label} aria-label={label} {...props}><Icon size={18} strokeWidth={1.7} /></button>;
}

export function App({ initialSettings, initialNotice = '' }: { initialSettings: StartupSettings; initialNotice?: string }) {
  const [notice, setNotice] = useState(initialNotice);
  const inform = useCallback((message: string) => setNotice(message), []);
  const fail = useCallback((error: unknown) => inform(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败，请重试'), [inform]);
  const preferences = usePreferences(initialSettings, fail);
  const wallpaper = useWallpaperEngine(preferences.values.wallpaperTheme, value => void preferences.change('wallpaperTheme', value));
  const { pageScale, playlistDisplay, playlistSections, trackIndicators, playlistIconButtons, neteaseFullPlaylist,
    shufflePlaylistTracks, selectOnTrackLocate, reorderAnimation, playlistScrollbar, trackHoverStyle, trackDividers,
    recentPlaylistsFirst, skipUnavailable, shufflePrevious, wheelControls, coverGlow, coverGlowStrength, bottomBarButtons } = preferences.values;
  const [localPlaylistVisit, setLocalPlaylistVisit] = useState(0);
  const [recentPlaylistIds, setRecentPlaylistIds] = useState<string[]>([]);
  const engine = useMemo(() => new KaraokeAudio(), []);
  const recorder = useMemo(() => new SingingRecorder(), []);
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingOverlay, setRecordingOverlay] = useState(false);
  const [recordingPage, setRecordingPage] = useState(false);
  const [recordingEditorTarget, setRecordingEditorTarget] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [searchProvider, setSearchProvider] = useState<SearchProvider>('bilibili');
  const [searchMenuOpen, setSearchMenuOpen] = useState(false);
  const [playModeMenuOpen, setPlayModeMenuOpen] = useState(false);
  const [playbackRateMenuOpen, setPlaybackRateMenuOpen] = useState(false);
  const [recognitionOpen, setRecognitionOpen] = useState(false);
  const closeRecognition = useCallback(() => setRecognitionOpen(false), []);
  const [neteaseSearch, setNeteaseSearch] = useState<{ query: string; revision: number } | null>(null);
  const [playback] = useState(createPlaybackSource);
  const source = useSyncExternalStore(playback.subscribe, playback.read);
  const { playing } = source;
  const [sourceOpen, setSourceOpen] = useState(false);
  const [browser, setBrowser] = useState<BrowserState>({ active: false });
  const [recent, setRecent] = useState<RecentTrack[]>(() => bridge ? [] : readRecent());
  const [recentReady, setRecentReady] = useState(!bridge);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [pitch, setPitch] = useState(0);
  const {
    volume, muted, changeVolume, audioSettingsReady, volumeLeveling, setVolumeLeveling,
    pauseOnLeaveVideo, setPauseOnLeaveVideo, defaultEqualizer, equalizer, outputId, audioOutputs,
    equalizerDevices, equalizerDevicesReady, changeEqualizer, changeDeviceEqualizer, acceptSyncedAudio,
  } = useAudioSettings(fail);
  const [equalizerCaptureFailed, setEqualizerCaptureFailed] = useState(false);
  const [audioConnected, setAudioConnected] = useState(false);
  const volumeRange = useRangeWheel(wheelControls && audioSettingsReady, direction => {
    const current = muted ? 0 : volume;
    const next = stepVolume(current, direction);
    if (next !== current) changeVolume(next);
  });
  const [repeat, setRepeat] = useState(false);
  const [presentation, setPresentation] = useState<Presentation>('page');
  const [displayBusy, setDisplayBusy] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSearchTarget, setSettingsSearchTarget] = useState<HTMLDivElement | null>(null);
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
  const [lyricStudy, setLyricStudy] = useState(() => {
    try { return localStorage.getItem(studyModeKey) === 'true'; }
    catch { return false; }
  });
  function changeLyricStudy(enabled: boolean) {
    setLyricStudy(enabled);
    try { localStorage.setItem(studyModeKey, String(enabled)); } catch { /* Optional preference. */ }
  }
  const [lyricsDisplayBusy, setLyricsDisplayBusy] = useState(false);
  const [inspiration, setInspiration] = useState(false);
  const inspirationTrigger = useRef<HTMLButtonElement>(null);
  const {
    audioDownload, downloadedUrls, downloadedVideoUrls, downloadSong, downloadSongs, cancelAudioDownload,
    cacheStats, cacheBusy, refreshCacheStats, clearCache, setCacheLimit,
  } = useDownloads(preferences.values.downloadFormat, inform, fail);
  const revealAudio = useCallback((track: VideoTrack) => {
    void bridge?.revealAudio(track).catch(fail);
  }, [fail]);
  const [footerMenu, setFooterMenu] = useState<{ x: number; y: number } | null>(null);
  const footerMenuButton = useRef<HTMLButtonElement>(null);
  const lyricOptionsButton = useRef<HTMLButtonElement>(null);
  const [lyricBottomBarActions, setLyricBottomBarActions] = useState<LyricBottomBarActions | null>(null);
  const [songTrims, setSongTrims] = useState<Record<string, SongTrim>>();
  const [trimTarget, setTrimTarget] = useState<{ track: VideoTrack; alias?: string; originalDuration: number } | null>(null);
  useEffect(() => {
    let active = true;
    let received = false;
    const off = bridge?.onSongTrimsChanged?.(value => { received = true; setSongTrims(value); });
    void bridge?.loadSongTrims?.().then(value => { if (active && !received) setSongTrims(value); }).catch(() => {});
    return () => { active = false; off?.(); };
  }, []);
  const [accompaniments, setAccompaniments] = useState<Record<string, Accompaniment>>({});
  useEffect(() => {
    let active = true;
    let received = false;
    const off = bridge?.onAccompanimentsChanged?.(values => { received = true; setAccompaniments(values); });
    void bridge?.loadAccompaniments?.().then(values => { if (active && !received) setAccompaniments(values); }).catch(() => {});
    return () => { active = false; off?.(); };
  }, []);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const savedWorkspace = useRef<WorkspaceState | null>(null);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [pausedPlayback, setPausedPlayback] = useState<WorkspaceState['playback']>(null);
  const karaokeResume = useRef<{ token: string; time: number; inFlight: boolean } | null>(null);
  const sourceOpenRequest = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const listenStageRef = useRef<HTMLDivElement>(null);
  const layoutState = useRef({ appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu, settingsOpen, inspiration, recognitionOpen });
  layoutState.current = { appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu, settingsOpen, inspiration, recognitionOpen };
  const preferVideo = useRef(true);
  const changingPresentation = useRef(false);
  const actionId = useRef(0);
  const duration = source.duration || 0;
  const title = source.title || '未选择视频';
  const displayTitle = source.title ? songQuery(title) || title : title;

  const closeLibraryDialog = useCallback(() => setLibraryDialog(null), []);
  const closeFooterMenu = useCallback(() => setFooterMenu(null), []);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const closeComments = useCallback(() => setCommentsTarget(null), []);
  const closeLyrics = useCallback(() => { setLyricsTarget(null); setLyricsPresentation('page'); setFooterMenu(null); }, []);
  const openLyrics = useCallback((track: VideoTrack | 'current', mode: Presentation = 'page') => {
    if (track !== 'current' && !hasTrackLyrics(track)) return;
    setSettingsOpen(false); setInspiration(false); setQueueOpen(false); setFooterMenu(null); setCommentsTarget(null);
    setLyricsTarget(track);
    setLyricsPresentation(mode);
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
    await refreshCacheStats();
  }, []);
  const library = useMusicLibrary(source, inform);
  const customizations = useMemo(() => ({ edits: library.library.playlistEdits, save: library.savePlaylistEdit }),
    [library.library.playlistEdits, library.savePlaylistEdit]);
  const [preferredPlaybackRate, setPreferredPlaybackRate] = useState<number>();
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
  const historySelected = library.selectedId === PLAYBACK_HISTORY_ID;
  const { playlistPlayCounts, historyTracks, historyReady, historyError } = usePlaybackHistory(workspaceLoaded, historySelected);
  const trackEdits = useMemo(() => libraryTrackEdits(library.library), [library.library]);
  const historyPlaylist = useMemo<Playlist>(() => ({ id: PLAYBACK_HISTORY_ID, name: '历史播放',
    tracks: historyTracks.map(track => applyTrackEdits(track, trackEdits)) }), [historyTracks, trackEdits]);
  const displayedPlaylist = historySelected ? historyPlaylist : library.selected;
  const visibleBindingPlaylist = appMode === 'listen' && listenPage === 'playlist' && library.ready && !historySelected &&
    displayedPlaylist.id !== TRASH_PLAYLIST_ID ? displayedPlaylist.id : undefined;
  useEffect(() => {
    if (visibleBindingPlaylist) void bridge?.refreshOpenedPlaylistBindings(visibleBindingPlaylist).catch(() => {});
  }, [visibleBindingPlaylist]);
  const qq = useQQMusic({
    library, trackEdits, appMode, listenPage, neteaseFullPlaylist, shufflePlaylistTracks, selectOnTrackLocate,
    recentPlaylistsFirst, recentPlaylistIds, settingsOpen, taskbarPlaylistSettingsOpen, inform, fail, setTrackReveal,
    isCurrentPage: () => layoutState.current.listenPage === 'qqmusic',
    onPlaylistSelect: id => onPlaylistSelect(id),
    closePanels() { setLyricsTarget(null); setCommentsTarget(null); setQueueOpen(false); },
    showPage() {
      setSearchProvider('qqmusic'); setSettingsOpen(false); setInspiration(false); setListenPage('qqmusic');
    },
  });
  const {
    qqInspirationPlaylist, searchQQMusic, qqWorkspaceAccount, qqWorkspacePlaylist, qqDisplayedPlaylist,
    qqDirectory, setQQPickerAccount, qqVisiblePlaylistIds, qqVisibleItems, containsQQAccountPlaylist,
    qqAccountId, readQQAccountPlaylist, qqResults, qqSavedPlaylist, qqSearch, openQQMusic, refreshQQMusic,
    qqDirectoryError, qqSyncError, qqAccountSyncing, pinnedQQIds, qqPreferenceError, activeQQPreferences,
    qqSidebarItems, visibleQQPreview, qqPickerAccount, qqLoading, qqOwnedPlaylist, retryQQDirectory,
    syncQQAccountPlaylists, reorderQQPlaylist, followQQMusic, openQQAccountPlaylist, qqPaginated,
    qqDirectoryReading, showAccountPlaylist, retryQQPreferences,
  } = qq;
  const inspirationPlaylist = listenPage === 'qqmusic' ? qqInspirationPlaylist : listenPage === 'netease' ? neteasePlaylist
    : displayedPlaylist.id !== TRASH_PLAYLIST_ID ? displayedPlaylist : null;
  const inspirationTracks = useMemo(() => inspiration ? (inspirationPlaylist?.tracks || []).map((track, index) => ({ track, index })) : [],
    [inspiration, inspirationPlaylist?.tracks]);
  const closeInspiration = useCallback(() => {
    setInspiration(false);
    requestAnimationFrame(() => (inspirationTrigger.current ?? footerMenuButton.current)?.focus({ preventScroll: true }));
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
      if (event.key === 'Escape' && !event.defaultPrevented && !libraryDialog && !footerMenu &&
          !document.querySelector('select:where(:open)')) {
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
  const sourceVideoUrl = canonicalWebVideoUrl(source.url);
  const douyinSource = isDouyinTrack(sourceVideoUrl);
  const pageUrl = browser.active ? browser.url : source.url;
  const viewingDouyin = pageUrl && (isDouyinUrl(pageUrl) || isBilibiliUrl(pageUrl))
    ? isDouyinUrl(pageUrl) : douyinSource || searchProvider === 'douyin';
  const homeProvider = isMusicProvider(searchProvider) ? viewingDouyin ? 'douyin' : 'bilibili' : searchProvider;
  const toolbarSearchProvider = appMode === 'karaoke' && isMusicProvider(searchProvider) ? 'bilibili' : searchProvider;
  const toolbarSearchText = {
    bilibili: appMode === 'karaoke' ? ['搜索B站伴奏', '搜索伴奏 / B站链接'] : ['搜索B站视频', '搜索视频 / B站链接'],
    douyin: ['搜索抖音视频', '搜索视频 / 抖音分享链接'],
    netease: ['搜索网易云音乐', '歌曲 / 歌手'],
    qqmusic: ['搜索 QQ 音乐', '歌曲 / 歌手 / QQ 音乐链接'],
  }[toolbarSearchProvider];
  const storedCover = useMemo(() => {
    for (const playlist of library.library.playlists) {
      const cover = playlist.tracks.find(track => track.url === sourceVideoUrl && track.cover)?.cover;
      if (cover) return cover;
    }
  }, [library.library.playlists, sourceVideoUrl]);
  const sourceCover = (douyinSource ? douyinCover(source.cover) : videoCover(source.cover)) || storedCover || (sourceArtwork?.url === sourceVideoUrl ? sourceArtwork.cover : '') || '';
  useEffect(() => {
    if (!bridge || !source.available || !isWebVideoTrack(sourceVideoUrl) || sourceCover) return;
    let active = true;
    void bridge.videoMetadata(sourceVideoUrl).then(metadata => {
      if (active && metadata?.cover) setSourceArtwork({ url: sourceVideoUrl, cover: metadata.cover });
    }).catch(() => {});
    return () => { active = false; };
  }, [source.available, sourceVideoUrl, sourceCover]);
  useEffect(() => { void bridge?.setMode(appMode).catch(error => inform(error instanceof Error ? error.message : '模式切换失败')); }, [appMode, inform]);
  const openDouyinVideo = useEventCallback((track: VideoTrack) => {
    void bridge?.openDouyinVideo(track.url).catch(fail);
  });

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
    if (!bridge?.onSyncedSettingsChanged) return;
    let active = true, received = false;
    const accept = (settings: SyncedSettings) => {
      if (!active) return;
      preferences.acceptSynced(settings);
      acceptSyncedAudio(settings);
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
    shufflePrevious,
    onPlaylistPlayed: id => {
      if (/^netease:[0-9]{1,30}$/.test(id) || qqMusicPlaylistId(id) || library.library.playlists.some(list => list.id === id)) {
        setRecentPlaylistIds(previous => recordPlaylistPlay(previous, id));
      }
    },
    loadQQMusicPlaylist: async (id, origin) => {
      if (origin.source === 'followed') {
        const followed = library.library.playlists.find(list => list.id === id);
        if (followed) return followed;
        throw new Error('QQ 音乐关注歌单已不可用');
      }
      const remoteId = qqMusicPlaylistId(id);
      if (!bridge || !remoteId) throw new Error('QQ 音乐歌单已不可用');
      return origin.source === 'account'
        ? bridge.qqMusicAccountPlaylist(origin.accountId, remoteId)
        : bridge.qqMusicLookup(qqMusicPlaylistUrl(id));
    },
    open: async (track, requestId, resume, origin, streamSwitch) => {
      if (!bridge) return false;
      actionId.current++;
      const id = ++sourceOpenRequest.current;
      if (!resume) setPausedPlayback(null);
      engine.stop();
      setProcessing(false);
      setSourceOpen(true); setOpening(true); setBusy(false);
      playback.reset();
      try {
        const showVideo = layoutState.current.listenPage === 'video';
        if (streamSwitch?.accompaniment !== undefined) {
          return await bridge.switchAccompaniment(track, requestId, streamSwitch.previousRequest, streamSwitch.accompaniment, showVideo);
        }
        const playlist = origin && { id: origin.id, name: library.library.playlists.find(list => list.id === origin.id)?.name ?? origin.name };
        return track.kind === 'local'
          ? await bridge.openLocal(track.localPath!, track.title, track.url, requestId, playlist)
          : track.kind === 'netease' ? await bridge.openNetease(track, requestId, playlist, streamSwitch?.previousRequest)
          : track.kind === 'qqmusic' ? await bridge.openQQMusic(track, requestId, playlist, streamSwitch?.previousRequest)
          : await bridge.openListening(track, requestId, showVideo, playlist);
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
      const id = state.selectedPlaylistId;
      const view = state.listenPage === 'playlist' && qqMusicPlaylistId(id) ? 'qqmusic' : state.listenPage;
      setListenPage(view);
      if (state.listenPage === 'netease') setSearchProvider('netease');
      if (view === 'qqmusic') setSearchProvider('qqmusic');
      library.select(id === TRASH_PLAYLIST_ID || id === PLAYBACK_HISTORY_ID || library.library.playlists.some(item => item.id === id) ? id : 'favorites');
      if (state.mode === 'listen' && state.qqAccountPlaylist && bridge) {
        const { accountId, playlistId } = state.qqAccountPlaylist;
        void searchQQMusic(qqMusicPlaylistUrl(`qqmusic-${playlistId}`), { accountPlaylist: { accountId, playlistId } });
      }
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
      if (state.rate !== undefined) {
        setPreferredPlaybackRate(state.rate);
        void bridge?.control('rate', state.rate).catch(fail);
      }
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
    const view = { listenPage, selectedPlaylistId: displayedPlaylist.id,
      ...(qqWorkspaceAccount && qqWorkspacePlaylist ? { qqAccountPlaylist: { accountId: qqWorkspaceAccount, playlistId: qqWorkspacePlaylist } } : {}) };
    const state: WorkspaceState = { version: 1, mode: appMode, ...view,
      playMode: listening.playMode, rate: preferredPlaybackRate ?? 1, queue: listening.queue, recentPlaylistIds, playback: pausedPlayback };
    if (!bridge) {
      try { localStorage.setItem('shengban:workspace', JSON.stringify(state)); } catch { inform('工作状态保存失败'); }
      return;
    }
    const previous = savedWorkspace.current;
    const failed = () => inform('工作状态保存失败，请检查磁盘空间');
    if (previous && bridge.saveWorkspaceView && previous.mode === state.mode && previous.queue === state.queue &&
        previous.playback === state.playback && previous.playMode === state.playMode && previous.rate === state.rate &&
        previous.recentPlaylistIds === state.recentPlaylistIds) {
      void bridge.saveWorkspaceView(view).catch(failed);
      return;
    }
    savedWorkspace.current = null;
    let current = true;
    void bridge.saveWorkspace(state).then(() => {
      if (current) savedWorkspace.current = state;
    }, failed);
    return () => { current = false; };
  }, [workspaceReady, library.ready, appMode, listenPage, displayedPlaylist.id, qqWorkspaceAccount, qqWorkspacePlaylist,
    listening.playMode, listening.queue, recentPlaylistIds, pausedPlayback, preferredPlaybackRate, inform]);
  useEffect(() => {
    if (!workspaceReady) return;
    return bridge?.onWorkspaceSynced?.(state => {
      const track = state.queue?.tracks[state.queue.index];
      if (track || state.playback) setAppMode('listen');
      listening.restore(state.queue);
      const playback = state.playback || (track ? { track, time: 0 } : null);
      setPausedPlayback(playback);
      listening.setPlayMode(state.playMode as PlayMode);
      setPreferredPlaybackRate(state.rate);
      void bridge.control('rate', state.rate).catch(fail);
    });
  }, [workspaceReady, listening.restore, listening.setPlayMode]);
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
  const localPlaylists = useMemo(() => sidebarPlaylists.filter(list => !qqMusicPlaylistId(list.id)), [sidebarPlaylists]);
  const sidebarWithHistory = useMemo(() => [historyPlaylist, ...localPlaylists], [historyPlaylist, localPlaylists]);
  const recentNeteaseIds = useMemo(() => recentPlaylistsFirst
    ? recentPlaylistIds.filter(id => id.startsWith('netease:')).map(id => id.slice('netease:'.length)) : [],
  [recentPlaylistIds, recentPlaylistsFirst]);
  const activePlaylist = listening.queue?.playlistId === PLAYBACK_HISTORY_ID ? historyPlaylist
    : library.library.playlists.find(playlist => playlist.id === listening.queue?.playlistId) || displayedPlaylist;
  const selectBrowsedVideo = useRef<(url: string) => void>(() => {});
  selectBrowsedVideo.current = url => {
    const track = normalizeTrack({ url });
    if (appMode !== 'listen' || listenPage !== 'video' || !track || recordingActive) return;
    setSourceOpen(true);
    setLyricsTarget(null);
    setListenPage('video');
    const fromDouyin = isDouyinTrack(track);
    setSearchProvider(fromDouyin ? 'douyin' : 'bilibili');
    playPlaylist({ id: 'browser', name: fromDouyin ? '抖音视频' : 'B站视频', tracks: [track] });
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
  const currentUrl = queueTrack?.url || canonicalWebVideoUrl(source.url || '');
  const matchedTrack = useMemo(() => {
    const active = activePlaylist.tracks.find(track => track.url === currentUrl);
    if (active) return active;
    for (const playlist of library.library.playlists) {
      const track = playlist.tracks.find(track => track.url === currentUrl);
      if (track) return track;
    }
  }, [activePlaylist, library.library.playlists, currentUrl]);
  const liveTrack = trackIdentity(source.url) === currentUrl ? source : undefined;
  const listeningTrack = useMemo(() => {
    const track = normalizeTrack({ ...queueTrack, ...matchedTrack, url: currentUrl,
      title: matchedTrack?.customTitle ? matchedTrack.title : liveTrack?.title || queueTrack?.title || matchedTrack?.title,
      artist: matchedTrack?.customArtist ? matchedTrack.artist : liveTrack?.artist || queueTrack?.artist || matchedTrack?.artist,
      duration: (!liveTrack?.accompaniment && liveTrack?.duration) || queueTrack?.duration || matchedTrack?.duration,
      cover: liveTrack?.cover || queueTrack?.cover || matchedTrack?.cover });
    return track && applyTrackEdits(track, trackEdits);
  }, [queueTrack, matchedTrack, currentUrl, liveTrack?.title, liveTrack?.artist, liveTrack?.duration, liveTrack?.cover, liveTrack?.accompaniment, trackEdits]);
  const listeningTitle = listeningTrack?.title || '未选择歌曲';
  const qualityRequest = useRef(0);
  const provider = listeningTrack?.kind;
  const qualityControl: QualityControl | undefined = (provider === 'netease' || provider === 'qqmusic') &&
    listening.ownsSource && !source.accompaniment && !source.localFile && !source.downloaded && !listening.loading ? {
      provider, actual: source.streamQuality,
      value: provider === 'netease' ? preferences.values.neteaseQuality : preferences.values.qqMusicQuality,
      async onChange(value) {
        const key = provider === 'netease' ? 'neteaseQuality' : 'qqMusicQuality';
        if (value === preferences.values[key] || !source.requestId ||
            !(provider === 'netease' ? isNeteaseQuality(value) : isQQMusicQuality(value))) return;
        const revision = ++qualityRequest.current;
        const saved = await preferences.changeQuality(key, value);
        if (!saved || revision !== qualityRequest.current) return;
        const current = playback.read();
        if (current.requestId !== source.requestId || !current.available) return;
        if (current.studyLine !== undefined) {
          inform('已保存音质，本句试听结束后下次加载生效');
          return;
        }
        listening.switchQuality(source.requestId, playback.clock.read(), current.playing);
      },
    } : undefined;
  async function locatePlayingTrack() {
    if (!library.ready || !listeningTrack) return;
    const originId = (listening.queue && queuePlaylistOrigin(listening.queue)?.id) || listening.queue?.playlistId;
    const currentQQ = listenPage === 'qqmusic' ? qqDisplayedPlaylist : null;
    const location = findTrackInPlaylists([...(currentQQ ? [currentQQ] : []), ...library.library.playlists, historyPlaylist], listeningTrack, originId);
    const qqPlaylistId = qqMusicPlaylistId(originId);
    const reopenQQPlaylist = qqPlaylistId && location?.playlist.id !== originId;
    const account = reopenQQPlaylist && qqDirectory?.items.some(item => item.id === qqPlaylistId) ? qqDirectory.accountId : '';
    if (!location && !reopenQQPlaylist) { inform('当前歌曲不在任何歌单中，无法定位'); return; }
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
    if (reopenQQPlaylist) {
      setQQPickerAccount('');
      void searchQQMusic(qqMusicPlaylistUrl(`qqmusic-${qqPlaylistId}`), {
        accountPlaylist: account ? { accountId: account, playlistId: qqPlaylistId } : undefined, revealTrack: listeningTrack,
        revealFallback: location,
      });
    } else if (location) {
      if (location.playlist !== currentQQ) onPlaylistSelect(location.playlist.id);
      setQQPickerAccount('');
      setTrackReveal({ playlistId: location.playlist.id, url: location.track.url, select: selectOnTrackLocate });
    }
  }
  const currentCommentTrack = appMode === 'listen' ? isWebVideoTrack(listeningTrack) || listeningTrack?.kind === 'netease' || listeningTrack?.kind === 'qqmusic' ? listeningTrack : null
    : isWebVideoTrack(sourceVideoUrl) ? normalizeTrack({ url: sourceVideoUrl, title: displayTitle }) : null;
  const lyricsTrack = appMode === 'listen' ? lyricsTarget === 'current'
    ? hasTrackLyrics(listeningTrack) ? listeningTrack : null : lyricsTarget : null;
  const lyricsOpen = Boolean(lyricsTrack);
  const showFooterActions = !settingsOpen && !inspiration && !recordingOverlay && !recordingPage && !recognitionOpen;
  const playlistGlow = listenPage === 'netease' || listenPage === 'qqmusic'
    ? coverGlow[listenPage] : historySelected ? coverGlow.history : coverGlow.playlist;
  const surfaceGlow = lyricsOpen ? (lyricStudy ? coverGlow.study : coverGlow.lyrics) : playlistGlow;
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
  const showingCurrentComments = commentsOpen && commentsTrack?.url === currentCommentTrack?.url;
  const { total: currentCommentTotal, updateTotal: updateCurrentCommentTotal } =
    useCommentTotal(showFooterActions && bottomBarButtons.comments ? currentCommentTrack?.url : undefined, showingCurrentComments);
  const openComments = useCallback((track: VideoTrack | 'current') => {
    setFooterMenu(null);
    setQueueOpen(false);
    setInspiration(false);
    setCommentsTarget(track);
  }, []);
  useEffect(() => {
    if (!bridge || appMode !== 'listen' || listenPage !== 'video' || browser.active || source.accompaniment ||
        !(source.cached || source.downloaded || source.audioOnly) || listening.loading) return;
    void bridge.ensureVideo().catch(fail);
  }, [appMode, listenPage, browser.active, source.accompaniment, source.cached, source.downloaded, source.audioOnly, source.requestId, listening.loading]);
  const favorite = Boolean(listeningTrack && library.library.playlists.find(item => item.id === 'favorites')?.tracks.some(track => track.url === listeningTrack.url));
  const switchingTrack = opening || (appMode === 'listen' && listening.loading) || Boolean(karaokeResume.current && !source.available);
  const taskbarTitle = appMode === 'listen' && (source.available || switchingTrack || restoredPlayback)
    ? listeningTrack?.title || '' : source.available ? displayTitle : restoredPlayback?.track.title || '';
  const taskbarCover = source.available ? appMode === 'listen' ? sourceCover || listeningTrack?.cover || '' : sourceCover
    : appMode === 'listen' && switchingTrack ? listeningTrack?.cover : restoredPlayback?.track.cover;
  const taskbarAvailable = source.available || Boolean(restoredPlayback);
  const trackSelectionLocked = busy || recordingActive || recordingPage;
  const taskbarLocked = trackSelectionLocked || switchingTrack;
  const taskbarCanSkip = appMode === 'listen' && !recordingActive && !recordingPage && Boolean(listening.queue?.tracks.length);
  const taskbarPlayMode = appMode === 'listen' ? listening.playMode : null;
  const taskbarPlaylists = useMemo(() => library.ready
    ? sortRecentlyPlayedPlaylists([
      ...localPlaylists
        .map(list => ({ id: list.id, name: list.name, count: list.tracks.length })),
      ...neteaseTaskbarCollections.map(list => ({ id: `netease:${list.id}`, name: list.name, count: list.count })),
      ...qqSidebarItems.map(item => ({ id: `qqmusic-${item.id}`, name: item.name, count: item.count })),
    ], recentPlaylistsFirst ? recentPlaylistIds : []) : [],
  [library.ready, localPlaylists, neteaseTaskbarCollections, qqSidebarItems, recentPlaylistsFirst, recentPlaylistIds]);
  const taskbarPlaylistId = listening.queue?.playlistId || '';
  const taskbarAction = useRef<(action: TaskbarAction) => void>(() => {});
  const taskbarRequest = useRef<(request: TaskbarRequest) => Promise<boolean>>(async () => false);
  const taskbarSourceKey = source.available ? `${source.requestId || source.url || ''}:${source.navigation || 0}`
    : restoredPlayback ? `paused:${restoredPlayback.track.url}` : '';
  const taskbarLyricUrl = source.available ? source.url : restoredPlayback?.track.url;
  const taskbarQQMusicId = qqMusicSongId(taskbarLyricUrl);
  const taskbarLyricSongId = taskbarQQMusicId ? `qqmusic:${taskbarQQMusicId}` : neteaseSongId(taskbarLyricUrl);
  const taskbarArtist = source.available ? source.artist || listeningTrack?.artist : restoredPlayback?.track.artist || (switchingTrack ? listeningTrack?.artist : '');
  const taskbarCollectTrack = appMode === 'listen' ? listeningTrack
    : normalizeTrack({ url: sourceVideoUrl, title: displayTitle, artist: source.artist, cover: sourceCover, duration });
  const taskbarCanCollect = Boolean(library.ready && source.available && taskbarCollectTrack);

  useEffect(() => {
    taskbarAction.current = action => {
      if (action === 'toggle') {
        if (!taskbarLocked && taskbarAvailable) void togglePlayback();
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
    if (revision !== playlistPlayRevision.current || trackSelectionLocked || appMode !== 'listen' || !library.ready) return false;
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
        if (trackSelectionLocked || appMode !== 'listen' || !library.ready || typeof request.value !== 'string') return false;
        if (/^netease:[0-9]+$/.test(request.value)) {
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
        const qqId = qqMusicPlaylistId(request.value);
        if (qqId && qqVisiblePlaylistIds.has(request.value)) {
          if (!containsQQAccountPlaylist(qqAccountId, qqId)) return false;
          const revision = ++playlistPlayRevision.current;
          const deadline = performance.now() + 29000;
          try {
            const result = await readQQAccountPlaylist(qqAccountId, qqId);
            if (performance.now() >= deadline || !result.tracks.length || !commitTaskbarPlaylist(result, revision)) return false;
            showAccountPlaylist(result, qqId);
            setLyricsTarget(null); setCommentsTarget(null); setSettingsOpen(false); setInspiration(false); setQueueOpen(false);
            setListenPage('qqmusic'); setSearchProvider('qqmusic');
            return true;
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
      if (request.action === 'previous' || request.action === 'next') {
        if (!taskbarCanSkip) return false;
        taskbarAction.current(request.action);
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
      if (request.action === 'toggle' && taskbarAvailable) {
        taskbarAction.current(request.action);
        return true;
      }
      return false;
    };
  });
  useEffect(() => bridge?.onTaskbarRequest(request => taskbarRequest.current(request)), []);
  const [vinylSpectrum, setVinylSpectrum] = useState(false);
  const { musicMotionStrength, progressMotion } = preferences.values;
  const reactiveProgress = progressMotion === 'wave' || progressMotion === 'aurora';
  const progressSpectrum = reactiveProgress && musicMotionStrength > 0;
  const taskbarState = useMemo<TaskbarState>(() => ({
    musicMotionStrength, progressSpectrum: musicMotionStrength > 0 && (progressSpectrum || vinylSpectrum),
    title: taskbarTitle, cover: taskbarCover, playing, available: taskbarAvailable,
    canPrevious: taskbarCanSkip, canNext: taskbarCanSkip, canCollect: taskbarCanCollect, locked: taskbarLocked,
    artist: taskbarArtist, duration: transportDuration, volume, muted, loading: switchingTrack,
    ...(trimStart > 0 ? { lyricTimeOffset: trimStart } : {}),
    audioReady: audioSettingsReady, sourceKey: taskbarSourceKey, playMode: taskbarPlayMode,
    lyricSongId: taskbarLyricSongId,
    playlists: appMode === 'listen' ? taskbarPlaylists : [], playlistId: taskbarPlaylistId,
  }), [musicMotionStrength, progressSpectrum, vinylSpectrum, taskbarTitle, taskbarCover, playing, taskbarAvailable, taskbarCanSkip, taskbarCanCollect, taskbarLocked,
    taskbarArtist, transportDuration, trimStart, volume, muted, audioSettingsReady, taskbarSourceKey, taskbarPlayMode, switchingTrack,
    appMode, taskbarPlaylists, taskbarPlaylistId, taskbarLyricSongId]);

  useEffect(() => {
    engine.onConnectionChange = setAudioConnected;
    engine.onError = (message) => {
      void recorder.stop(); setProcessing(false); setVolumeLeveling(false); setEqualizerCaptureFailed(true);
      playback.stopPlaying(); inform(message);
    };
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
      setEqualizerCaptureFailed(false);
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
  useEffect(() => { engine.setEqualizer(equalizer); }, [engine, equalizer]);
  useEffect(() => { setEqualizerCaptureFailed(false); }, [outputId, equalizer.enabled]);

  // A newly muted source may not have a native audio stream yet. Keep existing
  // capture alive when muted, but defer new output processing until audible.
  const captureNeeded = audioSettingsReady && source.available &&
    (processing || (volumeLeveling || equalizer.enabled && !equalizerCaptureFailed) &&
      (audioConnected || !muted && volume > 0));
  useEffect(() => {
    if (!bridge || !captureNeeded) { engine.stop(); setBusy(false); return; }
    let active = true;
    setBusy(true);
    void engine.capture().catch(error => {
      if (!active || error instanceof DOMException && error.name === 'AbortError') return;
      setProcessing(false);
      setVolumeLeveling(false);
      setEqualizerCaptureFailed(true);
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
    if (!recentReady || !source.available || !source.title || !sourceVideoUrl) return;
    const item = { title: source.title, url: sourceVideoUrl };
    setRecent((previous) => {
      const items = [item, ...previous.filter((r) => r.url !== item.url)].slice(0, 12);
      return items;
    });
  }, [source.available, source.title, sourceVideoUrl, recentReady]);

  useEffect(() => {
    if (!bridge || !stageRef.current) return;
    const update = () => {
      const { appMode, listenPage, sourceOpen, recordingOverlay, libraryDialog, footerMenu, settingsOpen, inspiration, recognitionOpen } = layoutState.current;
      const stage = appMode === 'listen' ? listenPage === 'video' ? listenStageRef.current : null : stageRef.current;
      const rect = stage?.getBoundingClientRect() || new DOMRect();
      bridge.layout({ x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        sourceOpen && !recognitionOpen && !settingsOpen && !inspiration && !lyricsOpen && !recordingOverlay && !recordingPage && !libraryDialog && !footerMenu && !trimTarget && (appMode === 'karaoke' || listenPage === 'video'),
        searchMenuOpen || playModeMenuOpen || playbackRateMenuOpen, appMode === 'listen' && listenPage === 'video');
    };
    const observer = new ResizeObserver(update);
    observer.observe(stageRef.current);
    if (listenStageRef.current) observer.observe(listenStageRef.current);
    window.addEventListener('resize', update);
    update();
    const frame = requestAnimationFrame(update);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', update); };
  }, [sourceOpen, recognitionOpen, searchMenuOpen, playModeMenuOpen, playbackRateMenuOpen, recordingOverlay, recordingPage, libraryDialog, footerMenu, trimTarget, settingsOpen, queueOpen, commentsOpen, source.loaded, opening, appMode, listenPage, browser.active, inspiration, lyricsOpen, pageScale]);

  useEffect(() => {
    // An explicit cover or toolbar request owns the transition, including cached video handoff.
    if (!bridge || changingPresentation.current || lyricsOpen || browser.active || source.cached || source.downloaded || source.audioOnly || !isWebVideoTrack(source.url) || !preferVideo.current || !sourceOpen || !source.available ||
        (appMode === 'listen' && listenPage !== 'video')) return;
    let active = true;
    void bridge.presentation('stage').then(mode => { if (active) setPresentation(mode); }).catch(fail);
    return () => { active = false; };
  }, [sourceOpen, source.available, source.url, source.cached, source.downloaded, source.audioOnly, appMode, listenPage, browser.active, lyricsOpen]);

  async function changePresentation(next: Presentation) {
    if (changingPresentation.current) return;
    changingPresentation.current = true;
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
    finally { changingPresentation.current = false; setDisplayBusy(false); }
  }

  async function openSource(text: string, accompaniment = true, resumeAt?: number, provider?: 'bilibili' | 'douyin') {
    if (recordingActive) { inform('请先结束录音再切换歌曲'); return; }
    if (!bridge) { inform('视频播放和音频接入需要 Windows 桌面版'); return; }
    if (!text.trim()) { document.querySelector<HTMLInputElement>('#song-search')?.focus(); return; }
    const selectedProvider = linkedVideoProvider(text) ?? provider;
    if (selectedProvider) setSearchProvider(selectedProvider);
    if (appMode === 'listen') {
      setSourceOpen(true);
      try { await bridge.browse(text, selectedProvider); } catch (error) { fail(error); }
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
      if (await bridge.open(text, accompaniment, resume?.token, selectedProvider) && resume && karaokeResume.current === resume) {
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
      if (!volumeLeveling && !equalizer.enabled) engine.stop();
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

  function playPlaylist(playlist: Playlist & { origins?: PlaylistOrigins }, index?: number, options?: PlaylistPlaybackOptions) {
    if (recordingActive || !library.ready) return;
    playlistPlayRevision.current++;
    if (engine.processor) engine.stop();
    setProcessing(false);
    listening.play(playlist, index, { preserveMixedQueue: keepMixedQueue, ...options });
  }
  function playQQPlaylist(playlist: Playlist, currentPage: boolean, index?: number) {
    const options: PlaylistPlaybackOptions = { preserveMixedQueue: index !== undefined && keepMixedQueue };
    if (currentPage && (playlist.tracks.length < (qqDisplayedPlaylist?.tracks.length ?? 0) || qqResults?.partial)) {
      if (qqSavedPlaylist) options.qqMusicPageSource = { source: 'followed' };
      else if (qqSearch?.accountId) options.qqMusicPageSource = { source: 'account', accountId: qqSearch.accountId };
      else options.qqMusicPageSource = { source: 'public' };
    }
    playPlaylist(playlist, index, options);
  }

  function playQueueNext(direction: 1 | -1) {
    playlistPlayRevision.current++;
    if (direction < 0) listening.previous(); else listening.next();
  }

  async function togglePlayback() {
    if (busy || opening || recordingActive || listening.loading) return;
    if (appMode === 'listen' && listening.queue && !listening.ownsSource) { listening.resume(restoredPlayback?.time); return; }
    if (restoredPlayback) { await openSource(restoredPlayback.track.url, false, restoredPlayback.time); return; }
    if (!source.available) { inform('请先在视频页面选择一个伴奏视频'); return; }
    try { if (!await bridge!.control('toggle')) inform('播放未成功，请在视频画面中点击播放'); }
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
  async function revealPlayback(mode: Presentation = preferVideo.current ? 'stage' : 'page') {
    if (!source.available || listening.loading) return;
    setQueueOpen(false);
    await changePresentation(mode);
  }

  const onPlaylistPlay = useEventCallback((index?: number) => playPlaylist(displayedPlaylist, index));
  const commitMultiPlaylist = useEventCallback((playlist: Playlist & { origins: PlaylistOrigins }, revision: number, choices: PlaylistChoice[]) => {
    if (revision !== playlistPlayRevision.current || appMode !== 'listen' || recordingActive || !library.ready ||
        layoutState.current.libraryDialog?.type !== 'multi-playlist') throw new Error('播放操作已变更，请重新开始多歌单播放');
    if (choices.some(choice => choice.source === 'netease' && !neteasePlaylists.current?.contains(choice.account, choice.id))) {
      throw new Error('所选网易云歌单已不可用，请重新选择');
    }
    if (choices.some(choice => choice.source === 'qqmusic-account' && !containsQQAccountPlaylist(choice.account, choice.id))) {
      throw new Error('所选 QQ 音乐歌单已不可用，请重新选择');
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
      if (choice.source === 'local' || choice.source === 'qqmusic') {
        const list = library.library.playlists.find(item => item.id === choice.id);
        if (!list) throw new Error('所选歌单已不可用，请重新选择');
        playlists.push(list);
        continue;
      }
      try {
        const list = choice.source === 'netease' ? await neteasePlaylists.current?.read(choice.account, choice.id)
          : await readQQAccountPlaylist(choice.account, choice.id);
        if (!list) throw new Error('所选歌单已不可用，请重新选择');
        playlists.push(list);
      } catch (value) {
        if (signal.aborted) return;
        const directory = choice.source === 'netease' ? neteaseMixDirectory.items : qqDirectory?.items;
        const name = directory?.find(item => item.id === choice.id)?.name || '所选歌单';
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
    playPlaylist({ ...playlist, id }, index, { neteasePartial: playlist.partial });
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
    setSettingsOpen(false);
    if (qqMusicPlaylistId(id)) {
      openQQMusic(id);
      void refreshQQMusic(id);
      return;
    }
    if (shufflePlaylistTracks) setLocalPlaylistVisit(visit => visit + 1);
    setLyricsTarget(null); library.select(id); setListenPage('playlist');
  });
  const shuffleLocalView = shufflePlaylistTracks && !historySelected && appMode === 'listen' && listenPage === 'playlist';
  const localPlaylistKey = `${library.selected.id}:${localPlaylistVisit}`;
  const localDisplayTracks = usePlaylistTrackOrder(library.selected.tracks, shuffleLocalView, localPlaylistKey);
  const onPlaylistCreate = useEventCallback(() => {
    setSettingsOpen(false);
    setLibraryDialog({ type: 'create' });
  });
  const onTrashEmpty = useEventCallback(() => setLibraryDialog({ type: 'empty-trash', entries: [...library.library.trash] }));
  const onTrashRestore = useEventCallback((ids: string[]) => {
    try { library.restore(ids); } catch (error) { fail(error); }
  });
  const pitchWheel = useWheelTarget<HTMLDivElement>(direction => {
    const next = pitch + direction;
    if (Math.abs(next) <= 12) changePitch(next);
  }, wheelControls);
  const pitchLabel = pitch === 0 ? '原调' : `${pitch > 0 ? '+' : ''}${pitch}`;
  const listeningActions = showFooterActions && appMode === 'listen';
  const footerTrack = listeningActions && bridge && library.ready ? lyricsTrack ?? listeningTrack : null;
  const checkFileTrack = footerTrack && !isWebVideoTrack(footerTrack) ? footerTrack : null;
  const [revealableTrack, setRevealableTrack] = useState<VideoTrack | null>(null);
  useEffect(() => {
    if (!bridge || !checkFileTrack) return;
    const desktop = bridge;
    let request = 0;
    const refresh = () => {
      const revision = ++request;
      void desktop.hasRevealAudio(checkFileTrack).then(found => {
        if (revision === request) setRevealableTrack(found ? checkFileTrack : null);
      }).catch(() => { if (revision === request) setRevealableTrack(null); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { request++; window.removeEventListener('focus', refresh); };
  }, [checkFileTrack, source.localFile]);
  useLayoutEffect(closeFooterMenu, [closeFooterMenu, appMode, listenPage, lyricsTrack?.url, listeningTrack?.url, sourceVideoUrl, browser.url,
    displayedPlaylist.id, neteasePlaylist?.id, qqDisplayedPlaylist?.id, showFooterActions, pageScale]);

  const footerActions: BottomBarAction[] = [];
  if (lyricsTrack && lyricBottomBarActions?.url === lyricsTrack.url && showFooterActions) {
    footerActions.push(...lyricBottomBarActions.actions);
  }
  if (listeningActions && listeningTrack && library.ready) {
    footerActions.push(
      { id: 'favorite', label: favorite ? '取消喜欢' : isWebVideoTrack(listeningTrack) ? '收藏当前视频' : '喜欢歌曲',
        pressed: favorite, run: () => library.toggleFavorite(listeningTrack) },
      { id: 'collect', dialog: true, run: collectCurrent },
    );
    const accompaniment = trackAccompaniment(accompaniments, listeningTrack);
    if (bridge?.switchAccompaniment && (accompaniment || source.accompaniment)) {
      footerActions.push({ id: 'accompaniment', label: source.accompaniment ? '切回原唱' : '切换到伴奏',
        icon: source.accompaniment ? MicVocal : undefined, pressed: Boolean(source.accompaniment),
        disabled: switchingTrack || !listening.ownsSource || source.studyLine !== undefined,
        run: () => listening.switchAccompaniment(playback.clock.read()) });
    }
  }
  if (footerTrack) {
    const isCurrent = footerTrack.url === listeningTrack?.url;
    const trimDuration = (isCurrent && !switchingTrack && !source.accompaniment ? playbackDuration : 0) || footerTrack.duration;
    const isVideo = isWebVideoTrack(footerTrack);
    const downloaded = downloadedUrls.has(footerTrack.url);
    if (songTrims && trimDuration >= 1) footerActions.push({ id: 'trim', dialog: true,
      disabled: isCurrent && switchingTrack,
      run: () => setTrimTarget({ track: footerTrack, originalDuration: trimDuration,
        alias: source.requestedUrl !== footerTrack.url && source.resolvedUrl === footerTrack.url
          ? source.requestedUrl : footerTrack.aliases?.find(url => Boolean(songTrims?.[url])) }) });
    if (downloaded || revealableTrack === footerTrack) {
      footerActions.push({ id: 'revealFile', run: () => revealAudio(footerTrack) });
    }
    if (isVideo) {
      const hasVideoFile = downloadedVideoUrls.has(footerTrack.url);
      if (isDouyinTrack(footerTrack)) {
        footerActions.push({ id: 'openDouyin', run: () => openDouyinVideo(footerTrack) });
      }
      if (!downloaded || hasVideoFile) {
        footerActions.push({ id: 'download', label: hasVideoFile ? '从已下载视频提取音频' : '下载歌曲',
          disabled: Boolean(audioDownload), run: () => downloadSong(footerTrack) });
      }
    }
  }
  if (showFooterActions && bridge && currentCommentTrack) {
    footerActions.push({ id: 'comments', label: currentCommentTrack.kind === 'netease' ? '网易云评论'
      : currentCommentTrack.kind === 'qqmusic' ? 'QQ 音乐评论' : isDouyinTrack(currentCommentTrack) ? '抖音评论' : 'B站评论',
      expanded: commentsOpen, run: () => commentsOpen ? closeComments() : openComments('current') });
  }
  if (listeningActions) {
    if (!lyricsOpen && listenPage !== 'video' && library.ready && inspirationPlaylist?.tracks.length &&
        inspirationPlaylist.id !== 'netease-search' && (listenPage !== 'qqmusic' || (!qqPickerAccount && qqMusicPlaylistId(inspirationPlaylist.id)))) {
      footerActions.push({ id: 'inspiration', run: () => {
        setQueueOpen(false); setCommentsTarget(null); setInspiration(true);
      } });
    }
    footerActions.push({ id: 'queue', pressed: queueOpen, expanded: queueOpen,
      run: () => { setLyricsTarget(null); setInspiration(false); setCommentsTarget(null); setQueueOpen(!queueOpen); } });
  }
  const videoPage = Boolean(bridge && showFooterActions && (appMode === 'karaoke' || listenPage === 'video'));
  const canExpandVideo = videoPage && source.available && isWebVideoTrack(source.url) && !(source.accompaniment && source.audioOnly);
  const canShowWebPage = videoPage && (canExpandVideo || browser.active || (sourceOpen && !hasTrackLyrics(listeningTrack)));
  const currentPresentation = lyricsOpen ? lyricsPresentation : presentation;
  if (showFooterActions && (lyricsOpen || canShowWebPage)) {
    const selectPresentation = (mode: Presentation) => lyricsOpen ? setLyricsPresentation(mode) : void changePresentation(mode);
    const disabled = lyricsOpen ? lyricsDisplayBusy : displayBusy;
    footerActions.push({ id: 'viewPage', label: lyricsOpen ? '普通歌词模式' : '网页模式',
      pressed: currentPresentation === 'page', disabled, run: () => selectPresentation('page') });
    if (lyricsOpen || canExpandVideo) footerActions.push(
      { id: 'viewStage', label: lyricsOpen ? '歌词铺满（保留操作区）' : '视频铺满（保留操作区）',
        pressed: currentPresentation === 'stage', disabled, run: () => selectPresentation('stage') },
      { id: 'viewScreen', label: lyricsOpen ? '歌词屏幕全屏' : '屏幕全屏',
        pressed: currentPresentation === 'screen', disabled, run: () => selectPresentation('screen') },
    );
  }
  const leftFooterActions: BottomBarAction[] = [];
  const rightFooterActions: BottomBarAction[] = [];
  const menuFooterActions: BottomBarAction[] = [];
  for (const action of footerActions) {
    if (!bottomBarButtons[action.id]) menuFooterActions.push(action);
    else if (action.id === 'favorite' || action.id === 'collect') leftFooterActions.push(action);
    else rightFooterActions.push(action);
  }
  const hasFooterMenu = menuFooterActions.length > 0;
  const footerMenuOpen = Boolean(footerMenu && hasFooterMenu);
  const footerMenuLabel = lyricsOpen || !footerTrack ? '更多操作' : '当前歌曲更多操作';
  const footerHasManyActions = leftFooterActions.length + rightFooterActions.length + Number(hasFooterMenu) >= 10;
  useLayoutEffect(() => { if (!hasFooterMenu) closeFooterMenu(); }, [hasFooterMenu, closeFooterMenu]);

  function renderFooterAction(action: BottomBarAction) {
    const { label, icon, run, disabled } = bottomBarMenuAction(action);
    if (action.id === 'comments') return <CommentButton key={action.id} label={label}
      total={currentCommentTotal} expanded={commentsOpen} onClick={run} />;
    return <IconButton key={action.id} icon={icon} label={label} disabled={disabled} active={action.pressed}
      ref={action.id === 'lyricOptions' ? lyricOptionsButton : action.id === 'inspiration' ? inspirationTrigger : undefined}
      className={action.id === 'favorite' ? 'collect-current' : undefined}
      aria-pressed={action.pressed} aria-expanded={action.expanded}
      aria-haspopup={action.dialog ? 'dialog' : undefined} onClick={run} />;
  }

  const windowButtons = <>
    <button type="button" aria-label="最小化" title="最小化" onClick={() => void bridge?.minimizeWindow().catch(fail)}><Minus size={15} strokeWidth={1.6} /></button>
    <button type="button" aria-label={windowMaximized ? '还原' : '最大化'} title={windowMaximized ? '还原' : '最大化'} onClick={() => void bridge?.toggleMaximizeWindow().catch(fail)}>
      {windowMaximized ? <Copy size={13} strokeWidth={1.6} /> : <Square size={14} strokeWidth={1.6} />}
    </button>
    <button type="button" className="window-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => void bridge?.closeWindow().catch(fail)}><X size={17} strokeWidth={1.6} /></button>
  </>;
  return <PlaylistCustomization.Provider value={customizations}><WheelControls.Provider value={wheelControls}><RevealAudio.Provider value={bridge ? revealAudio : null}><div className={`app ${appMode === 'listen' ? 'listen-mode' : ''} ${queueOpen && appMode === 'listen' ? 'queue-open' : ''} ${commentsOpen ? 'comments-open' : ''} ${lyricsOpen ? 'lyrics-open' : ''} ${effectiveLyricsPresentation !== 'page' ? 'lyrics-expanded' : ''} ${inspiration ? 'inspiration-mode' : ''} ${settingsOpen ? 'settings-open' : ''} ${recordingPage ? 'recording-page' : ''}`}
    data-track-hover={trackHoverStyle} data-track-dividers={trackDividers} data-playlist-scrollbar={playlistScrollbar}>
    <ListeningSurface active={appMode === 'listen' && !settingsOpen && !inspiration} lyrics={lyricsTrack}
      glowStrength={surfaceGlow ? coverGlowStrength : 0}
      wallpaper={wallpaper.media && (!inspiration || settingsOpen) ? { media: wallpaper.media, appearance: wallpaper.appearance } : undefined}>
    {bridge && <TaskbarPlaybackSync state={taskbarState} clock={playback.clock} restoredTime={restoredPlayback?.time} />}
    <main className="recording-workspace" aria-label="录音编辑" hidden={!recordingPage} ref={setRecordingEditorTarget} />
    <aside className="sidebar" aria-label="操作区">
      <div className="sidebar-scroll">
        <section className="pitch-section" aria-label="升降调">
          <div className="section-heading"><h2>升降调</h2><IconButton icon={RotateCcw} label="恢复原调" disabled={pitch === 0} onClick={() => changePitch(0)} /></div>
          <div ref={pitchWheel} className="pitch-stepper">
            <IconButton icon={Minus} label="降低一个半音" disabled={pitch <= -12} onClick={() => changePitch(pitch - 1)} />
            <output className={`pitch-readout ${pitch === 0 ? 'original' : ''}`} aria-live="polite">{pitchLabel}</output>
            <IconButton icon={Plus} label="升高一个半音" disabled={pitch >= 12} onClick={() => changePitch(pitch + 1)} />
          </div>
          <WheelInput className="pitch-range" aria-label="伴奏半音" type="range" min="-12" max="12" step="1" value={pitch} onValueChange={changePitch} />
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
          onActiveChange={setRecordingActive} onOverlayChange={setRecordingOverlay} editorTarget={recordingEditorTarget}
          editing={recordingPage} editorWindowControls={bridge && <div className="window-controls" role="group" aria-label="窗口控制">{windowButtons}</div>}
          onEditorChange={setRecordingPage} inform={inform} />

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
      <div className="listen-view-switch" role="group" aria-label="听歌视图" data-view={listenPage}>
        <button className={listenPage === 'playlist' ? 'active' : ''} aria-pressed={listenPage === 'playlist'}
          onClick={() => onPlaylistSelect(qqMusicPlaylistId(displayedPlaylist.id) ? 'favorites' : displayedPlaylist.id)}><ListMusic size={15} />歌单</button>
        <button className={listenPage === 'video' ? 'active' : ''} aria-pressed={listenPage === 'video'} onClick={() => {
          setSettingsOpen(false); setLyricsTarget(null); setListenPage('video');
          if (isMusicProvider(searchProvider)) setSearchProvider(viewingDouyin ? 'douyin' : 'bilibili');
        }}><Video size={15} />视频</button>
        <button className={listenPage === 'stats' ? 'active' : ''} aria-label="听歌统计" title="听歌统计" aria-pressed={listenPage === 'stats'}
          onClick={() => { setSettingsOpen(false); setLyricsTarget(null); setCommentsTarget(null); setQueueOpen(false); setListenPage('stats'); }}><ChartNoAxesColumn size={15} />统计</button>
        <TabIndicator active={listenPage} />
      </div>
      <div className="sidebar-scroll listen-sidebar-scroll">
        <PlaylistSidebar playlists={sidebarWithHistory} pinnedIds={playlistRecency} selectedId={displayedPlaylist.id} ready={library.ready} trashCount={library.library.trash.length}
          active={listenPage === 'playlist'}
          displayMode={playlistDisplay.local}
          playCounts={playlistPlayCounts}
          reorderAnimation={reorderAnimation}
          onReorder={onPlaylistReorder} onAddTracks={onPlaylistAdd} onTrashTracks={onPlaylistTrash}
          onSelect={onPlaylistSelect} onCreate={onPlaylistCreate} />
        {playlistSectionOrder(playlistSections).filter(provider => playlistSections[provider]).map(provider =>
          provider === 'netease' ? <div key={provider} ref={setNeteaseSidebar} /> :
          <QQMusicSidebar key={provider}
          displayMode={playlistDisplay.netease} reorderAnimation={reorderAnimation} playCounts={playlistPlayCounts} ready={library.ready}
          directory={qqDirectory} directoryError={qqDirectoryError || qqSyncError} syncing={qqAccountSyncing} visibleItems={qqSidebarItems}
          pinnedIds={pinnedQQIds}
          preferencesError={qqPreferenceError} preferencesReady={Boolean(activeQQPreferences)} orderReady={qqAccountId ? Boolean(activeQQPreferences) : library.ready}
          managing={Boolean(qqPickerAccount && listenPage === 'qqmusic')}
          onlineSelectedId={listenPage === 'qqmusic' ? qqSearch?.playlistId || qqMusicPlaylistId(qqSavedPlaylist?.id) : undefined}
          hasPublicPreview={Boolean(visibleQQPreview)}
          moveSource={listenPage === 'qqmusic' && !qqPickerAccount && !qqLoading && qqOwnedPlaylist && qqResults
            ? { id: qqOwnedPlaylist.id, name: qqOwnedPlaylist.name, playlistId: qqResults.id } : undefined}
          onDirectoryRetry={qqDirectoryError ? retryQQDirectory : syncQQAccountPlaylists}
          onPreferencesRetry={retryQQPreferences} onReorder={reorderQQPlaylist} onDialog={setLibraryDialog}
          onManage={() => { setSettingsOpen(false); if (listenPage !== 'qqmusic') openQQMusic(); setQQPickerAccount(qqAccountId); }}
          onCreate={() => { if (qqAccountId) setLibraryDialog({ type: 'cloud-create', provider: 'qqmusic', account: qqAccountId }); }}
          onBrowse={() => openQQMusic()} onSelect={onPlaylistSelect} onFollow={followQQMusic} onOnlineSelect={openQQAccountPlaylist}
          onLogin={() => void bridge?.qqMusicLogin().catch(fail)} onLogout={async () => {
            try { await bridge?.qqMusicLogout(); } catch (error) { fail(error); }
          }} onSync={syncQQAccountPlaylists} />)}
      </div>
    </aside>

    <header className="workspace-toolbar" aria-label="音乐导航">
      <div className="toolbar-identity">
        {settingsOpen ? <div className="toolbar-brand" title="kilikili">
          <img src={`${import.meta.env.BASE_URL}assets/kilikili-wordmark.svg`} alt="kilikili" />
        </div> : <div className="mode-switch" role="group" aria-label="应用模式" data-mode={appMode}>
          <button disabled={!workspaceLoaded} aria-label="K歌" aria-pressed={appMode === 'karaoke'} title="K歌模式" onClick={() => switchMode('karaoke')}>
            <span className="mode-wordmark" aria-hidden="true" />
          </button>
          <button disabled={!workspaceLoaded} aria-label="听歌" aria-pressed={appMode === 'listen'} title="听歌模式" onClick={() => switchMode('listen')}>
            <span className="mode-wordmark" aria-hidden="true" />
          </button>
        </div>}
      </div>
      {settingsOpen && <div className="settings-tools">
        <IconButton className="settings-toggle" icon={ArrowLeft} label="返回主页面" onClick={() => setSettingsOpen(false)} />
        <div ref={setSettingsSearchTarget} />
      </div>}
      <div className="source-tools">
        <IconButton icon={ArrowLeft} label={viewingDouyin ? '抖音返回上一页' : 'B站返回上一页'} disabled={!sourceOpen || recordingActive} onClick={() => {
          setLyricsTarget(null);
          if (appMode === 'listen') setListenPage('video');
          void bridge?.back().catch(fail);
        }} />
        <IconButton icon={RefreshCcw} label={viewingDouyin ? '刷新抖音页面' : '刷新B站页面'} disabled={!sourceOpen || recordingActive} onClick={() => {
          setLyricsTarget(null);
          if (appMode === 'listen') setListenPage('video');
          void bridge?.reload().catch(fail);
        }} />
        <IconButton icon={House} label={homeProvider === 'douyin' ? '抖音首页' : 'B站首页'} disabled={!workspaceLoaded || opening || recordingActive} onClick={() => {
          setLyricsTarget(null);
          if (appMode === 'listen') setListenPage('video');
          setQuery('');
          void openSource(homeProvider === 'douyin' ? 'https://www.douyin.com/' : 'https://www.bilibili.com/', false);
        }} />
      </div>
      <SongSearch provider={toolbarSearchProvider} videoOnly={appMode === 'karaoke'} query={query}
        label={toolbarSearchText[0]} placeholder={toolbarSearchText[1]}
        playlists={library.library.playlists} recent={recent} suspended={settingsOpen || inspiration || recognitionOpen}
        opening={opening} recording={recordingActive}
        onProviderChange={setSearchProvider} onOpenChange={setSearchMenuOpen}
        onQueryChange={setQuery} onRecognition={() => setRecognitionOpen(true)}
        onSearch={(input, provider) => {
          setLyricsTarget(null);
          const videoProvider = linkedVideoProvider(input);
          if (appMode === 'listen' && !videoProvider && (qqMusicLink(input) || provider === 'qqmusic')) {
            void searchQQMusic(input);
            return;
          }
          if (appMode === 'listen' && !videoProvider && provider === 'netease') {
            if (!input.trim()) return;
            setSettingsOpen(false); setInspiration(false); setListenPage('netease');
            setNeteaseSearch({ query: input.trim(), revision: Date.now() });
            return;
          }
          if (appMode === 'listen') setListenPage('video');
          void openSource(input, appMode === 'karaoke', undefined, provider === 'douyin' ? 'douyin' : undefined);
        }} />
      <span className="connection-dot" data-active={playing} title={playing ? '正在播放' : '未播放'} />
      <div className="window-controls" role="group" aria-label="窗口控制">
        {!settingsOpen && <IconButton className="settings-toggle" icon={Settings} label="设置" onClick={() => void openSettings()} />}
        {windowButtons}
      </div>
    </header>

    {settingsOpen && <Suspense fallback={null}><SettingsPage preferences={preferences} wallpaper={wallpaper} searchTarget={settingsSearchTarget}
    equalizer={defaultEqualizer} onEqualizerChange={changeEqualizer}
    equalizerOutputs={audioOutputs} equalizerDevices={equalizerDevices} equalizerDevicesReady={equalizerDevicesReady}
    onDeviceEqualizerChange={changeDeviceEqualizer}
    volumeLeveling={volumeLeveling} onVolumeLevelingChange={setVolumeLeveling}
    levelingDisabled={!audioSettingsReady || recordingActive || busy}
    pauseOnLeaveVideo={pauseOnLeaveVideo} onPauseOnLeaveVideoChange={setPauseOnLeaveVideo}
    playbackSettingsDisabled={!audioSettingsReady}
    cache={cacheStats} cacheBusy={cacheBusy} onRefreshCache={() => void refreshCacheStats()}
    onSaveCacheLimit={setCacheLimit}
    onClearCache={() => clearCache()} onOpenDownloads={() => void bridge?.openDownloadsFolder().catch(fail)}
    taskbarPlaylists={taskbarPlaylists} onTaskbarSettingsActive={setTaskbarSettingsActive} /></Suspense>}

    <main className="video-workspace" aria-label="视频区">
      <div className="stage" ref={stageRef}>
        <div className="empty-stage">
          <span className="background-wordmark" aria-hidden="true" />
          {opening ? <LoaderCircle className="spin" size={32} /> : !sourceOpen &&
            <button className="stage-search" onClick={() => document.getElementById('song-search')?.focus()}>
              <Search size={17} />搜索伴奏
            </button>}
        </div>
      </div>
    </main>
    {inspiration && inspirationPlaylist && <main className="inspiration-workspace" aria-label="灵感模式" tabIndex={-1}>
      <Suspense fallback={null}>
        <InspirationView key={inspirationPlaylist.id} tracks={inspirationTracks} activeUrl={listeningTrack?.url || ''} playing={playing}
          settings={preferences.values.inspiration} onChange={value => void preferences.change('inspiration', value)}
          glowStrength={coverGlow.inspiration ? coverGlowStrength : 0}
          disabled={!library.ready} onPlay={index => {
            if (listenPage === 'netease') onNeteasePlay(inspirationPlaylist, index);
            else if (listenPage === 'qqmusic' && qqPaginated) playQQPlaylist(inspirationPlaylist, true, index);
            else playPlaylist(inspirationPlaylist, index);
          }} onExit={closeInspiration} />
      </Suspense>
    </main>}

    <PlaylistIconButtons.Provider value={playlistIconButtons}>
    <main className="listen-workspace" aria-label="听歌区" data-font-page={listenPage === 'playlist' && historySelected ? 'history' : listenPage}>
      {(appMode === 'listen' || neteaseMounted || taskbarPlaylistSettingsOpen) && <NeteasePage search={neteaseSearch} active={appMode === 'listen' && listenPage === 'netease'} activeUrl={listeningTrack?.url || ''} ready={library.ready}
          enabled={appMode === 'listen' || taskbarPlaylistSettingsOpen} sidebarTarget={neteaseSidebar}
          onOpen={onNeteaseOpen}
          displayMode={playlistDisplay.netease}
          playCounts={playlistPlayCounts}
          fullPlaylist={neteaseFullPlaylist}
          shufflePlaylistTracks={shufflePlaylistTracks}
          recentPlaylistIds={recentNeteaseIds} shuffle={listening.playMode === 'shuffle'}
          reorderAnimation={reorderAnimation}
          playing={playing} indicators={trackIndicators} downloadedUrls={downloadedUrls} trackEdits={trackEdits}
          onPlay={onNeteasePlay} onPlaylistChange={setNeteasePlaylist} onNext={onNeteaseNext}
          playlistAccess={neteasePlaylists} loadTaskbarDirectory={taskbarPlaylistWidget || taskbarPlaylistSettingsOpen} onTaskbarCollections={setNeteaseTaskbarCollections}
          loadMixDirectory={libraryDialog?.type === 'multi-playlist'} onMixDirectory={setNeteaseMixDirectory}
          onLyrics={openLyrics} onComments={openComments}
          onDialog={setLibraryDialog}
          onImport={onNeteaseImport} />}
      {appMode === 'listen' && listenPage === 'qqmusic' && <QQMusicPage
        controller={qq} library={library} shufflePlaylistTracks={shufflePlaylistTracks}
        trackIndicators={trackIndicators} reorderAnimation={reorderAnimation} playing={playing}
        shuffle={listening.playMode === 'shuffle'} trackReveal={trackReveal} downloadedUrls={downloadedUrls}
        playlistPlayCounts={playlistPlayCounts} activeUrl={listeningTrack?.url || ''} fail={fail}
        setLibraryDialog={setLibraryDialog} finishTrackReveal={finishTrackReveal} playPlaylist={playPlaylist}
        playQQPlaylist={playQQPlaylist} playNext={playNext} openLyrics={openLyrics} openComments={openComments} />}
      {appMode === 'listen' && listenPage === 'stats' && !settingsOpen && !lyricsOpen &&
        <Suspense fallback={null}><ListeningStatsPage playlists={library.library.playlists} /></Suspense>}
      {(appMode === 'listen' || listeningMounted) && (listenPage === 'playlist'
        ? displayedPlaylist.id === TRASH_PLAYLIST_ID
          ? <TrashView entries={library.library.trash} playlists={library.library.playlists} ready={library.ready} loadError={library.loadError}
            indicators={trackIndicators} downloadedUrls={downloadedUrls}
            onEmpty={onTrashEmpty} onRestore={onTrashRestore} />
          : <PlaylistView key={shuffleLocalView ? localPlaylistKey : undefined} playlist={displayedPlaylist}
          pageSize={neteaseFullPlaylist ? undefined : NETEASE_PLAYLIST_PAGE_SIZE}
          playCount={playlistPlayCounts && !historySelected ? playlistPlayCounts.get(displayedPlaylist.id) ?? 0 : undefined}
          displayTracks={shuffleLocalView ? localDisplayTracks : undefined}
          ready={library.ready && (!historySelected || historyReady)} loadError={historySelected ? historyError : library.loadError} activeUrl={listeningTrack?.url || ''}
          reveal={trackReveal} onRevealComplete={finishTrackReveal}
          reorderAnimation={reorderAnimation}
          playing={playing} onPlay={onPlaylistPlay}
          onImport={onPlaylistImport}
          onDownload={onTrackDownload} onDownloadMany={onTracksDownload}
          onComments={openComments}
          onOpenDouyinVideo={bridge ? openDouyinVideo : undefined}
          onLyrics={openLyrics}
          downloading={Boolean(audioDownload)} downloadedUrls={downloadedUrls} downloadedVideoUrls={downloadedVideoUrls}
          indicators={trackIndicators}
          onDialog={setLibraryDialog} onRemove={onTracksRemove}
          onMove={onTrackMove}
          onPlayNext={onTrackNext}
          onReorder={onTrackReorder} />
        : listenPage === 'video' && <section className="listen-video-page"><div className="stage" ref={listenStageRef}>
            <div className="empty-stage">
              <span className="background-wordmark" aria-hidden="true" />
              {opening && <LoaderCircle className="spin" size={32} />}
            </div>
          </div>
        </section>)}
      {lyricsTrack && <Suspense fallback={null}><LyricsPage key={lyricsTrack.url} track={lyricsTrack} clock={playback.clock}
        study={lyricStudy} onStudyChange={changeLyricStudy}
        lyricLayout={preferences.values.lyricLayout} onLyricLayoutChange={value => void preferences.change('lyricLayout', value)}
        lyricAppearance={preferences.values.lyricAppearance} onLyricAppearanceChange={preferences.changeLyricAppearance}
        studyVoices={preferences.values.studyVoices}
        onStudyVoiceChange={(language, value) => void preferences.change('studyVoices', { ...preferences.values.studyVoices, [language]: value })}
        onPlayLine={line => listening.playStudyLine(lyricsTrack, line)} onStopLine={listening.stopStudyLine}
        playingLine={source.url === lyricsTrack.url ? source.studyLine : undefined}
        isCurrent={lyricsTrack.url === listeningTrack?.url} playing={playing}
        vinylEffect={preferences.values.vinylEffect} onVinylEffectChange={value => void preferences.change('vinylEffect', value)}
        spectrumKey={taskbarSourceKey} onVinylSpectrum={setVinylSpectrum}
        musicMotionStrength={musicMotionStrength}
        vinylThickness={preferences.values.vinylThickness} onVinylThicknessChange={value => void preferences.change('vinylThickness', value)}
        vinylRotation={preferences.values.vinylRotation}
        onVinylRotationChange={value => void preferences.change('vinylRotation', value)}
        canSeek={source.available && source.url === lyricsTrack.url && !listening.loading}
        favorite={Boolean(library.library.playlists.find(item => item.id === 'favorites')?.tracks.some(track => track.url === lyricsTrack.url))}
        actionsDisabled={!library.ready} onFavorite={() => library.toggleFavorite(lyricsTrack)}
        onCollect={() => setLibraryDialog({ type: 'collect', track: lyricsTrack, selectedId: library.selected.id })}
        presentation={lyricsPresentation} onPresentationChange={setLyricsPresentation}
        onBottomBarActions={setLyricBottomBarActions} lyricOptionsButton={lyricOptionsButton} footerMenuButton={footerMenuButton}
        onSeek={seek} onClose={closeLyrics} onComments={openComments} /></Suspense>}
    </main>
    </PlaylistIconButtons.Provider>
    </ListeningSurface>
    {queueOpen && appMode === 'listen' && <PlaybackQueue queue={listening.queue} playing={playing} disabled={false}
      reorderAnimation={reorderAnimation}
      indicators={trackIndicators} downloadedUrls={downloadedUrls}
      canMix={library.ready && !recordingActive} onMix={openMultiPlaylist}
      keepMixedQueue={keepMixedQueue} onKeepMixedQueueChange={changeMixedQueuePick}
      onPlay={onQueuePlay} onNext={onQueueNext}
      onRemove={onQueueRemove} onReorder={onQueueReorder} onClose={closeQueue} />}
    {commentsTrack && <CommentsPanel key={commentsTrack.url} url={commentsTrack.url} title={commentsTrack.title} artist={commentsTrack.artist} cover={commentsTrack.cover} onClose={closeComments}
      onTotal={showingCurrentComments ? updateCurrentCommentTotal : undefined} />}

    <footer className="transport" data-dense-actions={footerHasManyActions || undefined}>
      <div className="now-playing">
        {appMode === 'listen' ? <button className={`track-art ${playing ? 'is-playing' : ''}`}
          aria-label={hasTrackLyrics(listeningTrack) ? lyricsOpen ? '返回歌曲列表' : '查看当前歌曲歌词' : listenPage === 'video' ? '返回歌单' : '返回正在播放的视频'}
          title={hasTrackLyrics(listeningTrack) ? lyricsOpen ? '返回歌曲列表' : '查看当前歌曲歌词' : listenPage === 'video' ? '返回歌单' : '返回正在播放的视频'}
          disabled={listening.loading || displayBusy || (!isWebVideoTrack(listeningTrack) && !hasTrackLyrics(listeningTrack)) ||
            (!hasTrackLyrics(listeningTrack) && listenPage !== 'video' && (!source.available || source.accompaniment && source.audioOnly))} onClick={() => {
            if (hasTrackLyrics(listeningTrack)) { if (lyricsOpen) closeLyrics(); else openLyrics('current', preferences.values.coverPresentation.lyrics); return; }
            setLyricsTarget(null);
            setInspiration(false);
            if (listenPage === 'video') { setQueueOpen(false); setListenPage('playlist'); }
            else void revealPlayback(preferences.values.coverPresentation.video);
          }}>
          {listeningTrack?.cover ? <img src={listeningTrack.cover} alt="" referrerPolicy="no-referrer" /> : <Music2 size={20} />}
        </button> : <span className={`track-art ${playing ? 'is-playing' : ''}`}>
          {taskbarCover ? <img src={taskbarCover} alt="当前视频封面" referrerPolicy="no-referrer" /> : <Music2 size={20} />}
        </span>}
        <div className="now-playing-text">{appMode === 'listen'
          ? <button type="button" className="now-playing-title" aria-label="定位正在播放的歌曲" title={`定位正在播放的歌曲：${listeningTitle}`}
            disabled={!listeningTrack || !library.ready} onClick={() => void locatePlayingTrack()}>{listeningTitle}</button>
          : <strong title={restoredPlayback?.track.title || title}>{restoredPlayback?.track.title || displayTitle}</strong>}
          {appMode === 'listen' && <TrackMetadata artist={listeningTrack?.artist} quality={qualityControl}>
            {!source.accompaniment && (source.downloaded
              ? trackIndicators.download && <span className="cache-indicator" role="img" aria-label="已下载歌曲播放" title="已下载歌曲播放"><Check size={12} /></span>
              : source.localFile ? <span className="cache-indicator" role="img"
                aria-label={listeningTrack?.kind === 'qqmusic' ? 'QQ 音乐本地文件播放' : '网易云本地文件播放'}
                title={listeningTrack?.kind === 'qqmusic' ? 'QQ 音乐本地文件播放' : '网易云本地文件播放'}><HardDrive size={12} /></span>
              : source.cached && <span className="cache-indicator" role="img" aria-label="本地缓存播放" title="本地缓存播放"><HardDrive size={12} /></span>)}
          </TrackMetadata>}</div>
        {(hasFooterMenu || leftFooterActions.length > 0) && <div className="now-playing-actions" role="group" aria-label="底栏歌曲操作">
          {leftFooterActions.map(renderFooterAction)}
          {hasFooterMenu && <IconButton ref={footerMenuButton} icon={MoreHorizontal} label={footerMenuLabel}
            aria-haspopup="menu" aria-expanded={footerMenuOpen} active={footerMenuOpen} onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect();
              setFooterMenu(footerMenuOpen ? null : { x: rect.left, y: rect.top - 5 });
            }} />}
        </div>}
      </div>
      <div className="playback-buttons">
        {appMode === 'listen' ? <>
          <PlaybackModeSelect value={listening.playMode} onChange={listening.setPlayMode} onOpenChange={setPlayModeMenuOpen} />
          <IconButton icon={SkipBack} label="上一首" disabled={!taskbarCanSkip} onClick={() => playQueueNext(-1)} />
        </> : <>
          <IconButton icon={Repeat1} label={repeat ? '关闭单曲循环' : '单曲循环'} active={repeat} aria-pressed={repeat} disabled={recordingActive} onClick={() => setRepeat(!repeat)} />
          <IconButton icon={SkipBack} label="从头播放" disabled={!playbackDuration || switchingTrack || recordingActive} onClick={() => void seek(0)} />
        </>}
        <button className="play-button" title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'} disabled={busy || switchingTrack || recordingActive || (!taskbarAvailable && !(appMode === 'listen' && listening.queue))} onClick={() => void togglePlayback()}>
          {busy || (appMode === 'listen' && listening.loading) ? <LoaderCircle size={21} className="spin" /> : playing ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
        </button>
        {appMode === 'listen'
          ? <IconButton icon={SkipForward} label="下一首" disabled={!taskbarCanSkip} onClick={() => playQueueNext(1)} />
          : <IconButton icon={RotateCcw} label="后退10秒" disabled={!playbackDuration || switchingTrack || recordingActive}
            onClick={() => void seek(Math.max(0, (restoredPlayback?.time ?? playback.clock.read()) - 10))} />}
        <PlaybackRateControl rate={preferredPlaybackRate ?? source.rate ?? 1} disabled={!bridge || recordingActive} wheelEnabled={wheelControls}
          onChange={changePlaybackRate} onOpenChange={setPlaybackRateMenuOpen} />
      </div>
      <PlaybackSeekBar spectrumKey={progressSpectrum ? taskbarSourceKey : undefined}
        strength={musicMotionStrength} motion={playing && (!reactiveProgress || progressSpectrum) ? progressMotion : 'off'}
        key={taskbarSourceKey} clock={playback.clock} restoredTime={restoredPlayback?.time}
        timeOffset={trimStart} duration={transportDuration}
        displayDuration={transportDuration || (appMode === 'listen' ? listeningTrack?.duration : 0) || 0}
        disabled={!transportDuration || switchingTrack || recordingActive} wheelEnabled={wheelControls} onSeek={seekTransport} />
      <div className="transport-tools">
        <div className="volume-controls"><IconButton icon={muted ? VolumeX : Volume2} label={muted ? '取消静音' : '静音'} disabled={!audioSettingsReady} onClick={() => changeVolume(volume, !muted)} />
          <input ref={volumeRange} style={{ '--volume': `${muted ? 0 : volume * 100}%` } as React.CSSProperties} aria-label="音量" type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} disabled={!audioSettingsReady} onChange={(e) => changeVolume(Number(e.target.value))} />
        </div>
        {rightFooterActions.length > 0 && <div className="display-modes" role="group" aria-label="底栏操作">
          {rightFooterActions.map(renderFooterAction)}
        </div>}
      </div>
    </footer>
    {footerMenu && footerMenuOpen && <ActionMenu position={{ ...footerMenu, above: true }} trigger={footerMenuButton}
      label={lyricsOpen ? '更多操作' : '歌曲操作'} onClose={closeFooterMenu} actions={menuFooterActions.map(bottomBarMenuAction)} />}

    {audioDownload && <div className="audio-export-status" role="status">
      <Download size={16} />
      <div className="audio-export-detail">
        <strong title={audioDownload.title}>{audioDownload.title}</strong>
        <span>{audioDownload.queue ? `${audioDownload.queue.index}/${audioDownload.queue.total} · ` : ''}{audioDownload.canceling ? '正在取消' : audioDownload.phase === 'resolving' ? '正在获取音轨' :
          audioDownload.phase === 'converting' ? '正在转换格式' : audioDownload.phase === 'saving' ? '正在保存' : `正在下载 · ${audioDownload.total > 0 ? `${Math.min(100, Math.floor(audioDownload.received / audioDownload.total * 100))}% · ` : ''}${(audioDownload.received / 1048576).toFixed(1)} MB`}</span>
        <progress aria-label="音频下载进度" max={audioDownload.total || 1} value={audioDownload.total ? audioDownload.received : undefined} />
      </div>
      <button className="icon-button" title="取消歌曲下载" aria-label="取消歌曲下载" disabled={audioDownload.canceling} onClick={cancelAudioDownload}><X size={16} /></button>
    </div>}
    {recognitionOpen && <Suspense fallback={null}><SongRecognition onClose={closeRecognition} onSearch={(recognized, provider) => {
      setRecognitionOpen(false); setQuery(recognized); setSearchProvider(provider);
      setLyricsTarget(null); setSettingsOpen(false); setInspiration(false);
      if (provider === 'netease' || provider === 'qqmusic') {
        switchMode('listen');
        if (provider === 'qqmusic') void searchQQMusic(recognized);
        else {
          setListenPage('netease');
          setNeteaseSearch({ query: recognized, revision: Date.now() });
        }
        return;
      }
      if (appMode === 'listen') setListenPage('video');
      void openSource(recognized, appMode === 'karaoke', undefined, provider);
    }} /></Suspense>}
    {notice && <div className="toast" role="status">
      <Info size={17} aria-hidden="true" /><span>{notice}</span>
      <IconButton icon={X} label="关闭提示" onClick={() => setNotice('')} />
    </div>}
    {libraryDialog && (libraryDialog.type === 'cleanup' || libraryDialog.type === 'cloud-cleanup'
      ? <PlaylistCleanupDialog target={libraryDialog} onClose={closeLibraryDialog} onLocalRemove={library.removeTracks} onNotice={inform} />
      : libraryDialog.type === 'bindings' ? <PlaylistBindingsDialog playlist={libraryDialog.playlist} onClose={closeLibraryDialog} />
      : libraryDialog.type === 'accompaniment' ? <AccompanimentDialog track={libraryDialog.track}
        current={trackAccompaniment(accompaniments, libraryDialog.track)} onClose={closeLibraryDialog} onSave={async source => {
          const result = await bridge!.saveAccompaniment({ track: libraryDialog.track, source });
          if (!result) return false;
          inform(source ? '已绑定伴奏' : '已解除伴奏绑定');
          return true;
        }} />
      : libraryDialog.type === 'bind-online-playlist' ? <PlaylistBindingsDialog
        playlist={localPlaylists.find(item => item.id === library.selected.id) ?? localPlaylists[0]}
        online={{ ...libraryDialog, playlists: localPlaylists }} qqAccount={qqAccountId} onClose={closeLibraryDialog} />
      : libraryDialog.type === 'multi-playlist' ? <MultiPlaylistDialog playlists={sidebarPlaylists} cloud={neteaseMixDirectory}
        qqAccount={qqAccountId} qqItems={qqVisibleItems}
        qqLoading={qqDirectoryReading || Boolean(qqDirectory?.loading || qqAccountId && !activeQQPreferences)}
        qqError={qqDirectoryError || qqPreferenceError}
        onRetry={retryMixDirectory} onRetryQQ={retryQQDirectory} onPlay={onMultiPlaylistPlay} onClose={closeLibraryDialog} />
      : <PlaylistDialog dialog={libraryDialog} playlists={localPlaylists} onClose={closeLibraryDialog}
        onQQTrackRemoval={qq.confirmQQTrackRemoval}
        onCreate={library.create} onRename={library.rename} onRenameTrack={library.renameTrack} onRenameArtist={library.renameArtist} onDelete={library.remove} onEmptyTrash={library.emptyTrash} onAdd={library.add} onAddMany={library.addMany} onMoveTracks={library.moveTracks} onNotice={setNotice} />)}
    {trimTarget && bridge && <SongTrimDialog track={trimTarget.track} originalDuration={trimTarget.originalDuration}
      initial={songTrims?.[trimTarget.track.url] ?? (trimTarget.alias ? songTrims?.[trimTarget.alias] : undefined)}
      desktop={{
        bridge, defaultFormat: preferences.values.downloadFormat, volume: muted ? 0 : volume, mainPlaying: playing,
        async onStartPreview() {
          const current = playback.read();
          if (!current.available) return;
          if (!await bridge.control('pause', undefined, current.requestId)) throw new Error('暂时无法暂停当前播放，请重试');
        },
      }}
      onClose={() => setTrimTarget(null)} onSave={async (trim, duration) => {
        const trims = await bridge.saveSongTrim({ url: trimTarget.track.url, alias: trimTarget.alias,
          duration, trim });
        setSongTrims(trims);
        inform(trim ? '已保存歌曲裁剪' : '已恢复完整播放');
      }} />}
  </div></RevealAudio.Provider></WheelControls.Provider></PlaylistCustomization.Provider>;
}
