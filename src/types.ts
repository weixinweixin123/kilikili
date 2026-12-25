import type { NeteaseQuality, QQMusicQuality } from '../shared/music-quality.mjs';
import type { DownloadFormat } from '../shared/download-format.mjs';
import type { InspirationSettings } from '../shared/inspiration.mjs';
import type { Accent } from '../shared/accent.mjs';
import type { MusicLibrary, Playlist, VideoTrack } from '../shared/library.mjs';
import type { ListeningQueue, PlaylistOrigin, ShufflePrevious } from '../shared/listening.mjs';
import type { PortablePlayback } from '../shared/playback-sync.mjs';
import type { SyncCategories, SyncCategory } from '../shared/sync-categories.mjs';
import type { SongTrim } from '../shared/song-trim.mjs';
import type { Accompaniment } from '../shared/accompaniment.mjs';
import type { EqualizerSettings } from '../shared/equalizer.mjs';
import type { CoverGlow } from '../shared/cover-glow.mjs';

export type ListeningStatsPeriod = 7 | 30 | 0;
export interface ListeningStatsRow { id: string; name: string; artist?: string; ms: number; plays: number; }
export interface ListeningStats { tracks: ListeningStatsRow[]; playlists: ListeningStatsRow[]; }

export interface LibrarySnapshot { library: MusicLibrary | null; revision: number; }
export type BindingProvider = 'netease' | 'bilibili' | 'qqmusic' | 'douyin';
export interface QQMusicDirectory {
  accountId: string;
  loading?: true;
  error?: string;
  items: { id: string; name: string; count?: number; cover?: string; canManage?: boolean; canEditTracks?: boolean }[];
}
export type QQMusicPreference = 'qqMusicVisibility' | 'qqMusicOrder';
export type QQMusicPlaylistUpdate = { accountId: string; playlistId: string } &
  ({ result: Playlist & { partial?: boolean }; error?: never } | { result?: never; error: string });
export interface PlaylistBinding {
  id: string; playlistId: string; provider: BindingProvider; sourceId: string; name: string;
  lastCheckedAt: number; added: number; unavailable: number; error: string; checking: boolean;
}
export interface PlaylistBindingsState { busy: boolean; bindings: PlaylistBinding[]; }
export interface LibrarySyncStatus {
  enabled: boolean;
  backend: 'folder' | 'baidu';
  settingsEnabled: boolean;
  categories: SyncCategories;
  directory: string;
  busy: boolean;
  lastSyncedAt: number;
  error: string;
  devices: number;
}
export interface BaiduDriveStatus {
  configured: boolean;
  clientId: string;
  appName: string;
  loggedIn: boolean;
  loggingIn: boolean;
  account: { id: string; name: string } | null;
  expiresAt: number;
  scope: string;
  directory: string;
  error: string;
}

export type PlayMode = 'order' | 'loop' | 'single' | 'shuffle';

export interface WorkspaceState {
  version: number;
  mode: 'karaoke' | 'listen';
  listenPage: 'playlist' | 'video' | 'netease' | 'qqmusic' | 'stats';
  selectedPlaylistId: string;
  qqAccountPlaylist?: { accountId: string; playlistId: string };
  playMode: PlayMode;
  rate?: number;
  queue: ListeningQueue | null;
  playback: { track: VideoTrack; time: number } | null;
  recentPlaylistIds: string[];
}

export type WorkspaceView = Pick<WorkspaceState, 'listenPage' | 'selectedPlaylistId' | 'qqAccountPlaylist'>;

export interface SourceState {
  loaded?: boolean;
  available: boolean;
  title?: string;
  pageTitle?: string;
  artist?: string;
  time?: number;
  buffered?: number;
  duration?: number;
  trimStart?: number;
  trimEnd?: number;
  paused?: boolean;
  ended?: boolean;
  studyLine?: number;
  volume?: number;
  muted?: boolean;
  audioOnly?: boolean;
  rate?: number;
  preservesPitch?: boolean;
  url?: string;
  error?: string;
  cover?: string;
  requestId?: string;
  navigation?: number;
  requestedUrl?: string;
  resolvedUrl?: string;
  cached?: boolean;
  downloaded?: boolean;
  localFile?: boolean;
  streamQuality?: string;
  accompaniment?: boolean;
}

export type AccompanimentSelection = { kind: 'file' } | { kind: 'link'; link: string } | null;

export interface AudioCacheStats { bytes: number; count: number; limitBytes: number; active: string; }
export interface NeteaseLocalStatus {
  enabled: boolean; scanning: boolean; directories: string[]; count: number;
  ncmCount: number; encrypted: number; errors: number; truncated: boolean; scannedAt: number; error: string;
}
export interface NeteaseProfile { id: string; name: string; avatar: string; }
export interface AccountState { profile: NeteaseProfile | null; }
export interface NeteaseCollection { id: string; name: string; cover: string; count: number; owner: string; creatorId?: string; canManage?: boolean; }
export interface NeteaseSongs { tracks: VideoTrack[]; page: number; total: number; hasMore: boolean; }
export interface NeteasePlaylist extends NeteaseSongs { beforePage?: string; afterPage?: string; id: string; name: string; cover: string; creatorId?: string; canManage?: boolean; }
export interface NeteaseMutation { account: string; id: string; operation: string; warning?: string; }
export type NeteaseMetadataUpdate = { account: string; kind: 'playlist'; result: NeteasePlaylist }
  | { account: string; kind: 'invalidated'; id: string; ids?: string[]; deleted?: boolean; created?: NeteaseCollection; renamed?: string }
  | { account: string; kind: 'directory'; pages: { items: NeteaseCollection[]; page: number; hasMore: boolean }[] };
