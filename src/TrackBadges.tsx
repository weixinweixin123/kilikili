import { Check, Clapperboard, HardDrive, Headphones, Music2, TvMinimal } from 'lucide-react';
import { isBilibiliTrack, isDouyinTrack } from '../shared/library.mjs';
import { neteaseSongId } from '../shared/netease.mjs';
import type { VideoTrack } from '../shared/library.mjs';
import type { TrackIndicators } from './types';

export function TrackBadges({ track, indicators, downloaded }: {
  track: VideoTrack; indicators: TrackIndicators; downloaded: boolean;
}) {
  if (!indicators.source && !indicators.download) return null;
  const source = isBilibiliTrack(track) ? 'bilibili' : isDouyinTrack(track) ? 'douyin' : neteaseSongId(track.url) ? 'netease' : track.kind === 'qqmusic' ? 'qqmusic' : 'local';
  const { label, icon: Icon } = {
    bilibili: { label: '来自B站', icon: TvMinimal }, douyin: { label: '来自抖音', icon: Clapperboard },
    netease: { label: '来自网易云音乐', icon: Music2 }, qqmusic: { label: '来自 QQ 音乐', icon: Headphones },
    local: { label: '来自本地音乐', icon: HardDrive },
  }[source];
  return <span className="track-badges">
    {indicators.source && <span className={`track-source track-source-${source}`} role="img" aria-label={label} title={label}><Icon size={13} strokeWidth={2} /></span>}
    {indicators.download && <span className="track-download-status">{downloaded &&
      <span className="track-downloaded" role="img" aria-label="已下载" title="已下载"><Check size={12} strokeWidth={2.8} /></span>}</span>}
  </span>;
}
