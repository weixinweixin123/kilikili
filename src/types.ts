import type { MusicLibrary, VideoTrack } from '../shared/library.mjs';
import type { ListeningQueue, PlaylistOrigin } from '../shared/listening.mjs';
import type { SongTrim } from '../shared/song-trim.mjs';

export type ListeningStatsPeriod = 7 | 30 | 0;
export interface ListeningStatsRow { id: string; name: string; artist?: string; ms: number; plays: number; }
export interface ListeningStats { tracks: ListeningStatsRow[]; playlists: ListeningStatsRow[]; }

export interface LibrarySnapshot { library: MusicLibrary | null; revision: number; }
export type BindingProvider = 'netease' | 'bilibili';
export interface PlaylistBinding {
  id: string; playlistId: string; provider: BindingProvider; sourceId: string; name: string;
  lastCheckedAt: number; added: number; unavailable: number; error: string;
}
export interface PlaylistBindingsState { busy: boolean; bindings: PlaylistBinding[]; }
export interface LibrarySyncStatus {
  enabled: boolean;
  backend: 'folder' | 'baidu';
  settingsEnabled: boolean;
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
  listenPage: 'playlist' | 'video' | 'netease' | 'stats';
  selectedPlaylistId: string;
  playMode: PlayMode;
  queue: ListeningQueue | null;
  playback: { track: VideoTrack; time: number } | null;
  recentPlaylistIds: string[];
}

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
  volume?: number;
  muted?: boolean;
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
}

export interface AudioCacheStats { bytes: number; count: number; limitBytes: number; active: string; }
export interface NeteaseLocalStatus {
  enabled: boolean; scanning: boolean; directories: string[]; count: number;
  ncmCount: number; encrypted: number; errors: number; truncated: boolean; scannedAt: number; error: string;
}
export interface NeteaseProfile { id: string; name: string; avatar: string; }
export interface AccountState { profile: NeteaseProfile | null; }
export interface NeteaseCollection { id: string; name: string; cover: string; count: number; owner: string; creatorId?: string; canManage?: boolean; }
export interface NeteaseSongs { tracks: VideoTrack[]; page: number; total: number; hasMore: boolean; }
export interface NeteasePlaylist extends NeteaseSongs { id: string; name: string; cover: string; creatorId?: string; canManage?: boolean; }
export interface NeteaseMutation { account: string; id: string; operation: string; warning?: string; }
export type NeteaseMetadataUpdate = { account: string; kind: 'playlist'; result: NeteasePlaylist }
  | { account: string; kind: 'invalidated'; id: string; ids?: string[]; deleted?: boolean; created?: NeteaseCollection; renamed?: string }
  | { account: string; kind: 'directory'; pages: { items: NeteaseCollection[]; page: number; hasMore: boolean }[] };
