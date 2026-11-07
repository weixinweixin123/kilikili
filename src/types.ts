import type { MusicLibrary, VideoTrack } from '../shared/library.mjs';
import type { ListeningQueue } from '../shared/listening.mjs';

export interface WorkspaceState {
  version: number;
  mode: 'karaoke' | 'listen';
  listenPage: 'playlist' | 'video' | 'netease';
  selectedPlaylistId: string;
  playMode: 'order' | 'loop' | 'single' | 'shuffle';
  queue: ListeningQueue | null;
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
  paused?: boolean;
  ended?: boolean;
  volume?: number;
  muted?: boolean;
  rate?: number;
  url?: string;
  error?: string;
  cover?: string;
  requestId?: string;
  navigation?: number;
  requestedUrl?: string;
  resolvedUrl?: string;
  cached?: boolean;
  downloaded?: boolean;
}

export interface AudioCacheStats { bytes: number; count: number; limitBytes: number; active: string; }
export interface NeteaseProfile { id: string; name: string; avatar: string; }
export interface NeteaseCollection { id: string; name: string; cover: string; count: number; owner: string; }
export interface NeteaseSongs { tracks: VideoTrack[]; page: number; total: number; hasMore: boolean; }
export interface NeteasePlaylist extends NeteaseSongs { id: string; name: string; cover: string; }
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
export interface AudioDownloadProgress {
  id: string;
  phase: 'resolving' | 'downloading' | 'saving';
  received: number;
  total: number;
}
export type Presentation = 'page' | 'stage' | 'screen';
export type Theme = 'light' | 'dark';
export type WebTheme = 'app' | Theme;
export type TaskbarAction = 'previous' | 'toggle' | 'next';
export interface TaskbarRequest {
  id: string;
  action: TaskbarAction | 'seek' | 'volume' | 'mute';
  value?: number | boolean;
  sourceKey?: string;
}
export interface TaskbarState {
  title: string;
  cover?: string;
  playing: boolean;
  available: boolean;
  canPrevious: boolean;
  canNext: boolean;
  locked: boolean;
  artist?: string;
  time?: number;
  duration?: number;
  volume?: number;
  muted?: boolean;
  audioReady?: boolean;
  sourceKey?: string;
}
export interface TaskbarPopupState extends TaskbarState { theme: Theme; }
export interface TaskbarPopupBridge {
  snapshot(): Promise<TaskbarPopupState>;
  request(input: Omit<TaskbarRequest, 'id'>): Promise<boolean>;
  interacting(value: boolean): void;
  hide(): void;
  openMain(): void;
  onState(callback: (state: TaskbarPopupState) => void): () => void;
}

export interface DesktopBridge {
  initialTheme: Theme;
  loadTheme(): Promise<Theme>;
  saveTheme(theme: Theme): Promise<Theme>;
  loadFontScale(): Promise<number>;
  saveFontScale(value: number): Promise<number>;
  loadPageScale(): Promise<number>;
  savePageScale(value: number): Promise<number>;
  loadWebTheme(): Promise<WebTheme>;
  saveWebTheme(value: WebTheme): Promise<WebTheme>;
  open(query: string, accompaniment: boolean, requestId?: string): Promise<boolean>;
  openListening(track: VideoTrack, requestId: string, showVideo: boolean): Promise<boolean>;
  openNetease(track: VideoTrack, requestId: string): Promise<boolean>;
  neteaseAccount(): Promise<{ profile: NeteaseProfile | null }>;
  neteaseLoginStart(): Promise<{ image: string } | null>;
  neteaseLoginCheck(): Promise<{ status: 'expired' | 'waiting' | 'scanned' | 'authorized'; profile?: NeteaseProfile | null }>;
  neteaseLoginCancel(): Promise<void>;
  neteaseLogout(): Promise<{ profile: null }>;
  neteasePlaylists(page?: number): Promise<{ items: NeteaseCollection[]; page: number; hasMore: boolean }>;
  neteaseSearch(query: string, page?: number): Promise<NeteaseSongs>;
  neteasePlaylist(input: string, page?: number, all?: boolean): Promise<NeteasePlaylist>;
  ensureVideo(): Promise<boolean>;
  planAudioCache(urls: string[]): Promise<void>;
  audioCacheStats(): Promise<AudioCacheStats>;
  clearAudioCache(): Promise<AudioCacheStats>;
  openLocal(path: string, title: string, identity: string, requestId?: string): Promise<boolean>;
  importAudio(): Promise<VideoTrack[]>;
  browse(query: string): Promise<boolean>;
  setMode(mode: 'karaoke' | 'listen'): Promise<void>;
  onBrowserState(callback: (state: BrowserState) => void): () => void;
  onVideoSelected(callback: (url: string) => void): () => void;
  layout(bounds: { x: number; y: number; width: number; height: number }, visible: boolean): void;
  back(): Promise<void>;
  reload(): Promise<void>;
  control(action: 'toggle' | 'play' | 'restart' | 'pause' | 'seek' | 'volume' | 'loop', value?: number | boolean, requestId?: string): Promise<boolean>;
  presentation(mode: Presentation, revealPlayback?: boolean): Promise<Presentation>;
  loadRecent(): Promise<RecentTrack[] | null>;
  saveRecent(tracks: RecentTrack[]): Promise<RecentTrack[]>;
  loadAudioSettings(): Promise<AudioSettings>;
  saveAudioSettings(settings: AudioSettings): Promise<AudioSettings>;
  loadLibrary(): Promise<MusicLibrary | null>;
  saveLibrary(library: MusicLibrary): Promise<MusicLibrary>;
  loadWorkspace(): Promise<WorkspaceState>;
  saveWorkspace(state: WorkspaceState): Promise<WorkspaceState>;
  videoMetadata(url: string): Promise<VideoTrack | null>;
  checkVideo(url: string): Promise<VideoAvailability>;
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
  onDownloadedAudioChanged(callback: () => void): () => void;
  cancelAudioDownload(id: string): Promise<void>;
  onAudioDownloadProgress(callback: (state: AudioDownloadProgress) => void): () => void;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  onWindowState(callback: (maximized: boolean) => void): () => void;
  updateTaskbar(state: TaskbarState): void;
  onTaskbarAction(callback: (action: TaskbarAction) => void): () => void;
  onTaskbarRequest(callback: (request: TaskbarRequest) => Promise<boolean>): () => void;
  onState(callback: (state: SourceState) => void): () => void;
  onEnded(callback: (state: SourceCompletion) => void): () => void;
  onReset(callback: () => void): () => void;
}
declare global {
  interface Window { shengban?: DesktopBridge; kilikiliTaskbar?: TaskbarPopupBridge; }
}
