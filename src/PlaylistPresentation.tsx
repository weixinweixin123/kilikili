import { EditCover, usePlaylistCustomization } from './PlaylistCustomization';
import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { CoverWash, glowStyle } from './CoverWash';
import type { CSSProperties, ReactNode } from 'react';
import type { LyricAppearance } from '../shared/lyric-appearance.mjs';
import type { WallpaperTheme } from '../shared/wallpaper-theme.mjs';
import type { WallpaperMedia } from './types';
import { WallpaperBackdrop } from './WallpaperBackdrop';
import { Clock3, Import, Link2, ListX, LoaderCircle, Music2, Pencil, Play, Plus, RefreshCcw, Trash2 } from 'lucide-react';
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

export function CollectionCover({ cover, playCount }: { cover?: string; playCount?: number }) {
  const [failedCover, setFailedCover] = useState<string>();
  return <span className="netease-collection-cover">
    {cover && cover !== failedCover ? <img src={cover} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false}
      onError={() => setFailedCover(cover)} /> : <Music2 size={25} />}
    {playCount !== undefined && <PlaylistCoverPlayCount plays={playCount} />}
  </span>;
}

const defaultSleeve = `${import.meta.env.BASE_URL}assets/playlist-cover-black.png`;
const searchLogos = {
  netease: { name: '网易云音乐', asset: 'search-netease.png' },
  qqmusic: { name: 'QQ 音乐', asset: 'search-qqmusic.png' },
};
type Backdrop = { cover?: string; history?: boolean };
const PlaylistBackdrop = createContext<((value: Backdrop | null) => void) | null>(null);
export const LyricBackdrop = createContext<((value: LyricAppearance | null) => void) | null>(null);

// One background stays mounted across playlist and lyric changes. The lyric
// target can be a different song from the one playing in the transport.
export function ListeningSurface({ active, lyrics, glowStrength, wallpaper, children }: {
  active: boolean; lyrics: { cover?: string } | null; glowStrength: number; children: ReactNode;
  wallpaper?: { media: WallpaperMedia; appearance: WallpaperTheme };
}) {
  const [playlist, setPlaylist] = useState<Backdrop | null>(null);
  const [lyricAppearance, setLyricAppearance] = useState<LyricAppearance | null>(null);
  const source = lyrics ?? playlist;
  const background = active && lyrics ? lyricAppearance : null;
  const wallpaperBackdrop = background?.image ? undefined : wallpaper;
  return <PlaylistBackdrop.Provider value={setPlaylist}><LyricBackdrop.Provider value={setLyricAppearance}>
    {(active || wallpaperBackdrop) && <div className="listen-backdrop" aria-hidden="true" style={glowStyle(glowStrength)}
      data-wallpaper={wallpaperBackdrop ? true : undefined}>
      {wallpaperBackdrop ? <WallpaperBackdrop {...wallpaperBackdrop} /> : background ? <div className="lyric-background" style={{
        '--lyric-background-blur': `${background.blur}px`, '--lyric-background-brightness': `${background.brightness}%`,
        '--lyric-background-shade': background.shade / 100,
      } as CSSProperties}>
        {background.image && <img src={background.image} alt="" draggable={false} />}
      </div> : glowStrength > 0 && source && <>
        <div className={lyrics ? 'lyrics-ambient' : 'album-ambient'}
          data-history={!lyrics && playlist?.history} data-artwork={!!source.cover}>
          {source.cover && <CoverWash cover={source.cover} />}
        </div>
        {!lyrics && <span className="background-wordmark listen-background-logo" />}
      </>}
    </div>}
    {children}
  </LyricBackdrop.Provider></PlaylistBackdrop.Provider>;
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

export function TrackThumbnail({ cover }: { cover?: string }) {
  return <span className="track-thumbnail" aria-hidden="true"><TrackArtwork cover={cover} /></span>;
}

export function PlaylistSummary({ title, editKey, cover: original, plays, count, duration, history, pending, countHint, searchProvider }: {
  title: string; editKey?: string; cover?: string; plays?: number; count?: number; duration?: number; history?: boolean; pending?: boolean; countHint?: string;
  searchProvider?: keyof typeof searchLogos;
}) {
  const [failed, setFailed] = useState<string>();
  const custom = usePlaylistCustomization();
  const cover = editKey && custom?.edits?.[editKey]?.cover || original;
  const artwork = cover && cover !== failed ? cover : undefined;
  const logo = searchProvider && searchLogos[searchProvider];
  const setBackdrop = useContext(PlaylistBackdrop);
  useLayoutEffect(() => {
    setBackdrop?.({ cover: artwork, history });
    return () => setBackdrop?.(null);
  }, [setBackdrop, artwork, history]);
  return <header className="playlist-header playlist-summary album-header" data-artwork={Boolean(logo || artwork)}>
    <div className="album-sleeve">
      <div className="playlist-cover">
        {logo ? <img key={logo.asset} className="playlist-search-logo" src={`${import.meta.env.BASE_URL}assets/${logo.asset}`}
          alt={`${logo.name}搜索`} draggable={false} />
          : <img key={artwork || defaultSleeve} src={artwork || defaultSleeve} alt="" referrerPolicy="no-referrer" draggable={false}
            onError={() => { if (artwork) setFailed(artwork); }} />}
        {plays !== undefined && <PlaylistCoverPlayCount plays={plays} />}
        {editKey && <EditCover key={editKey} id={editKey} original={original || defaultSleeve} />}
      </div>
    </div>
    <div className="playlist-heading">
      <h1 key={title} title={title}>{title}</h1>
      <p>{pending ? '正在读取' : count !== undefined && <span title={countHint} aria-description={countHint}><Music2 size={14} />{count.toLocaleString('zh-CN')} 首歌曲</span>}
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

export function OnlinePlaylistActions({ ready, busy, importing, canClean, onBind, onImport, onAdd, onClean,
  onRename, onDelete, onRefresh, refreshLabel, children }: {
  ready: boolean; busy: boolean; importing: boolean; canClean: boolean;
  onBind?(): void; onImport?(): void; onAdd?(): void; onClean?(): void; onRename?(): void; onDelete?(): void;
  onRefresh(): void; refreshLabel: string; children?: ReactNode;
}) {
  const locked = busy || importing;
  return <>
    {onBind && <PlaylistAction label="绑定到本地歌单" disabled={!ready || locked} onClick={onBind}><Link2 size={16} /></PlaylistAction>}
    {onImport && <PlaylistAction label="导入到我的歌单" disabled={!ready || locked} onClick={onImport}>
      {importing ? <LoaderCircle size={15} className="spin" /> : <Import size={15} />}
    </PlaylistAction>}
    {onAdd && <PlaylistAction label="添加歌曲" disabled={locked} onClick={onAdd}><Plus size={16} /></PlaylistAction>}
    {onClean && <PlaylistAction label="清除失效歌曲" disabled={locked || !ready || !canClean} onClick={onClean}><ListX size={16} /></PlaylistAction>}
    {onRename && <PlaylistAction label="重命名歌单" disabled={locked} onClick={onRename}><Pencil size={16} /></PlaylistAction>}
    {onDelete && <PlaylistAction label="删除歌单" disabled={locked} onClick={onDelete}><Trash2 size={16} /></PlaylistAction>}
    {children}
    <button type="button" className="icon-button" title="刷新歌曲列表" aria-label={refreshLabel} disabled={locked}
      onClick={onRefresh}><RefreshCcw size={16} className={busy ? 'spin' : ''} /></button>
  </>;
}
