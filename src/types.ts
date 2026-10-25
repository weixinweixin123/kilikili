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
}

export interface RecentTrack { title: string; url: string; }
export interface AudioSettings { volume: number; muted: boolean; }
export type Presentation = 'page' | 'stage' | 'screen';

export interface DesktopBridge {
  open(query: string, accompaniment: boolean): Promise<boolean>;
  layout(bounds: { x: number; y: number; width: number; height: number }, visible: boolean): void;
  back(): Promise<void>;
  reload(): Promise<void>;
  control(action: 'toggle' | 'play' | 'pause' | 'seek' | 'volume' | 'loop', value?: number | boolean): Promise<boolean>;
  presentation(mode: Presentation): Promise<Presentation>;
  loadRecent(): Promise<RecentTrack[] | null>;
  saveRecent(tracks: RecentTrack[]): Promise<RecentTrack[]>;
  loadAudioSettings(): Promise<AudioSettings>;
  saveAudioSettings(settings: AudioSettings): Promise<AudioSettings>;
  onPresentation(callback: (mode: Presentation) => void): () => void;
  armCapture(): Promise<boolean>;
  disarmCapture(): Promise<void>;
  armMicrophone(): Promise<void>;
  disarmMicrophone(): Promise<void>;
  recordingGuard(dirty: boolean): void;
  saveRecording(bytes: Uint8Array, title: string): Promise<string | null>;
  onState(callback: (state: SourceState) => void): () => void;
  onReset(callback: () => void): () => void;
}

declare global {
  interface Window { shengban?: DesktopBridge; }
}