export interface NeteaseLyrics { original: string; translation: string; romanized: string; instrumental: boolean; }
export interface RecentTrack { title: string; url: string; }
export interface SourceCompletion { requestId: string; url: string; }
export interface StudyRange { start: number; end: number | null; }
export interface BrowserState { active: boolean; loading?: boolean; url?: string; error?: string; }
export interface AudioSettings { volume: number; muted: boolean; volumeLeveling: boolean; pauseOnLeaveVideo: boolean; equalizer: EqualizerSettings; }
export interface AudioOutputDevice { id: string; name: string; }
export interface AudioOutputs { currentId: string; devices: AudioOutputDevice[]; }
export interface EqualizerDeviceProfile extends AudioOutputDevice { settings: EqualizerSettings; }
export interface VideoComment {
  id: string;
  author: string;
  avatar: string;
  message: string;
  created: number;
  likes: number;
  replyCount: number;
  emotes: { text: string; url: string }[];
  pictures?: string[];
  replies: VideoComment[];
  pinned: boolean;
  parentPage?: number;
  parentCursor?: CommentCursor;
}
export type CommentCursor = number | string;
export interface VideoCommentsPage { items: VideoComment[]; page: number; total: number; hasMore: boolean; nextCursor?: CommentCursor; collectedCount?: number; }
export interface VideoCommentsRequest { url: string; sort: 'hot' | 'new'; page: number; root?: string; cursor?: CommentCursor; refresh?: boolean;
  parentPage?: number; parentCursor?: CommentCursor; }
export type DouyinCommentsRequest = Omit<VideoCommentsRequest, 'sort'> & { sort: VideoCommentsRequest['sort'] | 'likes' };
export interface VideoAvailability {
  status: 'valid' | 'invalid' | 'unknown';
  reason: 'available' | 'not-found' | 'missing-part' | 'network' | 'restricted' | 'unverified' | 'rate-limited';
}
export interface NeteaseTrackAvailability {
  url: string;
  track?: VideoTrack;
  status: VideoAvailability['status'];
  reason: 'available' | 'unverified' | 'netease-unavailable';
}
export interface QQMusicTrackAvailability {
  url: string;
  status: VideoAvailability['status'];
  reason: 'available' | 'unverified' | 'qqmusic-restricted' | 'qqmusic-not-found';
}
export type TrackOpenResult = boolean | { unavailable: boolean; message: string };
export interface AudioDownloadProgress {
  id: string;
  phase: 'resolving' | 'downloading' | 'saving' | 'converting';
  received: number;
  total: number;
}
export type Presentation = import('../shared/cover-presentation.mjs').Presentation;
export type Theme = 'light' | 'dark';
export type WebTheme = 'app' | Theme;
export type TaskbarPopupTheme = 'system' | 'app' | Theme;
export type PlaylistDisplayMode = 'list' | 'tile' | 'minimal';
export interface PlaylistDisplay { local: PlaylistDisplayMode; netease: PlaylistDisplayMode; }
export interface TrackIndicators { source: boolean; download: boolean; }
export type TrackHoverStyle = 'highlight' | 'glide' | 'sweep' | 'bounce' | 'off';
export type PlaylistScrollbar = 'always' | 'auto' | 'hidden';
export interface PopupTiming { enabled: boolean; showDelay: number; hideDelay: number; followWindows?: boolean; }
export type TaskbarAction = 'previous' | 'toggle' | 'next';
export type GlobalShortcutAction = TaskbarAction | 'volumeUp' | 'volumeDown' | 'mute';
export interface GlobalShortcutSettings { enabled: boolean; bindings: Record<GlobalShortcutAction, string>; }
export interface GlobalShortcutStatus {
  settings: GlobalShortcutSettings;
  errors: Partial<Record<GlobalShortcutAction, string>>;
  error: string;
  recording: boolean;
}
export interface SyncedSettings {
  autoUpdate: boolean;
  neteaseQuality: NeteaseQuality;
  qqMusicQuality: QQMusicQuality;
  downloadFormat: DownloadFormat;
  coverPresentation: import('../shared/cover-presentation.mjs').CoverPresentation;
  lyricLayout: import('../shared/lyric-display.mjs').LyricLayout;
  lyricAppearance: import('../shared/lyric-appearance.mjs').LyricAppearance;
  wallpaperTheme: import('../shared/wallpaper-theme.mjs').WallpaperTheme;
  inspiration: InspirationSettings;
  accent: Accent;
  playlistSections: import('../shared/playlist-sections.mjs').PlaylistSections;
  theme: Theme; fontScale: number; fontFamily: string; pageScale: number; webTheme: WebTheme;
  pageShortcuts: import('../shared/page-shortcuts.mjs').PageShortcutBindings;
  bottomBarButtons: import('../shared/bottom-bar.mjs').BottomBarButtons;
  fontWeight: number; pageFonts: import('../shared/fonts.mjs').PageFonts;
  popupTiming: PopupTiming; playlistDisplay: PlaylistDisplay; trackIndicators: TrackIndicators;
  selectOnTrackLocate: boolean; reorderAnimation: boolean; neteaseRefreshMinutes: number; qqMusicRefreshMinutes: number;
  globalShortcuts: GlobalShortcutSettings; shortcutStatus?: GlobalShortcutStatus;
  volumeLeveling: boolean; pauseOnLeaveVideo: boolean; equalizer?: EqualizerSettings;
  playlistIconButtons: boolean; neteaseFullPlaylist: boolean; shufflePlaylistTracks: boolean;
  trackHoverStyle: TrackHoverStyle; recentPlaylistsFirst: boolean; skipUnavailable: boolean; wheelControls: boolean;
  vinylRotation: boolean;
  musicMotionStrength: number;
  studyVoices: import('../shared/study-voices.mjs').StudyVoices;
  vinylThickness: number;
  vinylEffect: import('../shared/vinyl-effects.mjs').VinylEffect;
  progressMotion: import('../shared/progress-motion.mjs').ProgressMotion;
  playlistScrollbar: PlaylistScrollbar; trackDividers: boolean; coverGlow: CoverGlow; coverGlowStrength: number;
  shufflePrevious: ShufflePrevious;
  taskbarPopupTheme: TaskbarPopupTheme; taskbarHiddenPlaylists: string[]; taskbarLyrics: boolean; desktopLyrics: boolean; desktopLyricsScale: number;
  desktopLyricsLocked: boolean; desktopLyricsLines: import('../shared/desktop-lyrics.mjs').DesktopLyricsLineMode;
  desktopLyricsColor: string; desktopLyricsOpacity: number;
}
export type StartupSettings = Pick<SyncedSettings,
  'playlistSections' | 'accent' | 'neteaseQuality' | 'qqMusicQuality' | 'downloadFormat' | 'inspiration' | 'coverPresentation' | 'lyricLayout' | 'lyricAppearance' | 'wallpaperTheme' |
  'theme' | 'fontScale' | 'fontFamily' | 'fontWeight' | 'pageFonts' | 'pageScale' | 'pageShortcuts' | 'bottomBarButtons' | 'webTheme' | 'coverGlow' | 'coverGlowStrength' |
  'playlistDisplay' | 'vinylRotation' | 'musicMotionStrength' | 'vinylThickness' | 'vinylEffect' | 'progressMotion' | 'playlistScrollbar' | 'trackDividers' | 'trackIndicators' | 'selectOnTrackLocate' | 'reorderAnimation' |
  'playlistIconButtons' | 'neteaseFullPlaylist' | 'shufflePlaylistTracks' | 'trackHoverStyle' |
  'recentPlaylistsFirst' | 'skipUnavailable' | 'shufflePrevious' | 'wheelControls' | 'studyVoices' | 'taskbarLyrics' | 'desktopLyrics' | 'desktopLyricsScale' |
  'desktopLyricsLocked' | 'desktopLyricsLines' | 'desktopLyricsColor' | 'desktopLyricsOpacity'>;
