import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { CoverWash } from './CoverWash';
import type { ReactNode } from 'react';
import { Clock3, Music2, Play } from 'lucide-react';
import { formatTime } from '../shared/bilibili.mjs';

const compactPlayCount = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });

export function PlaylistCoverPlayCount({ plays }: { plays: number }) {
  const label = `累计播放 ${plays.toLocaleString('zh-CN')} 次`;
  return <span className="playlist-cover-plays" title={label}>
    <Play size={9} fill="currentColor" strokeWidth={0} aria-hidden="true" />
    <span aria-hidden="true">{plays < 10000 ? plays : compactPlayCount.format(plays)}</span>
    <span className="visually-hidden">{label}</span>
  </span>;
}

const defaultSleeve = `${import.meta.env.BASE_URL}assets/afterglow.webp`;
type Backdrop = { cover?: string; history?: boolean };
const PlaylistBackdrop = createContext<((value: Backdrop | null) => void) | null>(null);

// One background stays mounted across playlist and lyric changes. The lyric
// target can be a different song from the one playing in the transport.
export function ListeningSurface({ active, lyrics, glow, children }: {
  active: boolean; lyrics: { cover?: string } | null; glow: boolean; children: ReactNode;
}) {
  const [playlist, setPlaylist] = useState<Backdrop | null>(null);
  const source = lyrics ?? playlist;
  return <PlaylistBackdrop.Provider value={setPlaylist}>
    {active && <div className="listen-backdrop" aria-hidden="true">
      {glow && source && <div className={lyrics ? 'lyrics-ambient' : 'album-ambient'}
        data-history={!lyrics && playlist?.history} data-artwork={!!source.cover}>
        <CoverWash cover={source.cover || defaultSleeve} fallback={defaultSleeve} />
      </div>}
    </div>}
    {children}
  </PlaylistBackdrop.Provider>;
}

function playlistDuration(seconds: number) {
  if (seconds < 3600) return formatTime(seconds);
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`;
}

export function TrackArtwork({ cover }: { cover?: string }) {
  const [failed, setFailed] = useState<string>();
  if (cover && cover !== failed) {
    return <img draggable={false} src={cover} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(cover)} />;
  }
  return <span className="track-disc" aria-hidden="true" />;
}

export function PlaylistSummary({ title, cover, plays, count, duration, history, pending }: {
  title: string; cover?: string; plays?: number; count?: number; duration?: number; history?: boolean; pending?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const artwork = cover && cover !== failed ? cover : undefined;
  const setBackdrop = useContext(PlaylistBackdrop);
  useLayoutEffect(() => {
    setBackdrop?.({ cover: artwork, history });
    return () => setBackdrop?.(null);
  }, [setBackdrop, artwork, history]);
  return <header className="playlist-header playlist-summary album-header" data-history={history} data-artwork={!!artwork}>
    <div className="album-sleeve">
      <div className="playlist-cover">
        <img key={artwork || defaultSleeve} src={artwork || defaultSleeve} alt="" referrerPolicy="no-referrer" draggable={false}
          onError={() => { if (artwork) setFailed(artwork); }} />
        {plays !== undefined && <PlaylistCoverPlayCount plays={plays} />}
      </div>
    </div>
    <div className="playlist-heading">
      <h1 key={title} title={title}>{title}</h1>
      <p>{pending ? '正在读取' : count !== undefined && <span><Music2 size={14} />{count.toLocaleString('zh-CN')} 首歌曲</span>}
        {!!duration && <span><Clock3 size={14} />{playlistDuration(duration)}</span>}
      </p>
    </div>
  </header>;
}

export const PlaylistIconButtons = createContext(false);

export function PlaylistAction({ label, primary, disabled, onClick, children }: {
  label: string; primary?: boolean; disabled?: boolean; onClick?(): void; children: ReactNode;
}) {
  const iconOnly = useContext(PlaylistIconButtons);
  return <button type="button" className={`${iconOnly ? 'icon-button' : 'command'}${primary ? ' primary' : ''}`}
    title={label} aria-label={label} disabled={disabled} onClick={onClick}>
    {children}{!iconOnly && <span className="playlist-action-label">{label}</span>}
  </button>;
}