export interface NeteaseLyrics { original: string; translation: string; romanized: string; instrumental: boolean; }
export interface RecentTrack { title: string; url: string; }
export interface SourceCompletion { requestId: string; url: string; }
export interface BrowserState { active: boolean; loading?: boolean; url?: string; error?: string; }
export interface AudioSettings { volume: number; muted: boolean; volumeLeveling: boolean; pauseOnLeaveVideo: boolean; }
export interface VideoComment {
  id: string;
  author: string;
  avatar: string;
  message: string;
  created: number;
  likes: number;
  replyCount: number;
  emotes: { text: string; url: string }[];
  replies: VideoComment[];
  pinned: boolean;
}
export interface VideoCommentsPage { items: VideoComment[]; page: number; total: number; hasMore: boolean; nextCursor?: number; }
export interface VideoCommentsRequest { url: string; sort: 'hot' | 'new'; page: number; root?: string; cursor?: number; refresh?: boolean; }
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
export type TrackOpenResult = boolean | { unavailable: true; message: string };
export interface AudioDownloadProgress {
  id: string;
  phase: 'resolving' | 'downloading' | 'saving';
  received: number;
  total: number;
}
export type Presentation = 'page' | 'stage' | 'screen';
export type Theme = 'light' | 'dark';
export type WebTheme = 'app' | Theme;
export type TaskbarPopupTheme = 'system' | 'app' | Theme;
export type PlaylistDisplayMode = 'list' | 'tile' | 'minimal';
export interface PlaylistDisplay { local: PlaylistDisplayMode; netease: PlaylistDisplayMode; }
export interface TrackIndicators { source: boolean; download: boolean; }
export type TrackHoverStyle = 'highlight' | 'glide' | 'sweep' | 'bounce' | 'off';
export interface PopupTiming { enabled: boolean; showDelay: number; hideDelay: number; }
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
  theme: Theme; fontScale: number; fontFamily: string; pageScale: number; webTheme: WebTheme;
  popupTiming: PopupTiming; playlistDisplay: PlaylistDisplay; trackIndicators: TrackIndicators;
  selectOnTrackLocate: boolean; reorderAnimation: boolean; neteaseRefreshMinutes: number;
  globalShortcuts: GlobalShortcutSettings; shortcutStatus?: GlobalShortcutStatus;
  volumeLeveling: boolean; pauseOnLeaveVideo: boolean;
}
export interface StartupSettings extends Pick<SyncedSettings, 'theme' | 'fontScale' | 'fontFamily' | 'pageScale' |
  'webTheme' | 'playlistDisplay' | 'trackIndicators' | 'selectOnTrackLocate' | 'reorderAnimation'> {
  playlistIconButtons: boolean;
  neteaseFullPlaylist: boolean;
  shufflePlaylistTracks: boolean;
  trackHoverStyle: TrackHoverStyle;
  recentPlaylistsFirst: boolean;
  skipUnavailable: boolean;
  wheelControls: boolean;
}
export interface TaskbarRequest {
  id: string;
  action: TaskbarAction | 'seek' | 'volume' | 'mute' | 'collect' | 'playMode' | 'playlist';
  value?: number | boolean | string;
  sourceKey?: string;
}
export interface TaskbarPlaylist { id: string; name: string; count: number; }
export interface TaskbarState {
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
  theme: Theme; fontFamily?: string; wheelControls: boolean; detached: boolean; widget: TaskbarPopupWidget; visible: boolean;
  spectrumSourceKey?: string;
}
export interface TaskbarPopupBridge {
  snapshot(): Promise<TaskbarPopupState>;
  request(input: Omit<TaskbarRequest, 'id'>): Promise<boolean>;
  setDetached(value: boolean): Promise<boolean>;
  setWidget(value: TaskbarPopupWidget): Promise<boolean>;
  loadLyrics(sourceKey: string, songId: string): Promise<NeteaseLyrics>;
  startSpectrum(sourceKey: string, id: number): Promise<boolean>;
  interacting(value: boolean): void;
  hide(): void;
  openMain(): void;
  closeApp(): void;
  onState(callback: (state: TaskbarPopupState) => void): () => void;
}

export interface AppUpdateStatus {
  version: string;
  phase: 'unsupported' | 'unconfigured' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'installing';
  configured: boolean;
  latestVersion: string;
  progress: number;
  error: string;
}