export interface TaskbarRequest {
  id: string;
  action: TaskbarAction | 'seek' | 'volume' | 'mute' | 'collect' | 'playMode' | 'playlist';
  value?: number | boolean | string;
  sourceKey?: string;
}
export interface TaskbarPlaylist { id: string; name: string; count?: number; }
export interface TaskbarState {
  musicMotionStrength?: number;
  progressSpectrum?: boolean;
  lyricTimeOffset?: number;
  title: string;
  cover?: string;
  playing: boolean;
  available: boolean;
  canPrevious: boolean;
  canNext: boolean;
  canCollect?: boolean;
  locked: boolean;
  loading?: boolean;
  artist?: string;
  time?: number;
  duration?: number;
  volume?: number;
  muted?: boolean;
  audioReady?: boolean;
  sourceKey?: string;
  playMode?: PlayMode | null;
  playlists?: TaskbarPlaylist[];
  playlistId?: string;
  lyricSongId?: string;
}
export type TaskbarPopupWidget = 'visualizer' | 'playlists' | 'lyrics' | 'none';
export interface TaskbarPopupState extends TaskbarState {
  coverGlow: boolean;
  accent: Accent;
  coverGlowStrength: number;
  theme: Theme; fontFamily?: string; wheelControls: boolean; detached: boolean; widget: TaskbarPopupWidget; visible: boolean;
  fontWeight?: number; fontScale?: number; popupFont?: import('../shared/fonts.mjs').PageFont;
  spectrumSourceKey?: string;
}
export interface TaskbarPopupBridge {
  snapshot(): Promise<TaskbarPopupState>;
  request(input: Omit<TaskbarRequest, 'id'>): Promise<boolean>;
  setDetached(value: boolean): Promise<boolean>;
  setWidget(value: TaskbarPopupWidget): Promise<boolean>;
  loadLyrics(sourceKey: string, songId: string): Promise<NeteaseLyrics>;
  publishLevels(sourceKey: string, levels: number[]): void;
  startSpectrum(sourceKey: string, id: number): Promise<boolean>;
  interacting(value: boolean): void;
  hide(): void;
  openMain(): void;
  closeApp(): void;
  onState(callback: (state: TaskbarPopupState) => void): () => void;
  onTime(callback: (sourceKey: string, time: number) => void): () => void;
}

