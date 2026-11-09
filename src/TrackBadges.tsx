import { Check, HardDrive, Music2, TvMinimal } from 'lucide-react';
import { isBilibiliTrack } from '../shared/library.mjs';
import { neteaseSongId } from '../shared/netease.mjs';
import type { VideoTrack } from '../shared/library.mjs';
import type { TrackIndicators } from './types';

export function TrackBadges({ track, indicators, downloaded }: {
  track: VideoTrack; indicators: TrackIndicators; downloaded: boolean;
}) {
  if (!indicators.source && !indicators.download) return null;
  const source = isBilibiliTrack(track) ? 'bilibili' : neteaseSongId(track.url) ? 'netease' : 'local';
  const label = source === 'bilibili' ? '来自B站' : source === 'netease' ? '来自网易云音乐' : '来自本地音乐';
  const Icon = source === 'bilibili' ? TvMinimal : source === 'netease' ? Music2 : HardDrive;
  return <span className="track-badges">
    {indicators.source && <span className={`track-source track-source-${source}`} role="img" aria-label={label} title={label}><Icon size={13} strokeWidth={2} /></span>}
    {indicators.download && <span className="track-download-status">{downloaded &&
      <span className="track-downloaded" role="img" aria-label="已下载" title="已下载"><Check size={12} strokeWidth={2.8} /></span>}</span>}
  </span>;
}
