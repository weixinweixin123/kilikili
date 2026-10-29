import type { MusicLibrary, VideoTrack } from '../shared/library.mjs';
import type { ListeningQueue } from '../shared/listening.mjs';

export interface WorkspaceState {
  version: number;
  mode: 'karaoke' | 'listen';
  listenPage: 'playlist' | 'video';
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
}

export interface RecentTrack { title: string; url: string; }
export interface SourceCompletion { requestId: string; url: string; }
export interface BrowserState { active: boolean; loading?: boolean; url?: string; error?: string; }
export interface AudioSettings { volume: number; muted: boolean; }
export interface VideoAvailability {
  status: 'valid' | 'invalid' | 'unknown';
  reason: 'available' | 'not-found' | 'missing-part' | 'network' | 'restricted' | 'unverified' | 'rate-limited';
}
export interface AudioDownloadProgress {
  id: string;
  phase: 'resolving' | 'choosing' | 'downloading' | 'saving';
  received: number;
  total: number;
}
export type Presentation = 'page' | 'stage' | 'screen';
export type Theme = 'light' | 'dark';
export type TaskbarAction = 'previous' | 'toggle' | 'next';
export interface TaskbarState {
  title: string;
  cover?: string;
  playing: boolean;
  available: boolean;
  canPrevious: boolean;
  canNext: boolean;
  locked: boolean;
}

export interface DesktopBridge {
  initialTheme: Theme;
  loadTheme(): Promise<Theme>;
  saveTheme(theme: Theme): Promise<Theme>;
  open(query: string, accompaniment: boolean, requestId?: string): Promise<boolean>;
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
  onPresentation(callback: (mode: Presentation) => void): () => void;
  armCapture(): Promise<boolean>;
  disarmCapture(): Promise<void>;
  armMicrophone(): Promise<void>;
  disarmMicrophone(): Promise<void>;
  recordingGuard(dirty: boolean): void;
  saveRecording(bytes: Uint8Array, title: string): Promise<string | null>;
  downloadAudio(input: { id: string; url: string; title: string }): Promise<{ canceled: boolean; filePath?: string }>;
  cancelAudioDownload(id: string): Promise<void>;
  onAudioDownloadProgress(callback: (state: AudioDownloadProgress) => void): () => void;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  onWindowState(callback: (maximized: boolean) => void): () => void;
  updateTaskbar(state: TaskbarState): void;
  onTaskbarAction(callback: (action: TaskbarAction) => void): () => void;
  onState(callback: (state: SourceState) => void): () => void;
  onEnded(callback: (state: SourceCompletion) => void): () => void;
  onReset(callback: () => void): () => void;
}
declare global {
  interface Window { shengban?: DesktopBridge; }
}