export interface DesktopLyricLine { time: number; text: string; translation: string; romanized: string; }
export interface DesktopLyricsBounds { x: number; y: number; width: number; height: number; }
export interface DesktopLyricsConfig {
  theme: Theme; accent: Accent; lyricLayout: import('../shared/lyric-display.mjs').LyricLayout;
  lyricAppearance: import('../shared/lyric-appearance.mjs').LyricAppearance;
  fontFamily: string; fontScale: number; fontWeight: number;
  lyricFont: { family?: string; scale?: number; weight?: number };
  desktopLyricsLocked: boolean;
  desktopLyricsLines: import('../shared/desktop-lyrics.mjs').DesktopLyricsLineMode;
  desktopLyricsColor: string; desktopLyricsOpacity: number;
  scale: number; bounds: DesktopLyricsBounds;
}
export interface DesktopLyricsState {
  available: boolean; playing: boolean; title: string; artist: string; cover?: string; time: number; duration: number; scale: number;
  lines: DesktopLyricLine[]; plain: string;
}
export interface DesktopLyricsBridge {
  initialTheme: Theme;
  onState(callback: (state: DesktopLyricsState) => void): () => void;
  onConfig(callback: (config: DesktopLyricsConfig) => void): () => void;
  onTime(callback: (time: number) => void): () => void;
  setBounds(bounds: DesktopLyricsBounds): Promise<boolean>;
}

export interface AppUpdateStatus {
  version: string;
  autoUpdate: boolean;
  phase: 'unsupported' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'installing';
  latestVersion: string;
  progress: number;
  error: string;
}

export interface WallpaperMedia {
  kind: 'image' | 'video' | 'preview';
  title: string;
  url: string;
  preview?: string;
}
export type WallpaperState = { status: 'ready'; media: WallpaperMedia } | {
  status: 'unsupported' | 'missing' | 'stopped' | 'empty' | 'no-preview' | 'unavailable';
};

