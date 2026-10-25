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

export interface LyricRecord {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  syncedLyrics: string;
  confident?: boolean;
  score?: number;
}

export interface RecentTrack { title: string; url: string; }

export interface DesktopBridge {
  open(query: string, accompaniment: boolean): Promise<boolean>;
  layout(bounds: { x: number; y: number; width: number; height: number }, visible: boolean): void;
  back(): Promise<void>;
  reload(): Promise<void>;
  control(action: 'toggle' | 'seek' | 'volume' | 'loop', value?: number | boolean): Promise<boolean>;
  armCapture(): Promise<boolean>;
  disarmCapture(): Promise<void>;
  searchLyrics(query: string, duration: number): Promise<LyricRecord[]>;
  onState(callback: (state: SourceState) => void): () => void;
  onReset(callback: () => void): () => void;
}

declare global {
  interface Window { shengban?: DesktopBridge; }
}
