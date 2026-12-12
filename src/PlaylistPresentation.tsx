import { createContext, useContext, useState } from 'react';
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
  return <header className="playlist-header playlist-summary album-header" data-history={history} data-artwork={!!artwork}>
    <div className="album-ambient" aria-hidden="true">
      <img src={artwork || defaultSleeve} alt="" referrerPolicy="no-referrer" draggable={false} />
    </div>
    <div className="album-sleeve">
      <div className="playlist-cover">
        <img src={artwork || defaultSleeve} alt="" referrerPolicy="no-referrer" draggable={false}
          onError={() => { if (artwork) setFailed(artwork); }} />
        {plays !== undefined && <PlaylistCoverPlayCount plays={plays} />}
      </div>
    </div>
    <div className="playlist-heading">
      <h1 title={title}>{title}</h1>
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
  return <button type="button" className={iconOnly ? 'icon-button' : primary ? 'command primary' : 'command'}
    title={label} aria-label={label} disabled={disabled} onClick={onClick}>
    {children}{!iconOnly && <span className="playlist-action-label">{label}</span>}
  </button>;
}