export interface DesktopBridge {
  loadStartupSettings(): Promise<StartupSettings>;
  loadSyncedSettings(): Promise<SyncedSettings>;
  resetSettings(): Promise<void>;
  loginStartupStatus(): Promise<boolean | null>;
  setLoginStartup(enabled: boolean): Promise<boolean>;
  appUpdateStatus(): Promise<AppUpdateStatus>;
  saveAppAutoUpdate(enabled: boolean): Promise<void>;
  checkAppUpdate(): Promise<AppUpdateStatus>;
  downloadAppUpdate(): Promise<AppUpdateStatus>;
  installAppUpdate(): Promise<AppUpdateStatus>;
  onAppUpdateStatus(callback: (state: AppUpdateStatus) => void): () => void;
  onSyncedSettingsChanged(callback: (settings: SyncedSettings) => void): () => void;
  initialTheme: Theme;
  doubleClickTime: number;
  loadTheme(): Promise<Theme>;
  saveTheme(theme: Theme): Promise<Theme>;
  loadFontScale(): Promise<number>;
  saveFontScale(value: number): Promise<number>;
  saveFontWeight(value: number): Promise<number>;
  savePageFonts(value: StartupSettings['pageFonts'], base: StartupSettings['pageFonts']): Promise<StartupSettings['pageFonts']>;
  loadFontFamily(): Promise<string>;
  saveFontFamily(value: string): Promise<string>;
  loadPlaylistDisplay(): Promise<PlaylistDisplay>;
  savePlaylistSections(value: StartupSettings['playlistSections'], base: StartupSettings['playlistSections']): Promise<StartupSettings['playlistSections']>;
  savePlaylistDisplay(value: PlaylistDisplay, base?: PlaylistDisplay): Promise<PlaylistDisplay>;
  loadPlaylistIconButtons(): Promise<boolean>;
  savePlaylistIconButtons(value: boolean): Promise<boolean>;
  loadNeteaseFullPlaylist(): Promise<boolean>;
  loadShufflePlaylistTracks(): Promise<boolean>;
  saveShufflePlaylistTracks(value: boolean): Promise<boolean>;
  saveNeteaseFullPlaylist(value: boolean): Promise<boolean>;
  loadTrackIndicators(): Promise<TrackIndicators>;
  loadTrackLocateSelection(): Promise<boolean>;
  saveTrackLocateSelection(value: boolean): Promise<boolean>;
  loadReorderAnimation(): Promise<boolean>;
  saveReorderAnimation(value: boolean): Promise<boolean>;
  loadTrackHoverStyle(): Promise<TrackHoverStyle>;
  saveTrackHoverStyle(value: TrackHoverStyle): Promise<TrackHoverStyle>;
  saveMusicMotionStrength(value: number): Promise<number>;
  saveLyricLayout(value: SyncedSettings['lyricLayout']): Promise<SyncedSettings['lyricLayout']>;
  saveLyricAppearance(value: SyncedSettings['lyricAppearance'], base: SyncedSettings['lyricAppearance']): Promise<SyncedSettings['lyricAppearance']>;
  saveWallpaperTheme(value: SyncedSettings['wallpaperTheme'], base: SyncedSettings['wallpaperTheme']): Promise<SyncedSettings['wallpaperTheme']>;
  currentWallpaper(refresh?: boolean): Promise<WallpaperState>;
  locateWallpaperEngine(): Promise<WallpaperState | null>;
  saveStudyVoices(value: StartupSettings['studyVoices'], base: StartupSettings['studyVoices']): Promise<StartupSettings['studyVoices']>;
  saveVinylThickness(value: number): Promise<number>;
  saveVinylEffect(value: StartupSettings['vinylEffect']): Promise<StartupSettings['vinylEffect']>;
  saveVinylRotation(value: boolean): Promise<boolean>;
  saveProgressMotion(value: SyncedSettings['progressMotion']): Promise<SyncedSettings['progressMotion']>;
  savePlaylistScrollbar(value: PlaylistScrollbar): Promise<PlaylistScrollbar>;
  saveTrackDividers(value: boolean): Promise<boolean>;
  saveCoverGlow(value: CoverGlow, base: CoverGlow): Promise<CoverGlow>;
  saveInspiration(value: InspirationSettings, base: InspirationSettings): Promise<InspirationSettings>;
  saveCoverPresentation(value: StartupSettings['coverPresentation'], previous: StartupSettings['coverPresentation']): Promise<StartupSettings['coverPresentation']>;
  saveNeteaseQuality(value: NeteaseQuality): Promise<NeteaseQuality>;
  saveQQMusicQuality(value: QQMusicQuality): Promise<QQMusicQuality>;
  saveDownloadFormat(value: DownloadFormat): Promise<DownloadFormat>;
  saveAccent(value: Accent): Promise<Accent>;
  saveCoverGlowStrength(value: number): Promise<number>;
  loadRecentPlaylistsFirst(): Promise<boolean>;
  saveRecentPlaylistsFirst(value: boolean): Promise<boolean>;
  loadSkipUnavailable(): Promise<boolean>;
  saveSkipUnavailable(value: boolean): Promise<boolean>;
  saveShufflePrevious(value: ShufflePrevious): Promise<ShufflePrevious>;
  loadWheelControls(): Promise<boolean>;
  saveWheelControls(value: boolean): Promise<boolean>;
  loadNeteaseRefreshMinutes(): Promise<number>;
  saveNeteaseRefreshMinutes(value: number): Promise<number>;
  loadQQMusicRefreshMinutes(): Promise<number>;
  saveQQMusicRefreshMinutes(value: number): Promise<number>;
  saveTrackIndicators(value: TrackIndicators, base?: TrackIndicators): Promise<TrackIndicators>;
  loadPageScale(): Promise<number>;
  savePageScale(value: number): Promise<number>;
  savePageShortcuts(value: SyncedSettings['pageShortcuts']): Promise<SyncedSettings['pageShortcuts']>;
  saveBottomBarButtons(value: SyncedSettings['bottomBarButtons'], base: SyncedSettings['bottomBarButtons']): Promise<SyncedSettings['bottomBarButtons']>;
  onPageShortcutAction(callback: (action: import('../shared/page-shortcuts.mjs').PageShortcutAction) => void): () => void;
  loadWebTheme(): Promise<WebTheme>;
  saveWebTheme(value: WebTheme): Promise<WebTheme>;
  loadPopupTiming(): Promise<PopupTiming>;
  loadTaskbarPopupTheme(): Promise<TaskbarPopupTheme>;
  saveTaskbarPopupTheme(value: TaskbarPopupTheme): Promise<TaskbarPopupTheme>;
  loadTaskbarHiddenPlaylists(): Promise<string[]>;
  saveTaskbarHiddenPlaylists(ids: string[]): Promise<string[]>;
  loadTaskbarLyrics(): Promise<boolean>;
  saveTaskbarLyrics(value: boolean): Promise<boolean>;
  loadDesktopLyrics(): Promise<boolean>;
  saveDesktopLyrics(value: boolean): Promise<boolean>;
  loadDesktopLyricsScale(): Promise<number>;
  saveDesktopLyricsScale(value: number): Promise<number>;
  saveDesktopLyricsLocked(value: boolean): Promise<boolean>;
  saveDesktopLyricsLines(value: StartupSettings['desktopLyricsLines']): Promise<StartupSettings['desktopLyricsLines']>;
  saveDesktopLyricsColor(value: string): Promise<string>;
  saveDesktopLyricsOpacity(value: number): Promise<number>;
  savePopupTiming(value: PopupTiming, base?: PopupTiming): Promise<PopupTiming>;
  loadGlobalShortcuts(): Promise<GlobalShortcutStatus>;
  saveGlobalShortcuts(value: GlobalShortcutSettings): Promise<GlobalShortcutStatus>;
  setGlobalShortcutRecording(value: boolean): Promise<GlobalShortcutStatus>;
  onGlobalShortcutAction(callback: (action: GlobalShortcutAction) => void): () => void;
  open(query: string, accompaniment: boolean, requestId?: string, provider?: 'bilibili' | 'douyin'): Promise<boolean>;
  openListening(track: VideoTrack, requestId: string, showVideo: boolean, origin?: PlaylistOrigin | null): Promise<TrackOpenResult>;
  openNetease(track: VideoTrack, requestId: string, origin?: PlaylistOrigin | null, previousRequest?: string): Promise<TrackOpenResult>;
  openQQMusic(track: VideoTrack, requestId: string, origin?: PlaylistOrigin | null, previousRequest?: string): Promise<TrackOpenResult>;
  switchAccompaniment(track: VideoTrack, requestId: string, previousRequest: string, enabled: boolean, showVideo: boolean): Promise<TrackOpenResult>;
  resolveQQMusicLink(input: string): Promise<string>;
  qqMusicLookup(query: string, page?: number, playlistAction?: boolean | 'refresh'): Promise<Playlist & {
    partial?: boolean; page?: number; hasMore?: boolean; followedPlaylist?: boolean;
    accountPlaylist?: { accountId: string; playlistId: string };
  }>;
  followQQMusicPlaylist(input: string, account?: string): Promise<{ id: string; snapshot: LibrarySnapshot }>;
  refreshQQMusicPlaylist(id: string, visible?: boolean): Promise<{ partial: boolean; conflict?: boolean; stale?: boolean }>;
  retryOnlineSourcesAfterReconnect(failedQQRead?: 'account' | 'preview' | 'both'): Promise<void>;
  qqMusicAccount(details?: boolean): Promise<AccountState>;
  qqMusicLogin(): Promise<AccountState>;
  qqMusicLogout(): Promise<AccountState | null>;
  qqMusicDirectory(force?: boolean): Promise<QQMusicDirectory>;
  syncQQMusicAccountPlaylists(): Promise<boolean | undefined>;
  qqMusicPreferences(account: string): Promise<{ selected: string[] | null; order: string[] }>;
  saveQQMusicPreference(field: QQMusicPreference, account: string, values: string[]): Promise<string[]>;
  onQQMusicPreferenceChanged(callback: (value: { field: QQMusicPreference; id: string; selected: string[] }) => void): () => void;
  qqMusicAccountPlaylist(account: string, id: string, force?: boolean): Promise<Playlist & { partial?: boolean }>;
  setVisibleQQMusicPlaylist(account?: string, id?: string, previewFailed?: boolean): Promise<void>;
  qqMusicManagePlaylist(input: { account: string; operation: 'create' | 'rename' | 'delete'; id?: string; name: string }): Promise<{ refreshed: boolean; visibilityWarning?: boolean }>;
  qqMusicChangeTracks(input: { account: string; operation: 'add' | 'del' | 'move'; id: string; target?: string; urls: string[] }): Promise<{ warning?: string }>;
  qqMusicReorderTracks(input: { account: string; id: string; from: string; target: string; after: boolean }): Promise<{ warning?: string }>;
  qqMusicCheckTracks(tracks: VideoTrack[]): Promise<QQMusicTrackAvailability[]>;
  qqMusicCleanupTracks(input: { account: string; id: string; urls: string[] }): Promise<{ count?: number; warning?: string }>;
  onQQMusicAccountChanged(callback: () => void): () => void;
  onQQMusicDirectoryChanged(callback: (directory: QQMusicDirectory) => void): () => void;
  onQQMusicPlaylistChanged(callback: (update: QQMusicPlaylistUpdate) => void): () => void;
  onFollowedQQMusicRefresh(callback: (update: { id: string; failed: boolean }) => void): () => void;
  qqMusicLyrics(url: string, refresh?: boolean): Promise<NeteaseLyrics>;
  qqMusicComments(input: VideoCommentsRequest): Promise<VideoCommentsPage>;
  bilibiliAccount(): Promise<AccountState>;
  bilibiliLogin(): Promise<AccountState>;
  bilibiliLogout(): Promise<AccountState | null>;
  onBilibiliAccountChanged(callback: () => void): () => void;
  onNeteaseAccountChanged(callback: (state: AccountState) => void): () => void;
  neteaseLogoutConfirm(): Promise<AccountState | null>;
  neteaseAccount(force?: boolean): Promise<{ profile: NeteaseProfile | null }>;
  neteaseLoginStart(): Promise<{ image: string } | null>;
  neteaseLoginCheck(): Promise<{ status: 'expired' | 'waiting' | 'scanned' | 'authorized'; profile?: NeteaseProfile | null }>;
  neteaseLoginCancel(): Promise<void>;
  neteaseLogout(): Promise<{ profile: null }>;
  onNeteaseMetadataChanged(callback: (update: NeteaseMetadataUpdate) => void): () => void;
  neteasePlaylists(page?: number, force?: boolean): Promise<{ items: NeteaseCollection[]; page: number; hasMore: boolean }>;
  loadNeteaseOrder(accountId: string): Promise<string[]>;
  saveNeteaseOrder(accountId: string, order: string[]): Promise<string[]>;
  loadNeteaseVisibility(accountId: string): Promise<string[] | null>;
  saveNeteaseVisibility(accountId: string, selected: string[]): Promise<string[]>;
  onNeteaseOrderChanged(callback: (value: { id: string; order: string[] }) => void): () => void;
  onNeteaseVisibilityChanged(callback: (value: { id: string; selected: string[] }) => void): () => void;
  neteaseLocalStatus(): Promise<NeteaseLocalStatus>;
  setNeteaseLocalEnabled(enabled: boolean): Promise<NeteaseLocalStatus>;
  scanNeteaseLocal(): Promise<NeteaseLocalStatus>;
  addNeteaseLocalDirectory(): Promise<NeteaseLocalStatus>;
  removeNeteaseLocalDirectory(directory: string): Promise<NeteaseLocalStatus>;
  openNeteaseLocalDirectory(directory: string): Promise<void>;
  neteaseSearch(query: string, page?: number): Promise<NeteaseSongs>;
  suggestSearch(provider: import('../shared/search-suggestions.mjs').SearchSuggestionProvider,
    query: string): Promise<import('../shared/search-suggestions.mjs').SearchSuggestion[]>;
  beginRecognition(mode: 'system' | 'microphone'): Promise<string>;
  cancelRecognition(id: string): Promise<void>;
  recognizeSong(id: string, samples: ArrayBuffer): Promise<VideoTrack[]>;
  neteasePlaylist(input: string, page?: number, all?: boolean, force?: boolean, pinnedUrl?: string): Promise<NeteasePlaylist>;
  neteaseChangeTracks(input: { account: string; id: string; operation: 'add' | 'del'; urls: string[] }):
    Promise<{ account: string; id: string; operation: 'add' | 'del'; count: number }>;
  neteaseManagePlaylist(input: { account: string; operation: 'create' | 'rename' | 'delete'; id?: string; name?: string }): Promise<NeteaseMutation>;
  neteaseMoveTracks(input: { account: string; source: string; target: string; urls: string[] }): Promise<NeteaseMutation>;
  neteaseReorderTracks(input: { account: string; id: string; url: string; direction?: number; target?: string; after?: boolean }): Promise<NeteaseMutation>;
  neteaseLyrics(url: string, refresh?: boolean): Promise<NeteaseLyrics>;
  japaneseReadings(lines: string[]): Promise<import('./LyricStudy').JapaneseReading[]>;
  loadStudyPage(song: string): Promise<import('./useStudyPage').StudyPage>;
  saveStudyEdits(edits: unknown[], importing?: boolean): Promise<void>;
  onStudyChanged(callback: (songs: string[]) => void): () => void;
  lookupStudyWord(word: string, language: 'ja' | 'en'): Promise<import('./StudyWordLookup').WordDefinition>;
  listSystemStudyVoices(): Promise<import('../shared/study-voices.mjs').SystemStudyVoice[]>;
  readStudyWord(word: string, language: 'ja' | 'en', voice?: import('../shared/study-voices.mjs').StudyVoice): Promise<ArrayBuffer>;
  copyLyrics(text: string): Promise<void>;
  neteaseComments(input: VideoCommentsRequest): Promise<VideoCommentsPage>;
  ensureVideo(): Promise<boolean>;
  planAudioCache(urls: string[]): Promise<void>;
  audioCacheStats(): Promise<AudioCacheStats>;
  setAudioCacheLimit(limitMb: number): Promise<AudioCacheStats>;
  clearAudioCache(): Promise<AudioCacheStats>;
  openLocal(path: string, title: string, identity: string, requestId?: string, origin?: PlaylistOrigin | null): Promise<boolean>;
  importAudio(): Promise<VideoTrack[]>;
  browse(query: string, provider?: 'bilibili' | 'douyin'): Promise<boolean>;
  resolveDouyinLink(input: string): Promise<string>;
  setMode(mode: 'karaoke' | 'listen'): Promise<void>;
  onBrowserState(callback: (state: BrowserState) => void): () => void;
  onVideoSelected(callback: (url: string) => void): () => void;
  layout(bounds: { x: number; y: number; width: number; height: number }, visible: boolean, menuOverVideo?: boolean, listeningVideoPage?: boolean): void;
  back(): Promise<void>;
  reload(): Promise<void>;
  control(action: 'toggle' | 'play' | 'restart' | 'pause' | 'seek' | 'volume' | 'loop' | 'rate' | 'stopLine', value?: number | boolean, requestId?: string): Promise<boolean>;
  control(action: 'playLine', value: StudyRange, requestId: string): Promise<boolean>;
  presentation(mode: Presentation, revealPlayback?: boolean): Promise<Presentation>;
  lyricsPresentation(mode: Presentation): Promise<Presentation>;
  onLyricsPresentation(callback: (mode: Presentation) => void): () => void;
  loadRecent(): Promise<RecentTrack[] | null>;
  saveRecent(tracks: RecentTrack[]): Promise<RecentTrack[]>;
  loadAudioSettings(): Promise<AudioSettings>;
  saveAudioSettings(settings: Partial<AudioSettings>): Promise<AudioSettings>;
  listAudioOutputs(): Promise<AudioOutputs | null>;
  loadEqualizerDevices(): Promise<EqualizerDeviceProfile[]>;
  saveEqualizerDevice(id: string, settings: EqualizerSettings | null): Promise<EqualizerDeviceProfile[]>;
  loadLibrary(): Promise<MusicLibrary | null>;
  saveLibrary(library: MusicLibrary): Promise<MusicLibrary>;
  loadLibraryState(): Promise<LibrarySnapshot>;
  playlistBindingsStatus(): Promise<PlaylistBindingsState>;
  listBindingSources(provider: BindingProvider, force?: boolean): Promise<{
    items: { id: string; name: string; count?: number; accountId?: string }[]; error?: string; accountId?: string;
  }>;
  bindPlaylistSource(input: { playlistId: string; provider: BindingProvider; source: string; expectedQQAccount?: string;
    expectedDouyinAccount?: string }): Promise<PlaylistBindingsState>;
  removePlaylistBinding(id: string): Promise<PlaylistBindingsState>;
  syncPlaylistBindings(playlistId: string): Promise<PlaylistBindingsState>;
  refreshOpenedPlaylistBindings(playlistId: string): Promise<void>;
  syncPlaylistBinding(id: string): Promise<PlaylistBindingsState>;
  onPlaylistBindingsChanged(callback: (state: PlaylistBindingsState) => void): () => void;
  saveLibraryState(library: MusicLibrary, base: MusicLibrary | null): Promise<LibrarySnapshot>;
  appendLibraryTracks(id: string, tracks: VideoTrack[]): Promise<{ snapshot: LibrarySnapshot; added: number; skipped: number }>;
  moveLibraryTracks(source: string, target: string, urls: string[]): Promise<LibrarySnapshot>;
  openSongPage(url: string): Promise<void>;
  onLibraryChanged(callback: (snapshot: LibrarySnapshot) => void): () => void;
  librarySyncStatus(): Promise<LibrarySyncStatus>;
  baiduDriveStatus(): Promise<BaiduDriveStatus>;
  configureBaiduDrive(config: { clientId: string; appName: string }): Promise<BaiduDriveStatus>;
  loginBaiduDrive(): Promise<BaiduDriveStatus>;
  enableBaiduDrive(): Promise<LibrarySyncStatus>;
  logoutBaiduDrive(): Promise<BaiduDriveStatus>;
  onBaiduDriveStatus(callback: (state: BaiduDriveStatus) => void): () => void;
  chooseLibrarySyncDirectory(): Promise<LibrarySyncStatus | null>;
  setLibrarySyncEnabled(enabled: boolean): Promise<LibrarySyncStatus>;
  setSyncCategory(category: SyncCategory, enabled: boolean): Promise<LibrarySyncStatus>;
  setSettingsSyncEnabled(enabled: boolean): Promise<LibrarySyncStatus>;
  syncLibrary(): Promise<LibrarySyncStatus>;
  openLibrarySyncDirectory(): Promise<void>;
  exportLibrary(): Promise<boolean>;
  importLibrary(): Promise<boolean>;
  onLibrarySyncStatus(callback: (state: LibrarySyncStatus) => void): () => void;
  loadWorkspace(): Promise<WorkspaceState>;
  loadSongTrims(): Promise<Record<string, SongTrim>>;
  saveSongTrim(input: { url: string; alias?: string; duration: number; trim: SongTrim | null }): Promise<Record<string, SongTrim>>;
  prepareSongTrimAudio(id: string, track: VideoTrack): Promise<string>;
  exportSongTrimAudio(input: { id: string; start: number; end: number; format: DownloadFormat }): Promise<string | null>;
  releaseSongTrimAudio(id: string): Promise<void>;
  onSongTrimsChanged(callback: (trims: Record<string, SongTrim>) => void): () => void;
  loadAccompaniments(): Promise<Record<string, Accompaniment>>;
  saveAccompaniment(input: { track: VideoTrack; source: AccompanimentSelection }): Promise<boolean>;
  onAccompanimentsChanged(callback: (value: Record<string, Accompaniment>) => void): () => void;
  readListeningStats(days: ListeningStatsPeriod): Promise<ListeningStats>;
  loadPlaylistPlayCounts(): Promise<[id: string, plays: number][]>;
  onPlaylistPlay(callback: (id: string, plays: number) => void): () => void;
  loadPlaybackHistory(): Promise<VideoTrack[]>;
  onPlaybackHistoryChanged(callback: (tracks: VideoTrack[]) => void): () => void;
  onWorkspaceSynced(callback: (state: PortablePlayback) => void): () => void;
  saveWorkspace(state: WorkspaceState): Promise<WorkspaceState>;
  saveWorkspaceView(view: WorkspaceView): Promise<void>;
  videoMetadata(url: string): Promise<VideoTrack | null>;
  checkVideo(url: string): Promise<VideoAvailability>;
  checkNeteaseTracks(tracks: Pick<VideoTrack, 'url'>[]): Promise<NeteaseTrackAvailability[]>;
  neteaseCleanupPlaylist(target: { account: string; id: string }): Promise<string[]>;
  videoComments(input: VideoCommentsRequest): Promise<VideoCommentsPage>;
  douyinComments(input: DouyinCommentsRequest): Promise<VideoCommentsPage>;
  openDouyinVideo(url: string): Promise<void>;
  openDouyinComments(url: string): Promise<void>;
  douyinAccount(): Promise<AccountState>;
  douyinLogin(): Promise<AccountState>;
  douyinLogout(): Promise<AccountState | null>;
  onDouyinAccountChanged(callback: () => void): () => void;
  onPresentation(callback: (mode: Presentation) => void): () => void;
  armCapture(): Promise<boolean>;
  disarmCapture(): Promise<void>;
  armMicrophone(): Promise<void>;
  disarmMicrophone(): Promise<void>;
  recordingGuard(dirty: boolean): void;
  saveRecording(bytes: Uint8Array, title: string): Promise<string | null>;
  revealAudio(track: VideoTrack): Promise<void>;
  hasRevealAudio(track: VideoTrack): Promise<boolean>;
  downloadAudio(input: { format: DownloadFormat; id: string; url: string; title: string }): Promise<{ canceled: boolean; filePath?: string }>;
  listDownloadedAudio(): Promise<string[]>;
  listDownloadedAudio(details: true): Promise<{ urls: string[]; videoUrls: string[] }>;
  openDownloadsFolder(): Promise<void>;
  downloadsDirectory(): Promise<string>;
  chooseDownloadsDirectory(): Promise<string | null>;
  onDownloadedAudioChanged(callback: () => void): () => void;
  cancelAudioDownload(id: string): Promise<void>;
  onAudioDownloadProgress(callback: (state: AudioDownloadProgress) => void): () => void;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  onWindowState(callback: (maximized: boolean) => void): () => void;
  updateTaskbar(state: TaskbarState): void;
  updateTaskbarTime(sourceKey: string, time: number): void;
  onTaskbarPlaylistWidget(callback: (open: boolean) => void): () => void;
  onProgressLevels(callback: (sourceKey: string, levels: number[]) => void): () => void;
  onTaskbarAction(callback: (action: TaskbarAction) => void): () => void;
  onTaskbarRequest(callback: (request: TaskbarRequest) => Promise<boolean>): () => void;
  onState(callback: (state: SourceState) => void): () => void;
  onEnded(callback: (state: SourceCompletion) => void): () => void;
  onReset(callback: () => void): () => void;
}
declare global {
  interface Window { shengban?: DesktopBridge; kilikiliTaskbar?: TaskbarPopupBridge; kilikiliDesktopLyrics?: DesktopLyricsBridge; }
}