export interface DesktopBridge {
  loadStartupSettings(): Promise<StartupSettings>;
  loadSyncedSettings(): Promise<SyncedSettings>;
  appUpdateStatus(): Promise<AppUpdateStatus>;
  configureAppUpdates(token: string): Promise<AppUpdateStatus>;
  clearAppUpdates(): Promise<AppUpdateStatus>;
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
  loadFontFamily(): Promise<string>;
  saveFontFamily(value: string): Promise<string>;
  loadPlaylistDisplay(): Promise<PlaylistDisplay>;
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
  loadRecentPlaylistsFirst(): Promise<boolean>;
  saveRecentPlaylistsFirst(value: boolean): Promise<boolean>;
  loadSkipUnavailable(): Promise<boolean>;
  saveSkipUnavailable(value: boolean): Promise<boolean>;
  loadWheelControls(): Promise<boolean>;
  saveWheelControls(value: boolean): Promise<boolean>;
  loadNeteaseRefreshMinutes(): Promise<number>;
  saveNeteaseRefreshMinutes(value: number): Promise<number>;
  saveTrackIndicators(value: TrackIndicators, base?: TrackIndicators): Promise<TrackIndicators>;
  loadPageScale(): Promise<number>;
  savePageScale(value: number): Promise<number>;
  loadWebTheme(): Promise<WebTheme>;
  saveWebTheme(value: WebTheme): Promise<WebTheme>;
  loadPopupTiming(): Promise<PopupTiming>;
  loadTaskbarPopupTheme(): Promise<TaskbarPopupTheme>;
  saveTaskbarPopupTheme(value: TaskbarPopupTheme): Promise<TaskbarPopupTheme>;
  loadTaskbarHiddenPlaylists(): Promise<string[]>;
  saveTaskbarHiddenPlaylists(ids: string[]): Promise<string[]>;
  savePopupTiming(value: PopupTiming, base?: PopupTiming): Promise<PopupTiming>;
  loadGlobalShortcuts(): Promise<GlobalShortcutStatus>;
  saveGlobalShortcuts(value: GlobalShortcutSettings): Promise<GlobalShortcutStatus>;
  setGlobalShortcutRecording(value: boolean): Promise<GlobalShortcutStatus>;
  onGlobalShortcutAction(callback: (action: GlobalShortcutAction) => void): () => void;
  open(query: string, accompaniment: boolean, requestId?: string): Promise<boolean>;
  openListening(track: VideoTrack, requestId: string, showVideo: boolean, origin?: PlaylistOrigin | null): Promise<boolean>;
  openNetease(track: VideoTrack, requestId: string, origin?: PlaylistOrigin | null): Promise<TrackOpenResult>;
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
  onNeteaseVisibilityChanged(callback: (value: { id: string; selected: string[] }) => void): () => void;
  neteaseLocalStatus(): Promise<NeteaseLocalStatus>;
  setNeteaseLocalEnabled(enabled: boolean): Promise<NeteaseLocalStatus>;
  scanNeteaseLocal(): Promise<NeteaseLocalStatus>;
  addNeteaseLocalDirectory(): Promise<NeteaseLocalStatus>;
  removeNeteaseLocalDirectory(directory: string): Promise<NeteaseLocalStatus>;
  openNeteaseLocalDirectory(directory: string): Promise<void>;
  neteaseSearch(query: string, page?: number): Promise<NeteaseSongs>;
  beginRecognition(mode: 'system' | 'microphone'): Promise<string>;
  cancelRecognition(id: string): Promise<void>;
  recognizeSong(id: string, samples: ArrayBuffer): Promise<VideoTrack[]>;
  neteasePlaylist(input: string, page?: number, all?: boolean, force?: boolean): Promise<NeteasePlaylist>;
  neteaseChangeTracks(input: { account: string; id: string; operation: 'add' | 'del'; urls: string[] }):
    Promise<{ account: string; id: string; operation: 'add' | 'del'; count: number }>;
  neteaseManagePlaylist(input: { account: string; operation: 'create' | 'rename' | 'delete'; id?: string; name?: string }): Promise<NeteaseMutation>;
  neteaseMoveTracks(input: { account: string; source: string; target: string; urls: string[] }): Promise<NeteaseMutation>;
  neteaseReorderTracks(input: { account: string; id: string; url: string; direction?: number; target?: string; after?: boolean }): Promise<NeteaseMutation>;
  neteaseLyrics(url: string, refresh?: boolean): Promise<NeteaseLyrics>;
  copyLyrics(text: string): Promise<void>;
  neteaseComments(input: VideoCommentsRequest): Promise<VideoCommentsPage>;
  ensureVideo(): Promise<boolean>;
  planAudioCache(urls: string[]): Promise<void>;
  audioCacheStats(): Promise<AudioCacheStats>;
  setAudioCacheLimit(limitMb: number): Promise<AudioCacheStats>;
  clearAudioCache(): Promise<AudioCacheStats>;
  openLocal(path: string, title: string, identity: string, requestId?: string, origin?: PlaylistOrigin | null): Promise<boolean>;
  importAudio(): Promise<VideoTrack[]>;
  browse(query: string): Promise<boolean>;
  setMode(mode: 'karaoke' | 'listen'): Promise<void>;
  onBrowserState(callback: (state: BrowserState) => void): () => void;
  onVideoSelected(callback: (url: string) => void): () => void;
  layout(bounds: { x: number; y: number; width: number; height: number }, visible: boolean, menuOverVideo?: boolean): void;
  back(): Promise<void>;
  reload(): Promise<void>;
  control(action: 'toggle' | 'play' | 'restart' | 'pause' | 'seek' | 'volume' | 'loop' | 'rate', value?: number | boolean, requestId?: string): Promise<boolean>;
  presentation(mode: Presentation, revealPlayback?: boolean): Promise<Presentation>;
  lyricsPresentation(mode: Presentation): Promise<Presentation>;
  onLyricsPresentation(callback: (mode: Presentation) => void): () => void;
  loadRecent(): Promise<RecentTrack[] | null>;
  saveRecent(tracks: RecentTrack[]): Promise<RecentTrack[]>;
  loadAudioSettings(): Promise<AudioSettings>;
  saveAudioSettings(settings: Partial<AudioSettings>): Promise<AudioSettings>;
  loadLibrary(): Promise<MusicLibrary | null>;
  saveLibrary(library: MusicLibrary): Promise<MusicLibrary>;
  loadLibraryState(): Promise<LibrarySnapshot>;
  playlistBindingsStatus(): Promise<PlaylistBindingsState>;
  listBindingSources(provider: BindingProvider): Promise<{ id: string; name: string; count: number }[]>;
  bindPlaylistSource(input: { playlistId: string; provider: BindingProvider; source: string }): Promise<PlaylistBindingsState>;
  removePlaylistBinding(id: string): Promise<PlaylistBindingsState>;
  syncPlaylistBindings(playlistId: string): Promise<PlaylistBindingsState>;
  onPlaylistBindingsChanged(callback: (state: PlaylistBindingsState) => void): () => void;
  saveLibraryState(library: MusicLibrary, base: MusicLibrary | null): Promise<LibrarySnapshot>;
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
  setSettingsSyncEnabled(enabled: boolean): Promise<LibrarySyncStatus>;
  syncLibrary(): Promise<LibrarySyncStatus>;
  openLibrarySyncDirectory(): Promise<void>;
  exportLibrary(): Promise<boolean>;
  importLibrary(): Promise<boolean>;
  onLibrarySyncStatus(callback: (state: LibrarySyncStatus) => void): () => void;
  loadWorkspace(): Promise<WorkspaceState>;
  loadSongTrims(): Promise<Record<string, SongTrim>>;
  saveSongTrim(input: { url: string; alias?: string; duration: number; trim: SongTrim | null }): Promise<Record<string, SongTrim>>;
  onSongTrimsChanged(callback: (trims: Record<string, SongTrim>) => void): () => void;
  readListeningStats(days: ListeningStatsPeriod): Promise<ListeningStats>;
  loadPlaylistPlayCounts(): Promise<[id: string, plays: number][]>;
  onPlaylistPlay(callback: (id: string, plays: number) => void): () => void;
  loadPlaybackHistory(): Promise<VideoTrack[]>;
  onPlaybackHistoryChanged(callback: (tracks: VideoTrack[]) => void): () => void;
  saveWorkspace(state: WorkspaceState): Promise<WorkspaceState>;
  videoMetadata(url: string): Promise<VideoTrack | null>;
  checkVideo(url: string): Promise<VideoAvailability>;
  checkNeteaseTracks(tracks: Pick<VideoTrack, 'url'>[]): Promise<NeteaseTrackAvailability[]>;
  neteaseCleanupPlaylist(target: { account: string; id: string }): Promise<string[]>;
  videoComments(input: VideoCommentsRequest): Promise<VideoCommentsPage>;
  onPresentation(callback: (mode: Presentation) => void): () => void;
  armCapture(): Promise<boolean>;
  disarmCapture(): Promise<void>;
  armMicrophone(): Promise<void>;
  disarmMicrophone(): Promise<void>;
  recordingGuard(dirty: boolean): void;
  saveRecording(bytes: Uint8Array, title: string): Promise<string | null>;
  downloadAudio(input: { id: string; url: string; title: string }): Promise<{ canceled: boolean; filePath?: string }>;
  listDownloadedAudio(): Promise<string[]>;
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
  onTaskbarPlaylistWidget(callback: (open: boolean) => void): () => void;
  onTaskbarAction(callback: (action: TaskbarAction) => void): () => void;
  onTaskbarRequest(callback: (request: TaskbarRequest) => Promise<boolean>): () => void;
  onState(callback: (state: SourceState) => void): () => void;
  onEnded(callback: (state: SourceCompletion) => void): () => void;
  onReset(callback: () => void): () => void;
}
declare global {
  interface Window { shengban?: DesktopBridge; kilikiliTaskbar?: TaskbarPopupBridge; }
}
